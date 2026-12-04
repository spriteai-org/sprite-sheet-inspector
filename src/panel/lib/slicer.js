/* Slicing: grid cells, auto-detected sprites, and atlas files → one frame model.
   Pure functions over plain data ({data, width, height} pixel buffers and strings), so
   scripts/test.mjs can run them in Node.

   A frame:
     sx, sy, sw, sh  the area on the sheet (as stored, possibly rotated)
     rotated         the sheet area holds the sprite turned 90° clockwise (TexturePacker / Sparrow)
     w, h            the sprite's own size (sw × sh, swapped when rotated)
     ox, oy          where the sprite sits inside its full frame
     fw, fh          the full (untrimmed) frame size
     row, col        grid position or detected row, when known
     name            label shown in tooltips and used by atlas animations */

export const MAX_FRAMES = 1024;

function frameOf(fields) {
  const f = { rotated: false, ox: 0, oy: 0, row: 0, col: 0, name: '', ...fields };
  f.w = f.rotated ? f.sh : f.sw;
  f.h = f.rotated ? f.sw : f.sh;
  if (!f.fw) f.fw = f.w;
  if (!f.fh) f.fh = f.h;
  return f;
}

/* ---------------- grid ---------------- */

/**
 * @param {number} W sheet width
 * @param {number} H sheet height
 * @param {{by: 'count'|'size', cols: number, rows: number, cellW: number, cellH: number, margin: number, gap: number}} g
 */
export function gridCells(W, H, g) {
  const margin = Math.max(0, g.margin | 0);
  const gap = Math.max(0, g.gap | 0);
  let cols;
  let rows;
  let cellW;
  let cellH;
  if (g.by === 'size') {
    cellW = Math.max(1, g.cellW | 0);
    cellH = Math.max(1, g.cellH | 0);
    cols = Math.floor((W - margin * 2 + gap) / (cellW + gap));
    rows = Math.floor((H - margin * 2 + gap) / (cellH + gap));
  } else {
    cols = Math.max(1, g.cols | 0);
    rows = Math.max(1, g.rows | 0);
    cellW = Math.floor((W - margin * 2 - (cols - 1) * gap) / cols);
    cellH = Math.floor((H - margin * 2 - (rows - 1) * gap) / rows);
  }
  if (cols < 1 || rows < 1 || cellW < 1 || cellH < 1) {
    throw new Error('These cell sizes, margins and gaps leave no room for a frame on this sheet.');
  }
  if (cols * rows > MAX_FRAMES) throw new Error(`That makes ${cols * rows} cells. The limit is ${MAX_FRAMES}.`);
  const usedW = margin * 2 + cols * cellW + (cols - 1) * gap;
  const usedH = margin * 2 + rows * cellH + (rows - 1) * gap;
  const frames = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      frames.push(
        frameOf({
          sx: margin + c * (cellW + gap),
          sy: margin + r * (cellH + gap),
          sw: cellW,
          sh: cellH,
          row: r,
          col: c,
          name: `r${r + 1}c${c + 1}`,
        }),
      );
    }
  }
  return { frames, cols, rows, cellW, cellH, leftoverX: W - usedW, leftoverY: H - usedH };
}

/* ---------------- auto-detect ---------------- */

/** The colour most of the sheet's border agrees on, for sheets on a flat backdrop. */
export function borderColor({ data, width: w, height: h }) {
  const counts = new Map();
  const add = (x, y) => {
    const i = (y * w + x) * 4;
    if (data[i + 3] < 200) return;
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    counts.set(key, (counts.get(key) || 0) + 1);
  };
  const sx = Math.max(1, w >> 7);
  const sy = Math.max(1, h >> 7);
  for (let x = 0; x < w; x += sx) {
    add(x, 0);
    add(x, h - 1);
  }
  for (let y = 0; y < h; y += sy) {
    add(0, y);
    add(w - 1, y);
  }
  let top = -1;
  let n = 0;
  for (const [k, v] of counts) {
    if (v > n) {
      n = v;
      top = k;
    }
  }
  if (top < 0) return null;
  return { r: ((top >> 10) & 31) * 8 + 4, g: ((top >> 5) & 31) * 8 + 4, b: (top & 31) * 8 + 4 };
}

/** True when any pixel is not fully opaque (sampled). */
export function hasTransparency({ data }) {
  const step = data.length > 4e6 ? 4 * 7 : 4;
  for (let i = 3; i < data.length; i += step) if (data[i] < 250) return true;
  return false;
}

/** Grow a mask by `r` pixels in every direction (separable box dilation). */
function dilate(mask, w, h, r) {
  if (r <= 0) return mask;
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let run = -Infinity;
    for (let x = 0; x < w; x++) {
      if (mask[row + x]) run = x;
      if (x - run <= r) tmp[row + x] = 1;
    }
    run = Infinity;
    for (let x = w - 1; x >= 0; x--) {
      if (mask[row + x]) run = x;
      if (run - x <= r) tmp[row + x] = 1;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let run = -Infinity;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) run = y;
      if (y - run <= r) out[y * w + x] = 1;
    }
    run = Infinity;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) run = y;
      if (run - y <= r) out[y * w + x] = 1;
    }
  }
  return out;
}

/**
 * Find each separate sprite: islands of solid pixels, nearly-touching islands joined
 * (a sword a pixel away from its hand), sorted into rows, then left to right.
 * @returns {{boxes: {x,y,w,h,row}[], rows: {y0: number, y1: number}[]}}
 */
export function detectSprites(img, { alpha = 16, join = 2, minArea = 12, background = null, tolerance = 32 } = {}) {
  const { data, width: w, height: h } = img;
  const solid = new Uint8Array(w * h);
  const t2 = tolerance * tolerance * 3;
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    if (data[i + 3] <= alpha) continue;
    if (background) {
      const dr = data[i] - background.r;
      const dg = data[i + 1] - background.g;
      const db = data[i + 2] - background.b;
      if (dr * dr + dg * dg + db * db <= t2) continue;
    }
    solid[p] = 1;
  }
  const mask = dilate(solid, w, h, join);
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const boxes = [];
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seen[start]) continue;
    let sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    let area = 0;
    while (sp) {
      const p = stack[--sp];
      const x = p % w;
      const y = (p - x) / w;
      if (solid[p]) {
        area++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      if (x > 0 && mask[p - 1] && !seen[p - 1]) (seen[p - 1] = 1), (stack[sp++] = p - 1);
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) (seen[p + 1] = 1), (stack[sp++] = p + 1);
      if (y > 0 && mask[p - w] && !seen[p - w]) (seen[p - w] = 1), (stack[sp++] = p - w);
      if (y < h - 1 && mask[p + w] && !seen[p + w]) (seen[p + w] = 1), (stack[sp++] = p + w);
    }
    if (area >= minArea && x1 >= 0) {
      boxes.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
      if (boxes.length > MAX_FRAMES) throw new Error(`More than ${MAX_FRAMES} separate sprites found. Raise the minimum size or use a grid.`);
    }
  }
  // Reading order: a box joins the first row band it overlaps vertically.
  boxes.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const b of boxes) {
    let row = rows.find((r) => b.y < r.y1 && b.y + b.h > r.y0);
    if (!row) {
      row = { y0: b.y, y1: b.y + b.h, items: [] };
      rows.push(row);
    }
    row.items.push(b);
    row.y0 = Math.min(row.y0, b.y);
    row.y1 = Math.max(row.y1, b.y + b.h);
  }
  rows.sort((a, b) => a.y0 - b.y0);
  const ordered = [];
  rows.forEach((r, ri) => r.items.sort((a, b) => a.x - b.x).forEach((b) => ordered.push({ ...b, row: ri })));
  return { boxes: ordered, rows: rows.map(({ y0, y1 }) => ({ y0, y1 })) };
}

/**
 * If the detected sprites sit one per cell of an even grid, return that grid. A grid keeps
 * each frame's true position in its cell, which is what the baseline check needs.
 */
export function inferGrid(boxes, rowCount, W, H) {
  if (boxes.length < 2 || rowCount < 1) return null;
  const perRow = new Map();
  boxes.forEach((b) => perRow.set(b.row, (perRow.get(b.row) || 0) + 1));
  const cols = Math.max(...perRow.values());
  const rows = rowCount;
  if (W % cols || H % rows) return null;
  const cw = W / cols;
  const ch = H / rows;
  if (cw < 4 || ch < 4) return null;
  const used = new Set();
  for (const b of boxes) {
    const c = Math.floor(b.x / cw);
    const r = Math.floor(b.y / ch);
    if (c !== Math.floor((b.x + b.w - 1) / cw) || r !== Math.floor((b.y + b.h - 1) / ch)) return null;
    if (used.has(r * cols + c)) return null;
    used.add(r * cols + c);
  }
  return { cols, rows };
}

/**
 * Even grid from sprite islands found without joining nearby parts. Used as a second try when
 * joining merged two neighbouring frames (Phaser's dude.png has 4 px between frames 4 and 5).
 */
export function detectGrid(img, opts = {}) {
  const { boxes, rows } = detectSprites(img, { ...opts, join: 0 });
  return inferGrid(boxes, rows.length, img.width, img.height);
}

/**
 * Boxes → frames that share one frame size per group, so the animation does not wobble.
 * align: 'feet' (bottom-centre), 'center', or 'row' (keep each sprite's height in its row band).
 */
export function framesFromBoxes(boxes, rowBands, groupOf, align = 'feet') {
  const groups = new Map();
  boxes.forEach((b, i) => {
    const g = groupOf(b, i);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(i);
  });
  const frames = new Array(boxes.length);
  for (const members of groups.values()) {
    const fw = Math.max(...members.map((i) => boxes[i].w));
    let fh = Math.max(...members.map((i) => boxes[i].h));
    let top = 0;
    if (align === 'row') {
      top = Math.min(...members.map((i) => rowBands[boxes[i].row].y0));
      fh = Math.max(...members.map((i) => rowBands[boxes[i].row].y1)) - top;
    }
    for (const i of members) {
      const b = boxes[i];
      const oy = align === 'row' ? b.y - top : align === 'center' ? Math.floor((fh - b.h) / 2) : fh - b.h;
      frames[i] = frameOf({
        sx: b.x,
        sy: b.y,
        sw: b.w,
        sh: b.h,
        ox: Math.floor((fw - b.w) / 2),
        oy,
        fw,
        fh,
        row: b.row,
        col: i,
        name: `sprite ${i + 1}`,
      });
    }
  }
  return frames;
}

/* ---------------- atlas files ---------------- */

function attributes(tag) {
  const out = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1]] = m[3] ?? m[4];
  return out;
}

const decodeEntities = (s) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e) => {
    const map = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
    if (map[e.toLowerCase()]) return map[e.toLowerCase()];
    return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });

/** "Wren walk0003" → "Wren walk", "run_02.png" → "run" */
export const animationPrefix = (name) =>
  String(name)
    .replace(/\.(png|webp|jpe?g|gif)$/i, '')
    .replace(/[\s_.-]*\d+$/, '')
    .trim() || 'animation';

/**
 * Read an atlas exported elsewhere:
 *  - Sparrow / Starling XML (Friday Night Funkin', HaxeFlixel, Adobe Animate)
 *  - TexturePacker JSON (hash or array), Aseprite JSON (with frameTags), Phaser multi-atlas
 * @returns {{format: string, imagePath: string, frames: object[], tags: {name, from, to}[]}}
 */
export function parseAtlas(text) {
  const t = String(text || '').replace(/^﻿/, '').trim();
  if (t.startsWith('<')) {
    const imagePath = attributes((t.match(/<TextureAtlas\b[^>]*>/i) || [''])[0]).imagePath || '';
    const tags = [...t.matchAll(/<(SubTexture|sprite)\b[^>]*\/?>/gi)].map((m) => attributes(m[0]));
    if (!tags.length) throw new Error('No <SubTexture> frames found in this XML.');
    const frames = tags.map((a, i) => {
      const name = decodeEntities(a.name ?? a.n ?? `frame ${i + 1}`);
      const sw = +(a.width ?? a.w);
      const sh = +(a.height ?? a.h);
      const rotated = String(a.rotated ?? a.r).toLowerCase() === 'true' || a.r === 'y';
      const f = { name, sx: +(a.x ?? 0), sy: +(a.y ?? 0), sw, sh, rotated };
      if (a.frameWidth !== undefined) {
        // Sparrow: frameX/frameY are the negative offset of the trimmed sprite in its full frame.
        Object.assign(f, { ox: -(+a.frameX || 0), oy: -(+a.frameY || 0), fw: +a.frameWidth, fh: +a.frameHeight });
      }
      return frameOf(f);
    });
    validate(frames);
    return { format: 'Sparrow XML', imagePath, frames, tags: [] };
  }

  let json;
  try {
    json = JSON.parse(t);
  } catch {
    throw new Error('This file is not valid JSON or Sparrow XML.');
  }
  const source = json.frames || json.textures?.[0]?.frames || json;
  const list = Array.isArray(source) ? source.map((f) => [f.filename ?? f.name, f]) : Object.entries(source);
  const frames = list
    .filter(([, f]) => f && typeof f === 'object' && (f.frame || f.x !== undefined))
    .map(([name, f], i) => {
      const r = f.frame || f;
      const w = +(r.w ?? r.width);
      const h = +(r.h ?? r.height);
      const rotated = f.rotated === true;
      // TexturePacker: frame.w/h are the sprite's own size; a rotated sprite fills h × w on the sheet.
      const out = { name: String(name ?? `frame ${i + 1}`), sx: +r.x, sy: +r.y, sw: rotated ? h : w, sh: rotated ? w : h, rotated };
      if (f.spriteSourceSize && f.sourceSize && f.trimmed !== false) {
        Object.assign(out, { ox: +f.spriteSourceSize.x || 0, oy: +f.spriteSourceSize.y || 0, fw: +f.sourceSize.w, fh: +f.sourceSize.h });
      }
      if (f.duration) out.delay = +f.duration;
      return frameOf(out);
    });
  if (!frames.length) throw new Error('No frames found in this atlas JSON.');
  validate(frames);
  const meta = json.meta || json.textures?.[0] || {};
  const tags = (meta.frameTags || [])
    .filter((tag) => Number.isInteger(tag.from) && Number.isInteger(tag.to) && tag.from <= tag.to && tag.to < frames.length)
    .map((tag) => ({ name: String(tag.name || 'tag'), from: tag.from, to: tag.to, direction: tag.direction || 'forward' }));
  const format = meta.frameTags || /aseprite/i.test(meta.app || '') ? 'Aseprite JSON' : 'TexturePacker JSON';
  return { format, imagePath: meta.image || '', frames, tags };
}

function validate(frames) {
  if (frames.length > MAX_FRAMES) throw new Error(`This atlas has ${frames.length} frames. The limit is ${MAX_FRAMES}.`);
  for (const f of frames) {
    if (![f.sx, f.sy, f.sw, f.sh, f.fw, f.fh, f.ox, f.oy].every(Number.isFinite) || f.sw < 1 || f.sh < 1) {
      throw new Error(`Frame "${f.name}" has a missing or invalid size.`);
    }
  }
}

/* ---------------- frame analysis ---------------- */

/**
 * For each frame: is it empty, and where are its feet (the row under its lowest solid pixel,
 * in full-frame coordinates)? Rotated frames are measured on their own canvas by the caller.
 */
export function analyzeFrames(img, frames, alpha = 16) {
  const { data, width: W, height: H } = img;
  return frames.map((f) => {
    if (f.rotated) return { empty: false, foot: f.oy + f.h };
    const x0 = Math.max(0, f.sx);
    const x1 = Math.min(W, f.sx + f.sw);
    const y0 = Math.max(0, f.sy);
    const y1 = Math.min(H, f.sy + f.sh);
    for (let y = y1 - 1; y >= y0; y--) {
      const row = y * W * 4;
      for (let x = x0; x < x1; x++) {
        if (data[row + x * 4 + 3] > alpha) return { empty: false, foot: f.oy + (y - f.sy) + 1 };
      }
    }
    return { empty: true, foot: null };
  });
}
