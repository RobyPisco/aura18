// Renders the AURA 18 icon (same shapes/colors as client/public/aura18-icon.svg) to
// installer/aura18.ico (PNG-in-ICO, 16..256 px). No dependencies: a tiny supersampled rasterizer.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const lerp = (a, b, t) => a + (b - a) * t;
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const gradient = (stops) => (x, y) => {
  const t = Math.max(0, Math.min(1, (x + y) / 1024)); // diagonal 0,0 -> 512,512
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0 || 1);
      return c0.map((v, j) => lerp(v, c1[j], k));
    }
  }
  return stops[stops.length - 1][1];
};
const bg = gradient([[0, hex('#090d16')], [1, hex('#111b2e')]]);
const accent = gradient([[0, hex('#22d3ee')], [0.5, hex('#3b82f6')], [1, hex('#6366f1')]]);
const solid = (h) => () => hex(h);

// Signed-distance helpers (in SVG units, 0..512)
const roundRect = (x, y, w, h, r) => (px, py) => {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const segment = (x1, y1, x2, y2, width) => (px, py) => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)) - width / 2;
};
const ring = (sd, width) => (px, py) => Math.abs(sd(px, py)) - width / 2;

// Layers in paint order: [sdf, paint, opacity]
const layers = [
  [roundRect(0, 0, 512, 512, 112), bg, 1],
  [ring(roundRect(24, 24, 464, 464, 92), 10), accent, 0.45],
  [segment(156, 120, 156, 392, 18), solid('#334155'), 1],
  [segment(156, 220, 156, 392, 18), accent, 1],
  [roundRect(122, 196, 68, 44, 12), solid('#e2e8f0'), 1],
  [segment(256, 120, 256, 392, 18), solid('#334155'), 1],
  [segment(256, 164, 256, 392, 18), accent, 1],
  [roundRect(222, 142, 68, 44, 12), solid('#22d3ee'), 1],
  [segment(356, 120, 356, 392, 18), solid('#334155'), 1],
  [segment(356, 268, 356, 392, 18), solid('#ef4444'), 1],
  [roundRect(322, 246, 68, 44, 12), solid('#ef4444'), 1],
];

function render(size) {
  const ss = 4; // 4x4 supersampling
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 512 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = (x + (sx + 0.5) / ss) * scale;
          const py = (y + (sy + 0.5) / ss) * scale;
          let cr = 0, cg = 0, cb = 0, ca = 0; // premultiplied "over" compositing
          for (const [sd, paint, op] of layers) {
            if (sd(px, py) > 0) continue;
            const [lr, lg, lb] = paint(px, py);
            cr = lr * op + cr * (1 - op);
            cg = lg * op + cg * (1 - op);
            cb = lb * op + cb * (1 - op);
            ca = op + ca * (1 - op);
          }
          r += cr; g += cg; b += cb; a += ca;
        }
      }
      const n = ss * ss;
      const alpha = a / n;
      const i = (y * size + x) * 4;
      rgba[i] = alpha ? Math.round(r / n / alpha) : 0;
      rgba[i + 1] = alpha ? Math.round(g / n / alpha) : 0;
      rgba[i + 2] = alpha ? Math.round(b / n / alpha) : 0;
      rgba[i + 3] = Math.round(alpha * 255);
    }
  }
  return rgba;
}

// Minimal PNG encoder
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = sizes.map((s) => png(s, render(s)));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
const dir = Buffer.alloc(16 * sizes.length);
let offset = 6 + dir.length;
sizes.forEach((s, i) => {
  const b = i * 16;
  dir[b] = s >= 256 ? 0 : s;
  dir[b + 1] = s >= 256 ? 0 : s;
  dir.writeUInt16LE(1, b + 4);
  dir.writeUInt16LE(32, b + 6);
  dir.writeUInt32LE(pngs[i].length, b + 8);
  dir.writeUInt32LE(offset, b + 12);
  offset += pngs[i].length;
});
const outDir = path.resolve(process.argv[2] ?? 'installer');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'aura18.ico'), Buffer.concat([header, dir, ...pngs]));
fs.writeFileSync(path.join(outDir, 'aura18-256.png'), pngs[pngs.length - 1]);
console.log(`aura18.ico: ${sizes.join(', ')} px (${offset} byte)`);
