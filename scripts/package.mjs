#!/usr/bin/env node
// Builds the Chrome Web Store upload: dist/SpriteAI.io-chrome-<version>.zip
//   node scripts/package.mjs           check + icons + zip
//   node scripts/package.mjs --check   policy checks only
// The checks enforce what review cares about: Manifest V3, only sidePanel / contextMenus /
// storage, no host permissions, no remote or dynamic code, every referenced file present.
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync } from 'node:fs';
import { join, relative, dirname, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { zip } from '../src/panel/lib/zip.js';
import { pngSize } from './lib/png.mjs';
import { writeIcons } from './icons.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');
const CHECK_ONLY = process.argv.includes('--check');

const ALLOWED_PERMISSIONS = new Set(['sidePanel', 'contextMenus', 'storage']);
const FORBIDDEN_KEYS = ['host_permissions', 'optional_permissions', 'optional_host_permissions', 'content_scripts', 'externally_connectable', 'web_accessible_resources', 'update_url', 'key'];
const ALLOWED_EXT = new Set(['.js', '.html', '.css', '.json', '.png', '.woff2', '.txt', '.md', '.xml']);
const CODE_RULES = [
  [/\beval\s*\(/, 'eval()'],
  [/\bnew\s+Function\s*\(/, 'new Function()'],
  [/\bimportScripts\s*\(/, 'importScripts()'],
  [/\bimport\s*\(\s*['"`]https?:/, 'remote dynamic import'],
  [/\bfrom\s+['"]https?:/, 'remote static import'],
  [/<script[^>]+src\s*=\s*["']?(https?:)?\/\//i, 'remote <script>'],
  [/<link[^>]+href\s*=\s*["']?(https?:)?\/\/[^>]+stylesheet|<link[^>]+stylesheet[^>]+href\s*=\s*["']?(https?:)?\/\//i, 'remote stylesheet'],
  [/@import\s+url\(\s*['"]?https?:/i, 'remote CSS @import'],
  [/<iframe\b/i, '<iframe>'],
  [/\bdocument\.write\s*\(/, 'document.write()'],
  [/\bnew\s+Worker\s*\(/, 'Worker'],
];

const problems = [];
const fail = (message) => problems.push(message);

function walk(dir) {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });
}

function semverGreater(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

// ---------- manifest ----------
const manifest = JSON.parse(readFileSync(join(SRC, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
if (manifest.manifest_version !== 3) fail('manifest_version must be 3');
if (!/^\d+(\.\d+){0,3}$/.test(manifest.version)) fail(`version "${manifest.version}" is not a Chrome version string`);
if (!semverGreater(manifest.version, '1.0.0')) fail('version must be above the published 1.0.0');
if (manifest.version !== pkg.version) fail(`manifest version ${manifest.version} ≠ package.json ${pkg.version}`);
if ([...manifest.name].length > 75) fail(`name is ${[...manifest.name].length} characters (max 75)`);
if ([...(manifest.short_name || '')].length > 12) fail('short_name is over 12 characters');
if ([...manifest.description].length > 132) fail(`description is ${[...manifest.description].length} characters (max 132)`);
for (const p of manifest.permissions || []) if (!ALLOWED_PERMISSIONS.has(p)) fail(`permission "${p}" is not on the allow-list`);
for (const key of FORBIDDEN_KEYS) if (key in manifest) fail(`manifest must not declare "${key}"`);
const csp = manifest.content_security_policy?.extension_pages || '';
if (csp && !/script-src 'self'(;|$)/.test(csp)) fail('extension_pages CSP must keep script-src \'self\'');

const referenced = [
  manifest.background?.service_worker,
  manifest.side_panel?.default_path,
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
].filter(Boolean);

// ---------- icons ----------
if (!CHECK_ONLY) writeIcons();
for (const [size, file] of Object.entries(manifest.icons || {})) {
  const full = join(SRC, file);
  if (!existsSync(full)) continue;
  const dims = pngSize(readFileSync(full));
  if (!dims || dims.width !== +size || dims.height !== +size) fail(`${file} should be a ${size}×${size} PNG`);
}
for (const size of ['16', '32', '48', '128']) if (!manifest.icons?.[size]) fail(`missing ${size}px icon`);

// ---------- files ----------
const files = walk(SRC).filter((f) => !f.split(sep).some((part) => part.startsWith('.')));
const rel = (f) => relative(SRC, f).split(sep).join('/');
const fileSet = new Set(files.map(rel));
for (const r of referenced) if (!fileSet.has(r)) fail(`manifest references missing file ${r}`);

const urls = new Map();
for (const f of files) {
  const ext = extname(f).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) fail(`unexpected file type: ${rel(f)}`);
  if (!['.js', '.html', '.css'].includes(ext)) continue;
  const text = readFileSync(f, 'utf8');
  for (const [pattern, label] of CODE_RULES) if (pattern.test(text)) fail(`${rel(f)}: ${label}`);
  // Local module and asset references must resolve.
  const refs = [...text.matchAll(/(?:from\s+|import\s+|src=|href=|url\()\s*["']?(\.{1,2}\/[^"')\s]+|[\w-]+\.(?:js|css|png|woff2))["')]/g)].map((m) => m[1]);
  for (const r of refs) {
    const target = rel(join(dirname(f), r));
    if (!fileSet.has(target)) fail(`${rel(f)} points to missing ${r}`);
  }
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>)`]+/g)) {
    const host = new URL(m[0]).hostname;
    if (!urls.has(host)) urls.set(host, new Set());
    urls.get(host).add(rel(f));
  }
}

// ---------- report ----------
console.log(`SpriteAI.io Chrome extension ${manifest.version}`);
console.log(`  name:        ${manifest.name} (${[...manifest.name].length}/75)`);
console.log(`  description: ${[...manifest.description].length}/132 characters`);
console.log(`  permissions: ${(manifest.permissions || []).join(', ')} · host permissions: none`);
console.log(`  files:       ${files.length}`);
console.log('  URLs found in code (links and comments, never loaded as code):');
for (const [host, where] of [...urls].sort()) console.log(`    ${host.padEnd(24)} ${[...where].join(', ')}`);

if (problems.length) {
  console.error('\n✗ Problems:\n' + problems.map((p) => '  - ' + p).join('\n'));
  process.exit(1);
}
console.log('✓ Policy checks passed');
if (CHECK_ONLY) process.exit(0);

// ---------- zip ----------
const entries = files.map((f) => ({ name: rel(f), data: new Uint8Array(readFileSync(f)) }));
const bytes = zip(entries, { deflate: (data) => new Uint8Array(deflateRawSync(data, { level: 9 })), date: new Date(2026, 11, 3, 12, 0, 0) });
mkdirSync(DIST, { recursive: true });
const out = join(DIST, `SpriteAI.io-chrome-${manifest.version}.zip`);
writeFileSync(out, bytes);
const sha = createHash('sha256').update(bytes).digest('hex');
console.log(`✓ ${relative(ROOT, out)}  ${(bytes.length / 1024).toFixed(1)} KB  ${entries.length} files`);
console.log(`  sha256 ${sha}`);
