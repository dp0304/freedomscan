/**
 * Lateral chromatic aberration: the lens images R and B at slightly different magnifications
 * than G, so black print gets red / blue fringes — enough for a colour classifier to call black
 * text "blue pen". After a perspective warp the radial pattern becomes roughly affine, so the
 * R→G and B→G misregistration is modelled as an affine displacement field and estimated with
 * Gauss–Newton (Lucas–Kanade) on strong G edges, Tukey-weighted so coloured ink (where the
 * channels legitimately differ) doesn't bias it.
 */
import type { RgbaImage } from "../types.ts";
import { type PaperBackground, sampleBackground } from "./background.ts";
import { median } from "./util.ts";

export interface ChannelShift {
  /**
   * Displacement (px) of channel R / B relative to G at pixel (x, y):
   * u = c[0] + c[1]·X + c[2]·Y, v = c[3] + c[4]·X + c[5]·Y, X = (x − W/2) / S, Y = (y − H/2) / S,
   * S = max(W, H) / 2. The aligned channel is sampled at (x + u, y + v).
   */
  r: Float64Array;
  b: Float64Array;
  /** Largest |displacement| over the image (px, both channels). */
  maxShift: number;
}

const ZERO: ChannelShift = { r: new Float64Array(6), b: new Float64Array(6), maxShift: 0 };

function bilinear(d: Uint8ClampedArray, W: number, H: number, x: number, y: number, c: number): number {
  if (x < 0) x = 0;
  else if (x > W - 1.001) x = W - 1.001;
  if (y < 0) y = 0;
  else if (y > H - 1.001) y = H - 1.001;
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const p = (y0 * W + x0) * 4 + c;
  const q = p + W * 4;
  const top = d[p] + (d[p + 4] - d[p]) * fx;
  const bot = d[q] + (d[q + 4] - d[q]) * fx;
  return top + (bot - top) * fy;
}

/** 6×6 symmetric positive (semi)definite solve via Cholesky; null when ill-conditioned. */
function solveSym6(A: Float64Array, b: Float64Array): Float64Array | null {
  const n = 6;
  const L = new Float64Array(36);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (s <= 1e-9 * Math.max(1, A[i * n + i])) return null;
        L[i * n + i] = Math.sqrt(s);
      } else L[i * n + j] = s / L[j * n + j];
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
    y[i] = s / L[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k];
    x[i] = s / L[i * n + i];
  }
  return x;
}

/**
 * Estimate the R→G and B→G misregistration. Returns zero shifts when there are too few edges or
 * the fit is unstable. Cost: ~O(samples · iterations), samples ≤ 60k.
 */
export function estimateChannelShift(img: RgbaImage, bg: PaperBackground): ChannelShift {
  const W = img.width;
  const H = img.height;
  const d = img.data;
  if (W < 32 || H < 32) return ZERO;
  const S = Math.max(W, H) / 2;
  // Strong G edges on a sparse grid.
  const step = Math.max(1, Math.floor(Math.sqrt((W * H) / 400000)));
  const xs: number[] = [];
  const ys: number[] = [];
  const gxs: number[] = [];
  const gys: number[] = [];
  const g0: number[] = [];
  const kr: number[] = [];
  const kb: number[] = [];
  const tmp = new Float32Array(3);
  for (let y = 2; y < H - 2; y += step) {
    for (let x = 2; x < W - 2; x += step) {
      const p = (y * W + x) * 4 + 1;
      const gx = (d[p + 4] - d[p - 4]) / 2;
      const gy = (d[p + W * 4] - d[p - W * 4]) / 2;
      if (gx * gx + gy * gy < 24 * 24) continue;
      xs.push(x);
      ys.push(y);
      gxs.push(gx);
      gys.push(gy);
      g0.push(d[p]);
      sampleBackground(bg, x, y, tmp);
      kr.push(tmp[0] / Math.max(1, tmp[1]));
      kb.push(tmp[2] / Math.max(1, tmp[1]));
    }
  }
  let m = xs.length;
  if (m < 400) return ZERO;
  // Keep at most 60k samples (uniform thinning).
  const keep = Math.max(1, Math.ceil(m / 60000));
  const idx: number[] = [];
  for (let k = 0; k < m; k += keep) idx.push(k);
  m = idx.length;
  const fit = (c: number, gain: number[]): Float64Array | null => {
    const par = new Float64Array(6);
    const e = new Float64Array(m);
    const wts = new Float64Array(m).fill(1);
    for (let iter = 0; iter < 6; iter++) {
      for (let t = 0; t < m; t++) {
        const k = idx[t];
        const X = (xs[k] - W / 2) / S;
        const Y = (ys[k] - H / 2) / S;
        const u = par[0] + par[1] * X + par[2] * Y;
        const v = par[3] + par[4] * X + par[5] * Y;
        e[t] = bilinear(d, W, H, xs[k] + u, ys[k] + v, c) / gain[k] - g0[k];
      }
      const sigma = Math.max(2, 1.4826 * median(Array.from(e, Math.abs)));
      const cut = 4.685 * sigma;
      const A = new Float64Array(36);
      const b = new Float64Array(6);
      const J = new Float64Array(6);
      let wsum = 0;
      for (let t = 0; t < m; t++) {
        const r = e[t] / cut;
        const w = r >= 1 || r <= -1 ? 0 : (1 - r * r) ** 2;
        wts[t] = w;
        if (!w) continue;
        wsum += w;
        const k = idx[t];
        const X = (xs[k] - W / 2) / S;
        const Y = (ys[k] - H / 2) / S;
        J[0] = gxs[k];
        J[1] = gxs[k] * X;
        J[2] = gxs[k] * Y;
        J[3] = gys[k];
        J[4] = gys[k] * X;
        J[5] = gys[k] * Y;
        for (let i = 0; i < 6; i++) {
          b[i] -= w * J[i] * e[t];
          for (let j = 0; j <= i; j++) A[i * 6 + j] += w * J[i] * J[j];
        }
      }
      if (wsum < 200) return null;
      for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) A[i * 6 + j] = A[j * 6 + i];
      const delta = solveSym6(A, b);
      if (!delta) return null;
      let mx = 0;
      for (let i = 0; i < 6; i++) {
        par[i] += delta[i];
        mx = Math.max(mx, Math.abs(delta[i]));
      }
      if (mx < 0.01) break;
    }
    return par;
  };
  const r = fit(0, kr);
  const b = fit(2, kb);
  if (!r || !b) return ZERO;
  let maxShift = 0;
  const hx = W / 2 / S;
  const hy = H / 2 / S;
  for (const c of [r, b]) {
    for (const [X, Y] of [
      [-hx, -hy],
      [hx, -hy],
      [-hx, hy],
      [hx, hy],
      [0, 0],
    ]) {
      maxShift = Math.max(maxShift, Math.hypot(c[0] + c[1] * X + c[2] * Y, c[3] + c[4] * X + c[5] * Y));
    }
  }
  // Implausible (> 4 px) → probably a coloured page, not aberration.
  if (!(maxShift <= 4)) return ZERO;
  return { r, b, maxShift };
}

/**
 * Read row `y` of the aligned image into R, G, B (length W). R and B are resampled at their
 * estimated displacement; with a negligible shift this is a plain de-interleave.
 */
export function readAlignedRow(
  img: RgbaImage,
  shift: ChannelShift,
  y: number,
  R: Float32Array,
  G: Float32Array,
  B: Float32Array,
): void {
  const W = img.width;
  const H = img.height;
  const d = img.data;
  let p = y * W * 4;
  if (shift.maxShift < 0.15) {
    for (let x = 0; x < W; x++, p += 4) {
      R[x] = d[p];
      G[x] = d[p + 1];
      B[x] = d[p + 2];
    }
    return;
  }
  const S = Math.max(W, H) / 2;
  const Y = (y - H / 2) / S;
  const cr = shift.r;
  const cb = shift.b;
  for (let x = 0; x < W; x++, p += 4) {
    const X = (x - W / 2) / S;
    R[x] = bilinear(d, W, H, x + cr[0] + cr[1] * X + cr[2] * Y, y + cr[3] + cr[4] * X + cr[5] * Y, 0);
    G[x] = d[p + 1];
    B[x] = bilinear(d, W, H, x + cb[0] + cb[1] * X + cb[2] * Y, y + cb[3] + cb[4] * X + cb[5] * Y, 2);
  }
}
