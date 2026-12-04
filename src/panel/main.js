/* SpriteAI.io Sprite Sheet Inspector — side panel.
   Load a sheet (file, drop, paste, right-click) → slice it (grid / auto-detect / atlas)
   → preview the loop (FPS, step, reverse, ping-pong, dropped frames, baseline)
   → export (GIF, PNG frames, sheet, Godot .tres, atlas JSON, Sparrow XML).
   Everything happens in this panel. Nothing is uploaded. */

import { $, $$, clamp, int, slug, bytesLabel, ctx2d, download, pngBlob, mode } from './lib/util.js';
import { LoadError, CorsError, kindOf, isImageKind, isAtlasKind, readImage, readText, fetchImage, nameFromUrl, itemsFromTransfer } from './lib/io.js';
import { gridCells, detectSprites, detectGrid, inferGrid, framesFromBoxes, borderColor, hasTransparency, parseAtlas, analyzeFrames } from './lib/slicer.js';
import { PRESETS, presetById, presetGrid, guessPreset, gridFromName, stripFits } from './lib/presets.js';
import { gridAnimations, autoAnimations, atlasAnimations, sequenceOf, stageOf, placeOnStage } from './lib/animations.js';
import { drawFrame, drawThumb } from './lib/render.js';
import { encodeGif, framesZip, godotTres, atlasJson, sparrowXml, textBlob } from './lib/exporters.js';
import { loadPrefs, savePrefs, watchPending } from './lib/store.js';

const AUTO_MAX_PIXELS = 16e6;
const SVG = 'http://www.w3.org/2000/svg';

const DEFAULTS = {
  mode: 'grid',
  preset: 'custom',
  grid: { by: 'count', cols: 4, rows: 1, cellW: 32, cellH: 32, margin: 0, gap: 0 },
  auto: { alpha: 16, join: 2, minArea: 12, bg: 'alpha', align: 'feet' },
  split: { grid: 'none', auto: 'rows', atlas: 'names' },
  fps: 8,
  reverse: false,
  pingpong: false,
  baseline: true,
  zoom: 2,
  bg: 'checker',
};

const state = {
  settings: structuredClone(DEFAULTS),
  source: null, // { name, canvas, width, height, bytes, kind, origin, host, animated, pixels, alpha }
  atlas: null, // { name, parsed }
  grid: null, // last gridCells() result
  frames: [],
  info: [], // per frame: { empty, foot }
  anims: [],
  animIndex: 0,
  excluded: new Set(),
  seq: [],
  stage: { w: 1, h: 1 },
  refFoot: null,
  pos: 0,
  playing: false,
  base: 'sprite',
  thumbs: new Map(),
  rects: new Map(),
};

const el = {
  file: $('#file'),
  drop: $('#drop'),
  loaded: $('#loaded'),
  fileName: $('#file-name'),
  fileMeta: $('#file-meta'),
  atlasMeta: $('#atlas-meta'),
  atlasWait: $('#atlas-wait'),
  webNote: $('#web-note'),
  webThumb: $('#web-thumb'),
  webTitle: $('#web-title'),
  webText: $('#web-text'),
  slice: $('#slice'),
  preview: $('#preview'),
  sheet: $('#sheet'),
  exportCard: $('#export'),
  gridOpts: $('#grid-opts'),
  autoOpts: $('#auto-opts'),
  atlasOpts: $('#atlas-opts'),
  atlasInfo: $('#atlas-info'),
  preset: $('#preset'),
  presetHint: $('#preset-hint'),
  split: $('#split'),
  sliceInfo: $('#slice-info'),
  anim: $('#anim'),
  stage: $('#stage'),
  canvas: $('#stage-canvas'),
  fitNote: $('#fit-note'),
  guideRef: $('#guide-ref'),
  guideCur: $('#guide-cur'),
  play: $('#play'),
  counter: $('#counter'),
  drift: $('#drift'),
  fps: $('#fps'),
  fpsValue: $('#fps-value'),
  filmstrip: $('#filmstrip'),
  sheetScroll: $('.sheet-scroll'),
  sheetWrap: $('#sheet-wrap'),
  overlay: $('#sheet-overlay'),
  sheetMeta: $('#sheet-meta'),
  baseName: $('#base-name'),
  sheetFile: $('#sheet-file'),
  gifMeta: $('#gif-meta'),
  dropping: $('#dropping'),
  toast: $('#toast'),
};
const stageCtx = el.canvas.getContext('2d');

/* ================= helpers ================= */

let toastTimer = 0;
function toast(message, isError = false) {
  el.toast.textContent = message;
  el.toast.classList.toggle('error', isError);
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), isError ? 5200 : 2600);
}

const save = () => savePrefs(state.settings);
/** Element.closest() for event targets that may be the document or a text node. */
const closest = (target, selector) => (target instanceof Element ? target.closest(selector) : null);
const currentAnim = () => state.anims[state.animIndex];
const sheetCanvas = () => state.source?.canvas;

function setChecked(group, attr, value) {
  for (const b of $$(`[data-${attr}]`, group)) b.setAttribute('aria-checked', String(b.dataset[attr] === String(value)));
}

/* ================= loading ================= */

async function loadFiles(list) {
  const files = [...list];
  const images = files.filter((f) => isImageKind(kindOf(f)));
  const atlases = files.filter((f) => isAtlasKind(kindOf(f)));
  if (!images.length && !atlases.length) {
    toast('Use a PNG, WebP, JPG or GIF sheet, or a .json / .xml atlas.', true);
    return;
  }
  let withAtlas = false;
  for (const f of atlases) {
    try {
      withAtlas = (await loadAtlasText(await readText(f), f.name, { defer: images.length > 0 })) || withAtlas;
    } catch (error) {
      toast(error.message, true);
    }
  }
  if (images.length) await loadImageBlob(images[0], images[0].name, 'file', { withAtlas });
}

async function loadAtlasText(text, name, { defer = false } = {}) {
  let parsed;
  try {
    parsed = parseAtlas(text);
  } catch (error) {
    toast(`${name}: ${error.message}`, true);
    return false;
  }
  state.atlas = { name, parsed, pending: !state.source };
  if (defer) return true;
  if (state.source) {
    state.settings.mode = 'atlas';
    state.settings.split.atlas = 'names';
    save();
    syncControls();
    renderSource();
    slice();
    toast(`${parsed.format}: ${parsed.frames.length} frames`);
  } else {
    el.atlasWait.hidden = false;
    el.atlasWait.textContent = `Atlas ready: ${name} (${parsed.frames.length} frames). Now add ${parsed.imagePath || 'its sprite sheet image'}.`;
  }
  return true;
}

async function loadImageBlob(blob, name, origin, { withAtlas = false, host = '', force = null } = {}) {
  el.drop.setAttribute('aria-busy', 'true');
  try {
    const image = await readImage(blob, name);
    const pixels = ctx2d(image.canvas).getImageData(0, 0, image.width, image.height);
    pause();
    state.source = {
      name,
      ...image,
      bytes: blob.size,
      kind: kindOf({ type: blob.type, name }),
      origin,
      host,
      pixels,
      alpha: hasTransparency(pixels),
    };
    state.base = slug(name);
    el.baseName.value = state.base;
    el.webNote.hidden = true;
    el.atlasWait.hidden = true;
    const note = chooseSlicing({ withAtlas, force });
    pickZoom();
    syncControls();
    renderSource();
    for (const card of [el.slice, el.preview, el.sheet, el.exportCard]) card.hidden = false;
    slice();
    if (note) toast(note);
    if (state.seq.length > 1) play();
    return true;
  } catch (error) {
    if (!(error instanceof LoadError)) console.error(error);
    const message = error instanceof LoadError ? error.message : 'That image could not be read.';
    if (origin === 'web') throw new LoadError(message);
    toast(message, true);
    return false;
  } finally {
    el.drop.removeAttribute('aria-busy');
  }
}

/** Decide how to slice a freshly loaded sheet. Returns a short note for the toast. */
function chooseSlicing({ withAtlas, force }) {
  const s = state.settings;
  const src = state.source;
  const { width: W, height: H } = src;
  state.animIndex = 0;

  if (force) {
    Object.assign(s, force, { grid: { ...s.grid, ...force.grid }, auto: { ...s.auto, ...force.auto }, split: { ...s.split, ...force.split } });
    return '';
  }
  if (src.animated) {
    const a = src.animated;
    const avg = a.delays.reduce((sum, d) => sum + d, 0) / a.delays.length;
    s.mode = 'grid';
    s.preset = 'custom';
    s.grid = { ...s.grid, by: 'count', cols: a.cols, rows: a.rows, margin: 0, gap: 0 };
    s.split.grid = 'none';
    s.fps = clamp(Math.round(1000 / avg), 4, 24);
    return `Animated ${src.kind.toUpperCase()}: ${a.count} frames laid out as a sheet.`;
  }
  const imagePath = state.atlas?.parsed.imagePath || '';
  const atlasFits = state.atlas && (state.atlas.pending || (imagePath && imagePath.split('/').pop() === src.name));
  if (withAtlas || atlasFits) {
    state.atlas.pending = false;
    s.mode = 'atlas';
    s.split.atlas = 'names';
    return '';
  }
  state.atlas = null;

  const guess = guessPreset(src.name, W, H);
  if (guess && guess !== 'strip') {
    s.mode = 'grid';
    applyPreset(guess);
    return `Looks like: ${presetById(guess).label}`;
  }
  const named = gridFromName(src.name, W, H);
  if (named) {
    s.mode = 'grid';
    s.preset = 'custom';
    s.grid = { ...s.grid, by: named.by, cols: named.cols, rows: named.rows, cellW: named.cellW, cellH: named.cellH, margin: 0, gap: 0 };
    s.split.grid = named.rows > 1 ? 'rows' : 'none';
    return `File name says ${named.by === 'size' ? `${named.cellW}×${named.cellH} px cells` : `${named.cols} × ${named.rows} cells`}.`;
  }
  let found = null;
  if (src.alpha && W * H <= AUTO_MAX_PIXELS) {
    try {
      found = detectSprites(src.pixels, { alpha: s.auto.alpha, join: s.auto.join, minArea: s.auto.minArea });
    } catch {
      /* too many islands: keep the grid */
    }
  }
  // A W = n × H sheet is usually a strip of square frames, unless the sprites cross those squares
  // (Phaser's dude.png: 9 frames of 32×48 in 288×48).
  if (guess === 'strip' && (!found || stripFits(found.boxes, H))) {
    s.mode = 'grid';
    applyPreset(guess);
    return `Looks like: ${presetById(guess).label}`;
  }
  if (found) {
    const { boxes, rows } = found;
    let grid = inferGrid(boxes, rows.length, W, H);
    if (!grid && s.auto.join > 0) {
      try {
        grid = detectGrid(src.pixels, { alpha: s.auto.alpha, minArea: s.auto.minArea });
      } catch {
        grid = null;
      }
    }
    if (grid) {
      s.mode = 'grid';
      s.preset = 'custom';
      s.grid = { ...s.grid, by: 'count', cols: grid.cols, rows: grid.rows, margin: 0, gap: 0 };
      s.split.grid = grid.rows > 1 ? 'rows' : 'none';
      return `Detected an even grid: ${grid.cols} × ${grid.rows}.`;
    }
    if (boxes.length > 1) {
      s.mode = 'auto';
      s.split.auto = rows.length > 1 ? 'rows' : 'none';
      return `Auto-detected ${boxes.length} sprites.`;
    }
  }
  s.mode = 'grid';
  return '';
}

function applyPreset(id) {
  const s = state.settings;
  const p = presetById(id);
  s.preset = p.id;
  if (p.id === 'custom' || !state.source) return;
  const grid = presetGrid(p, state.source.width, state.source.height, state.source.name);
  if (grid) s.grid = { ...s.grid, ...grid };
  s.split.grid = p.split || 'none';
  if (p.pingpong !== undefined) s.pingpong = p.pingpong;
  if (p.fps) s.fps = p.fps;
}

/** Biggest of 4× / 2× / 1× that fits the panel. */
function pickZoom() {
  const src = state.source;
  const s = state.settings;
  let fw = src.width;
  let fh = src.height;
  if (s.mode === 'grid' && s.grid.by === 'count') {
    fw = src.width / s.grid.cols;
    fh = src.height / s.grid.rows;
  } else if (s.mode === 'grid') {
    fw = s.grid.cellW;
    fh = s.grid.cellH;
  } else if (s.mode === 'atlas' && state.atlas) {
    fw = Math.max(...state.atlas.parsed.frames.map((f) => f.fw));
    fh = Math.max(...state.atlas.parsed.frames.map((f) => f.fh));
  } else {
    fw = Math.min(src.width, 160);
    fh = Math.min(src.height, 160);
  }
  const room = Math.max(120, el.preview.parentElement.clientWidth - 24 - 36 - 8);
  s.zoom = [4, 2, 1].find((z) => fw * z <= room && fh * z <= 360) || 1;
}

async function loadFromUrl(url) {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    /* data: or malformed */
  }
  showWebNote(url, 'Loading image…', `Asking ${host || 'the page'} for this image.`, false);
  try {
    const blob = await fetchImage(url);
    await loadImageBlob(blob, nameFromUrl(url), 'web', { host });
    el.webNote.hidden = true;
    if (state.source?.origin === 'web') toast(`Loaded from ${host || 'the page'}`);
  } catch (error) {
    if (error instanceof CorsError) {
      showWebNote(url, 'This site keeps its pixels private', `${error.message} SpriteAI.io asks for no access to websites, so bring the image in yourself:`, true);
    } else {
      showWebNote(url, 'This image could not be opened', `${error.message} You can still bring it in yourself:`, true);
    }
  }
}

function showWebNote(url, title, text, isError) {
  el.webNote.hidden = false;
  el.webNote.classList.toggle('error', isError);
  el.webTitle.textContent = title;
  el.webText.textContent = text;
  el.webNote.querySelector('ol').hidden = !isError;
  if (/^(https?:|data:image\/)/i.test(url)) {
    el.webThumb.hidden = false;
    el.webThumb.src = url;
  } else {
    el.webThumb.hidden = true;
    el.webThumb.removeAttribute('src');
  }
}

async function loadSample(which) {
  const get = async (path) => {
    const r = await fetch(new URL(`../samples/${path}`, location.href));
    if (!r.ok) throw new Error('Sample missing');
    return r;
  };
  try {
    if (which === 'fnf') {
      await loadAtlasText(await (await get('wren-fnf.xml')).text(), 'wren-fnf.xml', { defer: true });
      await loadImageBlob(await (await get('wren-fnf.png')).blob(), 'wren-fnf.png', 'sample', { withAtlas: true });
    } else if (which === 'auto') {
      await loadImageBlob(await (await get('slime-hop-loose.png')).blob(), 'slime-hop-loose.png', 'sample', {
        force: { mode: 'auto', auto: { bg: 'alpha', align: 'feet' }, split: { auto: 'none' } },
      });
    } else {
      await loadImageBlob(await (await get('pixel-wren-walk.png')).blob(), 'pixel-wren-walk.png', 'sample');
    }
  } catch (error) {
    toast(error.message, true);
  }
}

function clearSheet() {
  pause();
  state.source = null;
  state.atlas = null;
  state.frames = [];
  state.anims = [];
  state.seq = [];
  state.excluded = new Set();
  for (const card of [el.slice, el.preview, el.sheet, el.exportCard]) card.hidden = true;
  el.webNote.hidden = true;
  el.atlasWait.hidden = true;
  $('canvas', el.sheetWrap)?.remove();
  renderSource();
}

/* ================= slicing ================= */

function slice() {
  const src = state.source;
  if (!src) return;
  const s = state.settings;
  const { width: W, height: H } = src;
  let frames = [];
  let anims = [];
  let info = '';
  let level = '';
  state.grid = null;
  try {
    if (s.mode === 'grid') {
      const res = gridCells(W, H, s.grid);
      state.grid = res;
      frames = res.frames;
      anims = gridAnimations(frames, res, s.split.grid, presetById(s.preset), state.base);
      info = `${res.cols} × ${res.rows} cells of ${res.cellW}×${res.cellH} px`;
      if (res.leftoverX > 0 || res.leftoverY > 0) {
        info += `. ${res.leftoverX} px unused on the right, ${res.leftoverY} px at the bottom: check the cell size.`;
        level = 'warn';
      }
    } else if (s.mode === 'auto') {
      if (W * H > AUTO_MAX_PIXELS) throw new Error('Auto-detect works on sheets up to 16 megapixels. Use a grid for this one.');
      const background = s.auto.bg === 'solid' ? borderColor(src.pixels) : null;
      const { boxes, rows } = detectSprites(src.pixels, { alpha: s.auto.alpha, join: s.auto.join, minArea: s.auto.minArea, background });
      if (!boxes.length) {
        throw new Error(background ? 'Nothing stands out from the background colour.' : 'No sprites found. If the background is a flat colour, set Background to "Flat colour".');
      }
      frames = framesFromBoxes(boxes, rows, s.split.auto === 'rows' ? (b) => b.row : () => 0, s.auto.align);
      anims = autoAnimations(frames, s.split.auto, state.base);
      info = `${boxes.length} sprite${boxes.length > 1 ? 's' : ''} in ${rows.length} row${rows.length > 1 ? 's' : ''}`;
    } else if (!state.atlas) {
      info = 'Add the .json or .xml atlas that belongs to this sheet (drop it here, choose it, or paste its text).';
      level = 'warn';
    } else {
      const p = state.atlas.parsed;
      frames = p.frames.map((f) => ({ ...f }));
      anims = atlasAnimations(frames, p.tags, s.split.atlas, state.base);
      info = `${p.format}: ${frames.length} frames, ${anims.length} animation${anims.length > 1 ? 's' : ''}`;
      const outside = frames.filter((f) => f.sx + f.sw > W || f.sy + f.sh > H).length;
      if (outside) {
        info += `. ${outside} frame${outside > 1 ? 's reach' : ' reaches'} past the image: is this the right sheet?`;
        level = 'warn';
      }
    }
  } catch (error) {
    info = error.message;
    level = 'error';
    frames = [];
    anims = [];
  }

  state.frames = frames;
  state.anims = anims;
  state.info = analyzeFrames(src.pixels, frames);
  state.excluded = new Set();
  if (src.alpha) state.info.forEach((m, i) => m.empty && state.excluded.add(i));
  if (state.excluded.size) info += ` · ${state.excluded.size} empty cell${state.excluded.size > 1 ? 's' : ''} left out`;
  state.animIndex = clamp(state.animIndex, 0, Math.max(0, anims.length - 1));

  el.sliceInfo.textContent = info;
  el.sliceInfo.className = 'hint' + (level ? ' ' + level : '');
  renderAnimSelect();
  renderSheet();
  refreshAnimation({ resetPos: true });
}

/* ================= preview ================= */

function refreshAnimation({ resetPos = false, keepFrame = false, rebuildStrip = true } = {}) {
  const anim = currentAnim();
  const before = state.seq[state.pos];
  state.stage = stageOf(anim, state.frames);
  state.seq = sequenceOf(anim, state.excluded, state.settings);
  if (resetPos || !keepFrame) state.pos = 0;
  if (keepFrame && state.seq.includes(before)) state.pos = state.seq.indexOf(before);
  if (state.pos >= state.seq.length) state.pos = 0;

  const feet = [];
  for (const i of state.seq) {
    const m = state.info[i];
    if (m && !m.empty) feet.push(placeOnStage(state.frames[i], state.stage).y + m.foot);
  }
  state.refFoot = feet.length ? mode(feet) : null;

  if (rebuildStrip) renderFilmstrip();
  else markFilmstrip();
  markSheet();
  sizeStage();
  drawCurrent();
  updateExportLabels();
  if (state.seq.length < 2) pause();
}

/** Display scale: the chosen zoom, except that 1× shrinks big frames (FNF, HD art) to fit the panel. */
function viewScale() {
  const z = state.settings.zoom;
  if (z !== 1 || !state.stage || !el.stage.clientWidth) return z;
  const { w, h } = state.stage;
  const roomW = Math.max(120, el.stage.clientWidth - 40);
  const roomH = Math.max(160, Math.floor(innerHeight * 0.6) - 40);
  return Math.min(1, roomW / w, roomH / h);
}

function sizeStage() {
  const { w, h } = state.stage;
  const z = viewScale();
  state.view = z;
  el.canvas.width = w;
  el.canvas.height = h;
  el.canvas.style.width = w * z + 'px';
  el.canvas.style.height = h * z + 'px';
  el.canvas.classList.toggle('fit', z < 1);
  el.fitNote.hidden = z >= 1;
  el.fitNote.textContent = `fit ${Math.round(z * 100)}%`;
}

function footOf(i) {
  const m = state.info[i];
  if (!m || m.empty) return null;
  return placeOnStage(state.frames[i], state.stage).y + m.foot;
}

function drawCurrent() {
  const { w, h } = state.stage;
  stageCtx.clearRect(0, 0, w, h);
  stageCtx.imageSmoothingEnabled = false;
  const i = state.seq[state.pos];
  const anim = currentAnim();

  if (i === undefined) {
    el.counter.textContent = anim ? 'All frames dropped' : '–';
    el.drift.textContent = '';
    el.guideRef.hidden = true;
    el.guideCur.hidden = true;
    highlight(null);
    return;
  }
  const f = state.frames[i];
  const at = placeOnStage(f, state.stage);
  drawFrame(stageCtx, sheetCanvas(), f, at.x, at.y);
  el.counter.textContent = `${state.pos + 1} / ${state.seq.length} · #${i + 1}`;

  const z = state.view || state.settings.zoom;
  const showGuide = state.settings.baseline && state.source.alpha && state.refFoot !== null;
  el.guideRef.hidden = !showGuide;
  el.guideCur.hidden = true;
  el.drift.textContent = '';
  el.drift.classList.remove('off');
  if (showGuide) {
    el.guideRef.style.top = state.refFoot * z + 'px';
    el.guideRef.firstElementChild.textContent = `baseline y=${state.refFoot}`;
    const foot = footOf(i);
    if (foot === null) {
      el.drift.textContent = 'empty frame';
    } else if (foot !== state.refFoot) {
      const d = foot - state.refFoot;
      el.guideCur.hidden = false;
      el.guideCur.style.top = foot * z + 'px';
      el.guideCur.firstElementChild.textContent = `${d > 0 ? '+' : ''}${d} px`;
      el.drift.textContent = `feet ${d > 0 ? '+' : ''}${d} px`;
      el.drift.classList.add('off');
    } else {
      el.drift.textContent = 'feet on baseline';
    }
  }
  highlight(i);
}

let highlighted = null;
function highlight(i) {
  if (highlighted !== null) {
    state.thumbs.get(highlighted)?.classList.remove('cur');
    state.rects.get(highlighted)?.classList.remove('cur');
  }
  highlighted = i;
  if (i === null) return;
  const thumb = state.thumbs.get(i);
  if (thumb) {
    thumb.classList.add('cur');
    if (!state.playing) thumb.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  state.rects.get(i)?.classList.add('cur');
}

function renderFilmstrip() {
  const anim = currentAnim();
  el.filmstrip.replaceChildren();
  state.thumbs.clear();
  highlighted = null;
  if (!anim) return;
  const sheet = sheetCanvas();
  for (const i of anim.frames) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'thumb';
    b.setAttribute('role', 'listitem');
    b.dataset.i = i;
    const c = document.createElement('canvas');
    drawThumb(c, sheet, state.frames[i]);
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = '#' + (i + 1);
    const d = document.createElement('span');
    d.className = 'd';
    d.hidden = true;
    b.append(c, n, d);
    el.filmstrip.append(b);
    state.thumbs.set(i, b);
  }
  markFilmstrip();
}

function markFilmstrip() {
  const showDrift = state.settings.baseline && state.source?.alpha && state.refFoot !== null;
  for (const [i, b] of state.thumbs) {
    const off = state.excluded.has(i);
    b.classList.toggle('off', off);
    b.setAttribute('aria-pressed', String(!off));
    const empty = state.info[i]?.empty;
    const foot = footOf(i);
    const d = foot === null || !showDrift ? 0 : foot - state.refFoot;
    const badge = b.querySelector('.d');
    badge.hidden = !(d || (empty && state.source.alpha));
    badge.textContent = empty ? 'empty' : (d > 0 ? '+' : '') + d;
    b.title = `Frame #${i + 1} (${state.frames[i].name})${empty ? ', empty' : ''}${d ? `, feet ${d > 0 ? '+' : ''}${d} px off the baseline` : ''}. Click to ${off ? 'restore' : 'drop'}.`;
  }
}

function toggleExclude(i) {
  if (!state.frames[i]) return;
  if (state.excluded.has(i)) state.excluded.delete(i);
  else state.excluded.add(i);
  refreshAnimation({ keepFrame: true, rebuildStrip: false });
}

/* ---------- playback ---------- */

let raf = 0;
let last = 0;
let acc = 0;
function tick(t) {
  if (!state.playing) return;
  const dt = last ? t - last : 0;
  last = t;
  acc += dt > 250 ? 0 : dt;
  const spf = 1000 / state.settings.fps;
  if (acc >= spf && state.seq.length) {
    const n = Math.floor(acc / spf);
    acc -= n * spf;
    state.pos = (state.pos + n) % state.seq.length;
    drawCurrent();
  }
  raf = requestAnimationFrame(tick);
}
function play() {
  if (state.seq.length < 2 || state.playing) return;
  state.playing = true;
  last = 0;
  acc = 0;
  raf = requestAnimationFrame(tick);
  el.play.textContent = 'Pause';
  el.play.setAttribute('aria-label', 'Pause');
}
function pause() {
  state.playing = false;
  cancelAnimationFrame(raf);
  el.play.textContent = 'Play';
  el.play.setAttribute('aria-label', 'Play');
}
function step(delta) {
  pause();
  if (!state.seq.length) return;
  state.pos = (state.pos + delta + state.seq.length) % state.seq.length;
  drawCurrent();
}

/* ================= sheet overview ================= */

function renderSheet() {
  const src = state.source;
  if (!src) return;
  const canvas = src.canvas;
  if (canvas.parentElement !== el.sheetWrap) {
    $('canvas', el.sheetWrap)?.remove();
    el.sheetWrap.prepend(canvas);
  }
  fitSheet();
  el.overlay.setAttribute('viewBox', `0 0 ${src.width} ${src.height}`);
  el.overlay.setAttribute('preserveAspectRatio', 'none');
  el.overlay.replaceChildren();
  state.rects.clear();
  state.frames.forEach((f, i) => {
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', f.sx);
    r.setAttribute('y', f.sy);
    r.setAttribute('width', f.sw);
    r.setAttribute('height', f.sh);
    r.dataset.i = i;
    const t = document.createElementNS(SVG, 'title');
    t.textContent = `#${i + 1} · ${f.name} · ${f.w}×${f.h} px`;
    r.append(t);
    el.overlay.append(r);
    state.rects.set(i, r);
  });
  const kind = src.animated ? `${src.kind.toUpperCase()} → sheet` : src.kind.toUpperCase();
  el.sheetMeta.textContent = `${src.width}×${src.height} px · ${kind} · ${state.frames.length} frames`;
}

function fitSheet() {
  const src = state.source;
  if (!src) return;
  const room = Math.max(100, el.sheetScroll.clientWidth - 4);
  const k = src.width <= room ? clamp(Math.floor(room / src.width), 1, 6) : room / src.width;
  src.canvas.style.width = Math.round(src.width * k) + 'px';
  src.canvas.style.height = Math.round(src.height * k) + 'px';
}

function markSheet() {
  const inAnim = new Set(currentAnim()?.frames || []);
  for (const [i, r] of state.rects) {
    r.classList.toggle('in', inAnim.has(i));
    r.classList.toggle('off', state.excluded.has(i));
  }
}

/* ================= controls ================= */

function renderSource() {
  const src = state.source;
  document.body.classList.toggle('has-sheet', !!src);
  el.loaded.hidden = !src;
  if (!src) return;
  el.fileName.textContent = src.name;
  el.fileName.title = src.name;
  const bits = [`${src.width}×${src.height} px`, src.kind.toUpperCase()];
  if (src.animated) bits.push(`${src.animated.count} frames`);
  if (src.bytes) bits.push(bytesLabel(src.bytes));
  if (src.origin === 'web' && src.host) bits.push(`from ${src.host}`);
  if (!src.alpha) bits.push('no transparency');
  el.fileMeta.textContent = bits.join(' · ');
  el.atlasMeta.hidden = !state.atlas;
  if (state.atlas) el.atlasMeta.textContent = `+ ${state.atlas.name} (${state.atlas.parsed.format}, ${state.atlas.parsed.frames.length} frames)`;
}

function renderAnimSelect() {
  el.anim.replaceChildren();
  const groups = new Map();
  state.anims.forEach((a, i) => {
    const opt = new Option(a.label, String(i));
    if (a.group) {
      if (!groups.has(a.group)) {
        const g = document.createElement('optgroup');
        g.label = a.group;
        groups.set(a.group, g);
        el.anim.append(g);
      }
      groups.get(a.group).append(opt);
    } else {
      el.anim.append(opt);
    }
  });
  el.anim.value = String(state.animIndex);
  el.anim.disabled = state.anims.length < 2;
}

function splitOptions(m) {
  const preset = presetById(state.settings.preset);
  if (m === 'grid') return [['none', 'One animation (all frames)'], ['rows', preset.rowLabels ? 'One per direction (row)' : 'One per row']];
  if (m === 'auto') return [['rows', 'One per detected row'], ['none', 'One animation (all sprites)']];
  return [['names', 'By frame name / tag'], ['none', 'One animation (all frames)']];
}

function syncControls() {
  const s = state.settings;
  setChecked($('#mode'), 'mode', s.mode);
  el.gridOpts.hidden = s.mode !== 'grid';
  el.autoOpts.hidden = s.mode !== 'auto';
  el.atlasOpts.hidden = s.mode !== 'atlas';

  el.preset.value = s.preset;
  const p = presetById(s.preset);
  el.presetHint.hidden = !p.hint;
  el.presetHint.textContent = p.hint || '';
  el.gridOpts.dataset.by = s.grid.by;
  setChecked($('#grid-by'), 'by', s.grid.by);
  $('#cols').value = s.grid.cols;
  $('#rows').value = s.grid.rows;
  $('#cell-w').value = s.grid.cellW;
  $('#cell-h').value = s.grid.cellH;
  $('#margin').value = s.grid.margin;
  $('#gap').value = s.grid.gap;

  $('#auto-alpha').value = s.auto.alpha;
  $('#auto-join').value = s.auto.join;
  $('#auto-min').value = s.auto.minArea;
  $('#auto-bg').value = s.auto.bg;
  $('#auto-align').value = s.auto.align;

  if (state.atlas) {
    const a = state.atlas.parsed;
    el.atlasInfo.textContent = `${state.atlas.name}: ${a.format}, ${a.frames.length} frames${a.tags.length ? `, ${a.tags.length} tags` : ''}${a.imagePath ? `, made for ${a.imagePath}` : ''}.`;
  } else {
    el.atlasInfo.textContent = 'No atlas yet. Add the TexturePacker / Aseprite .json or Sparrow .xml that belongs to this sheet.';
  }

  el.split.replaceChildren(...splitOptions(s.mode).map(([v, label]) => new Option(label, v)));
  el.split.value = s.split[s.mode];

  el.fps.value = s.fps;
  el.fpsValue.textContent = s.fps;
  $('#reverse').setAttribute('aria-pressed', String(s.reverse));
  $('#pingpong').setAttribute('aria-pressed', String(s.pingpong));
  $('#baseline').setAttribute('aria-pressed', String(s.baseline));
  setChecked($('#zoom'), 'zoom', s.zoom);
  setChecked($('#bg'), 'bg', s.bg);
  el.stage.className = 'stage bg-' + s.bg;
}

function updateExportLabels() {
  const base = slug(el.baseName.value || state.base);
  el.sheetFile.textContent = base + '.png';
  const anim = currentAnim();
  el.gifMeta.textContent = anim ? `${state.anims.length > 1 ? anim.name + ' · ' : ''}${state.settings.zoom}×` : '';
  const hasFrames = state.anims.some((a) => a.frames.some((i) => !state.excluded.has(i)));
  for (const b of $$('[data-export]')) b.disabled = b.dataset.export === 'sheet' ? !state.source : !hasFrames;
  if (!state.seq.length) $('[data-export="gif"]').disabled = true;
}

/* ================= export ================= */

function exportLoops() {
  return state.anims
    .map((anim) => ({ anim, seq: sequenceOf(anim, state.excluded, state.settings), stage: stageOf(anim, state.frames) }))
    .filter((l) => l.seq.length);
}

async function doExport(kind, button) {
  if (!state.source) return;
  const base = slug(el.baseName.value || state.base);
  const s = state.settings;
  const sheet = sheetCanvas();
  const label = button.firstChild.textContent;
  button.disabled = true;
  button.firstChild.textContent = 'Working…';
  await new Promise((r) => setTimeout(r, 30));
  try {
    let blob;
    let name;
    let extra = '';
    if (kind === 'gif') {
      const anim = currentAnim();
      blob = encodeGif({ sheet, frames: state.frames, seq: state.seq, stage: state.stage, fps: s.fps, scale: s.zoom });
      name = state.anims.length > 1 ? `${base}_${anim.name}.gif` : `${base}.gif`;
    } else if (kind === 'zip') {
      blob = await framesZip({ sheet, frames: state.frames, loops: exportLoops(), base });
      name = `${base}_frames.zip`;
    } else if (kind === 'sheet') {
      blob = await pngBlob(sheet);
      name = `${base}.png`;
    } else if (kind === 'tres') {
      const loops = exportLoops();
      blob = textBlob(godotTres({ frames: state.frames, loops, base, fps: s.fps }), 'text/plain');
      name = `${base}.tres`;
      if (loops.some((l) => l.seq.some((i) => state.frames[i].rotated))) extra = ' Note: rotated atlas frames stay rotated in Godot.';
    } else if (kind === 'json') {
      blob = textBlob(atlasJson({ frames: state.frames, loops: exportLoops(), base, fps: s.fps, sheetW: sheet.width, sheetH: sheet.height }), 'application/json');
      name = `${base}.json`;
    } else if (kind === 'xml') {
      blob = textBlob(sparrowXml({ frames: state.frames, loops: exportLoops(), base }), 'text/xml');
      name = `${base}.xml`;
    }
    download(blob, name);
    toast(`Saved ${name} (${bytesLabel(blob.size)}).${extra}`);
  } catch (error) {
    console.error(error);
    toast(error.message || 'Export failed.', true);
  } finally {
    button.firstChild.textContent = label;
    updateExportLabels();
  }
}

/* ================= events ================= */

function onSettings(fn, { reslice = true } = {}) {
  return (event) => {
    fn(event);
    save();
    syncControls();
    if (reslice) slice();
  };
}

function bindNumber(id, apply, min, max) {
  let t = 0;
  $(id).addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => {
      const v = int(e.target.value, NaN);
      if (!Number.isFinite(v)) return;
      apply(clamp(v, min, max));
      save();
      slice();
    }, 150);
  });
  $(id).addEventListener('change', () => syncControls());
}

function bind() {
  el.preset.replaceChildren(...PRESETS.map((p) => new Option(p.label, p.id)));

  el.file.addEventListener('change', () => {
    if (el.file.files.length) loadFiles(el.file.files);
    el.file.value = '';
  });
  $('#clear').addEventListener('click', clearSheet);
  $$('[data-sample]').forEach((b) => b.addEventListener('click', () => loadSample(b.dataset.sample)));

  $('#mode').addEventListener(
    'click',
    onSettings((e) => {
      const m = closest(e.target, '[data-mode]')?.dataset.mode;
      if (m) state.settings.mode = m;
    }),
  );
  el.preset.addEventListener('change', onSettings(() => applyPreset(el.preset.value)));
  $('#grid-by').addEventListener(
    'click',
    onSettings((e) => {
      const by = closest(e.target, '[data-by]')?.dataset.by;
      const g = state.settings.grid;
      if (!by || by === g.by) return;
      if (state.grid) Object.assign(g, { cols: state.grid.cols, rows: state.grid.rows, cellW: state.grid.cellW, cellH: state.grid.cellH });
      g.by = by;
    }),
  );
  const g = () => state.settings.grid;
  bindNumber('#cols', (v) => (g().cols = v), 1, 256);
  bindNumber('#rows', (v) => (g().rows = v), 1, 256);
  bindNumber('#cell-w', (v) => (g().cellW = v), 1, 8192);
  bindNumber('#cell-h', (v) => (g().cellH = v), 1, 8192);
  bindNumber('#margin', (v) => (g().margin = v), 0, 512);
  bindNumber('#gap', (v) => (g().gap = v), 0, 512);
  const a = () => state.settings.auto;
  bindNumber('#auto-alpha', (v) => (a().alpha = v), 0, 254);
  bindNumber('#auto-join', (v) => (a().join = v), 0, 16);
  bindNumber('#auto-min', (v) => (a().minArea = v), 1, 100000);
  $('#auto-bg').addEventListener('change', onSettings((e) => (a().bg = e.target.value)));
  $('#auto-align').addEventListener('change', onSettings((e) => (a().align = e.target.value)));
  el.split.addEventListener('change', onSettings((e) => (state.settings.split[state.settings.mode] = e.target.value)));

  el.anim.addEventListener('change', () => {
    state.animIndex = int(el.anim.value, 0);
    refreshAnimation({ resetPos: true });
  });
  el.play.addEventListener('click', () => (state.playing ? pause() : play()));
  $('#prev').addEventListener('click', () => step(-1));
  $('#next').addEventListener('click', () => step(1));
  el.fps.addEventListener('input', () => {
    state.settings.fps = clamp(int(el.fps.value, 8), 4, 24);
    el.fpsValue.textContent = state.settings.fps;
    save();
  });
  for (const id of ['reverse', 'pingpong']) {
    $('#' + id).addEventListener('click', () => {
      state.settings[id] = !state.settings[id];
      save();
      syncControls();
      refreshAnimation({ keepFrame: true, rebuildStrip: false });
    });
  }
  $('#baseline').addEventListener('click', () => {
    state.settings.baseline = !state.settings.baseline;
    save();
    syncControls();
    markFilmstrip();
    drawCurrent();
  });
  $('#zoom').addEventListener('click', (e) => {
    const z = int(closest(e.target, '[data-zoom]')?.dataset.zoom, 0);
    if (!z) return;
    state.settings.zoom = z;
    save();
    syncControls();
    sizeStage();
    drawCurrent();
    updateExportLabels();
  });
  addEventListener('resize', () => {
    if (!state.stage || state.settings.zoom !== 1) return;
    sizeStage();
    drawCurrent();
  });
  $('#bg').addEventListener('click', (e) => {
    const bg = closest(e.target, '[data-bg]')?.dataset.bg;
    if (!bg) return;
    state.settings.bg = bg;
    save();
    syncControls();
  });

  el.filmstrip.addEventListener('click', (e) => {
    const b = closest(e.target, '.thumb');
    if (b) toggleExclude(int(b.dataset.i, -1));
  });
  el.overlay.addEventListener('click', (e) => {
    const r = closest(e.target, 'rect');
    if (r) toggleExclude(int(r.dataset.i, -1));
  });

  el.baseName.addEventListener('input', updateExportLabels);
  $$('[data-export]').forEach((b) => b.addEventListener('click', () => doExport(b.dataset.export, b)));

  document.addEventListener('keydown', (e) => {
    if (closest(e.target, 'input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!state.source || !state.frames.length) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      step(1);
    } else if (e.key === ' ' && !closest(e.target, 'button, a, summary, label')) {
      e.preventDefault();
      state.playing ? pause() : play();
    } else if (e.key === 'x' || e.key === 'X') {
      const i = state.seq[state.pos];
      if (i !== undefined) toggleExclude(i);
    }
  });

  document.addEventListener('paste', (e) => {
    if (closest(e.target, 'input, textarea')) return;
    const { files, url, text } = itemsFromTransfer(e.clipboardData);
    if (files.length) {
      e.preventDefault();
      const named = files.map((f, i) => (f.name && f.name !== 'image.png' ? f : new File([f], `pasted-${i + 1}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type })));
      loadFiles(named);
    } else if (url) {
      e.preventDefault();
      loadFromUrl(url);
    } else if (/^\s*[<{[]/.test(text)) {
      e.preventDefault();
      loadAtlasText(text, 'pasted atlas');
    }
  });

  let depth = 0;
  const wantsDrop = (e) => [...(e.dataTransfer?.types || [])].some((t) => t === 'Files' || t === 'text/uri-list' || t === 'text/html');
  window.addEventListener('dragenter', (e) => {
    if (!wantsDrop(e)) return;
    e.preventDefault();
    depth++;
    el.dropping.hidden = false;
  });
  window.addEventListener('dragover', (e) => {
    if (!wantsDrop(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) el.dropping.hidden = true;
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    el.dropping.hidden = true;
    const { files, url } = itemsFromTransfer(e.dataTransfer);
    if (files.length) loadFiles(files);
    else if (url) loadFromUrl(url);
  });

  new ResizeObserver(() => fitSheet()).observe(el.sheetScroll);
}

async function init() {
  const prefs = await loadPrefs();
  if (prefs) {
    const s = state.settings;
    Object.assign(s, prefs, {
      grid: { ...s.grid, ...prefs.grid },
      auto: { ...s.auto, ...prefs.auto },
      split: { ...s.split, ...prefs.split },
    });
    s.fps = clamp(int(s.fps, 8), 4, 24);
    if (![1, 2, 4].includes(s.zoom)) s.zoom = 2;
  }
  try {
    $('#version').textContent = chrome.runtime.getManifest().version;
  } catch {
    /* outside the extension */
  }
  bind();
  syncControls();
  renderSource();
  watchPending(({ src }) => loadFromUrl(src));
}

init();
