/**
 * Manual adjustments (the editor's sliders): brightness, contrast, saturation, sharpness.
 *
 * Built for interactive previews — run it on a ≈ 1024 px proxy while the slider moves and on the
 * full page once on release. Brightness and contrast are one 256-entry tone curve (applied to R, G
 * and B), saturation scales chroma around luma, sharpness is the halo-free luma unsharp mask of
 * `sharpen`. Pure function: the input is never modified.
 */
import type { RgbaImage } from "./types.ts";
import { native } from "./internal/native.ts";
import { LITTLE_ENDIAN, luma8 } from "./internal/paper.ts";
import { assertImage, clamp } from "./internal/util.ts";
import { applyLumaDelta, unsharpLuma } from "./sharpen.ts";

export interface AdjustOptions {
  /** −1 … 1 (0 = unchanged). A gamma curve: black and white points stay put, mid-tones move. */
  brightness?: number;
  /** −1 … 1 (0 = unchanged). S-curve around mid-grey (1 ≈ 3× the slope); negative flattens. */
  contrast?: number;
  /** −1 … 1 (0 = unchanged, −1 = greyscale, 1 = double chroma). */
  saturation?: number;
  /** 0 … 1 (0 = none). Unsharp mask on luma, no halos, noise below 2 levels untouched. */
  sharpness?: number;
}

/** The brightness/contrast tone curve as a 256-entry table (exposed for UI histograms/previews). */
export function adjustmentCurve(brightness = 0, contrast = 0): Uint8Array {
  const b = clamp(brightness, -1, 1);
  const c = clamp(contrast, -1, 1);
  // brightness: gamma 2^(−b) → mid-grey 128 becomes ≈ 181 at b = 1 and ≈ 64 at b = −1
  const gamma = Math.pow(2, -b);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let t = Math.pow(v / 255, gamma);
    if (c > 0) {
      // blend towards a smooth S-curve (normalized logistic); mid slope ≈ 1.65 at c = 0.5, 3 at c = 1
      const k = 2 + 10 * c;
      const s0 = 1 / (1 + Math.exp(k * 0.5));
      const s1 = 1 / (1 + Math.exp(-k * 0.5));
      const s = (1 / (1 + Math.exp(-k * (t - 0.5))) - s0) / (s1 - s0);
      t = t + (s - t) * Math.min(1, c * 1.5);
    } else if (c < 0) {
      t = 0.5 + (t - 0.5) * (1 + 0.75 * c);
    }
    lut[v] = Math.round(clamp(t, 0, 1) * 255);
  }
  return lut;
}

/**
 * Brightness / contrast / saturation / sharpness in one pass (plus the sharpening pass when
 * `sharpness` > 0). Returns a new image of the same size; alpha is kept.
 */
export function adjustImage(img: RgbaImage, opts: AdjustOptions = {}): RgbaImage {
  assertImage(img, "adjustImage");
  const w = img.width;
  const h = img.height;
  const n = w * h;
  const b = clamp(opts.brightness ?? 0, -1, 1);
  const c = clamp(opts.contrast ?? 0, -1, 1);
  const s = clamp(opts.saturation ?? 0, -1, 1);
  const sh = clamp(opts.sharpness ?? 0, 0, 1);
  const done = native()?.adjusted(img, { brightness: b, contrast: c, saturation: s, sharpness: sh });
  if (done) return done;
  const src = img.data;
  const out = new Uint8ClampedArray(src.length);
  const toneIdentity = b === 0 && c === 0;
  const lut = adjustmentCurve(b, c);
  if (toneIdentity && s === 0) out.set(src);
  else {
    // saturation: X' = Y + (X − Y) · (1 + s), 8.8 fixed point; luma Rec. 601 (77/150/29)
    const k = Math.round((1 + s) * 256);
    if (LITTLE_ENDIAN && src.byteOffset % 4 === 0) {
      const s32 = new Uint32Array(src.buffer, src.byteOffset, n);
      const o32 = new Uint32Array(out.buffer);
      for (let i = 0; i < n; i++) {
        const v = s32[i];
        const r = lut[v & 255];
        const g = lut[(v >>> 8) & 255];
        const bb = lut[(v >>> 16) & 255];
        const y = (77 * r + 150 * g + 29 * bb + 128) >> 8;
        let R = y + (((r - y) * k + 128) >> 8);
        let G = y + (((g - y) * k + 128) >> 8);
        let B = y + (((bb - y) * k + 128) >> 8);
        R &= ~(R >> 31);
        G &= ~(G >> 31);
        B &= ~(B >> 31);
        let d = R - 255;
        R = 255 + (d & (d >> 31));
        d = G - 255;
        G = 255 + (d & (d >> 31));
        d = B - 255;
        B = 255 + (d & (d >> 31));
        o32[i] = (v & 0xff000000) | (B << 16) | (G << 8) | R;
      }
    } else {
      for (let p = 0; p < src.length; p += 4) {
        const r = lut[src[p]];
        const g = lut[src[p + 1]];
        const bb = lut[src[p + 2]];
        const y = (77 * r + 150 * g + 29 * bb + 128) >> 8;
        out[p] = y + (((r - y) * k + 128) >> 8);
        out[p + 1] = y + (((g - y) * k + 128) >> 8);
        out[p + 2] = y + (((bb - y) * k + 128) >> 8);
        out[p + 3] = src[p + 3];
      }
    }
  }
  if (sh > 0) {
    const Y = luma8(out, n);
    const sigma = clamp(0.55 + 0.25 * (Math.max(w, h) / 1000), 0.8, 1.6);
    const Y2 = unsharpLuma(Y, w, h, { amount: 1.6 * sh, radius: sigma, threshold: 2, overshoot: 2 + 4 * sh });
    applyLumaDelta(out, Y, Y2, out);
  }
  return { width: w, height: h, data: out };
}
