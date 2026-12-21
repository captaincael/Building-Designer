// Draws icon.png (256x256) and icon.ico (PNG inside): a stack of floors under a roof. node test/make_icon.js
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const N = 256, px = Buffer.alloc(N * N * 4);
const put = (x, y, [r, g, b], a = 255) => {
  if (x < 0 || y < 0 || x >= N || y >= N) return;
  const i = (y * N + x) * 4, A = a / 255, B = px[i + 3] / 255, o = A + B * (1 - A);
  for (const [k, c] of [[0, r], [1, g], [2, b]]) px[i + k] = o ? (c * A + px[i + k] * B * (1 - A)) / o : 0;
  px[i + 3] = o * 255;
};
const rrect = (x0, y0, w, h, rad, col, a) => {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const dx = Math.max(x0 + rad - x, 0, x - (x0 + w - 1 - rad)), dy = Math.max(y0 + rad - y, 0, y - (y0 + h - 1 - rad));
    const d = Math.hypot(dx, dy); if (d <= rad) put(x, y, col, a * Math.min(1, rad - d + 0.5));
  }
};
const line = (x1, y1, x2, y2, w, col) => {
  const len = Math.hypot(x2 - x1, y2 - y1);
  for (let s = 0; s <= len; s += 0.5) { const x = x1 + (x2 - x1) * s / len, y = y1 + (y2 - y1) * s / len; for (let a = -w; a <= w; a++) for (let b = -w; b <= w; b++) if (a * a + b * b <= w * w) put(Math.round(x + a), Math.round(y + b), col, 200); }
};
rrect(8, 8, 240, 240, 44, [27, 27, 27], 255);
const wall = [201, 206, 214], blue = [61, 134, 240], gold = [217, 146, 15];
// Three floors stacked, a roof over them, the ground floor lit.
line(44, 104, 128, 48, 7, gold); line(128, 48, 212, 104, 7, gold);
for (const [y, c] of [[112, wall], [152, wall], [192, blue]]) { rrect(56, y, 144, 30, 4, c, 255); rrect(62, y + 6, 132, 18, 2, [30, 30, 30], 255); for (const x of [98, 150]) rrect(x, y + 3, 6, 24, 0, c, 255); }
const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
const raw = Buffer.alloc(N * (N * 4 + 1)); for (let y = 0; y < N; y++) px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
const root = path.join(__dirname, "..");
for (const f of ["icon.png", "app/icon.png"]) fs.writeFileSync(path.join(root, f), png);
const head = Buffer.alloc(22); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head.writeUInt8(0, 6); head.writeUInt8(0, 7); head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
fs.writeFileSync(path.join(root, "icon.ico"), Buffer.concat([head, png]));
console.log("icon.png, icon.ico written");
