// A preview's textures: a PNG averaged down so its longer side is at most `max` pixels. null for what is not averaged here (small
// already, interlaced, palette, 16 bits, not a PNG): the caller keeps the image as it is.
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 }; // by colour type

// the rows of an inflated image with their filters undone
function unfilter(raw, width, height, n) {
  const line = width * n, out = Buffer.alloc(line * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (line + 1)];
    for (let x = 0; x < line; x++) {
      const a = x < n ? 0 : out[y * line + x - n], b = y ? out[(y - 1) * line + x] : 0, c = x < n || !y ? 0 : out[(y - 1) * line + x - n];
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[y * line + x] = raw[y * (line + 1) + 1 + x] + [0, a, b, (a + b) >> 1, paeth][filter];
    }
  }
  return out;
}

function chunk(kind, data) {
  const head = Buffer.alloc(8), tail = Buffer.alloc(4);
  head.writeUInt32BE(data.length, 0);
  head.write(kind, 4, 'latin1');
  tail.writeUInt32BE(crc32(data, crc32(head.subarray(4))), 0);
  return Buffer.concat([head, data, tail]);
}

export function shrinkPng(png, max) {
  if (!SIGNATURE.equals(png.subarray(0, 8))) return null;
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), n = CHANNELS[png[25]];
  const step = Math.ceil(Math.max(width, height) / max);
  if (png[24] !== 8 || !n || png[28] !== 0 || step < 2) return null;
  const data = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at))
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  const pixels = unfilter(inflateSync(Buffer.concat(data)), width, height, n);
  const w = Math.ceil(width / step), h = Math.ceil(height / step), small = Buffer.alloc(h * (1 + w * n)); // each row: filter 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < n; c++) {
    let sum = 0, count = 0;
    for (let j = y * step; j < Math.min(height, (y + 1) * step); j++) for (let i = x * step; i < Math.min(width, (x + 1) * step); i++) {
      sum += pixels[(j * width + i) * n + c];
      count++;
    }
    small[y * (1 + w * n) + 1 + x * n + c] = Math.round(sum / count);
  }
  const ihdr = Buffer.from(png.subarray(16, 29));
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(small, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
