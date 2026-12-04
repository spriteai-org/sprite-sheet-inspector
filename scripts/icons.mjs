#!/usr/bin/env node
// Draws the R25 nine-cell SpriteAI.io mark pixel-exactly at each icon size.
// Source of truth: assets/brand/spriteai-preview-logo-512.png (dusk tile, bone cells, one gold cell,
// margins 80 / cells 96 / gaps 32 at 512 px). Downscaling that file blurs the 16 and 32 px icons,
// so each size gets whole-pixel geometry with the same proportions and colours.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng, decodePng } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'assets/brand/spriteai-preview-logo-512.png');

// pad: transparent border (Chrome asks for 96 px artwork inside a 128 px store icon);
// notch: the brand's square corner cut; margin + 3 cells + 2 gaps = tile.
const SPECS = {
  16: { pad: 0, notch: 1, margin: 1, cell: 4, gap: 1 },
  32: { pad: 0, notch: 2, margin: 5, cell: 6, gap: 2 },
  48: { pad: 0, notch: 3, margin: 6, cell: 10, gap: 3 },
  128: { pad: 16, notch: 6, margin: 15, cell: 18, gap: 6 },
};

function sampleColours() {
  try {
    const img = decodePng(readFileSync(SOURCE));
    const at = (x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
    return { tile: at(4, 4), cell: at(100, 100), accent: at(380, 100) };
  } catch {
    return { tile: [34, 31, 59, 255], cell: [236, 227, 207, 255], accent: [255, 198, 63, 255] };
  }
}

export function drawIcon(size, colours = sampleColours()) {
  const s = SPECS[size];
  const tile = size - s.pad * 2;
  if (s.margin * 2 + s.cell * 3 + s.gap * 2 !== tile) throw new Error(`Icon ${size}: geometry does not add up`);
  const rgba = new Uint8Array(size * size * 4);
  const fill = (x0, y0, w, h, c) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) rgba.set(c, (y * size + x) * 4);
  };
  fill(s.pad, s.pad, tile, tile, colours.tile);
  const n = s.notch;
  for (const [x, y] of [[0, 0], [tile - n, 0], [0, tile - n], [tile - n, tile - n]]) fill(s.pad + x, s.pad + y, n, n, [0, 0, 0, 0]);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const x = s.pad + s.margin + c * (s.cell + s.gap);
      const y = s.pad + s.margin + r * (s.cell + s.gap);
      fill(x, y, s.cell, s.cell, r === 0 && c === 2 ? colours.accent : colours.cell);
    }
  }
  return encodePng(size, size, rgba);
}

export function writeIcons() {
  const colours = sampleColours();
  const out = join(ROOT, 'src/icons');
  mkdirSync(out, { recursive: true });
  mkdirSync(join(ROOT, 'store'), { recursive: true });
  for (const size of Object.keys(SPECS).map(Number)) {
    const png = drawIcon(size, colours);
    writeFileSync(join(out, `${size}.png`), png);
    if (size === 128) writeFileSync(join(ROOT, 'store/store-icon-128.png'), png);
  }
  return Object.keys(SPECS);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log('Icons written:', writeIcons().map((s) => `${s}px`).join(', '));
}
