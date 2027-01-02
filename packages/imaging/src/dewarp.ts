/**
 * Book mode — page curl flattening (§8.2.2 書本連拍 / 拍书展平).
 *
 * Model: an open book page is a generalized cylinder (curved across, straight along the spine)
 * seen from above. Each image column then shows one "generatrix" of the surface, and a text line
 * that is straight on paper (flat ordinate Y) appears at
 *
 *     y(x) = a(x) + b(x) · Y
 *
 * where b(x) is the local perspective magnification (higher paper → closer to the camera →
 * bigger) and a(x) the parallax shift. a and b are smooth cubic B-splines fitted to text-line
 * points (and the page's top/bottom edges when visible) by alternating, robust least squares.
 * Columns map back to paper by arc length: the height profile follows from the magnification,
 * z = f · (1 − b_min / b), so text near the spine (where the paper turns away from the camera)
 * is stretched back to its real width.
 *
 * Everything is estimated on a ≈ 1000 px copy; the output is resampled once (bilinear) from the
 * full-resolution input. A page without measurable curl is returned unchanged.
 */
import type { Point, RgbaImage } from "./types.ts";
import { cloneImage, crop } from "./basics.ts";
import { findBookGutter, removeFingers, removeGutterShadow } from "./book.ts";
import { estimatePaperBackground, forEachBackgroundRow } from "./internal/background.ts";
import { dilateMask, openMask } from "./internal/binmorph.ts";
import { histPercentile, maxFilter, minFilter } from "./internal/channel.ts";
import { labelComponents } from "./internal/components.ts";
import { native } from "./internal/native.ts";
import { fastDownscale } from "./internal/resample.ts";
import { assertImage, clamp, fail, median } from "./internal/util.ts";

export interface DewarpOptions {
  /**
   * Camera focal length in input pixels — for a camera looking straight down this equals the
   * camera height above the table in page pixels. Only used for the horizontal (arc-length)
   * correction. Default: the longer side of the image (a phone held so the page fills the frame).
   */
  focalLength?: number;
  /** Point below the camera (input px). Default: image center. */
  nadir?: Point;
  /** Analysis resolution (longest side). Default 1000. */
  maxSide?: number;
  /** Curl below this (largest text-line bow, input px) is ignored → input returned unchanged. Default 1.5. */
  minCurlPx?: number;
  /** Stretch foreshortened columns back to their arc length. Default true. */
  arcLength?: boolean;
  /**
   * Crop to the page: to its top / bottom edges when both are found, then rows and columns that
   * are mostly desk / cover; desk or cover left in the corners (next to the spine) is painted
   * with the paper colour. Default false for `dewarpPage`, true for `flattenBookSpread`.
   */
  cropToEdges?: boolean;
}

/** Result of `estimatePageCurl` (pass it to `dewarpPage` via `opts.curl` to skip re-analysis). */
export interface PageCurl {
  /** True when there is nothing (measurable) to correct: `dewarpPage` returns an unchanged copy. */
  flat: boolean;
  /** 0..1: how many lines support the model, how much of the page they cover, how well they fit. */
  confidence: number;
  /** Text lines (and page edges) used for the fit. */
  lineCount: number;
  /** Largest deviation of a text line from a straight chord, in input pixels (0 = flat). */
  maxBow: number;
  /** Output width / input width (> 1 where foreshortened columns are stretched back). */
  stretch: number;
  /** Output size of `dewarpPage`. */
  width: number;
  height: number;
  /** Detected text-line centre points (input px) — for overlays and debugging. */
  lines: Point[][];
  /** Page top/bottom edges found (input px), or null. */
  edges: { top: Point[]; bottom: Point[] } | null;
  /**
   * Sampling plan (input px), one entry per output column: the output column samples the input
   * column `srcX[i]` at rows `rowA[i] + rowB[i] · (y + 0.5)`. Opaque; treat as read-only.
   */
  map: { srcX: Float32Array; rowA: Float32Array; rowB: Float32Array };
}

/** Points along one line of the page (analysis px). (Shared with flatten.ts.) */
export interface LineObs {
  xs: number[];
  ys: number[];
  ws: number[];
  kind: 0 | 1 | 2; // 0 text, 1 top edge, 2 bottom edge
}

const fnName = "dewarpPage";

// ---------------------------------------------------------------------------------------------
// Text-line extraction (analysis resolution)
// ---------------------------------------------------------------------------------------------

export interface LineDetection {
  lines: LineObs[];
  /** Words and parts of lines, also the short ones: ends (x) and middle (y). */
  words: { left: number; right: number; y: number }[];
  charH: number;
  w: number;
  h: number;
  sx: number;
  sy: number;
}

/** Paper-normalized darkness 0..255 of a (small) image. */
export function darknessPlane(small: RgbaImage): Uint8Array {
  const w = small.width;
  const n = w * small.height;
  const d = small.data;
  const out = new Uint8Array(n);
  const bg = estimatePaperBackground(small);
  forEachBackgroundRow(bg, (y, R, G, B) => {
    let i = y * w;
    let p = i * 4;
    for (let x = 0; x < w; x++, i++, p += 4) {
      const r = Math.min(255, (d[p] * 255) / Math.max(1, R[x]));
      const g = Math.min(255, (d[p + 1] * 255) / Math.max(1, G[x]));
      const b = Math.min(255, (d[p + 2] * 255) / Math.max(1, B[x]));
      out[i] = 255 - (0.299 * r + 0.587 * g + 0.114 * b);
    }
  });
  return out;
}

export function detectLines(img: RgbaImage, maxSide: number): LineDetection {
  const { image: small, sx, sy } = fastDownscale(img, maxSide);
  return linesIn(darknessPlane(small), small.width, small.height, sx, sy);
}

/** `detectLines` on a darkness plane (0 = paper) that is there already. (Shared with flatten.ts.) */
export function linesIn(dark: Uint8Array, w: number, h: number, sx = 1, sy = 1): LineDetection {
  const n = w * h;
  const hist = new Float64Array(256);
  for (let i = 0; i < n; i++) hist[dark[i]]++;
  const inkLevel = histPercentile(hist, 0.995);
  const T = clamp(0.33 * inkLevel, 24, 80);
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = dark[i] >= T ? 1 : 0;
  const comps = labelComponents(ink, w, h, true);
  // Character size: upper quartile of the heights of small, compact components.
  const heights: number[] = [];
  for (let l = 1; l <= comps.count; l++) {
    const ch = comps.maxY[l] - comps.minY[l] + 1;
    const cw = comps.maxX[l] - comps.minX[l] + 1;
    if (comps.area[l] < 3 || ch < 3 || ch > h / 12 || cw > 4 * ch + 4) continue;
    heights.push(ch);
  }
  const empty: LineDetection = { lines: [], words: [], charH: 0, w, h, sx, sy };
  if (heights.length < 12) return empty;
  heights.sort((p, q) => p - q);
  const charH = Math.max(3, heights[Math.floor(heights.length * 0.75)]);
  // Text mask: character-sized components only (drops rules, frames, photos, page borders).
  const keep = new Uint8Array(comps.count + 1);
  for (let l = 1; l <= comps.count; l++) {
    const ch = comps.maxY[l] - comps.minY[l] + 1;
    const cw = comps.maxX[l] - comps.minX[l] + 1;
    if (comps.area[l] >= 2 && ch <= 2 * charH && cw <= 5 * charH && ch >= 0.2 * charH) keep[l] = 1;
  }
  const text = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (keep[comps.labels[i]]) text[i] = 1;
  // Horizontal closing merges characters and words into line blobs.
  const rx = Math.max(2, Math.round(0.7 * charH));
  const smeared = minFilter(maxFilter(text, w, h, rx, 0), w, h, rx, 0);
  const blobs = labelComponents(smeared, w, h, true);
  const lines: LineObs[] = [];
  const words: LineDetection["words"] = [];
  const step = Math.max(2, Math.round(0.5 * charH));
  for (let l = 1; l <= blobs.count; l++) {
    const bw = blobs.maxX[l] - blobs.minX[l] + 1;
    const bh = blobs.maxY[l] - blobs.minY[l] + 1;
    if (bw > charH && bh > 0.5 * charH && bh < 1.8 * charH) words.push({ left: blobs.minX[l], right: blobs.maxX[l] + 1, y: (blobs.minY[l] + blobs.maxY[l] + 1) / 2 });
    if (bw < 3 * charH || bh > 3 * charH + 0.25 * bw) continue;
    const xs: number[] = [];
    const ys: number[] = [];
    const ws: number[] = [];
    let thick = 0;
    let thickN = 0;
    for (let x0 = blobs.minX[l]; x0 <= blobs.maxX[l]; x0 += step) {
      const x1 = Math.min(blobs.maxX[l] + 1, x0 + step);
      let sum = 0;
      let cnt = 0;
      let top = Infinity;
      let bot = -Infinity;
      for (let x = x0; x < x1; x++) {
        for (let y = blobs.minY[l]; y <= blobs.maxY[l]; y++) {
          const i = y * w + x;
          if (blobs.labels[i] !== l) continue;
          if (y < top) top = y;
          if (y > bot) bot = y;
          if (!text[i]) continue;
          sum += y;
          cnt++;
        }
      }
      if (cnt < 3) continue;
      const ext = bot - top + 1;
      thick += ext;
      thickN++;
      if (ext > 2.2 * charH) continue; // two lines touching here
      xs.push((x0 + x1) / 2);
      ys.push(sum / cnt + 0.5);
      ws.push(Math.min(cnt, 2 * charH * step) / (charH * step));
    }
    if (xs.length < 4 || thick / Math.max(1, thickN) > 1.8 * charH) continue;
    lines.push({ xs, ys, ws, kind: 0 });
  }
  return { lines, words, charH, w, h, sx, sy };
}

/**
 * Top / bottom page edges: per column the first and last row of the bright paper region when
 * the page is framed by a clearly darker background. Columns without a clear edge are skipped.
 */
export function detectEdges(img: RgbaImage, det: LineDetection): { top: LineObs; bottom: LineObs } | null {
  const { image: small } = fastDownscale(img, Math.max(det.w, det.h));
  const w = small.width;
  const h = small.height;
  if (w !== det.w || h !== det.h) return null;
  const d = small.data;
  const L = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) L[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  return edgesIn(L, w, h, det.charH);
}

/** `detectEdges` on a brightness plane that is there already. (Shared with flatten.ts.) */
export function edgesIn(L: Float32Array | Uint8Array, w: number, h: number, charH: number): { top: LineObs; bottom: LineObs } | null {
  // Paper level: median of the central region's bright half.
  const sample: number[] = [];
  for (let y = Math.floor(h * 0.3); y < h * 0.7; y += 4) {
    for (let x = Math.floor(w * 0.2); x < w * 0.8; x += 4) sample.push(L[y * w + x]);
  }
  sample.sort((p, q) => p - q);
  const paper = sample[Math.floor(sample.length * 0.75)] ?? 0;
  const thr = 0.6 * paper;
  const top: LineObs = { xs: [], ys: [], ws: [], kind: 1 };
  const bottom: LineObs = { xs: [], ys: [], ws: [], kind: 2 };
  const run = Math.max(3, Math.round(charH * 0.6));
  const step = Math.max(2, Math.round(charH * 0.5));
  /** Whether the paper is seen at (x ± 1, y). */
  const light = (x: number, y: number): boolean => (L[y * w + x - 1] + L[y * w + x] + L[y * w + x + 1]) / 3 >= thr;
  /** First row from `y` on, going by `dir`, where a run of paper begins; null if none before `end`. */
  const edge = (x: number, y: number, dir: number, end: number): number | null => {
    // background must be clearly darker than paper at the image border
    const b = (y - dir) * w + x;
    if (!((L[b - 1] + L[b] + L[b + 1]) / 3 < 0.9 * thr)) return null;
    for (let n = 0; dir * (end - y) > 0 && y >= 0 && y < h; y += dir) {
      n = light(x, y) ? n + 1 : 0;
      if (n === run) return y - dir * (run - 1);
    }
    return null;
  };
  for (let x = step; x < w - step; x += step) {
    const a = edge(x, 1, 1, Math.ceil(h * 0.4) + run - 1);
    if (a !== null) {
      top.xs.push(x + 0.5);
      top.ys.push(a);
      top.ws.push(2);
    }
    const b = edge(x, h - 2, -1, Math.floor(h * 0.6) - run + 1);
    if (b !== null) {
      bottom.xs.push(x + 0.5);
      bottom.ys.push(b + 1);
      bottom.ws.push(2);
    }
  }
  const enough = (o: LineObs) => o.xs.length >= Math.max(6, 0.5 * ((w - 2 * step) / step));
  if (!enough(top) || !enough(bottom)) return null;
  return { top, bottom };
}

// ---------------------------------------------------------------------------------------------
// Model fit: y = a(x) + b(x)·Y with cubic B-splines a, b and one Y per line
// ---------------------------------------------------------------------------------------------

interface CurlFit {
  segs: number;
  width: number;
  alpha: Float64Array;
  beta: Float64Array;
  Y: Float64Array;
  resid: number;
  used: boolean[];
}

function bsplineAt(t: number, segs: number, out: Float64Array): number {
  let j = Math.floor(t);
  if (j < 0) j = 0;
  if (j > segs - 1) j = segs - 1;
  const f = t - j;
  const f2 = f * f;
  const f3 = f2 * f;
  out[0] = (1 - 3 * f + 3 * f2 - f3) / 6;
  out[1] = (3 * f3 - 6 * f2 + 4) / 6;
  out[2] = (-3 * f3 + 3 * f2 + 3 * f + 1) / 6;
  out[3] = f3 / 6;
  return j;
}

function evalSpline(coef: Float64Array, segs: number, width: number, x: number, tmp: Float64Array): number {
  const j = bsplineAt((x / width) * segs, segs, tmp);
  return coef[j] * tmp[0] + coef[j + 1] * tmp[1] + coef[j + 2] * tmp[2] + coef[j + 3] * tmp[3];
}

/** Solve the symmetric positive-definite system A x = b (Cholesky, in place on copies). */
function solveSpd(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const L = new Float64Array(A);
  for (let j = 0; j < n; j++) {
    let s = L[j * n + j];
    for (let k = 0; k < j; k++) s -= L[j * n + k] * L[j * n + k];
    if (!(s > 1e-12)) return null;
    const d = Math.sqrt(s);
    L[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let t = L[i * n + j];
      for (let k = 0; k < j; k++) t -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = t / d;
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

function fitCurl(lines: LineObs[], width: number, height: number, charH: number): CurlFit | null {
  const segs = Math.max(6, Math.min(18, Math.round(width / Math.max(8, 3 * charH))));
  const K = segs + 3;
  const N = 2 * K;
  const nl = lines.length;
  const Y = new Float64Array(nl);
  const lw = new Float64Array(nl).fill(1);
  const used = lines.map(() => true);
  let total = 0;
  for (let l = 0; l < nl; l++) {
    const o = lines[l];
    let s = 0;
    let sw = 0;
    for (let k = 0; k < o.xs.length; k++) {
      s += o.ys[k] * o.ws[k];
      sw += o.ws[k];
    }
    Y[l] = s / sw;
    total += sw;
  }
  // point weights (robust, per point)
  const pw = lines.map((o) => new Float64Array(o.xs.length).fill(1));
  const tmp = new Float64Array(4);
  const alpha = new Float64Array(K);
  const beta = new Float64Array(K).fill(1);
  const lamA = (0.02 * total) / K;
  const scaleY = Math.max(1, height / 2);
  const lamB = lamA * scaleY * scaleY;
  let resid = 0;
  for (let iter = 0; iter < 14; iter++) {
    const A = new Float64Array(N * N);
    const rhs = new Float64Array(N);
    for (let l = 0; l < nl; l++) {
      if (!used[l]) continue;
      const o = lines[l];
      const Yl = Y[l];
      for (let k = 0; k < o.xs.length; k++) {
        const wgt = o.ws[k] * pw[l][k] * lw[l];
        if (wgt <= 0) continue;
        const j = bsplineAt((o.xs[k] / width) * segs, segs, tmp);
        const idx = [j, j + 1, j + 2, j + 3, K + j, K + j + 1, K + j + 2, K + j + 3];
        const val = [tmp[0], tmp[1], tmp[2], tmp[3], tmp[0] * Yl, tmp[1] * Yl, tmp[2] * Yl, tmp[3] * Yl];
        for (let r = 0; r < 8; r++) {
          const vr = val[r] * wgt;
          rhs[idx[r]] += vr * o.ys[k];
          const row = idx[r] * N;
          for (let c = 0; c < 8; c++) A[row + idx[c]] += vr * val[c];
        }
      }
    }
    // Smoothness: second differences of α and β (linear functions are free).
    for (let blk = 0; blk < 2; blk++) {
      const lam = blk === 0 ? lamA : lamB;
      const off = blk * K;
      for (let k = 1; k < K - 1; k++) {
        const idx = [off + k - 1, off + k, off + k + 1];
        const val = [1, -2, 1];
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) A[idx[r] * N + idx[c]] += lam * val[r] * val[c];
      }
      // tiny ridge toward the current value keeps unsupported knots well-posed
      for (let k = 0; k < K; k++) {
        A[(off + k) * N + off + k] += 1e-6 * lam;
        rhs[off + k] += 1e-6 * lam * (blk === 0 ? alpha[k] : beta[k]);
      }
    }
    const sol = solveSpd(A, rhs, N);
    if (!sol) return null;
    alpha.set(sol.subarray(0, K));
    beta.set(sol.subarray(K));
    // Update each line's flat ordinate.
    for (let l = 0; l < nl; l++) {
      const o = lines[l];
      let num = 0;
      let den = 0;
      for (let k = 0; k < o.xs.length; k++) {
        const j = bsplineAt((o.xs[k] / width) * segs, segs, tmp);
        const a = alpha[j] * tmp[0] + alpha[j + 1] * tmp[1] + alpha[j + 2] * tmp[2] + alpha[j + 3] * tmp[3];
        const b = beta[j] * tmp[0] + beta[j + 1] * tmp[1] + beta[j + 2] * tmp[2] + beta[j + 3] * tmp[3];
        const wgt = o.ws[k] * pw[l][k];
        num += wgt * b * (o.ys[k] - a);
        den += wgt * b * b;
      }
      if (den > 0) Y[l] = num / den;
    }
    // Gauge: mean β = 1.
    let mb = 0;
    for (let k = 0; k < K; k++) mb += beta[k];
    mb /= K;
    if (!(mb > 1e-6)) return null;
    for (let k = 0; k < K; k++) beta[k] /= mb;
    for (let l = 0; l < nl; l++) Y[l] *= mb;
    // Robust re-weighting (Cauchy on points, outlier lines dropped).
    const all: number[] = [];
    const lineRms = new Float64Array(nl);
    for (let l = 0; l < nl; l++) {
      const o = lines[l];
      let ss = 0;
      for (let k = 0; k < o.xs.length; k++) {
        const j = bsplineAt((o.xs[k] / width) * segs, segs, tmp);
        const a = alpha[j] * tmp[0] + alpha[j + 1] * tmp[1] + alpha[j + 2] * tmp[2] + alpha[j + 3] * tmp[3];
        const b = beta[j] * tmp[0] + beta[j + 1] * tmp[1] + beta[j + 2] * tmp[2] + beta[j + 3] * tmp[3];
        const r = o.ys[k] - a - b * Y[l];
        pw[l][k] = r;
        ss += r * r;
        if (used[l]) all.push(Math.abs(r));
      }
      lineRms[l] = Math.sqrt(ss / Math.max(1, o.xs.length));
    }
    const sigma = Math.max(0.35, 1.4826 * median(all));
    resid = sigma;
    const medRms = median(Array.from(lineRms).filter((_, l) => used[l]));
    for (let l = 0; l < nl; l++) {
      const o = lines[l];
      for (let k = 0; k < o.xs.length; k++) {
        const r = pw[l][k] / (2.5 * sigma);
        pw[l][k] = 1 / (1 + r * r);
      }
      if (iter >= 3) used[l] = lineRms[l] <= Math.max(3 * medRms, 0.25 * charH);
    }
  }
  return { segs, width, alpha, beta, Y, resid, used };
}

// ---------------------------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------------------------

/**
 * Analyse page curl: text lines → smooth cylinder model → sampling plan. Cheap (≈ 1000 px
 * analysis); the expensive resampling happens in `dewarpPage`.
 */
export function estimatePageCurl(img: RgbaImage, opts: DewarpOptions = {}): PageCurl {
  assertImage(img, "estimatePageCurl");
  const det = detectLines(img, opts.maxSide ?? 1000);
  const edges = det.lines.length < 3 ? null : detectEdges(img, det);
  return planCurl(det.lines, edges && [edges.top, edges.bottom], { W: img.width, H: img.height, ...det }, 3, opts);
}

/** Sizes of the image (input px) and of its analysis copy. */
export interface CurlFrame {
  W: number;
  H: number;
  w: number;
  h: number;
  sx: number;
  sy: number;
  charH: number;
}

/**
 * The sampling plan that makes these lines (and the two page edges, if given) straight; flat when
 * fewer than `least` lines agree on a bend. Works along x: for the other direction (flatten.ts) the
 * lines, the edges and the frame come in transposed.
 */
export function planCurl(textLines: LineObs[], edges: [LineObs, LineObs] | null, frame: CurlFrame, least: number, opts: DewarpOptions): PageCurl {
  const { W, H, w, h, sx, sy, charH } = frame;
  const identity = (conf = 0, lines: Point[][] = [], lc = 0, bow = 0): PageCurl => {
    const srcX = new Float32Array(W);
    for (let i = 0; i < W; i++) srcX[i] = i + 0.5;
    return {
      flat: true,
      confidence: conf,
      lineCount: lc,
      maxBow: bow,
      stretch: 1,
      width: W,
      height: H,
      lines,
      edges: null,
      map: { srcX, rowA: new Float32Array(W), rowB: new Float32Array(W).fill(1) },
    };
  };
  const toInput = (o: LineObs): Point[] => o.xs.map((x, k) => ({ x: x / sx, y: o.ys[k] / sy }));
  const obs = edges ? [...textLines, ...edges] : textLines;
  if (obs.length < least || (least > 2 && textLines.length < least)) return identity(0, textLines.map(toInput), textLines.length);
  const fit = fitCurl(obs, w, h, charH);
  const linePts = textLines.map(toInput);
  if (!fit) return identity(0, linePts, textLines.length);
  const usedText = textLines.filter((_, l) => fit.used[l]).length;
  const usedAll = least > 2 ? usedText : fit.used.filter(Boolean).length;
  const tmp = new Float64Array(4);
  const aAt = (x: number) => evalSpline(fit.alpha, fit.segs, w, x, tmp);
  const bAt = (x: number) => evalSpline(fit.beta, fit.segs, w, x, tmp);
  // Range of x covered by data (text lines), and of flat ordinates.
  let xLo = Infinity;
  let xHi = -Infinity;
  let yLo = Infinity;
  let yHi = -Infinity;
  for (let l = 0; l < obs.length; l++) {
    if (!fit.used[l]) continue;
    const o = obs[l];
    xLo = Math.min(xLo, o.xs[0]);
    xHi = Math.max(xHi, o.xs[o.xs.length - 1]);
    yLo = Math.min(yLo, fit.Y[l]);
    yHi = Math.max(yHi, fit.Y[l]);
  }
  // Dense per-column model at analysis resolution (column centres), b clamped to a sane band.
  const A = new Float64Array(w);
  const Bm = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    const xc = clamp(x + 0.5, xLo - 0.15 * w, xHi + 0.15 * w); // limited extrapolation
    A[x] = aAt(xc);
    Bm[x] = bAt(xc);
  }
  const bMed = median(Bm.subarray(Math.max(0, Math.floor(xLo)), Math.min(w, Math.ceil(xHi))));
  for (let x = 0; x < w; x++) Bm[x] = clamp(Bm[x], 0.75 * bMed, 1.33 * bMed);
  // Bow: deviation of each fitted line (and page top/bottom) from its chord over the data range.
  const flatYs = [yLo, yHi, ...Array.from(fit.Y).filter((_, l) => fit.used[l])];
  let bow = 0;
  const x0 = Math.max(0, Math.floor(xLo));
  const x1 = Math.min(w - 1, Math.ceil(xHi));
  for (const Yv of flatYs) {
    const ya = A[x0] + Bm[x0] * Yv;
    const yb = A[x1] + Bm[x1] * Yv;
    for (let x = x0; x <= x1; x++) {
      const t = x1 > x0 ? (x - x0) / (x1 - x0) : 0;
      bow = Math.max(bow, Math.abs(A[x] + Bm[x] * Yv - (ya + (yb - ya) * t)));
    }
  }
  const bowPx = bow / sy;
  const coverage = clamp((yHi - yLo) / (0.6 * h), 0, 1);
  const fitQ = clamp(1 - (fit.resid / Math.max(1, charH) - 0.06) * 4, 0, 1);
  const confidence = clamp(Math.min(1, usedText / 8) * Math.sqrt(coverage) * fitQ, 0, 1);
  if (usedAll < least || bowPx < (opts.minCurlPx ?? 1.5)) return identity(confidence, linePts, usedText, bowPx);

  // Vertical gauge: output rows are flat ordinates at the median magnification.
  for (let x = 0; x < w; x++) Bm[x] /= bMed;
  const Ys = fit.Y.map((v) => v * bMed);
  let Y0 = Infinity;
  let Y1 = -Infinity;
  for (let x = x0; x <= x1; x++) {
    Y0 = Math.min(Y0, (0 - A[x]) / Bm[x]);
    Y1 = Math.max(Y1, (h - A[x]) / Bm[x]);
  }
  let edgesOut: PageCurl["edges"] = null;
  if (edges) {
    const lt = obs.length - 2;
    const lb = obs.length - 1;
    if (fit.used[lt] && fit.used[lb]) {
      edgesOut = { top: toInput(edges[0]), bottom: toInput(edges[1]) };
      if (opts.cropToEdges) {
        Y0 = Ys[lt];
        Y1 = Ys[lb];
      }
    }
  }
  // Horizontal: arc length of the cylinder cross-section.
  let bMin = Infinity;
  for (let x = 0; x < w; x++) bMin = Math.min(bMin, Bm[x]);
  const f = (opts.focalLength ?? Math.max(W, H)) * sx;
  const nx = (opts.nadir?.x ?? W / 2) * sx;
  const S = new Float64Array(w + 1); // arc position of column boundaries (analysis px at median scale)
  const useArc = opts.arcLength ?? true;
  if (useArc) {
    let prevXt = 0;
    let prevZ = 0;
    for (let x = 0; x <= w; x++) {
      const bx = x === 0 ? Bm[0] : x === w ? Bm[w - 1] : 0.5 * (Bm[x - 1] + Bm[x]);
      const k = bx / bMin;
      const xt = nx + (x - nx) / k;
      const z = f * (1 - 1 / k);
      if (x > 0) S[x] = S[x - 1] + Math.hypot(xt - prevXt, z - prevZ) / bMin;
      prevXt = xt;
      prevZ = z;
    }
  } else {
    for (let x = 0; x <= w; x++) S[x] = x;
  }
  // Output columns (input px) → analysis column via inverse of S.
  const outW = Math.max(1, Math.round(S[w] / sx));
  const outH = Math.max(1, Math.round((Y1 - Y0) / sy));
  const srcX = new Float32Array(outW);
  const rowA = new Float32Array(outW);
  const rowB = new Float32Array(outW);
  let seg = 0;
  for (let i = 0; i < outW; i++) {
    const target = ((i + 0.5) / outW) * S[w];
    while (seg < w - 1 && S[seg + 1] < target) seg++;
    const span = S[seg + 1] - S[seg];
    const u = seg + (span > 1e-9 ? (target - S[seg]) / span : 0.5); // analysis x (continuous)
    const xi = clamp(u - 0.5, 0, w - 1);
    const xa = Math.floor(xi);
    const xb = Math.min(w - 1, xa + 1);
    const t = xi - xa;
    const a = A[xa] + (A[xb] - A[xa]) * t;
    const b = Bm[xa] + (Bm[xb] - Bm[xa]) * t;
    srcX[i] = u / sx;
    // input y (continuous) = (a + b·(Y0 + yOut·sy)) / sy
    rowA[i] = (a + b * Y0) / sy;
    rowB[i] = b;
  }
  return {
    flat: false,
    confidence,
    lineCount: usedText,
    maxBow: bowPx,
    stretch: outW / W,
    width: outW,
    height: outH,
    lines: linePts,
    edges: edgesOut,
    map: { srcX, rowA, rowB },
  };
}

/** Resample `img` through a curl map (bilinear, edge-clamped). */
function applyCurlMap(img: RgbaImage, curl: PageCurl): RgbaImage {
  const W = img.width;
  const H = img.height;
  const outW = curl.width;
  const outH = curl.height;
  const { srcX, rowA, rowB } = curl.map;
  const sd = img.data;
  const od = new Uint8ClampedArray(outW * outH * 4);
  const x0s = new Int32Array(outW);
  const x1s = new Int32Array(outW);
  const fxs = new Float32Array(outW);
  for (let i = 0; i < outW; i++) {
    let sx = srcX[i] - 0.5;
    if (sx < 0) sx = 0;
    else if (sx > W - 1) sx = W - 1;
    const x0 = sx | 0;
    x0s[i] = x0;
    x1s[i] = x0 + 1 < W ? x0 + 1 : x0;
    fxs[i] = sx - x0;
  }
  for (let y = 0; y < outH; y++) {
    const yc = y + 0.5;
    let o = y * outW * 4;
    for (let i = 0; i < outW; i++, o += 4) {
      let sy = rowA[i] + rowB[i] * yc - 0.5;
      if (sy < 0) sy = 0;
      else if (sy > H - 1) sy = H - 1;
      const y0 = sy | 0;
      const y1 = y0 + 1 < H ? y0 + 1 : y0;
      const fy = sy - y0;
      const fx = fxs[i];
      const p00 = (y0 * W + x0s[i]) * 4;
      const p10 = (y0 * W + x1s[i]) * 4;
      const p01 = (y1 * W + x0s[i]) * 4;
      const p11 = (y1 * W + x1s[i]) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      od[o] = sd[p00] * w00 + sd[p10] * w10 + sd[p01] * w01 + sd[p11] * w11;
      od[o + 1] = sd[p00 + 1] * w00 + sd[p10 + 1] * w10 + sd[p01 + 1] * w01 + sd[p11 + 1] * w11;
      od[o + 2] = sd[p00 + 2] * w00 + sd[p10 + 2] * w10 + sd[p01 + 2] * w01 + sd[p11 + 2] * w11;
      od[o + 3] = sd[p00 + 3] * w00 + sd[p10 + 3] * w10 + sd[p01 + 3] * w01 + sd[p11 + 3] * w11;
    }
  }
  return { width: outW, height: outH, data: od };
}

/**
 * Flatten a curled page (book page, rolled receipt, bent sheet): straightens text lines and
 * restores foreshortened width near the spine. Input: one upright page, ideally already cropped
 * / perspective-corrected (`detectDocument` → `warpPerspective`). A flat page (or one with too
 * little text to measure) comes back unchanged (a copy).
 */
export function dewarpPage(img: RgbaImage, opts: DewarpOptions & { curl?: PageCurl } = {}): RgbaImage {
  assertImage(img, fnName);
  const done = opts.curl ? null : native()?.dewarped(img, opts);
  if (done) return done;
  const curl = opts.curl ?? estimatePageCurl(img, opts);
  if (curl.flat) return opts.cropToEdges ? trimToPage(img) : cloneImage(img);
  if (curl.map.srcX.length !== curl.width) fail(fnName, "curl map does not match its size");
  const out = applyCurlMap(img, curl);
  return opts.cropToEdges ? trimToPage(out) : out;
}

/**
 * Desk / book cover left at a page's border — mostly the corners next to the spine, where the
 * curled page's top and bottom edges bend and straightening the text bends them the other way.
 * Outside = clearly darker than the paper, connected to the image border, within the outer 15 %
 * of the page (so a dark figure in the page is never touched) and with a clear edge towards the
 * page (so a shadow isn't either). Rows / columns that are mostly
 * outside are cropped; what is left is painted with the local paper colour.
 */
export const trimToPage = (img: RgbaImage): RgbaImage => trimmed(img).image;

/** What is left of a page: from (x0, y0) up to (x1, y1), as shares of its width and height. */
export type PagePart = [x0: number, y0: number, x1: number, y1: number];

/** `trimToPage`, and what it left. `known`: what it left of the same page at another size, where it is cut now too. */
export function trimmed(img: RgbaImage, known?: PagePart): { image: RgbaImage; part: PagePart } {
  const W = img.width;
  const H = img.height;
  const { image: small } = fastDownscale(img, 512);
  const w = small.width;
  const h = small.height;
  if (w < 16 || h < 16) return { image: cloneImage(img), part: known ?? [0, 0, 1, 1] };
  const d = small.data;
  const L = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) L[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  const sample: number[] = [];
  for (let y = Math.floor(h * 0.25); y < h * 0.75; y += 2) {
    for (let x = Math.floor(w * 0.25); x < w * 0.75; x += 2) sample.push(L[y * w + x]);
  }
  sample.sort((p, q) => p - q);
  const paper = sample[Math.floor(sample.length * 0.75)] ?? 255;
  const bandX = Math.max(2, Math.round(0.15 * w));
  const bandY = Math.max(2, Math.round(0.15 * h));
  const inBand = (x: number, y: number) => x < bandX || x >= w - bandX || y < bandY || y >= h - bandY;
  const cand = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) if (inBand(x, y) && L[y * w + x] < 0.62 * paper) cand[y * w + x] = 1;
  }
  // Text strokes are thin at this scale: an opening leaves only areas.
  const area = openMask(cand, w, h, 1);
  const out = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let x = 0; x < w; x++) {
    stack.push(x, (h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const i = stack.pop()!;
    if (out[i] || !area[i]) continue;
    out[i] = 1;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < (h - 1) * w) stack.push(i + w);
  }
  // A shadow over the page is as dark, but it fades out or goes on beyond the outer band; the desk
  // ends at the edge of the page.
  const parts = labelComponents(out, w, h);
  const step = new Int32Array(parts.count + 1);
  const border = new Int32Array(parts.count + 1);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const l = parts.labels[i];
      if (!l) continue;
      for (let q = 0; q < 4; q++) {
        const dx = q === 0 ? 1 : q === 1 ? -1 : 0;
        const dy = q === 2 ? 1 : q === 3 ? -1 : 0;
        const ix = x + 3 * dx;
        const iy = y + 3 * dy;
        if (ix < 0 || iy < 0 || ix >= w || iy >= h || out[(y + dy) * w + x + dx]) continue;
        border[l]++;
        if (L[iy * w + ix] > 1.3 * L[i]) step[l]++;
      }
    }
  }
  let any = false;
  for (let i = 0; i < w * h; i++) {
    if (!out[i]) continue;
    if (step[parts.labels[i]] > 0.6 * border[parts.labels[i]]) any = true;
    else out[i] = 0;
  }
  if (!any && !known) return { image: cloneImage(img), part: [0, 0, 1, 1] };
  // Crop rows / columns that are mostly outside (only within the band).
  const rowFrac = (y: number) => {
    let c = 0;
    for (let x = 0; x < w; x++) c += out[y * w + x];
    return c / w;
  };
  const colFrac = (x: number) => {
    let c = 0;
    for (let y = 0; y < h; y++) c += out[y * w + x];
    return c / h;
  };
  let t = 0;
  while (t < bandY && rowFrac(t) > 0.3) t++;
  let b = h;
  while (b > h - bandY && rowFrac(b - 1) > 0.3) b--;
  let l = 0;
  while (l < bandX && colFrac(l) > 0.3) l++;
  let r = w;
  while (r > w - bandX && colFrac(r - 1) > 0.3) r--;
  const part: PagePart = known ?? [l / w, t / h, r / w, b / h];
  const X0 = Math.round(part[0] * W);
  const Y0 = Math.round(part[1] * H);
  const X1 = Math.max(X0 + 1, Math.round(part[2] * W));
  const Y1 = Math.max(Y0 + 1, Math.round(part[3] * H));
  const page = X0 > 0 || Y0 > 0 || X1 < W || Y1 < H ? crop(img, { x: X0, y: Y0, width: X1 - X0, height: Y1 - Y0 }) : cloneImage(img);
  // Paint what is left (grown by a pixel at analysis scale: the page's own dark edge line).
  const grown = dilateMask(out, w, h, 1);
  const PW = page.width;
  const PH = page.height;
  const bg = estimatePaperBackground(page);
  const pd = page.data;
  forEachBackgroundRow(bg, (y, R, G, B) => {
    const sy = Math.min(h - 1, Math.floor(((y + Y0 + 0.5) * h) / H));
    for (let x = 0; x < PW; x++) {
      const sx = Math.min(w - 1, Math.floor(((x + X0 + 0.5) * w) / W));
      if (!grown[sy * w + sx]) continue;
      const p = (y * PW + x) * 4;
      pd[p] = R[x];
      pd[p + 1] = G[x];
      pd[p + 2] = B[x];
    }
  });
  void PH;
  return { image: page, part };
}

export interface BookSpreadOptions extends Omit<DewarpOptions, "nadir"> {
  /** Split column (input px). Default: `findBookGutter`. */
  gutterX?: number;
  /** Lift the gutter shadow / uneven light to the paper tone. Default true. */
  shadow?: "remove" | "keep";
  /** Paint over fingers holding the page edges. Default "keep". */
  fingers?: "remove" | "keep";
  /** Crop each page to itself (see `DewarpOptions.cropToEdges`). Default true. */
  cropToEdges?: boolean;
}

/**
 * Book mode: split a two-page spread at the gutter and flatten each page. The camera is assumed
 * to be above the spread (nadir at the image centre unless the gutter says otherwise); both pages
 * share the camera's focal length (default: the spread's longer side).
 */
export function flattenBookSpread(img: RgbaImage, opts: BookSpreadOptions = {}): [RgbaImage, RgbaImage] {
  assertImage(img, "flattenBookSpread");
  if (img.width < 8) fail("flattenBookSpread", "image too narrow");
  let src = img;
  const gx = Math.min(src.width - 2, Math.max(2, Math.round(opts.gutterX ?? findBookGutter(src).x)));
  if ((opts.shadow ?? "remove") === "remove") src = removeGutterShadow(src);
  const left = crop(src, { x: 0, y: 0, width: gx, height: src.height });
  const right = crop(src, { x: gx, y: 0, width: src.width - gx, height: src.height });
  const focalLength = opts.focalLength ?? Math.max(img.width, img.height);
  const cy = img.height / 2;
  const base: DewarpOptions = { ...opts, focalLength, cropToEdges: opts.cropToEdges ?? true };
  const pages: [RgbaImage, RgbaImage] = [
    dewarpPage(left, { ...base, nadir: { x: img.width / 2, y: cy } }),
    dewarpPage(right, { ...base, nadir: { x: img.width / 2 - gx, y: cy } }),
  ];
  // Fingers go last, on each flattened page: the crop has removed the desk first (a wooden desk
  // is skin-coloured, and painted over before the flattening it would be stretched into stripes
  // along the bottom of both pages instead of being cropped).
  return opts.fingers === "remove" ? [removeFingers(pages[0]), removeFingers(pages[1])] : pages;
}
