/* Getting pixels in: files, drops, pastes, and the right-click URL.
   Everything is decoded in this panel. Nothing is uploaded. */

import { canvasOf, ctx2d } from './util.js';

export const LIMITS = {
  fileBytes: 40 * 1024 * 1024,
  side: 8192,
  pixels: 40 * 1024 * 1024,
  animFrames: 240,
};

export class LoadError extends Error {}
/** The image is on a site that does not allow other origins to read its pixels. */
export class CorsError extends LoadError {}

export function kindOf(file) {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (type === 'image/gif' || name.endsWith('.gif')) return 'gif';
  if (type === 'image/webp' || name.endsWith('.webp')) return 'webp';
  if (type === 'image/png' || type === 'image/apng' || /\.a?png$/.test(name)) return 'png';
  if (type === 'image/jpeg' || /\.jpe?g$/.test(name)) return 'jpg';
  if (name.endsWith('.json') || type.includes('json')) return 'json';
  if (name.endsWith('.xml') || type.includes('xml')) return 'xml';
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('text/') || name.endsWith('.txt')) return 'text';
  return 'unknown';
}
export const isImageKind = (k) => k === 'gif' || k === 'webp' || k === 'png' || k === 'jpg' || k === 'image';
export const isAtlasKind = (k) => k === 'json' || k === 'xml' || k === 'text';

const mb = (n) => (n / 1048576).toFixed(1) + ' MB';

function checkSize(width, height) {
  if (width > LIMITS.side || height > LIMITS.side) {
    throw new LoadError(`That image is ${width} × ${height} px. The limit is ${LIMITS.side} px per side.`);
  }
  if (width * height > LIMITS.pixels) throw new LoadError('That image has too many pixels to inspect here.');
}

/**
 * Decode an image Blob into a canvas.
 * Animated GIF / WebP / APNG frames are laid out into a grid sheet, so the rest of the panel
 * can treat them like any other sprite sheet.
 * @returns {Promise<{canvas: HTMLCanvasElement, width: number, height: number, animated: null | {cols, rows, cellW, cellH, count, delays}}>}
 */
export async function readImage(blob, name = '') {
  if (blob.size > LIMITS.fileBytes) {
    throw new LoadError(`That file is ${mb(blob.size)}. The limit is ${mb(LIMITS.fileBytes)}.`);
  }
  const kind = kindOf({ type: blob.type, name });
  if ((kind === 'gif' || kind === 'webp' || kind === 'png') && typeof ImageDecoder !== 'undefined') {
    const anim = await decodeAnimated(blob, kind).catch((error) => {
      if (error instanceof LoadError) throw error;
      return null; // not animated, or the decoder refused: read it as a still image below
    });
    if (anim) return anim;
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  } catch {
    throw new LoadError('That file could not be opened as an image. Use PNG, WebP, JPG or GIF.');
  }
  try {
    checkSize(bitmap.width, bitmap.height);
    const canvas = canvasOf(bitmap.width, bitmap.height);
    ctx2d(canvas).drawImage(bitmap, 0, 0);
    return { canvas, width: canvas.width, height: canvas.height, animated: null };
  } finally {
    bitmap.close();
  }
}

async function decodeAnimated(blob, kind) {
  const type = blob.type || { gif: 'image/gif', webp: 'image/webp', png: 'image/png' }[kind];
  if (!(await ImageDecoder.isTypeSupported(type))) return null;
  const decoder = new ImageDecoder({ data: await blob.arrayBuffer(), type, colorSpaceConversion: 'none' });
  try {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track || !track.animated) return null;
    await decoder.completed;
    const count = track.frameCount;
    if (count < 2) return null;
    if (count > LIMITS.animFrames) {
      throw new LoadError(`That animation has ${count} frames. The limit is ${LIMITS.animFrames}.`);
    }
    const frames = [];
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i, completeFramesOnly: true });
      frames.push({ image, delay: Math.max(20, Math.round((image.duration ?? 100000) / 1000)) });
    }
    const cellW = frames[0].image.displayWidth;
    const cellH = frames[0].image.displayHeight;
    const cols = count <= 12 ? count : Math.ceil(Math.sqrt((count * cellH) / cellW));
    const rows = Math.ceil(count / cols);
    try {
      checkSize(cols * cellW, rows * cellH);
      const canvas = canvasOf(cols * cellW, rows * cellH);
      const g = ctx2d(canvas);
      frames.forEach(({ image }, i) => g.drawImage(image, (i % cols) * cellW, Math.floor(i / cols) * cellH));
      return {
        canvas,
        width: canvas.width,
        height: canvas.height,
        animated: { cols, rows, cellW, cellH, count, delays: frames.map((f) => f.delay) },
      };
    } finally {
      frames.forEach((f) => f.image.close());
    }
  } finally {
    decoder.close();
  }
}

export async function readText(blob) {
  if (blob.size > 8 * 1024 * 1024) throw new LoadError('That atlas file is larger than 8 MB.');
  return blob.text();
}

/** A readable file name from an image URL. */
export function nameFromUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'data:') {
      const ext = (url.match(/^data:image\/([a-z0-9+.-]+)/i) || [])[1] || 'png';
      return 'pasted-image.' + ext.replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    }
    const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
    return last && /\.[a-z0-9]{2,5}$/i.test(last) ? last : (last || u.hostname || 'web-image') + '.png';
  } catch {
    return 'web-image.png';
  }
}

/**
 * Ask the image's own host for the bytes, without cookies or a referrer.
 * Sites that do not send Access-Control-Allow-Origin refuse this; the panel then explains
 * how to drag or paste the image instead (no broad host permissions are requested).
 */
export async function fetchImage(url) {
  const protocol = (url.match(/^([a-z][a-z0-9+.-]*):/i) || [])[1]?.toLowerCase();
  if (protocol === 'blob') throw new CorsError('This image only exists inside the page (blob: URL).');
  if (protocol === 'file') throw new CorsError('Chrome does not let extensions read local file:// pages.');
  if (protocol !== 'http' && protocol !== 'https' && protocol !== 'data') {
    throw new LoadError('This kind of image link cannot be opened here.');
  }
  let response;
  try {
    response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'force-cache' });
  } catch {
    throw new CorsError('The site does not share this image with other origins (CORS).');
  }
  if (!response.ok) throw new LoadError(`The site answered ${response.status} for this image.`);
  const blob = await response.blob();
  if (blob.type && !blob.type.startsWith('image/')) throw new LoadError('That link did not return an image.');
  return blob;
}

/** Files, or failing that an image URL, from a drop or paste. */
export function itemsFromTransfer(transfer) {
  const files = [...(transfer.files || [])];
  if (!files.length && transfer.items) {
    for (const item of transfer.items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
  }
  let url = '';
  let text = '';
  if (!files.length) {
    const uriList = transfer.getData('text/uri-list');
    const html = transfer.getData('text/html');
    const plain = transfer.getData('text/plain');
    const fromHtml = (html.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || '';
    url = (uriList.split(/\r?\n/).find((l) => l && !l.startsWith('#')) || fromHtml || '').trim();
    if (!url && /^(https?:|data:image\/)/i.test(plain.trim())) url = plain.trim();
    if (!url) text = plain;
  }
  return { files, url, text };
}
