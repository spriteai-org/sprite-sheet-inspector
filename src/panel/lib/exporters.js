/* Downloads. Every export follows the loop on screen: dropped frames are left out, and
   Reverse / Ping-Pong decide the order. Engine files point at "<name>.png" (the sheet). */

import { GIFEncoder, quantize, applyPalette } from '../../vendor/gifenc/index.js';
import { zip, utf8 } from './zip.js';
import { canvasOf, ctx2d, pngBlob, blobBytes, pad, xmlEscape } from './util.js';
import { drawFrame } from './render.js';
import { placeOnStage } from './animations.js';

const APP = 'SpriteAI.io Sprite Sheet Inspector 2.0 (https://spriteai.io)';

/** One stage-sized canvas per step of the sequence, scaled by a whole number. */
function renderSteps(sheet, frames, seq, stage, scale) {
  const c = canvasOf(stage.w * scale, stage.h * scale);
  const g = ctx2d(c);
  g.imageSmoothingEnabled = false;
  return seq.map((i) => {
    const f = frames[i];
    const at = placeOnStage(f, stage);
    g.clearRect(0, 0, c.width, c.height);
    g.save();
    g.scale(scale, scale);
    drawFrame(g, sheet, f, at.x, at.y);
    g.restore();
    return g.getImageData(0, 0, c.width, c.height);
  });
}

/** Looping GIF with 1-bit transparency (GIF has no partial alpha). */
export function encodeGif({ sheet, frames, seq, stage, fps, scale = 1 }) {
  const gif = GIFEncoder();
  const delay = Math.round(1000 / fps);
  for (const img of renderSteps(sheet, frames, seq, stage, scale)) {
    const palette = quantize(img.data, 256, { format: 'rgba4444', oneBitAlpha: true });
    const index = applyPalette(img.data, palette, 'rgba4444');
    const clear = palette.findIndex((p) => p[3] === 0);
    gif.writeFrame(index, img.width, img.height, {
      palette,
      delay,
      repeat: 0,
      transparent: clear >= 0,
      transparentIndex: Math.max(0, clear),
      dispose: 2,
    });
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}

/** Numbered PNG frames (1×, stage-sized so every file lines up), one folder per animation. */
export async function framesZip({ sheet, frames, loops, base }) {
  const entries = [];
  const many = loops.length > 1;
  for (const { anim, seq, stage } of loops) {
    const c = canvasOf(stage.w, stage.h);
    const g = ctx2d(c);
    g.imageSmoothingEnabled = false;
    for (let k = 0; k < seq.length; k++) {
      const f = frames[seq[k]];
      const at = placeOnStage(f, stage);
      g.clearRect(0, 0, c.width, c.height);
      drawFrame(g, sheet, f, at.x, at.y);
      const file = `${anim.name}_${pad(k + 1, 3)}.png`;
      entries.push({ name: many ? `${base}/${anim.name}/${file}` : `${base}/${file}`, data: await blobBytes(await pngBlob(c)) });
    }
  }
  return new Blob([zip(entries)], { type: 'application/zip' });
}

const trimmed = (f) => f.ox !== 0 || f.oy !== 0 || f.fw !== f.w || f.fh !== f.h;

/** Godot 4 SpriteFrames: one AtlasTexture per sheet frame, one animation per loop. */
export function godotTres({ frames, loops, base, fps }) {
  const used = [];
  const idOf = new Map();
  for (const { seq } of loops) for (const i of seq) if (!idOf.has(i)) idOf.set(i, used.push(i) - 1);

  const lines = [
    `[gd_resource type="SpriteFrames" load_steps=${used.length + 2} format=3]`,
    '',
    `[ext_resource type="Texture2D" path="res://${base}.png" id="1_sheet"]`,
    '',
  ];
  used.forEach((i, k) => {
    const f = frames[i];
    lines.push(`[sub_resource type="AtlasTexture" id="AtlasTexture_${k}"]`, 'atlas = ExtResource("1_sheet")', `region = Rect2(${f.sx}, ${f.sy}, ${f.sw}, ${f.sh})`);
    if (trimmed(f) && !f.rotated) lines.push(`margin = Rect2(${f.ox}, ${f.oy}, ${f.fw - f.w}, ${f.fh - f.h})`);
    lines.push('filter_clip = true', '');
  });
  const anims = loops.map(({ anim, seq }) => {
    const list = seq.map((i) => `{\n"duration": 1.0,\n"texture": SubResource("AtlasTexture_${idOf.get(i)}")\n}`).join(', ');
    return `{\n"frames": [${list}],\n"loop": true,\n"name": &"${anim.name}",\n"speed": ${Number(fps).toFixed(1)}\n}`;
  });
  lines.push('[resource]', `animations = [${anims.join(', ')}]`, '');
  return lines.join('\n');
}

/** TexturePacker-style JSON hash + Aseprite frameTags + Phaser-style animation lists. */
export function atlasJson({ frames, loops, base, fps, sheetW, sheetH }) {
  const out = {};
  const animations = {};
  const frameTags = [];
  let n = 0;
  for (const { anim, seq } of loops) {
    const from = n;
    animations[anim.name] = [];
    seq.forEach((i, k) => {
      const f = frames[i];
      const key = `${anim.name}_${pad(k, 4)}`;
      out[key] = {
        frame: { x: f.sx, y: f.sy, w: f.w, h: f.h },
        rotated: f.rotated,
        trimmed: trimmed(f),
        spriteSourceSize: { x: f.ox, y: f.oy, w: f.w, h: f.h },
        sourceSize: { w: f.fw, h: f.fh },
        duration: Math.round(1000 / fps),
      };
      animations[anim.name].push(key);
      n++;
    });
    if (n > from) frameTags.push({ name: anim.name, from, to: n - 1, direction: 'forward' });
  }
  return JSON.stringify(
    {
      frames: out,
      animations,
      meta: { app: APP, version: '2.0.0', image: `${base}.png`, format: 'RGBA8888', size: { w: sheetW, h: sheetH }, scale: '1', frameTags },
    },
    null,
    2,
  );
}

/** Sparrow v2 XML (Friday Night Funkin', HaxeFlixel): "<animation>0000" names. */
export function sparrowXml({ frames, loops, base }) {
  const lines = ['<?xml version="1.0" encoding="utf-8"?>', `<TextureAtlas imagePath="${xmlEscape(base)}.png">`, `\t<!-- ${xmlEscape(APP)} -->`];
  for (const { anim, seq } of loops) {
    seq.forEach((i, k) => {
      const f = frames[i];
      const rotated = f.rotated ? ' rotated="true"' : '';
      lines.push(
        `\t<SubTexture name="${xmlEscape(anim.name)}${pad(k, 4)}" x="${f.sx}" y="${f.sy}" width="${f.sw}" height="${f.sh}" frameX="${-f.ox}" frameY="${-f.oy}" frameWidth="${f.fw}" frameHeight="${f.fh}"${rotated}/>`,
      );
    });
  }
  lines.push('</TextureAtlas>', '');
  return lines.join('\n');
}

export const textBlob = (text, type) => new Blob([utf8(text)], { type });
