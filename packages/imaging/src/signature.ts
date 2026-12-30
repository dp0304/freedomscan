/**
 * Signature photo → ink on a transparent background (§8.4 簽名, §8.19 簽名照片去背 web tool).
 * Paper normalization (handles shadows), Otsu threshold with a soft alpha ramp (anti-aliased
 * edges), speck removal, and one uniform ink color.
 */
import type { Rgb, RgbaImage } from "./types.ts";
import { estimatePaperBackground, forEachBackgroundRow } from "./internal/background.ts";
import { histogram256, maxFilter, otsuThreshold } from "./internal/channel.ts";
import { labelComponents } from "./internal/components.ts";
import { native } from "./internal/native.ts";
import { assertImage, median } from "./internal/util.ts";

export interface SignatureOptions {
  /** Paper-normalized luma threshold 0..255 (default: Otsu). */
  threshold?: number;
  /** Ink color of the output (default: the signature's own median ink color, deepened). */
  inkColor?: [number, number, number];
  /** Crop to the signature's bounding box plus `padding` px. Default false. */
  trim?: boolean;
  padding?: number;
}

function histMedian(hist: ArrayLike<number>, lo: number, hi: number): number {
  let total = 0;
  for (let i = lo; i <= hi; i++) total += hist[i];
  if (!total) return (lo + hi) / 2;
  let acc = 0;
  for (let i = lo; i <= hi; i++) {
    acc += hist[i];
    if (acc >= total / 2) return i;
  }
  return hi;
}

/** Photo of a signature on paper → ink on transparent background (PNG-ready RGBA). */
export function removeSignatureBackground(img: RgbaImage, opts: SignatureOptions = {}): RgbaImage {
  assertImage(img, "removeSignatureBackground");
  const done = native()?.signature(img, opts);
  if (done) return done;
  const W = img.width;
  const H = img.height;
  const n = W * H;
  const s = img.data;
  const bg = estimatePaperBackground(img);
  const L = new Uint8Array(n);
  forEachBackgroundRow(bg, (y, R, G, B) => {
    let i = y * W;
    let p = i * 4;
    for (let x = 0; x < W; x++, i++, p += 4) {
      const l = 0.299 * s[p] + 0.587 * s[p + 1] + 0.114 * s[p + 2];
      const lb = 0.299 * R[x] + 0.587 * G[x] + 0.114 * B[x];
      const v = (255 * l) / Math.max(1, lb);
      L[i] = v > 255 ? 255 : v;
    }
  });
  const hist = histogram256(L);
  const T = opts.threshold ?? otsuThreshold(hist);
  const inkLevel = histMedian(hist, 0, T);
  const paperLevel = histMedian(hist, Math.min(255, T + 1), 255);
  const lo = (inkLevel + T) / 2;
  const hi = Math.max(lo + 1, T + (paperLevel - T) * 0.6);
  const alpha = new Float32Array(n);
  const core = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const v = L[i];
    const a = v <= lo ? 1 : v >= hi ? 0 : (hi - v) / (hi - lo);
    alpha[i] = a;
    core[i] = a >= 0.5 ? 1 : 0;
  }
  // Remove specks: keep only components of a reasonable size, plus a 2 px halo around them.
  const comps = labelComponents(core, W, H, true);
  const minArea = Math.max(4, Math.round(1e-5 * n));
  const keepLabel = new Uint8Array(comps.count + 1);
  for (let l = 1; l <= comps.count; l++) keepLabel[l] = comps.area[l] >= minArea ? 1 : 0;
  const kept = new Uint8Array(n);
  for (let i = 0; i < n; i++) kept[i] = keepLabel[comps.labels[i]];
  const halo = maxFilter(kept, W, H, 2);
  // Ink color: median of confident ink pixels in the paper-normalized image.
  let color: Rgb | undefined = opts.inkColor;
  if (!color) {
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    const step = Math.max(1, Math.floor(n / 400000));
    forEachBackgroundRow(bg, (y, R, G, B) => {
      for (let x = 0; x < W; x += step) {
        const i = y * W + x;
        if (!kept[i] || alpha[i] < 0.9) continue;
        const p = i * 4;
        rs.push(Math.min(255, (s[p] * 255) / Math.max(1, R[x])));
        gs.push(Math.min(255, (s[p + 1] * 255) / Math.max(1, G[x])));
        bs.push(Math.min(255, (s[p + 2] * 255) / Math.max(1, B[x])));
      }
    });
    if (rs.length) {
      let c: Rgb = [median(rs), median(gs), median(bs)];
      const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
      if (l > 80) c = c.map((v) => (v * 80) / l) as Rgb; // deepen faded ink
      color = c;
    } else color = [20, 20, 25];
  }
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    out[p] = color[0];
    out[p + 1] = color[1];
    out[p + 2] = color[2];
    out[p + 3] = halo[i] ? alpha[i] * 255 : 0;
  }
  const result: RgbaImage = { width: W, height: H, data: out };
  return opts.trim ? trimTransparent(result, opts.padding ?? 8) : result;
}

/** Crop away fully transparent borders, keeping `padding` px. Returns the input if empty. */
export function trimTransparent(img: RgbaImage, padding = 0): RgbaImage {
  const { width: W, height: H, data } = img;
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (data[(y * W + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return img;
  x0 = Math.max(0, x0 - padding);
  y0 = Math.max(0, y0 - padding);
  x1 = Math.min(W - 1, x1 + padding);
  y1 = Math.min(H - 1, y1 + padding);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(data.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x1 + 1) * 4), y * w * 4);
  return { width: w, height: h, data: out };
}
