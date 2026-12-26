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
  if (d.byteOffset % 4 === 0) {
    // whole pixels AND-ed together, checked every 4096: about 4× faster than testing each alpha
    const u = new Int32Array(d.buffer, d.byteOffset, d.length >> 2);
    const mask = new Int32Array(new Uint8Array([0, 0, 0, 255]).buffer)[0];
    const n = u.length;
    for (let i = 0; i < n; ) {
      let a = -1;
      for (const e = i + 4096 < n ? i + 4096 : n; i < e; i++) a &= u[i];
      if ((a & mask) !== mask) return true;
    }
    return false;
  }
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

/**
 * Smaller / larger of two integers without a branch. `Math.min` compiles to a branch in the
 * JavaScript engines, and on noisy pixels every second one is mispredicted (3–4 × slower loops).
 * Differences must fit in 31 bits.
 */
export const imin = (a: number, b: number): number => {
  const d = a - b;
  return b + (d & (d >> 31));
};
export const imax = (a: number, b: number): number => {
  const d = a - b;
  return a - (d & (d >> 31));
};
/** Absolute value of an integer without a branch. */
export const iabs = (a: number): number => (a ^ (a >> 31)) - (a >> 31);

/** Luma of a packed colour (0xAABBGGRR). */
export const lumaOf = (c: number): number => 0.299 * (c & 255) + 0.587 * ((c >>> 8) & 255) + 0.114 * ((c >>> 16) & 255);
/** |R − Y| + |B − Y| of a packed colour. */
export const chromaOf = (c: number): number => Math.abs((c & 255) - lumaOf(c)) + Math.abs(((c >>> 16) & 255) - lumaOf(c));
