import type { Rect, RgbaImage } from "./types.ts";
import { native } from "./internal/native.ts";
import { resampleRect } from "./internal/resample.ts";
import { assertDims, assertImage, fail, lumaPlane } from "./internal/util.ts";

/** Fill a buffer with one RGBA value (uses a 32-bit view when aligned). */
export function fillRgba(data: Uint8ClampedArray, rgba: readonly [number, number, number, number]): void {
  const [r, g, b, a] = rgba;
  if (data.byteOffset % 4 === 0) {
    const packed = new Uint32Array(new Uint8ClampedArray([r, g, b, a]).buffer)[0];
    new Uint32Array(data.buffer, data.byteOffset, data.length >> 2).fill(packed);
    return;
  }
  for (let p = 0; p < data.length; p += 4) {
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
    data[p + 3] = a;
  }
}

/** New image; default fill is transparent black (like `new ImageData(w, h)`). */
export function createImage(width: number, height: number, fill?: [number, number, number, number]): RgbaImage {
  assertDims(width, height, "createImage");
  const data = new Uint8ClampedArray(width * height * 4);
  if (fill && (fill[0] || fill[1] || fill[2] || fill[3])) fillRgba(data, fill);
  return { width, height, data };
}

export function cloneImage(img: RgbaImage): RgbaImage {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
}

/**
 * High-quality resize: exact area averaging when shrinking (no aliasing), bilinear when
 * enlarging; transparent images are resampled premultiplied.
 */
export function resize(img: RgbaImage, width: number, height: number): RgbaImage {
  assertImage(img, "resize");
  assertDims(width, height, "resize");
  if (width === img.width && height === img.height) return cloneImage(img);
  const whole = { x: 0, y: 0, width: img.width, height: img.height };
  return native()?.resampled(img, whole, width, height) ?? resampleRect(img, 0, 0, img.width, img.height, width, height);
}

/** Resize so the longest side is at most `maxSide` (never enlarges). */
export function resizeToFit(img: RgbaImage, maxSide: number): RgbaImage {
  assertImage(img, "resizeToFit");
  const m = Math.max(img.width, img.height);
  if (m <= maxSide) return cloneImage(img);
  const s = maxSide / m;
  return resize(img, Math.max(1, Math.round(img.width * s)), Math.max(1, Math.round(img.height * s)));
}

/** Integer crop; the rectangle is rounded and clipped to the image. */
export function crop(img: RgbaImage, rect: Rect): RgbaImage {
  assertImage(img, "crop");
  const x0 = Math.max(0, Math.round(rect.x));
  const y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(img.width, Math.round(rect.x + rect.width));
  const y1 = Math.min(img.height, Math.round(rect.y + rect.height));
  if (x1 <= x0 || y1 <= y0) fail("crop", "rectangle does not intersect the image");
  const w = x1 - x0;
  const h = y1 - y0;
  const out = new Uint8ClampedArray(w * h * 4);
  const src = img.data;
  for (let y = 0; y < h; y++) {
    const s = ((y0 + y) * img.width + x0) * 4;
    out.set(src.subarray(s, s + w * 4), y * w * 4);
  }
  return { width: w, height: h, data: out };
}

function u32(data: Uint8ClampedArray): Uint32Array {
  const d = data.byteOffset % 4 === 0 ? data : new Uint8ClampedArray(data);
  return new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
}

/** Rotate clockwise by 90, 180 or 270 degrees (lossless). */
export function rotate(img: RgbaImage, degrees: 90 | 180 | 270): RgbaImage {
  assertImage(img, "rotate");
  if (degrees !== 90 && degrees !== 180 && degrees !== 270) fail("rotate", `degrees must be 90, 180 or 270 (got ${degrees as number})`);
  const turned = native()?.rotated(img, degrees);
  if (turned) return turned;
  const { width: w, height: h } = img;
  const src = u32(img.data);
  const outData = new Uint8ClampedArray(w * h * 4);
  const dst = new Uint32Array(outData.buffer);
  if (degrees === 180) {
    for (let i = 0, n = w * h; i < n; i++) dst[n - 1 - i] = src[i];
    return { width: w, height: h, data: outData };
  }
  if (degrees === 90) {
    // (x, y) → (h − 1 − y, x) in a h-wide image
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const col = h - 1 - y;
      for (let x = 0; x < w; x++) dst[x * h + col] = src[row + x];
    }
  } else {
    // (x, y) → (y, w − 1 − x)
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) dst[(w - 1 - x) * h + y] = src[row + x];
    }
  }
  return { width: h, height: w, data: outData };
}

/** Luma (Rec. 601) per pixel. */
export function toLuma(img: RgbaImage): Uint8Array {
  assertImage(img, "toLuma");
  return lumaPlane(img);
}

/** Gray plane (0..255) → opaque RGBA image. */
export function grayToImage(gray: ArrayLike<number>, width: number, height: number): RgbaImage {
  assertDims(width, height, "grayToImage");
  if (gray.length !== width * height) fail("grayToImage", "plane length does not match size");
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const v = gray[i];
    data[p] = v;
    data[p + 1] = v;
    data[p + 2] = v;
    data[p + 3] = 255;
  }
  return { width, height, data };
}

/** Alpha-composite `src` over `dst` at integer offset (in place). */
export function drawImage(dst: RgbaImage, src: RgbaImage, dx: number, dy: number): void {
  const x0 = Math.max(0, dx);
  const y0 = Math.max(0, dy);
  const x1 = Math.min(dst.width, dx + src.width);
  const y1 = Math.min(dst.height, dy + src.height);
  const dd = dst.data;
  const sd = src.data;
  for (let y = y0; y < y1; y++) {
    let p = (y * dst.width + x0) * 4;
    let q = ((y - dy) * src.width + (x0 - dx)) * 4;
    for (let x = x0; x < x1; x++, p += 4, q += 4) {
      const a = sd[q + 3];
      if (a === 255) {
        dd[p] = sd[q];
        dd[p + 1] = sd[q + 1];
        dd[p + 2] = sd[q + 2];
        dd[p + 3] = 255;
      } else if (a > 0) {
        const fa = a / 255;
        const da = dd[p + 3] / 255;
        const oa = fa + da * (1 - fa);
        for (let c = 0; c < 3; c++) dd[p + c] = (sd[q + c] * fa + dd[p + c] * da * (1 - fa)) / oa;
        dd[p + 3] = oa * 255;
      }
    }
  }
}

/** Fill an axis-aligned rectangle (clipped) with an opaque color, in place. */
export function fillRect(img: RgbaImage, x: number, y: number, w: number, h: number, rgb: readonly number[]): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(img.width, Math.round(x + w));
  const y1 = Math.min(img.height, Math.round(y + h));
  const d = img.data;
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0, p = (yy * img.width + x0) * 4; xx < x1; xx++, p += 4) {
      d[p] = rgb[0];
      d[p + 1] = rgb[1];
      d[p + 2] = rgb[2];
      d[p + 3] = 255;
    }
  }
}
