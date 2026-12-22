/** RGBA raster helpers (pure JS, browser + Node + RN). */
import type { RasterImage } from "../types.ts";

export function createRaster(width: number, height: number, fill: [number, number, number, number] = [255, 255, 255, 255]): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4);
  const [r, g, b, a] = fill;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { width, height, data };
}

/** Area-averaging resample (good for large reductions; bilinear-ish for enlargements). */
export function resize(src: RasterImage, width: number, height: number): RasterImage {
  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));
  if (width === src.width && height === src.height) return { width, height, data: new Uint8ClampedArray(src.data) };
  // Horizontal pass → float buffer, then vertical pass.
  const sw = src.width, sh = src.height;
  const tmp = new Float32Array(width * sh * 4);
  const sx = sw / width;
  for (let x = 0; x < width; x++) {
    const start = x * sx;
    const end = start + sx;
    const i0 = Math.floor(start);
    const i1 = Math.min(sw, Math.ceil(end));
    for (let y = 0; y < sh; y++) {
      let r = 0, g = 0, b = 0, a = 0, wsum = 0;
      const row = y * sw * 4;
      for (let i = i0; i < i1; i++) {
        const w = sx >= 1 ? Math.min(end, i + 1) - Math.max(start, i) : 1;
        if (w <= 0) continue;
        const p = row + i * 4;
        r += src.data[p]! * w;
        g += src.data[p + 1]! * w;
        b += src.data[p + 2]! * w;
        a += src.data[p + 3]! * w;
        wsum += w;
      }
      const o = (y * width + x) * 4;
      tmp[o] = r / wsum;
      tmp[o + 1] = g / wsum;
      tmp[o + 2] = b / wsum;
      tmp[o + 3] = a / wsum;
    }
  }
  const out = new Uint8ClampedArray(width * height * 4);
  const sy = sh / height;
  for (let y = 0; y < height; y++) {
    const start = y * sy;
    const end = start + sy;
    const j0 = Math.floor(start);
    const j1 = Math.min(sh, Math.ceil(end));
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 0, wsum = 0;
      for (let j = j0; j < j1; j++) {
        const w = sy >= 1 ? Math.min(end, j + 1) - Math.max(start, j) : 1;
        if (w <= 0) continue;
        const p = (j * width + x) * 4;
        r += tmp[p]! * w;
        g += tmp[p + 1]! * w;
        b += tmp[p + 2]! * w;
        a += tmp[p + 3]! * w;
        wsum += w;
      }
      const o = (y * width + x) * 4;
      out[o] = r / wsum;
      out[o + 1] = g / wsum;
      out[o + 2] = b / wsum;
      out[o + 3] = a / wsum;
    }
  }
  return { width, height, data: out };
}

/** Fill an axis-aligned pixel rectangle (clamped, half-open, rounded outward). */
export function fillRect(img: RasterImage, x0: number, y0: number, x1: number, y1: number, rgba: [number, number, number, number] = [0, 0, 0, 255]): void {
  const ix0 = Math.max(0, Math.floor(Math.min(x0, x1)));
  const iy0 = Math.max(0, Math.floor(Math.min(y0, y1)));
  const ix1 = Math.min(img.width, Math.ceil(Math.max(x0, x1)));
  const iy1 = Math.min(img.height, Math.ceil(Math.max(y0, y1)));
  for (let y = iy0; y < iy1; y++) {
    for (let x = ix0; x < ix1; x++) {
      const o = (y * img.width + x) * 4;
      img.data[o] = rgba[0];
      img.data[o + 1] = rgba[1];
      img.data[o + 2] = rgba[2];
      img.data[o + 3] = rgba[3];
    }
  }
}

export function hasAlpha(img: RasterImage): boolean {
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i]! < 255) return true;
  return false;
}

/** Composite on white (JPEG has no alpha; canvas would otherwise use black). */
export function flattenOnWhite(img: RasterImage): RasterImage {
  if (!hasAlpha(img)) return img;
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3]! / 255;
    out[i] = img.data[i]! * a + 255 * (1 - a);
    out[i + 1] = img.data[i + 1]! * a + 255 * (1 - a);
    out[i + 2] = img.data[i + 2]! * a + 255 * (1 - a);
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

/** True when every pixel has r≈g≈b (within `tolerance`). Samples large images. */
export function isGrayscale(img: RasterImage, tolerance = 6): boolean {
  const step = Math.max(1, Math.floor(img.data.length / 4 / 250_000)) * 4;
  for (let i = 0; i < img.data.length; i += step) {
    const r = img.data[i]!, g = img.data[i + 1]!, b = img.data[i + 2]!;
    if (Math.abs(r - g) > tolerance || Math.abs(g - b) > tolerance || Math.abs(r - b) > tolerance) return false;
  }
  return true;
}

export function toGray(img: RasterImage): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(img.width * img.height);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = (img.data[i]! * 299 + img.data[i + 1]! * 587 + img.data[i + 2]! * 114) / 1000;
  }
  return out;
}

export function toRgb(img: RasterImage): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(img.width * img.height * 3);
  for (let i = 0, j = 0; j < out.length; i += 4, j += 3) {
    out[j] = img.data[i]!;
    out[j + 1] = img.data[i + 1]!;
    out[j + 2] = img.data[i + 2]!;
  }
  return out;
}

/** Pack to 1 bit per pixel, MSB first, rows byte-aligned; 1 = white (DeviceGray, Decode [0 1]). */
export function toBilevel(img: RasterImage, threshold = 128): Uint8Array<ArrayBuffer> {
  const rowBytes = Math.ceil(img.width / 8);
  const out = new Uint8Array(rowBytes * img.height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const lum = (img.data[i]! * 299 + img.data[i + 1]! * 587 + img.data[i + 2]! * 114) / 1000;
      if (lum >= threshold) out[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}
