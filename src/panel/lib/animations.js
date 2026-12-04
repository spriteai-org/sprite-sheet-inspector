/* Frames → named animations (what the preview plays and what engines import).
   An animation: { name (engine id), label (UI), group (optgroup label or ''), frames: [frame index] } */

import { animationPrefix } from './slicer.js';
import { capitalize, ident } from './util.js';

const range = (n) => Array.from({ length: n }, (_, i) => i);

export function gridAnimations(frames, grid, split, preset, baseName) {
  if (split !== 'rows') return [{ name: ident(baseName), label: 'All frames', group: '', frames: range(frames.length) }];
  const { cols, rows } = grid;
  const labels = preset?.rowLabels;
  const block = preset?.block;

  if (block && cols % block.cols === 0 && rows % block.rows === 0) {
    const across = cols / block.cols;
    const actors = across * (rows / block.rows);
    const out = [];
    for (let a = 0; a < actors; a++) {
      const bc = a % across;
      const br = Math.floor(a / across);
      for (let d = 0; d < block.rows; d++) {
        const r = br * block.rows + d;
        const dir = labels?.[d] || `row_${d + 1}`;
        out.push({
          name: actors > 1 ? `actor${a + 1}_${dir}` : dir,
          label: capitalize(dir),
          group: actors > 1 ? `Actor ${a + 1}` : '',
          frames: range(block.cols).map((k) => r * cols + bc * block.cols + k),
        });
      }
    }
    return out;
  }

  const named = labels && labels.length === rows;
  return range(rows).map((r) => ({
    name: named ? labels[r] : `row_${r + 1}`,
    label: named ? `${capitalize(labels[r])} (row ${r + 1})` : `Row ${r + 1}`,
    group: '',
    frames: range(cols).map((c) => r * cols + c),
  }));
}

export function autoAnimations(frames, split, baseName) {
  if (split !== 'rows') return [{ name: ident(baseName), label: 'All sprites', group: '', frames: range(frames.length) }];
  const rows = new Map();
  frames.forEach((f, i) => {
    if (!rows.has(f.row)) rows.set(f.row, []);
    rows.get(f.row).push(i);
  });
  return [...rows.entries()].map(([r, list]) => ({ name: `row_${r + 1}`, label: `Row ${r + 1} · ${list.length} sprites`, group: '', frames: list }));
}

export function atlasAnimations(frames, tags, split, baseName) {
  if (split !== 'names') return [{ name: ident(baseName), label: 'All frames', group: '', frames: range(frames.length) }];
  if (tags.length) {
    return tags.map((t) => ({ name: ident(t.name), label: `${t.name} · ${t.to - t.from + 1}`, group: '', frames: range(t.to - t.from + 1).map((k) => t.from + k) }));
  }
  const groups = new Map();
  frames.forEach((f, i) => {
    const key = animationPrefix(f.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  return [...groups.entries()].map(([key, list]) => ({ name: ident(key), label: `${key} · ${list.length}`, group: '', frames: list }));
}

/** The order a loop plays in: dropped frames removed, then Reverse and Ping-Pong applied. */
export function sequenceOf(anim, excluded, { reverse = false, pingpong = false } = {}) {
  if (!anim) return [];
  let seq = anim.frames.filter((i) => !excluded.has(i));
  if (reverse) seq = seq.reverse();
  if (pingpong && seq.length > 2) seq = seq.concat(seq.slice(1, -1).reverse());
  return seq;
}

/** The box every frame of an animation is drawn into: widest × tallest full frame. */
export function stageOf(anim, frames) {
  let w = 1;
  let h = 1;
  for (const i of anim?.frames || []) {
    w = Math.max(w, frames[i].fw);
    h = Math.max(h, frames[i].fh);
  }
  return { w, h };
}

/** Where a frame's full box sits on the stage: centred horizontally, standing on the floor. */
export const placeOnStage = (frame, stage) => ({ x: Math.floor((stage.w - frame.fw) / 2), y: stage.h - frame.fh });
