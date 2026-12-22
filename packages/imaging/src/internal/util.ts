import type { RgbaImage } from "../types.ts";

const PREFIX = "@freedomscan/imaging";

export function assertImage(img: RgbaImage, fn: string): void {
  if (
    !img ||
    !Number.isInteger(img.width) ||
    !Number.isInteger(img.height) ||
    img.width <= 0 ||
    img.height <= 0
  ) {
    throw new RangeError(`${PREFIX}: ${fn}: invalid image size ${img?.width}×${img?.height}`);
  }
  if (!img.data || img.data.length !== img.width * img.height * 4) {
    throw new RangeError(
      `${PREFIX}: ${fn}: data length ${img.data?.length} does not match ${img.width}×${img.height}×4`,
    );
  }
}

export function assertDims(width: number, height: number, fn: string): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`${PREFIX}: ${fn}: width/height must be positive integers (got ${width}×${height})`);
  }
}

export function fail(fn: string, message: string): never {
  throw new RangeError(`${PREFIX}: ${fn}: ${message}`);
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export const smoothstep = (e0: number, e1: number, v: number): number => {
  const t = clamp((v - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** New RGBA buffer of the given size (transparent black). */
export function newImage(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** Rec. 601 luma, integer approximation (77/150/29 ÷ 256). */
export function lumaPlane(img: RgbaImage): Uint8Array {
  const n = img.width * img.height;
  const d = img.data;
  const out = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    out[i] = (77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2] + 128) >> 8;
  }
  return out;
}

/** True when any pixel has alpha < 255. */
export function hasTransparency(img: RgbaImage): boolean {
  const d = img.data;
  for (let p = 3; p < d.length; p += 4) if (d[p] !== 255) return true;
  return false;
}

/** Median of a small numeric list (copies). */
export function median(values: ArrayLike<number>): number {
  const n = values.length;
  if (n === 0) return NaN;
  const a = Float64Array.from(values as ArrayLike<number>).sort();
  return n % 2 ? a[(n - 1) >> 1] : 0.5 * (a[n / 2 - 1] + a[n / 2]);
}

/** mm → pixels at `dpi`. */
export const mmToPx = (mm: number, dpi: number): number => (mm * dpi) / 25.4;
