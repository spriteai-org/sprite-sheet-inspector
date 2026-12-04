// Minimal PNG encoder / decoder for build scripts (8-bit RGBA, non-interlaced). No dependencies.
import { deflateSync, inflateSync } from 'node:zlib';
import { crc32 } from '../../src/panel/lib/zip.js';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** @param {Uint8Array} rgba width*height*4 bytes */
export function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Width and height from a PNG's IHDR, or null if it is not a PNG. */
export function pngSize(bytes) {
  if (bytes.length < 24 || !SIGNATURE.equals(bytes.subarray(0, 8))) return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Decode 8-bit RGB / RGBA / grey / grey-alpha / palette PNGs (non-interlaced) to RGBA. */
export function decodePng(bytes) {
  const size = pngSize(bytes);
  if (!size) throw new Error('Not a PNG');
  let offset = 8;
  let header;
  let palette;
  let trns;
  const idat = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') header = { depth: data[8], color: data[9], interlace: data[12] };
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  if (header.depth !== 8 || header.interlace) throw new Error('Only 8-bit, non-interlaced PNGs are supported');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[header.color];
  const { width, height } = size;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pixels[y * stride + x - channels] : 0;
      const b = y ? pixels[(y - 1) * stride + x] : 0;
      const c = x >= channels && y ? pixels[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      pixels[y * stride + x] = v & 255;
    }
  }
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const s = p * channels;
    let r;
    let g;
    let b;
    let al = 255;
    if (header.color === 6) [r, g, b, al] = [pixels[s], pixels[s + 1], pixels[s + 2], pixels[s + 3]];
    else if (header.color === 2) [r, g, b] = [pixels[s], pixels[s + 1], pixels[s + 2]];
    else if (header.color === 0) r = g = b = pixels[s];
    else if (header.color === 4) [r, g, b, al] = [pixels[s], pixels[s], pixels[s], pixels[s + 1]];
    else {
      const i = pixels[s];
      [r, g, b] = [palette[i * 3], palette[i * 3 + 1], palette[i * 3 + 2]];
      if (trns && i < trns.length) al = trns[i];
    }
    rgba.set([r, g, b, al], p * 4);
  }
  return { width, height, data: rgba };
}
