/* Small helpers shared by the panel. No DOM access at import time. */

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

/** Parse an integer from an input value, falling back when it is empty or not a number. */
export function int(value, fallback = 0) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const pad = (n, width) => String(n).padStart(width, '0');

/** "My $Hero Sheet.png" → "my-hero-sheet" (file names). */
export function slug(text, fallback = 'sprite') {
  const s = String(text || '')
    .replace(/\.[a-z0-9]+$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || fallback;
}

/** "Wren walk" → "wren_walk" (animation names for engines). */
export function ident(text, fallback = 'animation') {
  return slug(text, fallback).replace(/-/g, '_');
}

export const capitalize = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function bytesLabel(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}

export function xmlEscape(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
}

/** The value seen most often (ties go to the larger value). */
export function mode(values) {
  const counts = new Map();
  let best = null;
  let bestCount = 0;
  for (const v of values) {
    const c = (counts.get(v) || 0) + 1;
    counts.set(v, c);
    if (c > bestCount || (c === bestCount && v > best)) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

/* ---------- canvas ---------- */

export function canvasOf(width, height) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

export const ctx2d = (canvas) => canvas.getContext('2d', { willReadFrequently: true });

export function pngBlob(canvas) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Chrome could not encode the PNG.'))), 'image/png'),
  );
}

export async function blobBytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

/** Save a Blob through a temporary <a download>: no downloads permission needed. */
export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
