/**
 * Sharpening (§8.3 step 1, "增强并锐化"): unsharp mask on luma only, so there are no colour
 * fringes; soft coring (threshold) so flat paper / sensor noise is not amplified; and a local
 * min/max clamp so edges get steeper without bright or dark halos (overshoot ≤ `overshoot`).
 */
import type { RgbaImage } from "./types.ts";
import { native } from "./internal/native.ts";
import { luma8, minMax8, smooth8 } from "./internal/paper.ts";
import { assertImage, clamp } from "./internal/util.ts";

export interface SharpenOptions {
  /** Strength (0 = none, 1 = detail added once). Default 0.8. */
  amount?: number;
  /** Gaussian σ of the blur in pixels (≈ edge width to sharpen). Default 1.2. */
  radius?: number;
  /** Luma differences below this (0..255) are treated as noise and left alone. Default 3. */
  threshold?: number;
  /**
   * Max overshoot beyond the local min/max of the original (levels). 0 = strictly halo-free,
   * larger values allow a little "acutance" ring. Default 2.
   */
  overshoot?: number;
}

/**
 * Unsharp mask on a luma plane with soft coring and a halo clamp. Returns the sharpened plane.
 * `window` is the clamp radius (min/max over (2·window+1)²); default ⌈radius⌉.
 * @internal used by the filters and `adjustImage`.
 */
export function unsharpLuma(
  Y: Uint8Array,
  w: number,
  h: number,
  opts: { amount: number; radius: number; threshold: number; overshoot: number; window?: number },
): Uint8Array {
  const n = w * h;
  const amount = opts.amount;
  if (amount <= 0 || opts.radius <= 0.05) return Y.slice();
  const B = smooth8(Y, w, h, opts.radius);
  const t = Math.max(0, opts.threshold);
  const os = Math.round(Math.max(0, opts.overshoot));
  const win = Math.max(1, opts.window ?? Math.ceil(opts.radius));
  // coring LUT over d ∈ [-255, 255]: round(d · smoothstep(t, 2t, |d|) · amount)
  const core = new Int32Array(511);
  for (let d = -255; d <= 255; d++) {
    const a = Math.abs(d);
    let g = 1;
    if (t > 0) {
      const s = clamp((a - t) / t, 0, 1);
      g = s * s * (3 - 2 * s);
    }
    core[d + 255] = Math.round(d * g * amount);
  }
  const { lo, hi } = minMax8(Y, w, h, Math.min(win, 4));
  // Uint8ClampedArray clamps to 0..255 on store; the halo clamp is branch-free.
  const out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) {
    const yv = Y[i];
    const v = yv + core[yv - B[i] + 255];
    const l = lo[i] - os;
    const u = hi[i] + os;
    let d = v - l;
    const c = l + (d & ~(d >> 31)); // max(v, l)
    d = c - u;
    out[i] = u + (d & (d >> 31)); // min(c, u)
  }
  return new Uint8Array(out.buffer);
}

/** Add the luma change (Y' − Y) to R, G and B: chroma (Cb, Cr) is unchanged. In place on `out`. */
export function applyLumaDelta(src: Uint8ClampedArray, Y: Uint8Array, Y2: Uint8Array, out: Uint8ClampedArray): void {
  const n = Y.length;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const dv = Y2[i] - Y[i];
    out[p] = src[p] + dv;
    out[p + 1] = src[p + 1] + dv;
    out[p + 2] = src[p + 2] + dv;
    out[p + 3] = src[p + 3];
  }
}

/**
 * Unsharp mask on luma only (no colour fringes). Detail below `threshold` is cored away (noise),
 * and the result is clamped to the local min/max of the original ± `overshoot`, so text edges get
 * steeper without white/black halos.
 */
export function sharpen(img: RgbaImage, opts: SharpenOptions = {}): RgbaImage {
  assertImage(img, "sharpen");
  const w = img.width;
  const h = img.height;
  const o = { amount: clamp(opts.amount ?? 0.8, 0, 5), radius: clamp(opts.radius ?? 1.2, 0, 20), threshold: opts.threshold ?? 3, overshoot: opts.overshoot ?? 2 };
  const done = native()?.sharpen(img, o);
  if (done) return done;
  const Y = luma8(img.data, w * h);
  const Y2 = unsharpLuma(Y, w, h, o);
  const out = new Uint8ClampedArray(img.data.length);
  applyLumaDelta(img.data, Y, Y2, out);
  return { width: w, height: h, data: out };
}
