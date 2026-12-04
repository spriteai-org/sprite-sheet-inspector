/* One-click layouts for the sheets people inspect most. */

export const DIRS4 = ['down', 'left', 'right', 'up']; // RPG Maker row order
export const DIRS8 = ['s', 'se', 'e', 'ne', 'n', 'nw', 'w', 'sw']; // SpriteAI.io 8-direction sheet order

export const PRESETS = [
  { id: 'custom', label: 'Custom grid' },
  {
    id: 'rpgmz',
    label: 'RPG Maker MZ/MV ($ 3×4, 48×48)',
    cell: 48,
    block: { cols: 3, rows: 4 },
    rowLabels: DIRS4,
    split: 'rows',
    pingpong: true,
    fps: 6,
    hint: '$ sheets hold one actor (144×192). Sheets without $ hold eight (576×384); each actor gets its own four directions.',
  },
  {
    id: 'rpgvx',
    label: 'RPG Maker VX Ace (32×32)',
    cell: 32,
    block: { cols: 3, rows: 4 },
    rowLabels: DIRS4,
    split: 'rows',
    pingpong: true,
    fps: 6,
    hint: '$ sheets hold one actor (96×128). Sheets without $ hold eight (384×256).',
  },
  {
    id: 'dir4',
    label: '4-Dir Sheet (down · left · right · up)',
    rows: 4,
    rowLabels: DIRS4,
    split: 'rows',
    hint: 'Four rows, square cells. Rows are named down, left, right, up.',
  },
  {
    id: 'dir8',
    label: '8-Dir Sheet (S · SE · E · NE · N · NW · W · SW)',
    rows: 8,
    rowLabels: DIRS8,
    split: 'rows',
    hint: 'Eight rows, square cells, in SpriteAI.io order: S, SE, E, NE, N, NW, W, SW.',
  },
  {
    id: 'strip',
    label: 'Pixel Strip (1 row, square cells)',
    rows: 1,
    split: 'none',
    hint: 'One row of square frames: the usual export of pixel editors and SpriteAI.io strips.',
  },
];

export const presetById = (id) => PRESETS.find((p) => p.id === id) || PRESETS[0];

const isDollar = (name) => /^[!]?\$/.test(String(name).split('/').pop());

/**
 * The grid settings a preset implies for a sheet of W × H.
 * Returns a partial grid object for state.settings.grid.
 */
export function presetGrid(preset, W, H, name = '') {
  if (preset.block) {
    const { cols, rows } = preset.block;
    if (W % (cols * preset.cell) === 0 && H % (rows * preset.cell) === 0) {
      return { by: 'size', cellW: preset.cell, cellH: preset.cell, margin: 0, gap: 0 };
    }
    if (isDollar(name) || (W % cols === 0 && H % rows === 0 && W / cols === H / rows)) {
      return { by: 'count', cols, rows, margin: 0, gap: 0 }; // a single actor at another cell size
    }
    return { by: 'size', cellW: preset.cell, cellH: preset.cell, margin: 0, gap: 0 };
  }
  if (preset.rows) {
    const rows = preset.rows;
    const cell = Math.floor(H / rows);
    const cols = Math.max(1, Math.round(W / Math.max(1, cell)));
    return { by: 'count', cols, rows, margin: 0, gap: 0 };
  }
  return null;
}

/** A best guess for a freshly loaded sheet, or null to keep the current settings. */
export function guessPreset(name, W, H) {
  if (isDollar(name) && W % 3 === 0 && H % 4 === 0) return W / 3 === 32 ? 'rpgvx' : 'rpgmz';
  if ((W === 576 && H === 384) || (W === 144 && H === 192)) return 'rpgmz';
  if ((W === 384 && H === 256) || (W === 96 && H === 128)) return 'rpgvx';
  if (H <= 512 && W % H === 0 && W / H >= 2 && W / H <= 64) return 'strip';
  return null;
}

/**
 * A grid written in the file name: "mummy37x45.png", "hero_32x32.png" (cell size in px) or
 * "sheet-8x4.png" (columns × rows). Numbers of 16 and up read as a cell size; small numbers as a
 * count when they divide the sheet evenly. Returns null when the name says nothing usable.
 */
export function gridFromName(name, W, H) {
  const base = String(name || '').replace(/\.[a-z0-9]+$/i, '');
  const m = base.match(/(?:^|[^0-9])(\d{1,4})[x×](\d{1,4})(?![0-9])/i);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const cols = Math.floor(W / a);
  const rows = Math.floor(H / b);
  const asSize = a >= 8 && b >= 8 && cols * rows >= 2 && (W % a === 0 || H % b === 0);
  const asCount = a >= 1 && b >= 1 && a * b >= 2 && a <= 64 && b <= 64 && W % a === 0 && H % b === 0 && W / a >= 8 && H / b >= 8;
  if (asSize && ((a >= 16 && b >= 16) || !asCount)) return { by: 'size', cellW: a, cellH: b, cols, rows };
  if (asCount) return { by: 'count', cols: a, rows: b, cellW: W / a, cellH: H / b };
  return null;
}

/** True when every detected sprite sits inside one square cell of a strip (cell = sheet height). */
export function stripFits(boxes, cell) {
  return boxes.every((b) => Math.floor(b.x / cell) === Math.floor((b.x + b.w - 1) / cell));
}
