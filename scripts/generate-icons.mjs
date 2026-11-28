// 生成 PWA PNG 图标（192/512），无需第三方依赖：手写最小 PNG 编码器。
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");

function crc32(buf) {
  let c;
  const table = crc32.table ?? (crc32.table = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })());
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, draw) {
  const bytesPerRow = size * 3 + 1;
  const raw = Buffer.alloc(bytesPerRow * size);
  for (let y = 0; y < size; y++) {
    raw[y * bytesPerRow] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b] = draw(x / size, y / size, x, y);
      const o = y * bytesPerRow + 1 + x * 3;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// 画一个简化版 logo：深底圆角方块 + 米色对勾 + 琥珀点缀。
function drawLogo(u, v) {
  const corner = 0.21;
  const inRounded = (() => {
    const eps = 1e-9;
    const x = u * (1 - 2 * corner) + corner - 0.5;
    const y = v * (1 - 2 * corner) + corner - 0.5;
    const qx = Math.max(Math.abs(x) - (0.5 - corner), 0);
    const qy = Math.max(Math.abs(y) - (0.5 - corner), 0);
    return Math.hypot(qx, qy) <= corner + eps;
  })();
  if (!inRounded) return [0, 0, 0, 0];

  const check = (x, y) => {
    // 对勾线段 1: (0.35,0.53)->(0.47,0.65)，线宽 0.055
    const seg = (x1, y1, x2, y2, w) => {
      const dx = x2 - x1, dy = y2 - y1;
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
      const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      return d <= w;
    };
    return seg(0.35, 0.53, 0.47, 0.65, 0.038) || seg(0.47, 0.65, 0.66, 0.42, 0.038);
  };
  if (check(u, v)) return [233, 196, 106];

  if (Math.hypot(u - 0.315, v - 0.31) <= 0.026) return [233, 196, 106];
  // 顶部横条
  if (u > 0.24 && u < 0.76 && Math.abs(v - 0.365) <= 0.018) return [245, 243, 238];
  // 面板边框（矩形描边）
  const border = (Math.abs(u - 0.5) > 0.245 || Math.abs(v - 0.545) > 0.2) &&
    Math.abs(u - 0.5) < 0.29 && Math.abs(v - 0.545) < 0.245;
  if (border) return [245, 243, 238];
  if (u > 0.245 && u < 0.755 && v > 0.3 && v < 0.79) return [32, 36, 31];
  return [32, 36, 31];
}

function writePngWithAlpha(size, name) {
  // 简化：不透明图标，直接输出 truecolor。
  writeFileSync(join(outDir, name), png(size, (u, v) => {
    const [r, g, b, a] = drawLogo(u, v);
    if (a === 0) return [242, 243, 238]; // 圆角外：不透明但同底色（PWA 方形展示可接受）
    return [r, g, b];
  }));
}

mkdirSync(outDir, { recursive: true });
writePngWithAlpha(192, "icon-192.png");
writePngWithAlpha(512, "icon-512.png");
console.log("icons generated:", outDir);
