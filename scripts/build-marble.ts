// Draws the marble the light pages are laid in: public/pantheon/marble.png, a tile that repeats without a seam. Only the
// veins are in it (a blue grey, mostly clear), so the page's own colour is the stone.
//   bun scripts/build-marble.ts
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZE = 1024;
const VEIN = [92, 116, 138] as const;
/** How dark the darkest vein gets, and in how many steps (few steps: a small file). */
const STRONGEST = 0.13;
const STEPS = 24;
const OUT = path.resolve(import.meta.dirname, '..', 'public', 'pantheon', 'marble.png');

// a fixed seed: the same stone every time
let seed = 0x0a7e4a;
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const PERIOD = 256;
const angles = Float64Array.from({ length: PERIOD * PERIOD }, () => random() * Math.PI * 2);

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const wrap = (n: number, by: number): number => ((n % by) + by) % by;
/** Gradient noise that repeats every `cells` cells; x and y are in cells. */
function noise(x: number, y: number, cells: number, layer: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const corner = (dx: number, dy: number): number => {
    const at = wrap(x0 + dx, cells) + layer * 31 + (wrap(y0 + dy, cells) + layer * 17) * PERIOD;
    const a = angles[at % angles.length];
    return Math.cos(a) * (fx - dx) + Math.sin(a) * (fy - dy);
  };
  const u = fade(fx);
  const v = fade(fy);
  const top = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * u;
  const low = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * u;
  return top + (low - top) * v;
}
/** Several sizes of it added up. u and v run from 0 to 1 over the tile. */
function cloud(u: number, v: number, cells: number, octaves: number, layer: number): number {
  let sum = 0;
  let size = 1;
  for (let o = 0; o < octaves; o++) {
    const c = cells * 2 ** o;
    sum += noise(u * c, v * c, c, layer + o) * size;
    size *= 0.5;
  }
  return sum;
}
/** A vein runs where the noise crosses zero: thin where `sharp` is high. */
const vein = (n: number, sharp: number): number => Math.max(0, 1 - Math.abs(n) * sharp);

const rows: Buffer[] = [];
for (let y = 0; y < SIZE; y++) {
  const row = Buffer.alloc(SIZE + 1);
  for (let x = 0; x < SIZE; x++) {
    const u = x / SIZE;
    const v = y / SIZE;
    // the stone was folded while soft: everything is bent by a slower noise first
    const du = u + cloud(u, v, 2, 4, 1) * 0.22;
    const dv = v + cloud(u, v, 2, 4, 9) * 0.22;
    const where = Math.min(1, Math.max(0, cloud(u, v, 2, 2, 20) * 1.6 + 0.42));
    const main = vein(cloud(du, dv, 2, 5, 30), 26) ** 1.6 * where;
    const fine = vein(cloud(du + 0.37, dv + 0.11, 5, 4, 41), 30) ** 2 * where * 0.45;
    const haze = Math.max(0, cloud(du, dv, 3, 3, 52)) * 0.3;
    row[x + 1] = Math.round(Math.min(1, main + fine + haze) * (STEPS - 1));
  }
  rows.push(row);
}

const table = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(name: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
  let crc = 0xffffffff;
  for (const byte of body) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}
const head = Buffer.alloc(13);
head.writeUInt32BE(SIZE, 0);
head.writeUInt32BE(SIZE, 4);
head.set([8, 3, 0, 0, 0], 8); // 8 bits a pixel, from a palette
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', head),
  chunk('PLTE', Buffer.from(Array.from({ length: STEPS }, () => [...VEIN]).flat())),
  chunk('tRNS', Buffer.from(Array.from({ length: STEPS }, (_, i) => Math.round((i / (STEPS - 1)) * STRONGEST * 255)))),
  chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, png);
console.log(`marble: ${SIZE} x ${SIZE}, ${(png.length / 1024).toFixed(0)} KB → ${path.relative(process.cwd(), OUT)}`);
