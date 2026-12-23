// Draw build/icon.ico from the same code as the tray icon, so they match.
// The .ico is committed; run `npm run icon` again after changing the drawing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { trayIconPixels } from '../src/main/ride-tray.ts';

const SIZES = [16, 24, 32, 48, 64, 128, 256];
/** Draw larger and average down, for smooth corners. */
const OVERSAMPLE = 8;

/** The icon as RGBA pixels, `size` × `size`. */
function draw(size) {
  const big = trayIconPixels(size * OVERSAMPLE);
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let [b, g, r, count] = [0, 0, 0, 0];
      for (let sy = 0; sy < OVERSAMPLE; sy++) {
        for (let sx = 0; sx < OVERSAMPLE; sx++) {
          const i = ((y * OVERSAMPLE + sy) * size * OVERSAMPLE + x * OVERSAMPLE + sx) * 4;
          if (big[i + 3] === 0) continue;
          b += big[i];
          g += big[i + 1];
          r += big[i + 2];
          count++;
        }
      }
      if (count === 0) continue;
      const alpha = (255 * count) / OVERSAMPLE ** 2;
      out.set([r / count, g / count, b / count, alpha].map(Math.round), (y * size + x) * 4);
    }
  }
  return out;
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(data.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), body.length + 4);
  return chunk;
}

function png(size) {
  const pixels = draw(size);
  const stride = size * 4;
  const rows = Buffer.alloc((stride + 1) * size); // each row starts with filter type 0
  for (let y = 0; y < size; y++) {
    pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6], 8); // 8 bits per channel, RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const images = SIZES.map(png);
const directory = Buffer.alloc(6 + 16 * SIZES.length);
directory.writeUInt16LE(1, 2); // type: icon
directory.writeUInt16LE(SIZES.length, 4);
let offset = directory.length;
SIZES.forEach((size, n) => {
  const at = 6 + 16 * n;
  directory.set([size % 256, size % 256], at); // 0 means 256
  directory.writeUInt16LE(1, at + 4); // colour planes
  directory.writeUInt16LE(32, at + 6); // bits per pixel
  directory.writeUInt32LE(images[n].length, at + 8);
  directory.writeUInt32LE(offset, at + 12);
  offset += images[n].length;
});

const target = new URL('../build/icon.ico', import.meta.url);
mkdirSync(new URL('.', target), { recursive: true });
writeFileSync(target, Buffer.concat([directory, ...images]));
if (process.argv[2]) writeFileSync(process.argv[2], images.at(-1)); // optional PNG preview
