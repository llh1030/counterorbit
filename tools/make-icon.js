'use strict';
/* 程序化生成应用图标（纯 Node，无第三方依赖）。
 * 输出 build/icon.png（512×512）与 build/icon.ico（256/128/64/48/32/16）。
 * 用法：npm run icon */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'build');
const TAU = Math.PI * 2;

/* ---------- PNG 编码 ---------- */
const CRC_TABLE = (function () {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function encodePng(w, h, rgba) {
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(sizes, pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
  const entries = [];
  let offset = 6 + 16 * sizes.length;
  for (let i = 0; i < sizes.length; i++) {
    const e = Buffer.alloc(16);
    e[0] = sizes[i] >= 256 ? 0 : sizes[i];
    e[1] = sizes[i] >= 256 ? 0 : sizes[i];
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(pngs[i].length, 8); e.writeUInt32LE(offset, 12);
    offset += pngs[i].length;
    entries.push(e);
  }
  return Buffer.concat([header].concat(entries, pngs));
}

/* ---------- 画面：三条轨道 + 星球 + 飞船 + 星屑 ---------- */
const CX = 0.5, CY = 0.5;
const RINGS = [0.19, 0.29, 0.39], RW = 0.011, PR = 0.105;
const SHIP_A = -Math.PI * 0.28, SHIP_R = RINGS[1];
const SHARD_A = Math.PI * 1.12, SHARD_R = RINGS[2];

function smooth(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
function lerp(a, b, t) { return a + (b - a) * t; }
function over(dst, src) {
  const a = src[3] + dst[3] * (1 - src[3]);
  if (a <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * src[3] + dst[0] * dst[3] * (1 - src[3])) / a,
    (src[1] * src[3] + dst[1] * dst[3] * (1 - src[3])) / a,
    (src[2] * src[3] + dst[2] * dst[3] * (1 - src[3])) / a,
    a,
  ];
}

function sample(px, py) {
  let col = [0, 0, 0, 0];

  // 圆角矩形底
  const rr = 0.22, half = 0.5;
  const qx = Math.abs(px - CX) - (half - rr), qy = Math.abs(py - CY) - (half - rr);
  const sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
  if (sd < 0) {
    const glow = Math.pow(Math.max(0, 1 - Math.hypot(px - CX, py - CY) / 0.6), 2) * 0.4;
    col = [lerp(0.075, 0.027, py) + 0.08 * glow, lerp(0.114, 0.043, py) + 0.14 * glow, lerp(0.259, 0.102, py) + 0.32 * glow, 1];
  }

  const d = Math.hypot(px - CX, py - CY);
  const aa = 0.004;

  for (let i = 0; i < RINGS.length; i++) {
    const al = 1 - smooth(RW * 0.5 - aa, RW * 0.5 + aa, Math.abs(d - RINGS[i]));
    if (al > 0) col = over(col, [0.62, 0.74, 1.0, al * 0.55]);
  }

  // 飞船尾迹
  const ang = Math.atan2(py - CY, px - CX);
  let behind = SHIP_A - ang;
  behind = ((behind % TAU) + TAU) % TAU;
  if (behind < 1.0 && Math.abs(d - SHIP_R) < RW * 1.1) {
    col = over(col, [1.0, 0.78, 0.34, (1 - behind / 1.0) * 0.7]);
  }

  // 星球
  const pa = 1 - smooth(PR - aa, PR + aa, d);
  if (pa > 0) {
    const light = Math.max(0, 1 - Math.hypot(px - (CX - PR * 0.35), py - (CY - PR * 0.4)) / (PR * 1.6));
    col = over(col, [0.20 + 0.28 * light, 0.29 + 0.32 * light, 0.62 + 0.36 * light, pa]);
  }

  // 星屑（菱形 + 光晕）
  const sx = CX + Math.cos(SHARD_A) * SHARD_R, sy = CY + Math.sin(SHARD_A) * SHARD_R;
  const dsx = px - sx, dsy = py - sy;
  const sglow = Math.pow(Math.max(0, 1 - Math.hypot(dsx, dsy) / 0.12), 2) * 0.5;
  if (sglow > 0) col = over(col, [0.37, 0.95, 1.0, sglow]);
  const sa = 1 - smooth(0.036 - aa, 0.036 + aa, Math.abs(dsx) + Math.abs(dsy));
  if (sa > 0) col = over(col, [0.37, 0.95, 1.0, sa]);

  // 飞船（沿切线方向的三角形）
  const fx = CX + Math.cos(SHIP_A) * SHIP_R, fy = CY + Math.sin(SHIP_A) * SHIP_R;
  const tx = -Math.sin(SHIP_A), ty = Math.cos(SHIP_A);
  const nx = Math.cos(SHIP_A), ny = Math.sin(SHIP_A);
  const lx = px - fx, ly = py - fy;
  const along = lx * tx + ly * ty, side = lx * nx + ly * ny;
  const fglow = Math.pow(Math.max(0, 1 - Math.hypot(lx, ly) / 0.17), 2) * 0.55;
  if (fglow > 0) col = over(col, [1.0, 0.78, 0.34, fglow]);
  const tip = 0.06, back = -0.04, wing = 0.042;
  if (along <= tip && along >= back && Math.abs(side) <= wing * (tip - along) / (tip - back)) {
    col = over(col, [1.0, 0.82, 0.4, 1]);
  }

  return col;
}

function render(size) {
  const buf = Buffer.alloc(size * size * 4);
  const SS = 3, n = SS * SS;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < SS; j++) {
        for (let i = 0; i < SS; i++) {
          const c = sample((x + (i + 0.5) / SS) / size, (y + (j + 0.5) / SS) / size);
          r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
        }
      }
      const idx = (y * size + x) * 4;
      if (a > 0) {
        buf[idx] = Math.round(Math.min(1, r / a) * 255);
        buf[idx + 1] = Math.round(Math.min(1, g / a) * 255);
        buf[idx + 2] = Math.round(Math.min(1, b / a) * 255);
      }
      buf[idx + 3] = Math.round((a / n) * 255);
    }
  }
  return buf;
}

fs.mkdirSync(OUT, { recursive: true });
const sizes = [256, 128, 64, 48, 32, 16];
const pngs = sizes.map(function (s) { return encodePng(s, s, render(s)); });
fs.writeFileSync(path.join(OUT, 'icon.ico'), encodeIco(sizes, pngs));
fs.writeFileSync(path.join(OUT, 'icon.png'), encodePng(512, 512, render(512)));
console.log('已生成 build/icon.ico 与 build/icon.png');
