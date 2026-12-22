import type { RgbaImage } from "../types.ts";
import { boxBlur, gaussianBlur, histPercentile, maxFilter } from "./channel.ts";
import { median } from "./util.ts";
import { fastDownscale } from "./resample.ts";

/**
 * Low-resolution estimate of the local paper (background) color, per channel.
 * Dark ink is removed by a max filter (dilation) on a downscaled copy, the result is
 * smoothed, and very dark estimates are floored so large black areas are not "whitened".
 */
export interface PaperBackground {
  gw: number;
  gh: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  fullW: number;
  fullH: number;
  /** Global paper level per channel (95th percentile of the estimate). */
  level: [number, number, number];
}

export interface PaperBackgroundOptions {
  /** Working resolution (longest side). Default 320. */
  maxSide?: number;
  /** Max-filter radius at working resolution. Default max(2, round(maxSide/100)). */
  radius?: number;
  /** Floor as a fraction of the paper level (default 0.4). */
  floor?: number;
}

/**
 * 1. Per-channel max filter (dilation) removes ink thinner than the window.
 * 2. "Paper cells": the dilated color is bright enough (≥ 45% of the page's paper luma), has the
 *    paper's chromaticity, most pixels around are near the local max (sparse ink), and the cell
 *    is reachable from clearly blank paper through gradual changes (≤ 3% per cell). Photos,
 *    colored fills and large dark blocks fail this test.
 * 3. Non-paper cells are filled from surrounding paper by normalized convolution (large radius),
 *    so dividing by the estimate fixes shading without washing out photos or colored areas.
 */
export function estimatePaperBackground(img: RgbaImage, opts: PaperBackgroundOptions = {}): PaperBackground {
  const { image: small } = fastDownscale(img, opts.maxSide ?? 320);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const radius = opts.radius ?? Math.max(2, Math.round(Math.max(w, h) / 100));
  const floorFrac = opts.floor ?? 0.4;
  const d = small.data;
  const dil: Uint8Array[] = [];
  for (let c = 0; c < 3; c++) {
    const ch = new Uint8Array(n);
    for (let i = 0, p = c; i < n; i++, p += 4) ch[i] = d[p];
    dil.push(maxFilter(ch, w, h, radius));
  }
  const [dr, dg, db] = dil;
  const Ld = new Float32Array(n);
  const near = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const ld = 0.299 * dr[i] + 0.587 * dg[i] + 0.114 * db[i];
    Ld[i] = ld;
    const l = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
    near[i] = l >= 0.75 * ld ? 1 : 0;
  }
  const paperFrac = boxBlur(near, w, h, radius + 1);
  // Global paper color: median dilated color among the brightest cells.
  const hist = new Float64Array(256);
  for (let i = 0; i < n; i++) hist[Ld[i] | 0]++;
  const p90 = histPercentile(hist, 0.9);
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const stride = Math.max(1, Math.floor(n / 20000));
  for (let i = 0; i < n; i += stride) {
    if (Ld[i] >= p90) {
      rs.push(dr[i]);
      gs.push(dg[i]);
      bs.push(db[i]);
    }
  }
  const level: [number, number, number] = rs.length
    ? [Math.max(1, median(rs)), Math.max(1, median(gs)), Math.max(1, median(bs))]
    : [255, 255, 255];
  const pY = 0.299 * level[0] + 0.587 * level[1] + 0.114 * level[2];
  const chromaOf = (r: number, g: number, b: number, y: number) => {
    const k = 1 / Math.max(1, y);
    return [(b - y) * k, (r - y) * k];
  };
  const [pcb, pcr] = chromaOf(level[0], level[1], level[2], pY);
  // Candidate cells look like paper; actual paper is grown from clearly blank cells through
  // gradual changes only (shading is smooth, the border of a photo or fill is a step).
  const cand = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (paperFrac[i] < 0.5 || Ld[i] < 0.45 * pY) continue;
    const [cb, cr] = chromaOf(dr[i], dg[i], db[i], Ld[i]);
    if (Math.abs(cb - pcb) + Math.abs(cr - pcr) > 0.12) continue;
    cand[i] = 1;
  }
  const paper = new Float32Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  for (let i = 0; i < n; i++) {
    if (cand[i] && Ld[i] >= 0.97 * pY) {
      paper[i] = 1;
      stack[sp++] = i;
    }
  }
  const maxStep = 0.03 * pY;
  while (sp > 0) {
    const i = stack[--sp];
    const x = i % w;
    for (let k = 0; k < 4; k++) {
      let j: number;
      if (k === 0) {
        if (x === 0) continue;
        j = i - 1;
      } else if (k === 1) {
        if (x === w - 1) continue;
        j = i + 1;
      } else if (k === 2) {
        if (i < w) continue;
        j = i - w;
      } else {
        if (i + w >= n) continue;
        j = i + w;
      }
      if (paper[j] || !cand[j] || Math.abs(Ld[j] - Ld[i]) > maxStep) continue;
      paper[j] = 1;
      stack[sp++] = j;
    }
  }
  let paperCount = 0;
  for (let i = 0; i < n; i++) paperCount += paper[i];
  const allPaper = paperCount === n;
  const R = Math.max(radius * 3, Math.round(Math.max(w, h) / 8));
  const den = allPaper ? null : boxBlur(boxBlur(paper, w, h, R), w, h, R);
  const planes: Float32Array[] = [];
  for (let c = 0; c < 3; c++) {
    const src = dil[c];
    const est = new Float32Array(n);
    if (allPaper || !den) {
      for (let i = 0; i < n; i++) est[i] = src[i];
    } else {
      const masked = new Float32Array(n);
      for (let i = 0; i < n; i++) masked[i] = paper[i] * src[i];
      const num = boxBlur(boxBlur(masked, w, h, R), w, h, R);
      for (let i = 0; i < n; i++) {
        if (paper[i]) est[i] = src[i];
        else {
          const dv = den[i];
          // little paper nearby → fall back to the global paper level
          const t = dv > 0.02 ? 1 : dv / 0.02;
          est[i] = (dv > 1e-6 ? num[i] / dv : level[c]) * t + level[c] * (1 - t);
        }
      }
    }
    const fl = level[c] * floorFrac;
    for (let i = 0; i < n; i++) if (est[i] < fl) est[i] = fl;
    planes.push(gaussianBlur(est, w, h, Math.max(1, radius * 0.75)));
  }
  return { gw: w, gh: h, r: planes[0], g: planes[1], b: planes[2], fullW: img.width, fullH: img.height, level };
}

/**
 * Iterate full-resolution rows of the bilinearly upsampled background.
 * `fn(y, R, G, B)` receives reusable row buffers of length fullW (do not keep references).
 */
export function forEachBackgroundRow(
  bg: PaperBackground,
  fn: (y: number, R: Float32Array, G: Float32Array, B: Float32Array) => void,
  y0 = 0,
  y1 = bg.fullH,
): void {
  const W = bg.fullW;
  const H = bg.fullH;
  const gw = bg.gw;
  const gh = bg.gh;
  const sx = gw / W;
  const sy = gh / H;
  const x0 = new Int32Array(W);
  const x1 = new Int32Array(W);
  const fx = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    let u = (x + 0.5) * sx - 0.5;
    if (u < 0) u = 0;
    if (u > gw - 1) u = gw - 1;
    const i0 = Math.floor(u);
    x0[x] = i0;
    x1[x] = Math.min(gw - 1, i0 + 1);
    fx[x] = u - i0;
  }
  const tr = new Float32Array(gw);
  const tg = new Float32Array(gw);
  const tb = new Float32Array(gw);
  const R = new Float32Array(W);
  const G = new Float32Array(W);
  const B = new Float32Array(W);
  for (let y = y0; y < y1; y++) {
    let v = (y + 0.5) * sy - 0.5;
    if (v < 0) v = 0;
    if (v > gh - 1) v = gh - 1;
    const j0 = Math.floor(v);
    const j1 = Math.min(gh - 1, j0 + 1);
    const fy = v - j0;
    const a = j0 * gw;
    const b = j1 * gw;
    for (let i = 0; i < gw; i++) {
      tr[i] = bg.r[a + i] * (1 - fy) + bg.r[b + i] * fy;
      tg[i] = bg.g[a + i] * (1 - fy) + bg.g[b + i] * fy;
      tb[i] = bg.b[a + i] * (1 - fy) + bg.b[b + i] * fy;
    }
    for (let x = 0; x < W; x++) {
      const f = fx[x];
      const i0 = x0[x];
      const i1 = x1[x];
      R[x] = tr[i0] + (tr[i1] - tr[i0]) * f;
      G[x] = tg[i0] + (tg[i1] - tg[i0]) * f;
      B[x] = tb[i0] + (tb[i1] - tb[i0]) * f;
    }
    fn(y, R, G, B);
  }
}

/** Bilinear sample of the background at a full-resolution pixel center. */
export function sampleBackground(bg: PaperBackground, x: number, y: number, out: Float32Array): void {
  const sx = bg.gw / bg.fullW;
  const sy = bg.gh / bg.fullH;
  let u = (x + 0.5) * sx - 0.5;
  let v = (y + 0.5) * sy - 0.5;
  if (u < 0) u = 0;
  if (u > bg.gw - 1) u = bg.gw - 1;
  if (v < 0) v = 0;
  if (v > bg.gh - 1) v = bg.gh - 1;
  const i0 = Math.floor(u);
  const j0 = Math.floor(v);
  const i1 = Math.min(bg.gw - 1, i0 + 1);
  const j1 = Math.min(bg.gh - 1, j0 + 1);
  const fx = u - i0;
  const fy = v - j0;
  const a = j0 * bg.gw;
  const b = j1 * bg.gw;
  const planes = [bg.r, bg.g, bg.b];
  for (let c = 0; c < 3; c++) {
    const p = planes[c];
    const top = p[a + i0] + (p[a + i1] - p[a + i0]) * fx;
    const bot = p[b + i0] + (p[b + i1] - p[b + i0]) * fx;
    out[c] = top + (bot - top) * fy;
  }
}
