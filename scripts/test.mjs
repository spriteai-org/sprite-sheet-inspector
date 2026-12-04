#!/usr/bin/env node
// Unit tests for the panel's pure logic (no browser needed): node scripts/test.mjs
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { gridCells, detectSprites, detectGrid, inferGrid, framesFromBoxes, parseAtlas, analyzeFrames, hasTransparency, borderColor } from '../src/panel/lib/slicer.js';
import { presetById, presetGrid, guessPreset, gridFromName, stripFits } from '../src/panel/lib/presets.js';
import { gridAnimations, autoAnimations, atlasAnimations, sequenceOf, stageOf } from '../src/panel/lib/animations.js';
import { atlasJson, sparrowXml, godotTres } from '../src/panel/lib/exporters.js';
import { zip, utf8, crc32 } from '../src/panel/lib/zip.js';
import { decodePng } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sample = (name) => join(ROOT, 'src/samples', name);
let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (error) {
    failures.push(name);
    console.log('  ✗ ' + name + '\n    ' + error.message.split('\n').join('\n    '));
  }
}

/** A blank RGBA image with filled rectangles. */
function image(width, height, rects = []) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [x0, y0, w, h, alpha = 255] of rects) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([200, 80, 40, alpha], (y * width + x) * 4);
  }
  return { width, height, data };
}

console.log('grid');
test('rows × columns splits a strip evenly', () => {
  const g = gridCells(384, 48, { by: 'count', cols: 8, rows: 1, margin: 0, gap: 0 });
  assert.equal(g.frames.length, 8);
  assert.deepEqual([g.cellW, g.cellH, g.leftoverX, g.leftoverY], [48, 48, 0, 0]);
  assert.deepEqual([g.frames[7].sx, g.frames[7].sy, g.frames[7].fw], [336, 0, 48]);
});
test('cell size with margin and gap', () => {
  const g = gridCells(2 + 4 * 16 + 3 * 2 + 2, 2 + 2 * 16 + 2 + 2, { by: 'size', cellW: 16, cellH: 16, margin: 2, gap: 2 });
  assert.deepEqual([g.cols, g.rows], [4, 2]);
  assert.deepEqual([g.frames[5].sx, g.frames[5].sy], [2 + 18, 2 + 18]);
});
test('leftover pixels are reported', () => {
  const g = gridCells(100, 48, { by: 'size', cellW: 48, cellH: 48, margin: 0, gap: 0 });
  assert.equal(g.leftoverX, 4);
});
test('impossible grids throw a readable error', () => {
  assert.throws(() => gridCells(10, 10, { by: 'count', cols: 20, rows: 1, margin: 0, gap: 0 }), /no room/);
});

console.log('presets');
test('strip and RPG Maker sheets are recognised', () => {
  assert.equal(guessPreset('pixel-wren-walk.png', 384, 48), 'strip');
  assert.equal(guessPreset('$Hero.png', 144, 192), 'rpgmz');
  assert.equal(guessPreset('$Hero.png', 96, 128), 'rpgvx');
  assert.equal(guessPreset('Actor1.png', 576, 384), 'rpgmz');
  assert.equal(guessPreset('random.png', 300, 200), null);
});
test('grid written in the file name', () => {
  assert.deepEqual(gridFromName('metalslug_mummy37x45.png', 185, 225), { by: 'size', cellW: 37, cellH: 45, cols: 5, rows: 5 });
  assert.deepEqual(gridFromName('brawler48x48.png', 240, 418), { by: 'size', cellW: 48, cellH: 48, cols: 5, rows: 8 });
  assert.deepEqual(gridFromName('hero_32×32.png', 128, 32), { by: 'size', cellW: 32, cellH: 32, cols: 4, rows: 1 });
  assert.deepEqual(gridFromName('sheet-8x4.png', 256, 128), { by: 'count', cols: 8, rows: 4, cellW: 32, cellH: 32 });
  assert.equal(gridFromName('photo_1920x1080.png', 1920, 1080), null);
  assert.equal(gridFromName('pixel-wren-walk.png', 384, 48), null);
  assert.equal(gridFromName('v2.png', 64, 64), null);
});
test('neighbouring frames merged by joining still give the even grid (dude.png layout)', () => {
  const W = 288, H = 48, data = new Uint8ClampedArray(W * H * 4);
  [3, 35, 67, 99, 130, 162, 194, 226, 258].forEach((x0) => {
    for (let y = 2; y < 46; y++) for (let x = x0; x < x0 + 27; x++) data[(y * W + x) * 4 + 3] = 255;
  });
  const img = { width: W, height: H, data };
  const joined = detectSprites(img, { alpha: 16, join: 2, minArea: 12 });
  assert.equal(joined.boxes.length, 8);
  assert.equal(inferGrid(joined.boxes, joined.rows.length, W, H), null);
  assert.deepEqual(detectGrid(img, { alpha: 16, minArea: 12 }), { cols: 9, rows: 1 });
  assert.equal(stripFits(joined.boxes, H), false);
});
test('a strip guess is dropped when sprites cross the square cells', () => {
  const dude = Array.from({ length: 9 }, (_, i) => ({ x: i * 32 + 4, y: 2, w: 24, h: 44 }));
  assert.equal(stripFits(dude, 48), false);
  const wren = Array.from({ length: 8 }, (_, i) => ({ x: i * 48 + 9, y: 3, w: 30, h: 44 }));
  assert.equal(stripFits(wren, 48), true);
});
test('RPG Maker MZ 8-actor sheet → 32 direction loops', () => {
  const p = presetById('rpgmz');
  const grid = presetGrid(p, 576, 384, 'Actor1.png');
  const g = gridCells(576, 384, { margin: 0, gap: 0, ...grid });
  assert.deepEqual([g.cols, g.rows], [12, 8]);
  const anims = gridAnimations(g.frames, g, 'rows', p, 'Actor1');
  assert.equal(anims.length, 32);
  assert.deepEqual(anims[0], { name: 'actor1_down', label: 'Down', group: 'Actor 1', frames: [0, 1, 2] });
  assert.deepEqual(anims[4].frames, [3, 4, 5]); // actor 2, down
  assert.deepEqual(anims[16 + 3].frames, [12 * 7, 12 * 7 + 1, 12 * 7 + 2]); // actor 5, up = row 8
});
test('$ single actor at a non-standard size uses 3 × 4', () => {
  const grid = presetGrid(presetById('rpgmz'), 192, 256, '$Big.png');
  assert.deepEqual([grid.by, grid.cols, grid.rows], ['count', 3, 4]);
});
test('8-dir preset names rows in SpriteAI.io order', () => {
  const p = presetById('dir8');
  const grid = presetGrid(p, 512, 1024);
  const g = gridCells(512, 1024, { margin: 0, gap: 0, ...grid });
  const anims = gridAnimations(g.frames, g, 'rows', p, 'hero');
  assert.deepEqual(anims.map((a) => a.name), ['s', 'se', 'e', 'ne', 'n', 'nw', 'w', 'sw']);
  assert.equal(anims[0].frames.length, 4);
});

console.log('auto-detect');
test('islands, joining and reading order', () => {
  const img = image(60, 40, [[2, 2, 8, 10], [11, 4, 2, 2], [30, 3, 8, 8], [5, 25, 10, 10]]);
  const { boxes, rows } = detectSprites(img, { join: 2, minArea: 4 });
  assert.equal(boxes.length, 3);
  assert.equal(rows.length, 2);
  assert.deepEqual(boxes[0], { x: 2, y: 2, w: 11, h: 10, row: 0 });
  assert.equal(boxes[2].row, 1);
});
test('flat background colour is ignored when asked', () => {
  const img = image(20, 20);
  img.data.fill(255); // opaque white backdrop
  for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) img.data.set([200, 80, 40, 255], (y * 20 + x) * 4);
  const bg = borderColor(img);
  assert.ok(bg.r > 240);
  assert.equal(detectSprites(img, { background: bg, minArea: 4 }).boxes.length, 1);
});
test('feet alignment and even-grid inference', () => {
  const img = image(64, 32, [[4, 10, 8, 20], [20, 14, 8, 16], [36, 8, 8, 22], [52, 12, 8, 18]]);
  const { boxes, rows } = detectSprites(img, { minArea: 4 });
  assert.deepEqual(inferGrid(boxes, rows.length, 64, 32), { cols: 4, rows: 1 });
  const frames = framesFromBoxes(boxes, rows, () => 0, 'feet');
  assert.ok(frames.every((f) => f.fw === 8 && f.fh === 22 && f.oy + f.h === 22));
  const placed = framesFromBoxes(boxes, rows, () => 0, 'row');
  assert.deepEqual(placed.map((f) => f.oy), [2, 6, 0, 4]);
});

console.log('atlas');
const fnf = parseAtlas(readFileSync(sample('wren-fnf.xml'), 'utf8'));
test('Sparrow XML: frames, offsets, animations', () => {
  assert.equal(fnf.format, 'Sparrow XML');
  assert.equal(fnf.imagePath, 'wren-fnf.png');
  assert.equal(fnf.frames.length, 14);
  assert.deepEqual([fnf.frames[0].ox, fnf.frames[0].oy, fnf.frames[0].fw, fnf.frames[0].fh], [1, 2, 94, 160]);
  const anims = atlasAnimations(fnf.frames, fnf.tags, 'names', 'wren');
  assert.deepEqual(anims.map((a) => [a.name, a.frames.length]), [['wren_idle', 6], ['wren_walk', 8]]);
});
test('Aseprite JSON with frameTags and rotated TexturePacker frames', () => {
  const json = {
    frames: [
      { filename: 'run 0.aseprite', frame: { x: 0, y: 0, w: 16, h: 24 }, duration: 100 },
      { filename: 'run 1.aseprite', frame: { x: 16, y: 0, w: 16, h: 24 }, duration: 100 },
      { filename: 'jump 0.aseprite', frame: { x: 32, y: 0, w: 24, h: 16 }, rotated: true, trimmed: true, spriteSourceSize: { x: 2, y: 3, w: 16, h: 24 }, sourceSize: { w: 20, h: 28 } },
    ],
    meta: { app: 'https://www.aseprite.org/', image: 'hero.png', frameTags: [{ name: 'run', from: 0, to: 1 }, { name: 'jump', from: 2, to: 2 }] },
  };
  const a = parseAtlas(JSON.stringify(json));
  assert.equal(a.format, 'Aseprite JSON');
  assert.deepEqual(a.tags.map((t) => t.name), ['run', 'jump']);
  const r = a.frames[2];
  assert.deepEqual([r.rotated, r.sw, r.sh, r.w, r.h, r.ox, r.oy, r.fw, r.fh], [true, 16, 24, 24, 16, 2, 3, 20, 28]);
  assert.deepEqual(atlasAnimations(a.frames, a.tags, 'names', 'hero').map((x) => x.frames), [[0, 1], [2]]);
});
test('bad atlas text is rejected', () => {
  assert.throws(() => parseAtlas('not an atlas'), /not valid/);
  assert.throws(() => parseAtlas('<TextureAtlas></TextureAtlas>'), /No <SubTexture>/);
});

console.log('playback');
test('dropped frames, reverse and ping-pong', () => {
  const anim = { frames: [0, 1, 2, 3, 4] };
  assert.deepEqual(sequenceOf(anim, new Set([2]), {}), [0, 1, 3, 4]);
  assert.deepEqual(sequenceOf(anim, new Set(), { reverse: true }), [4, 3, 2, 1, 0]);
  assert.deepEqual(sequenceOf({ frames: [0, 1, 2] }, new Set(), { pingpong: true }), [0, 1, 2, 1]);
});
test('baseline: feet and empty cells', () => {
  const img = image(32, 16, [[2, 3, 4, 9], [18, 2, 4, 10]]);
  const g = gridCells(32, 16, { by: 'count', cols: 2, rows: 1, margin: 0, gap: 0 });
  const blank = gridCells(48, 16, { by: 'count', cols: 3, rows: 1, margin: 0, gap: 0 });
  assert.deepEqual(analyzeFrames(img, g.frames).map((m) => m.foot), [12, 12]);
  const wide = image(48, 16, [[2, 3, 4, 9]]);
  assert.deepEqual(analyzeFrames(wide, blank.frames).map((m) => m.empty), [false, true, true]);
  assert.equal(hasTransparency(wide), true);
});

console.log('exports');
const anims = atlasAnimations(fnf.frames, fnf.tags, 'names', 'wren');
const loops = anims.map((anim) => ({ anim, seq: sequenceOf(anim, new Set(), { pingpong: anim.name === 'wren_idle' }), stage: stageOf(anim, fnf.frames) }));
test('atlas JSON round-trips through the importer', () => {
  const back = parseAtlas(atlasJson({ frames: fnf.frames, loops, base: 'wren', fps: 12, sheetW: 640, sheetH: 484 }));
  assert.equal(back.frames.length, 10 + 8);
  assert.equal(back.tags.length, 2);
  const a = back.frames[0];
  const b = fnf.frames[0];
  assert.deepEqual([a.sx, a.sy, a.sw, a.sh, a.ox, a.oy, a.fw, a.fh], [b.sx, b.sy, b.sw, b.sh, b.ox, b.oy, b.fw, b.fh]);
});
test('Sparrow XML round-trips through the importer', () => {
  const xml = sparrowXml({ frames: fnf.frames, loops, base: 'wren' });
  const back = parseAtlas(xml);
  assert.equal(back.imagePath, 'wren.png');
  assert.deepEqual(back.frames.map((f) => [f.sx, f.sy, f.ox, f.oy, f.fw, f.fh]).slice(10), fnf.frames.slice(6).map((f) => [f.sx, f.sy, f.ox, f.oy, f.fw, f.fh]));
  assert.match(xml, /name="wren_walk0007"/);
});
test('Godot 4 SpriteFrames .tres', () => {
  const tres = godotTres({ frames: fnf.frames, loops, base: 'wren', fps: 12 });
  assert.match(tres, /^\[gd_resource type="SpriteFrames" load_steps=16 format=3\]/);
  assert.equal((tres.match(/type="AtlasTexture"/g) || []).length, 14);
  assert.match(tres, /path="res:\/\/wren\.png"/);
  assert.match(tres, /margin = Rect2\(1, 2, 2, 2\)/);
  assert.match(tres, /"name": &"wren_walk",\n"speed": 12\.0/);
  assert.equal((tres.match(/"duration": 1\.0/g) || []).length, 18);
});

console.log('zip');
test('ZIP opens with unzip and keeps names and bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spriteai-zip-'));
  const file = join(dir, 't.zip');
  const big = utf8('frame '.repeat(500));
  writeFileSync(file, zip([{ name: 'a/one.txt', data: utf8('hello') }, { name: 'b.txt', data: big }], { deflate: null }));
  const out = execFileSync('unzip', ['-t', file], { encoding: 'utf8' });
  assert.match(out, /No errors detected/);
  assert.equal(execFileSync('unzip', ['-p', file, 'b.txt']).length, big.length);
  assert.equal(crc32(utf8('123456789')), 0xcbf43926);
});

console.log('real samples');
test('loose slime sprites: 6 found, one row', () => {
  const img = decodePng(readFileSync(sample('slime-hop-loose.png')));
  const { boxes, rows } = detectSprites(img, {});
  assert.equal(boxes.length, 6);
  assert.equal(rows.length, 1);
  const frames = framesFromBoxes(boxes, rows, () => 0, 'feet');
  assert.equal(autoAnimations(frames, 'none', 'slime')[0].frames.length, 6);
});
test('pixel strip: 8 frames of 48 × 48 with feet on one line', () => {
  const img = decodePng(readFileSync(sample('pixel-wren-walk.png')));
  const p = presetById(guessPreset('pixel-wren-walk.png', img.width, img.height));
  const g = gridCells(img.width, img.height, { margin: 0, gap: 0, ...presetGrid(p, img.width, img.height) });
  assert.equal(g.frames.length, 8);
  const feet = analyzeFrames(img, g.frames).map((m) => m.foot);
  assert.ok(feet.every((f) => f !== null));
  console.log('    feet per frame:', feet.join(' '));
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
