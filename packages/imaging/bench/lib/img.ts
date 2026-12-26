/**
 * Bench-side image utilities (independent of the library under test, so the test data and the
 * metrics never reuse the code being measured).
 */
import { deflateRawSync, inflateRawSync } from "node:zlib";
import fs from "node:fs";

export interface Img {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Single-channel float plane. */
export interface Plane {
  width: number;
  height: number;
  data: Float32Array;
}

export function newImg(width: number, height: number, fill?: [number, number, number]): Img {
  const data = new Uint8ClampedArray(width * height * 4);
  const [r, g, b] = fill ?? [0, 0, 0];
  for (let p = 0; p < data.length; p += 4) {
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
    data[p + 3] = 255;
  }
  return { width, height, data };
}

export function cloneImg(img: Img): Img {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
}

export function lumaPlane(img: Img): Plane {
  const n = img.width * img.height;
  const out = new Float32Array(n);
  const d = img.data;
  for (let i = 0, p = 0; i < n; i++, p += 4) out[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  return { width: img.width, height: img.height, data: out };
}

export function channelPlane(img: Img, c: number): Plane {
  const n = img.width * img.height;
  const out = new Float32Array(n);
  const d = img.data;
  for (let i = 0, p = c; i < n; i++, p += 4) out[i] = d[p];
  return { width: img.width, height: img.height, data: out };
}

export function planeToImg(pl: Plane, scale = 1, offset = 0): Img {
  const n = pl.width * pl.height;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const v = pl.data[i] * scale + offset;
    out[p] = v;
    out[p + 1] = v;
    out[p + 2] = v;
    out[p + 3] = 255;
  }
  return { width: pl.width, height: pl.height, data: out };
}

/** Mask (0..1 or 0..255 floats) → white image with black where the mask is set. */
export function maskToImg(m: Plane, max = 1): Img {
  return planeToImg(m, -255 / max, 255);
}

/** 1D Gaussian kernel. */
function gaussKernel(sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) {
    const v = Math.exp((-i * i) / (2 * sigma * sigma));
    k[i + r] = v;
    s += v;
  }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return k;
}

/** Separable Gaussian blur of a plane (clamped borders). */
export function blurPlane(src: Plane, sigma: number): Plane {
  if (sigma <= 0.05) return { width: src.width, height: src.height, data: new Float32Array(src.data) };
  const { width: w, height: h } = src;
  const k = gaussKernel(sigma);
  const r = (k.length - 1) >> 1;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const s = src.data;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) {
        let xx = x + i;
        xx = xx < 0 ? 0 : xx >= w ? w - 1 : xx;
        acc += s[row + xx] * k[i + r];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) {
        let yy = y + i;
        yy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
        acc += tmp[yy * w + x] * k[i + r];
      }
      out[y * w + x] = acc;
    }
  }
  return { width: w, height: h, data: out };
}

/** Box blur (radius r) via running sums — O(1) per pixel. */
export function boxBlurPlane(src: Plane, r: number): Plane {
  const { width: w, height: h } = src;
  if (r < 1) return { width: w, height: h, data: new Float32Array(src.data) };
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const s = src.data;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let i = -r - 1; i < r; i++) acc += s[row + Math.min(w - 1, Math.max(0, i))];
    for (let x = 0; x < w; x++) {
      acc += s[row + Math.min(w - 1, x + r)] - s[row + Math.max(0, x - r - 1)];
      tmp[row + x] = acc / (2 * r + 1);
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let i = -r - 1; i < r; i++) acc += tmp[Math.min(h - 1, Math.max(0, i)) * w + x];
    for (let y = 0; y < h; y++) {
      acc += tmp[Math.min(h - 1, y + r) * w + x] - tmp[Math.max(0, y - r - 1) * w + x];
      out[y * w + x] = acc / (2 * r + 1);
    }
  }
  return { width: w, height: h, data: out };
}

/** Blur every RGB channel of an image. */
export function blurImg(img: Img, sigma: number): Img {
  if (sigma <= 0.05) return cloneImg(img);
  const out = cloneImg(img);
  for (let c = 0; c < 3; c++) {
    const b = blurPlane(channelPlane(img, c), sigma);
    for (let i = 0, p = c; i < b.data.length; i++, p += 4) out.data[p] = b.data[i];
  }
  return out;
}

/** Exact area-average downscale (or bilinear upscale) of a plane to w×h. */
export function resizePlane(src: Plane, w: number, h: number): Plane {
  const out = new Float32Array(w * h);
  const sx = src.width / w;
  const sy = src.height / h;
  if (sx < 1 || sy < 1) {
    // bilinear
    for (let y = 0; y < h; y++) {
      const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
      const y0 = Math.floor(fy);
      const y1 = Math.min(src.height - 1, y0 + 1);
      const ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
        const x0 = Math.floor(fx);
        const x1 = Math.min(src.width - 1, x0 + 1);
        const tx = fx - x0;
        const a = src.data[y0 * src.width + x0] * (1 - tx) + src.data[y0 * src.width + x1] * tx;
        const b = src.data[y1 * src.width + x0] * (1 - tx) + src.data[y1 * src.width + x1] * tx;
        out[y * w + x] = a * (1 - ty) + b * ty;
      }
    }
    return { width: w, height: h, data: out };
  }
  // separable area average: rows then columns
  const tmp = new Float32Array(w * src.height);
  for (let y = 0; y < src.height; y++) {
    const row = y * src.width;
    for (let x = 0; x < w; x++) {
      const a = x * sx;
      const b = a + sx;
      let i = Math.floor(a);
      let acc = 0;
      while (i < b && i < src.width) {
        const lo = Math.max(a, i);
        const hi = Math.min(b, i + 1);
        acc += src.data[row + i] * (hi - lo);
        i++;
      }
      tmp[y * w + x] = acc / sx;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const a = y * sy;
      const b = a + sy;
      let i = Math.floor(a);
      let acc = 0;
      while (i < b && i < src.height) {
        const lo = Math.max(a, i);
        const hi = Math.min(b, i + 1);
        acc += tmp[i * w + x] * (hi - lo);
        i++;
      }
      out[y * w + x] = acc / sy;
    }
  }
  return { width: w, height: h, data: out };
}

/** Area-average / bilinear resize of an RGBA image. */
export function resizeImg(img: Img, w: number, h: number): Img {
  const out = newImg(w, h);
  for (let c = 0; c < 4; c++) {
    const r = resizePlane(channelPlane(img, c), w, h);
    for (let i = 0, p = c; i < r.data.length; i++, p += 4) out.data[p] = r.data[i];
  }
  return out;
}

export function fitSize(w: number, h: number, maxSide: number): { width: number; height: number } {
  const m = Math.max(w, h);
  if (m <= maxSide) return { width: w, height: h };
  const s = maxSide / m;
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

export function resizeToMax(img: Img, maxSide: number): Img {
  const s = fitSize(img.width, img.height, maxSide);
  if (s.width === img.width && s.height === img.height) return img;
  return resizeImg(img, s.width, s.height);
}

/** Bilinear sample of a plane at continuous pixel coords (pixel centers at i+0.5). */
export function samplePlane(p: Plane, x: number, y: number): number {
  let fx = x - 0.5;
  let fy = y - 0.5;
  if (fx < 0) fx = 0;
  if (fy < 0) fy = 0;
  if (fx > p.width - 1) fx = p.width - 1;
  if (fy > p.height - 1) fy = p.height - 1;
  const x0 = fx | 0;
  const y0 = fy | 0;
  const x1 = x0 + 1 < p.width ? x0 + 1 : x0;
  const y1 = y0 + 1 < p.height ? y0 + 1 : y0;
  const tx = fx - x0;
  const ty = fy - y0;
  const d = p.data;
  const w = p.width;
  const a = d[y0 * w + x0] + (d[y0 * w + x1] - d[y0 * w + x0]) * tx;
  const b = d[y1 * w + x0] + (d[y1 * w + x1] - d[y1 * w + x0]) * tx;
  return a + (b - a) * ty;
}

// ---------------------------------------------------------------------------------------------
// Compact on-disk cache format: "BIMG" + u32 width + u32 height + u8 channels + deflate-raw data.
// ---------------------------------------------------------------------------------------------

export function saveRaw(path: string, width: number, height: number, channels: number, data: Uint8Array | Uint8ClampedArray): void {
  const head = Buffer.alloc(13);
  head.write("BIMG", 0, "latin1");
  head.writeUInt32LE(width, 4);
  head.writeUInt32LE(height, 8);
  head.writeUInt8(channels, 12);
  const body = deflateRawSync(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { level: 1 });
  fs.writeFileSync(path, Buffer.concat([head, body]));
}

export function loadRaw(path: string): { width: number; height: number; channels: number; data: Uint8Array } {
  const b = fs.readFileSync(path);
  if (b.toString("latin1", 0, 4) !== "BIMG") throw new Error(`bad cache file ${path}`);
  const width = b.readUInt32LE(4);
  const height = b.readUInt32LE(8);
  const channels = b.readUInt8(12);
  const raw = inflateRawSync(b.subarray(13));
  return { width, height, channels, data: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) };
}

export function saveImgRaw(path: string, img: Img): void {
  saveRaw(path, img.width, img.height, 4, img.data);
}

export function loadImgRaw(path: string): Img {
  const r = loadRaw(path);
  if (r.channels !== 4) throw new Error(`expected RGBA in ${path}`);
  return { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data.buffer, r.data.byteOffset, r.data.byteLength) };
}

/** Masks are stored as 8-bit coverage (0..255). */
export function saveMask(path: string, m: Plane): void {
  const n = m.width * m.height;
  const u = new Uint8Array(n);
  for (let i = 0; i < n; i++) u[i] = Math.max(0, Math.min(255, Math.round(m.data[i] * 255)));
  saveRaw(path, m.width, m.height, 1, u);
}

export function loadMask(path: string): Plane {
  const r = loadRaw(path);
  const out = new Float32Array(r.width * r.height);
  for (let i = 0; i < out.length; i++) out[i] = r.data[i] / 255;
  return { width: r.width, height: r.height, data: out };
}

/** Crop an RGBA image (integer rect, clipped). */
export function cropImg(img: Img, x0: number, y0: number, w: number, h: number): Img {
  x0 = Math.max(0, Math.round(x0));
  y0 = Math.max(0, Math.round(y0));
  w = Math.min(img.width - x0, Math.round(w));
  h = Math.min(img.height - y0, Math.round(h));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    out.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + w) * 4), y * w * 4);
  }
  return { width: w, height: h, data: out };
}

/** Draw an anti-aliased-ish thick line (for overlays). */
export function drawLine(img: Img, x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number], width = 2): void {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(len * 2));
  const r = width / 2;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;
    for (let yy = Math.floor(cy - r); yy <= Math.ceil(cy + r); yy++) {
      if (yy < 0 || yy >= img.height) continue;
      for (let xx = Math.floor(cx - r); xx <= Math.ceil(cx + r); xx++) {
        if (xx < 0 || xx >= img.width) continue;
        if ((xx + 0.5 - cx) ** 2 + (yy + 0.5 - cy) ** 2 > r * r) continue;
        const p = (yy * img.width + xx) * 4;
        img.data[p] = rgb[0];
        img.data[p + 1] = rgb[1];
        img.data[p + 2] = rgb[2];
      }
    }
  }
}

export function drawPoly(img: Img, pts: { x: number; y: number }[], rgb: [number, number, number], width = 2): void {
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    drawLine(img, a.x, a.y, b.x, b.y, rgb, width);
  }
}

/** Paste src into dst at (dx,dy) (no blending). */
export function paste(dst: Img, src: Img, dx: number, dy: number): void {
  for (let y = 0; y < src.height; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= dst.width) continue;
      const p = (ty * dst.width + tx) * 4;
      const q = (y * src.width + x) * 4;
      dst.data[p] = src.data[q];
      dst.data[p + 1] = src.data[q + 1];
      dst.data[p + 2] = src.data[q + 2];
      dst.data[p + 3] = 255;
    }
  }
}

/** Flatten alpha onto white (library outputs are opaque, but be safe). */
export function opaque(img: Img): Img {
  const out = cloneImg(img);
  const d = out.data;
  for (let p = 0; p < d.length; p += 4) {
    const a = d[p + 3] / 255;
    if (a < 1) {
      d[p] = d[p] * a + 255 * (1 - a);
      d[p + 1] = d[p + 1] * a + 255 * (1 - a);
      d[p + 2] = d[p + 2] * a + 255 * (1 - a);
      d[p + 3] = 255;
    }
  }
  return out;
}
