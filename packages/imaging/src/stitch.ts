/**
 * Long receipts captured in segments → one image (§8.2.2 收據).
 *
 * Every shot is rectified on its own, so neighbouring strips differ by a few per cent in scale,
 * by shear (the frame edge that cuts a strip is not a printed row) and by some perspective.
 * Per seam:
 * 1. coarse search, 64 px wide on lighting-normalized luma: overlap × vertical scale × shear by
 *    normalized cross-correlation; the few best overlaps stay candidates;
 * 2. block matching (≈256 px wide) inside each candidate overlap and a RANSAC homography
 *    between the strips; the candidate with the strongest block support wins;
 * 3. confidence drops when few blocks agree or another overlap fits almost as well (receipts
 *    repeat similar lines).
 * Strips are joined at a quiet row (between text lines) near the middle of the overlap; the
 * lower strip is aligned to the upper one at the seam and eased back to its own geometry below
 * it. A seam without a reliable match is reported (`ok: false`, confidence 0) and the two strips
 * are concatenated.
 */
import type { RgbaImage } from "./types.ts";
import { boxBlur } from "./internal/channel.ts";
import { native } from "./internal/native.ts";
import { resamplePlane } from "./internal/resample.ts";
import { assertImage, clamp, fail, lumaPlane, smoothstep } from "./internal/util.ts";

export interface StitchOptions {
  /** Smallest overlap tried, as a fraction of the shorter segment (default 0.03). */
  minOverlap?: number;
  /** Largest overlap tried, as a fraction of the shorter segment (default 0.85). */
  maxOverlap?: number;
  /**
   * Matches whose blocks correlate below this on average are rejected and the segments
   * concatenated (default 0.6).
   */
  minCorrelation?: number;
  /** Largest relative vertical scale difference searched between consecutive shots (default 0.08). */
  maxScale?: number;
}

export interface StitchSeam {
  /** Overlap in output rows between segment i and i + 1 (0 = no reliable match, concatenated). */
  overlap: number;
  /**
   * 0..1: how many matched blocks agree and how clearly this overlap beats every other one
   * (repetitive receipts); 0 when the strips were concatenated.
   */
  confidence: number;
  /** Vertical scale of segment i + 1 relative to segment i (both at the output width). */
  scale: number;
}

export interface StitchPlacement {
  /** Output rows [top, top + rows) come from this segment. */
  top: number;
  rows: number;
  /**
   * Output point (x, y) (continuous pixel coordinates) shows source point
   * (x · srcStepX, srcTop + (y − top) · srcStep), except in the first `blend` rows.
   */
  srcTop: number;
  srcStep: number;
  srcStepX: number;
  /**
   * Rows below `top` that ease from `align` into the map above: with r = y − top < blend and
   * w = smoothstep(r / blend) = t²(3 − 2t), the source point is (1 − w) · align(x, y) + w · (map above).
   */
  blend: number;
  /**
   * Output point → source point (3 × 3 homography, row-major) that lines this segment up with
   * the previous one at the seam; absent for the first segment and after a concatenation.
   */
  align?: number[];
}

export interface StitchResult {
  image: RgbaImage;
  /** Overlap in output rows between segment i and i+1 (0 = no match found, concatenated). */
  overlaps: number[];
  /** Correlation (−1..1) of each accepted match; 0 when concatenated. */
  scores: number[];
  /**
   * Every seam matched reliably. false: at least one pair of shots was concatenated or matched
   * ambiguously; ask for a retake with more overlap rather than trusting the result.
   */
  ok?: boolean;
  /** Per seam: overlap, confidence, relative scale. */
  seams?: StitchSeam[];
  /** Per segment: where its pixels ended up in the output. */
  placements?: StitchPlacement[];
}

type Mat = number[]; // 3 × 3, row-major

const COARSE = 64;
const FINE = 256;
/** Largest shear searched (rows of B per column), ≈ 5.7°. */
const MAX_SHEAR = 0.1;
/** Seams at or above this confidence count as reliable (`ok`). */
const OK_CONFIDENCE = 0.35;

interface Plane {
  p: Float32Array;
  w: number;
  h: number;
  /** Plane pixels per source pixel, horizontally and vertically. */
  kx: number;
  ky: number;
}

function plane(lum: Uint8Array, img: RgbaImage, width: number): Plane {
  const w = Math.max(2, Math.min(img.width, width));
  const h = Math.max(2, Math.round((img.height * w) / img.width));
  return { p: resamplePlane(lum, img.width, img.height, w, h), w, h, kx: w / img.width, ky: h / img.height };
}

/**
 * Coarse signature: luma minus its local mean (lighting and exposure drop out), smeared along
 * the rows so that the horizontal drift between shots (perspective, ≈ ±3 % of the width) does not
 * break the match.
 */
function signature(hpPlane: Plane): Plane {
  const { w, h } = hpPlane;
  const hp = hpPlane.p;
  const r = Math.max(1, Math.round(w / 24));
  const p = new Float32Array(hp.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      let c = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) {
        s += hp[row + k];
        c++;
      }
      p[row + x] = s / c;
    }
  }
  return { ...hpPlane, p };
}

/** Luma minus its local mean: lighting and exposure drop out. */
function highPass(pl: Plane): Plane {
  const mean = boxBlur(pl.p, pl.w, pl.h, Math.max(2, Math.round(pl.w / 8)));
  const p = new Float32Array(pl.p.length);
  for (let i = 0; i < p.length; i++) p[i] = pl.p[i] - mean[i];
  return { ...pl, p };
}

/**
 * Horizontal offset (coarse pixels, B − A) of a coarse candidate, from the unsmeared signatures:
 * shots rotated against each other also shift sideways in the overlap.
 */
function xOffset(a: Plane, b: Plane, c: Candidate): number {
  const F = a.w;
  const T = Math.max(1, Math.round(0.1 * F));
  const xc = F / 2;
  const rows = Math.min(c.o, Math.floor((b.h - 1) * c.s));
  if (rows < 2) return 0;
  // B under the candidate's scale and shear
  const bs = new Float32Array(rows * F);
  for (let r = 0; r < rows; r++) {
    for (let x = 0; x < F; x++) {
      const yy = clamp(r / c.s + c.g * (x + 0.5 - xc), 0, b.h - 1);
      const y0 = Math.min(b.h - 2, Math.floor(yy));
      const f = yy - y0;
      bs[r * F + x] = b.p[y0 * F + x] * (1 - f) + b.p[(y0 + 1) * F + x] * f;
    }
  }
  const aStart = (a.h - c.o) * F;
  const score = (t: number) => {
    let sa = 0;
    let sb = 0;
    let saa = 0;
    let sbb = 0;
    let sab = 0;
    let n = 0;
    for (let r = 0; r < rows; r++) {
      for (let x = Math.max(0, -t); x < Math.min(F, F - t); x++) {
        const va = a.p[aStart + r * F + x];
        const vb = bs[r * F + x + t];
        sa += va;
        sb += vb;
        saa += va * va;
        sbb += vb * vb;
        sab += va * vb;
        n++;
      }
    }
    const d = (saa - (sa * sa) / n) * (sbb - (sb * sb) / n);
    return d > 0 ? (sab - (sa * sb) / n) / Math.sqrt(d) : -2;
  };
  const v = Float32Array.from({ length: 2 * T + 1 }, (_, k) => score(k - T));
  let best = T;
  for (let k = 0; k <= 2 * T; k++) if (v[k] > v[best]) best = k;
  if (v[best] < v[T] + 0.02) return 0;
  let sub = 0;
  if (best > 0 && best < 2 * T) {
    const d = v[best - 1] - 2 * v[best] + v[best + 1];
    if (d < 0) sub = clamp((0.5 * (v[best - 1] - v[best + 1])) / d, -0.5, 0.5);
  }
  return best - T + sub;
}

function apply(m: Mat, x: number, y: number): [number, number] {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

function mul(a: Mat, b: Mat): Mat {
  const r = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
}

function invert(m: Mat): Mat | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** Gaussian elimination with partial pivoting; null when singular. */
function solve(M: number[][], v: number[]): number[] | null {
  const n = v.length;
  const a = M.map((row, i) => [...row, v[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-10) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = c + 1; r < n; r++) {
      const f = a[r][c] / a[c][c];
      if (f !== 0) for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = a[r][n];
    for (let k = r + 1; k < n; k++) s -= a[r][k] * x[k];
    x[r] = s / a[r][r];
  }
  return x;
}

// ---------------------------------------------------------------------------------------------
// 1. Coarse search

interface Candidate {
  /** Overlap in rows of the coarse A plane. */
  o: number;
  /** B row = (A row − (hA − o)) / s + g · (x − w/2), coarse plane units. */
  s: number;
  g: number;
  score: number;
}

function coarseSearch(a: Plane, b: Plane, opts: Required<StitchOptions>): Candidate[] {
  const F = a.w;
  const ha = a.h;
  const hb = b.h;
  const minH = Math.min(ha, hb);
  const lo = Math.max(2, Math.round(opts.minOverlap * minH));
  const hi = Math.max(lo, Math.floor(opts.maxOverlap * minH));
  // sums over the last o rows of A
  const sa1 = new Float64Array(ha + 1);
  const sa2 = new Float64Array(ha + 1);
  for (let o = 1; o <= ha; o++) {
    const row = (ha - o) * F;
    let s1 = 0;
    let s2 = 0;
    for (let x = 0; x < F; x++) {
      const v = a.p[row + x];
      s1 += v;
      s2 += v * v;
    }
    sa1[o] = sa1[o - 1] + s1;
    sa2[o] = sa2[o - 1] + s2;
  }
  const best = new Float32Array(hi + 1).fill(-2);
  const bestS = new Float32Array(hi + 1);
  const bestG = new Float32Array(hi + 1);
  const nS = Math.round(opts.maxScale / 0.02);
  const G = Math.max(1, Math.round((MAX_SHEAR * F) / 2));
  const xc = F / 2;
  const bs = new Float32Array(F * (Math.floor((hb - 1) * (1 + opts.maxScale)) + 2));
  const sb1 = new Float64Array(bs.length / F + 1);
  const sb2 = new Float64Array(bs.length / F + 1);
  for (let si = -nS; si <= nS; si++) {
    const s = nS > 0 ? 1 + (si * opts.maxScale) / nS : 1;
    const hbs = Math.floor((hb - 1) * s) + 1;
    const top = Math.min(hi, hbs);
    if (top < lo) continue;
    for (let gi = -G; gi <= G; gi++) {
      const g = (2 * gi) / F;
      for (let r = 0; r < hbs; r++) {
        for (let x = 0; x < F; x++) {
          const yy = clamp(r / s + g * (x + 0.5 - xc), 0, hb - 1);
          const y0 = Math.min(hb - 2, Math.floor(yy));
          const f = yy - y0;
          bs[r * F + x] = b.p[y0 * F + x] * (1 - f) + b.p[(y0 + 1) * F + x] * f;
        }
      }
      for (let r = 0; r < top; r++) {
        let s1 = 0;
        let s2 = 0;
        for (let x = 0; x < F; x++) {
          const v = bs[r * F + x];
          s1 += v;
          s2 += v * v;
        }
        sb1[r + 1] = sb1[r] + s1;
        sb2[r + 1] = sb2[r] + s2;
      }
      for (let o = lo; o <= top; o++) {
        const n = o * F;
        const va = sa2[o] - (sa1[o] * sa1[o]) / n;
        const vb = sb2[o] - (sb1[o] * sb1[o]) / n;
        // texture in both overlaps (std ≥ 2 levels after normalization), else any offset "matches"
        if (va < 4 * n || vb < 4 * n) continue;
        const aStart = (ha - o) * F;
        let sab = 0;
        for (let k = 0; k < n; k++) sab += a.p[aStart + k] * bs[k];
        const v = (sab - (sa1[o] * sb1[o]) / n) / Math.sqrt(va * vb);
        if (v > best[o]) {
          best[o] = v;
          bestS[o] = s;
          bestG[o] = g;
        }
      }
    }
  }
  // local maxima over the overlap, strongest first, apart by ≥ 8 % of the overlap
  const peaks: Candidate[] = [];
  for (let o = lo; o <= hi; o++) {
    const v = best[o];
    if (v <= -2) continue;
    if ((o > lo && best[o - 1] > v) || (o < hi && best[o + 1] >= v)) continue;
    peaks.push({ o, s: bestS[o], g: bestG[o], score: v });
  }
  peaks.sort((p, q) => q.score - p.score);
  const out: Candidate[] = [];
  for (const p of peaks) {
    if (out.every((q) => Math.abs(q.o - p.o) > Math.max(2, 0.08 * q.o))) out.push(p);
    if (out.length === 3) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// 2. Block matching + homography

interface Pair {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  ncc: number;
}

interface Fit {
  H: Mat;
  inliers: number;
  blocks: number;
  ncc: number;
  support: number;
}

/**
 * Blocks on a grid over A's part of the overlap ([yTop, yBot) rows of the fine A plane). Each is
 * compared with B resampled around the position `predict` gives, through the local Jacobian of
 * `predict` (so shear, rotation and scale inside a block do not blur the correlation), at whole
 * pixel offsets up to ±R, refined to sub-pixel.
 */
function matchBlocks(
  A: Plane,
  B: Plane,
  yTop: number,
  yBot: number,
  predict: (x: number, y: number) => [number, number],
  R: number,
  maxRows: number,
  tried: { n: number } = { n: 0 },
): Pair[] {
  const span = yBot - yTop;
  let bw = clamp(Math.round(A.w / 8), 8, 32);
  // (B starts at the top of the overlap: leave room to search above and below)
  const bh = Math.min(bw, Math.floor(span) - 10);
  if (bh < 8) return [];
  const rowsN = clamp(Math.floor((span - bh) / (bh / 2)) + 1, 1, maxRows);
  // thin overlaps get more, narrower blocks per row
  const cols = clamp(Math.round(24 / rowsN), 6, 10);
  bw = Math.max(8, Math.min(bw, Math.floor(A.w / cols) - 2));
  const n = bw * bh;
  const pw = bw + 2 * R;
  const ph = bh + 2 * R;
  const za = new Float32Array(n);
  const patch = new Float32Array(pw * ph);
  const s1 = new Float64Array((pw + 1) * (ph + 1));
  const s2 = new Float64Array((pw + 1) * (ph + 1));
  const scores = new Float32Array((2 * R + 1) * (2 * R + 1));
  const out: Pair[] = [];
  for (let ry = 0; ry < rowsN; ry++) {
    const cy = rowsN === 1 ? (yTop + yBot) / 2 : yTop + 1 + bh / 2 + ((span - 2 - bh) * ry) / (rowsN - 1);
    for (let cx = 0; cx < cols; cx++) {
      const ccx = ((cx + 0.5) * A.w) / cols;
      const ax0 = Math.round(ccx - bw / 2);
      const ay0 = Math.round(cy - bh / 2);
      if (ax0 < 0 || ay0 < 0 || ax0 + bw > A.w || ay0 + bh > A.h) continue;
      let sa = 0;
      let saa = 0;
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          const v = A.p[(ay0 + y) * A.w + ax0 + x];
          sa += v;
          saa += v * v;
        }
      }
      const va = saa - (sa * sa) / n;
      if (va < 36 * n) continue; // flat paper: std < 6 levels
      tried.n++;
      const ma = sa / n;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) za[y * bw + x] = A.p[(ay0 + y) * A.w + ax0 + x] - ma;
      // B around the predicted centre, through the local Jacobian [a b; c d]
      const acx = ax0 + bw / 2;
      const acy = ay0 + bh / 2;
      const [px, py] = predict(acx, acy);
      const [qx, qy] = predict(acx + 1, acy);
      const [rx, ry2] = predict(acx, acy + 1);
      const ja = qx - px;
      const jc = qy - py;
      const jb = rx - px;
      const jd = ry2 - py;
      const inB = (u: number, v: number) => {
        const x = px + ja * u + jb * v;
        const y = py + jc * u + jd * v;
        return x >= 0 && y >= 0 && x <= B.w && y <= B.h;
      };
      for (let j = 0; j < ph; j++) {
        const v = j + 0.5 - ph / 2;
        for (let i = 0; i < pw; i++) {
          const u = i + 0.5 - pw / 2;
          const x = clamp(px + ja * u + jb * v - 0.5, 0, B.w - 1);
          const y = clamp(py + jc * u + jd * v - 0.5, 0, B.h - 1);
          const x0 = Math.min(B.w - 2, Math.floor(x));
          const y0 = Math.min(B.h - 2, Math.floor(y));
          const fx = x - x0;
          const fy = y - y0;
          const k = y0 * B.w + x0;
          const t = B.p[k] + (B.p[k + 1] - B.p[k]) * fx;
          const btm = B.p[k + B.w] + (B.p[k + B.w + 1] - B.p[k + B.w]) * fx;
          patch[j * pw + i] = t + (btm - t) * fy;
        }
      }
      for (let j = 0; j < ph; j++) {
        let r1 = 0;
        let r2 = 0;
        for (let i = 0; i < pw; i++) {
          const v = patch[j * pw + i];
          r1 += v;
          r2 += v * v;
          s1[(j + 1) * (pw + 1) + i + 1] = s1[j * (pw + 1) + i + 1] + r1;
          s2[(j + 1) * (pw + 1) + i + 1] = s2[j * (pw + 1) + i + 1] + r2;
        }
      }
      let bestV = -2;
      let bdx = 0;
      let bdy = 0;
      scores.fill(-2);
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          // the block at this offset must lie inside B
          const u0 = dx - bw / 2;
          const v0 = dy - bh / 2;
          if (!inB(u0, v0) || !inB(u0 + bw, v0) || !inB(u0, v0 + bh) || !inB(u0 + bw, v0 + bh)) continue;
          const x0 = R + dx;
          const y0 = R + dy;
          const W1 = pw + 1;
          const i00 = y0 * W1 + x0;
          const i11 = (y0 + bh) * W1 + x0 + bw;
          const i01 = y0 * W1 + x0 + bw;
          const i10 = (y0 + bh) * W1 + x0;
          const sb = s1[i11] - s1[i01] - s1[i10] + s1[i00];
          const vb = s2[i11] - s2[i01] - s2[i10] + s2[i00] - (sb * sb) / n;
          if (vb < 4 * n) continue;
          let cross = 0;
          for (let y = 0; y < bh; y++) {
            const rb = (y0 + y) * pw + x0;
            const ra = y * bw;
            for (let x = 0; x < bw; x++) cross += za[ra + x] * patch[rb + x];
          }
          const v = cross / Math.sqrt(va * vb);
          scores[(dy + R) * (2 * R + 1) + dx + R] = v;
          if (v > bestV) {
            bestV = v;
            bdx = dx;
            bdy = dy;
          }
        }
      }
      if (bestV < 0.5) continue;
      // a clear peak: the best score away from it must be lower (random texture and repeated
      // glyphs give many similar peaks)
      let away = -2;
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          if (Math.abs(dx - bdx) <= 2 && Math.abs(dy - bdy) <= 2) continue;
          const v = scores[(dy + R) * (2 * R + 1) + dx + R];
          if (v > away) away = v;
        }
      }
      if (bestV - away < 0.05) continue;
      // sub-pixel peak (parabola per axis)
      const at = (dx: number, dy: number) =>
        Math.abs(dx) > R || Math.abs(dy) > R ? -2 : scores[(dy + R) * (2 * R + 1) + dx + R];
      const sub = (l: number, c: number, r: number) => {
        if (l <= -2 || r <= -2) return 0;
        const d = l - 2 * c + r;
        return d < 0 ? clamp((0.5 * (l - r)) / d, -0.5, 0.5) : 0;
      };
      const l = at(bdx - 1, bdy);
      const r = at(bdx + 1, bdy);
      const t = at(bdx, bdy - 1);
      const btm = at(bdx, bdy + 1);
      // the peak must be interior: at the edge of the window or of B it may lie beyond
      if (l <= -2 || r <= -2 || t <= -2 || btm <= -2) {
        tried.n--;
        continue;
      }
      const u = bdx + sub(l, bestV, r);
      const v = bdy + sub(t, bestV, btm);
      out.push({ ax: acx, ay: acy, bx: px + ja * u + jb * v, by: py + jc * u + jd * v, ncc: bestV });
    }
  }
  return out;
}

/** Least-squares homography (h33 = 1) on normalized points; null when degenerate. */
function fitHomography(P: Pair[], idx: number[]): Mat | null {
  if (idx.length < 4) return null;
  let max = 0;
  let may = 0;
  let mbx = 0;
  let mby = 0;
  for (const i of idx) {
    max += P[i].ax;
    may += P[i].ay;
    mbx += P[i].bx;
    mby += P[i].by;
  }
  max /= idx.length;
  may /= idx.length;
  mbx /= idx.length;
  mby /= idx.length;
  let da = 0;
  let db = 0;
  for (const i of idx) {
    da += Math.hypot(P[i].ax - max, P[i].ay - may);
    db += Math.hypot(P[i].bx - mbx, P[i].by - mby);
  }
  const sa = da > 1e-9 ? (Math.SQRT2 * idx.length) / da : 1;
  const sb = db > 1e-9 ? (Math.SQRT2 * idx.length) / db : 1;
  const M: number[][] = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
  const v = new Array<number>(8).fill(0);
  const add = (row: number[], rhs: number) => {
    for (let r = 0; r < 8; r++) {
      if (row[r] === 0) continue;
      for (let c = 0; c < 8; c++) M[r][c] += row[r] * row[c];
      v[r] += row[r] * rhs;
    }
  };
  for (const i of idx) {
    const x = (P[i].ax - max) * sa;
    const y = (P[i].ay - may) * sa;
    const u = (P[i].bx - mbx) * sb;
    const w = (P[i].by - mby) * sb;
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    add([0, 0, 0, x, y, 1, -w * x, -w * y], w);
  }
  const h = solve(M, v);
  if (!h || h.some((q) => !Number.isFinite(q))) return null;
  const Hn: Mat = [...h, 1];
  const Ta: Mat = [sa, 0, -sa * max, 0, sa, -sa * may, 0, 0, 1];
  const TbInv: Mat = [1 / sb, 0, mbx, 0, 1 / sb, mby, 0, 0, 1];
  const H = mul(TbInv, mul(Hn, Ta));
  return H.map((q) => q / H[8]);
}

/** Least-squares affine map A → B. */
function fitAffine(P: Pair[], idx: number[]): Mat | null {
  if (idx.length < 3) return null;
  const M: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const vx = [0, 0, 0];
  const vy = [0, 0, 0];
  for (const i of idx) {
    const row = [P[i].ax, P[i].ay, 1];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) M[r][c] += row[r] * row[c];
      vx[r] += row[r] * P[i].bx;
      vy[r] += row[r] * P[i].by;
    }
  }
  const px = solve(M, vx);
  const py = solve(M, vy);
  return px && py ? [px[0], px[1], px[2], py[0], py[1], py[2], 0, 0, 1] : null;
}

interface Region {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * A map between neighbouring shots is plausible when, all over the overlap, columns map about
 * 1:1, rows scale within the searched range, the shear stays small and the projective
 * denominator varies by less than ±20 %.
 */
function plausible(H: Mat, r: Region, opts: Required<StitchOptions>): boolean {
  for (const x of [r.x0, (r.x0 + r.x1) / 2, r.x1]) {
    for (const y of [r.y0, (r.y0 + r.y1) / 2, r.y1]) {
      const den = H[6] * x + H[7] * y + H[8];
      if (den < 0.8 || den > 1.25) return false;
      const [u0, v0] = apply(H, x, y);
      const [u1, v1] = apply(H, x + 1, y);
      const [u2, v2] = apply(H, x, y + 1);
      if (Math.abs(u1 - u0 - 1) > 0.12 || Math.abs(v2 - v0 - 1) > 1.5 * opts.maxScale + 0.02) return false;
      if (Math.abs(v1 - v0) > 1.5 * MAX_SHEAR || Math.abs(u2 - u0) > 1.5 * MAX_SHEAR) return false;
    }
  }
  return true;
}

/**
 * RANSAC over block pairs, then the simplest model that explains the inliers about as well:
 * shift, affine, or (with ≥ 12 inliers spread over the overlap) a homography.
 */
function robustFit(P: Pair[], thr: number, region: Region, opts: Required<StitchOptions>): { H: Mat; inl: number[] } | null {
  if (P.length < 4) return null;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const p of P) {
    yMin = Math.min(yMin, p.ay);
    yMax = Math.max(yMax, p.ay);
  }
  // blocks in one thin band cannot tell scale (or perspective): shift and shear only
  const thin = yMax - yMin < 0.12 * (region.x1 - region.x0);
  const inliers = (H: Mat) => {
    const r: number[] = [];
    for (let i = 0; i < P.length; i++) {
      const [x, y] = apply(H, P[i].ax, P[i].ay);
      if (Math.hypot(x - P[i].bx, y - P[i].by) <= thr) r.push(i);
    }
    return r;
  };
  let seed = 0x2545f491;
  const rnd = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  let best: number[] = [];
  const k = thin ? 2 : 4;
  for (let it = 0; it < 150 && best.length < P.length; it++) {
    const pick = new Set<number>();
    while (pick.size < k) pick.add(rnd(P.length));
    const H = thin ? fitShear(P, [...pick]) : fitHomography(P, [...pick]);
    if (!H || !plausible(H, region, opts)) continue;
    const inl = inliers(H);
    if (inl.length > best.length) best = inl;
  }
  if (best.length < 4) return null;
  const fitKind = (kind: number, idx: number[]) =>
    kind === 0 ? fitShift(P, idx) : kind === 1 ? fitShear(P, idx) : kind === 2 ? fitAffine(P, idx) : fitHomography(P, idx);
  const kinds = thin ? [0, 1] : best.length >= 12 ? [0, 1, 2, 3] : [0, 1, 2];
  let result: { H: Mat; inl: number[] } | null = null;
  for (let round = 0; round < 3; round++) {
    const models = kinds.map((k) => fitKind(k, best));
    const errs = models.map((m) => (m && plausible(m, region, opts) ? rms(m, P, best) : Infinity));
    const minErr = Math.min(...errs);
    if (!Number.isFinite(minErr)) return result;
    const pick = errs.findIndex((e) => e <= minErr + 0.25);
    const M = models[pick] as Mat;
    const inl = inliers(M);
    if (inl.length < 4) return result;
    result = { H: M, inl };
    if (inl.length === best.length && inl.every((v, i) => v === best[i])) break;
    best = inl;
  }
  return result;
}

/** Shift plus vertical shear: x' = x + tx, y' = y + g x + ty. */
function fitShear(P: Pair[], idx: number[]): Mat {
  let mx = 0;
  let tx = 0;
  let dy = 0;
  for (const i of idx) {
    mx += P[i].ax;
    tx += P[i].bx - P[i].ax;
    dy += P[i].by - P[i].ay;
  }
  mx /= idx.length;
  tx /= idx.length;
  dy /= idx.length;
  let sxx = 0;
  let sxy = 0;
  for (const i of idx) {
    const d = P[i].ax - mx;
    sxx += d * d;
    sxy += d * (P[i].by - P[i].ay - dy);
  }
  const g = sxx > 1e-6 ? sxy / sxx : 0;
  return [1, 0, tx, g, 1, dy - g * mx, 0, 0, 1];
}

/** Mean displacement (pure shift). */
function fitShift(P: Pair[], idx: number[]): Mat {
  let tx = 0;
  let ty = 0;
  for (const i of idx) {
    tx += P[i].bx - P[i].ax;
    ty += P[i].by - P[i].ay;
  }
  return [1, 0, tx / idx.length, 0, 1, ty / idx.length, 0, 0, 1];
}

function rms(H: Mat, P: Pair[], idx: number[]): number {
  let s = 0;
  for (const i of idx) {
    const [x, y] = apply(H, P[i].ax, P[i].ay);
    s += (x - P[i].bx) ** 2 + (y - P[i].by) ** 2;
  }
  return Math.sqrt(s / Math.max(1, idx.length));
}

interface SeamMatch {
  /** Source pixels of A → source pixels of B. */
  H: Mat;
  score: number;
}

/** One input strip with the planes the matcher needs (computed once, shared by both seams). */
interface Shot {
  img: RgbaImage;
  lum: Uint8Array;
  /** High-passed coarse luma, and the same smeared along the rows (for the overlap search). */
  coarseHp: Plane;
  coarse: Plane;
  fine: Plane;
  energy?: Float32Array;
}

/** Coarse candidates → block support → the best homography between A and B, with confidence. */
function matchPair(a: Shot, b: Shot, opts: Required<StitchOptions>): { match: SeamMatch | null; confidence: number } {
  const ca = a.coarse;
  const cb = b.coarse;
  const F = ca.w;
  const cands = coarseSearch(ca, cb, opts).filter((c) => c.score >= 0.5 * opts.minCorrelation);
  if (!cands.length) return { match: null, confidence: 0 };
  const fa = a.fine;
  const fb = b.fine;
  const R = Math.max(4, Math.round(fb.w / 32));
  const thr = 1.5; // fine-plane pixels
  const fits: Fit[] = [];
  const rA = fa.ky / ca.ky;
  const rB = fb.ky / cb.ky;
  const rX = fa.kx / ca.kx;
  // Pairs are fitted in "normalized" units, source pixels × F1 / width on both axes, where two
  // shots of the same scale differ by a pure shift (fine-plane rows are rounded per shot).
  const nA = fa.kx / fa.ky;
  const nB = fb.kx / fb.ky;
  const norm = (P: Pair[]) => P.map((p) => ({ ...p, ay: p.ay * nA, by: p.by * nB }));
  for (const c of cands) {
    // coarse model in fine-plane units: B row = (A row − (hA − o)) / s + g (x − w/2)
    const tx = xOffset(a.coarseHp, b.coarseHp, c);
    const predict = (x: number, y: number): [number, number] => {
      const ybc = (y / rA - (ca.h - c.o)) / c.s + c.g * (x / rX - F / 2);
      return [x + tx * rX, ybc * rB];
    };
    const yTop = Math.max(0, (ca.h - c.o) * rA);
    const region: Region = { x0: 0, x1: fa.w, y0: yTop * nA, y1: fa.h * nA };
    // a few block rows with a wide search screen the candidate, then a full grid, tight search
    const first = robustFit(norm(matchBlocks(fa, fb, yTop, fa.h, predict, R, 4)), thr, region, opts);
    if (!first) continue;
    const H1 = first.H;
    const tried = { n: 0 };
    const pairs = norm(
      matchBlocks(fa, fb, yTop, fa.h, (x, y) => {
        const [u, v] = apply(H1, x, y * nA);
        return [u, v / nB];
      }, Math.max(2, Math.round(R / 3)), 10, tried),
    );
    const fit = robustFit(pairs, thr, region, opts);
    if (!fit) continue;
    let ncc = 0;
    for (const i of fit.inl) ncc += pairs[i].ncc;
    ncc /= fit.inl.length;
    // normalized map → source-pixel map
    const Sa: Mat = [fa.kx, 0, 0, 0, fa.kx, 0, 0, 0, 1];
    const SbInv: Mat = [1 / fb.kx, 0, 0, 0, 1 / fb.kx, 0, 0, 0, 1];
    fits.push({ H: mul(SbInv, mul(fit.H, Sa)), inliers: fit.inl.length, blocks: tried.n, ncc, support: ncc * fit.inl.length });
  }
  // most textured blocks of a true overlap agree; chance matches convince only a few
  const good = fits.filter((f) => f.inliers >= 6 && f.inliers >= 0.5 * f.blocks && f.ncc >= opts.minCorrelation);
  if (!good.length) return { match: null, confidence: 0 };
  good.sort((p, q) => q.support - p.support);
  const best = good[0];
  let second = 0;
  for (const f of fits) if (f !== best) second = Math.max(second, f.support);
  const confidence =
    clamp((best.inliers - 3) / 8, 0, 1) *
    clamp((best.inliers / best.blocks - 0.4) / 0.4, 0, 1) *
    clamp((best.ncc - opts.minCorrelation) / 0.2, 0, 1) *
    clamp((1 - second / best.support) / 0.3, 0, 1);
  return { match: { H: best.H, score: best.ncc }, confidence };
}

// ---------------------------------------------------------------------------------------------
// 3. Composition

/** Gradient energy |dx| + |dy| of a plane. */
function energy(pl: Plane): Float32Array {
  const e = new Float32Array(pl.w * pl.h);
  for (let y = 0; y + 1 < pl.h; y++) {
    for (let x = 0; x + 1 < pl.w; x++) {
      const i = y * pl.w + x;
      e[i] = Math.abs(pl.p[i + 1] - pl.p[i]) + Math.abs(pl.p[i + pl.w] - pl.p[i]);
    }
  }
  return e;
}

/** Row of A (source pixels) in [lo, hi] where the seam crosses the least ink in A and in B. */
function quietRow(a: Shot, b: Shot, H: Mat, lo: number, hi: number, mid: number): number {
  const fa = a.fine;
  const fb = b.fine;
  a.energy ??= energy(fa);
  b.energy ??= energy(fb);
  const ea = a.energy;
  const eb = b.energy;
  const sample = (pl: Plane, e: Float32Array, x: number, y: number) => {
    const xi = clamp(Math.floor(x * pl.kx), 0, pl.w - 1);
    const yi = clamp(Math.floor(y * pl.ky), 0, pl.h - 1);
    return e[yi * pl.w + xi];
  };
  const step = 1 / fa.ky;
  let best = mid;
  let bestCost = Infinity;
  for (let y = lo; y <= hi; y += step) {
    let cost = 0;
    for (let i = 0; i < fa.w; i += 2) {
      const x = (i + 0.5) / fa.kx;
      cost += sample(fa, ea, x, y) + sample(fa, ea, x, y - step) + sample(fa, ea, x, y + step);
      const [bx, by] = apply(H, x, y);
      cost += sample(fb, eb, bx, by);
    }
    cost *= 1 + (0.5 * Math.abs(y - mid)) / Math.max(1, hi - lo);
    if (cost < bestCost) {
      bestCost = cost;
      best = y;
    }
  }
  return best;
}

/** Adds weight × the bilinear sample at continuous point (x, y), edges clamped, to acc[0..3]. */
function sampleAdd(src: RgbaImage, x: number, y: number, acc: Float32Array, weight: number): void {
  const w = src.width;
  const fx = clamp(x - 0.5, 0, w - 1);
  const fy = clamp(y - 0.5, 0, src.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(src.height - 1, y0 + 1);
  const ax = fx - x0;
  const ay = fy - y0;
  const d = src.data;
  const i00 = (y0 * w + x0) * 4;
  const i01 = (y0 * w + x1) * 4;
  const i10 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  for (let c = 0; c < 4; c++) {
    const t = d[i00 + c] + (d[i01 + c] - d[i00 + c]) * ax;
    const b = d[i10 + c] + (d[i11 + c] - d[i10 + c]) * ax;
    acc[c] += (t + (b - t) * ay) * weight;
  }
}

/** A pure shift by whole rows when H is one within 0.3 px (same widths): no resampling blur. */
function snap(H: Mat, A: RgbaImage, B: RgbaImage, yLo: number): Mat {
  if (A.width !== B.width) return H;
  const yc = (yLo + A.height) / 2;
  const ty = Math.round(apply(H, A.width / 2, yc)[1] - yc);
  for (const [x, y] of [
    [0, yLo],
    [A.width, yLo],
    [0, A.height],
    [A.width, A.height],
  ]) {
    const [bx, by] = apply(H, x, y);
    if (Math.abs(bx - x) > 0.3 || Math.abs(by - (y + ty)) > 0.3) return H;
  }
  return [1, 0, 0, 0, 1, ty, 0, 0, 1];
}

export function stitchVerticalDetailed(images: RgbaImage[], options: StitchOptions = {}): StitchResult {
  if (!images.length) fail("stitchVertical", "no images");
  images.forEach((im, i) => assertImage(im, `stitchVertical[${i}]`));
  const opts: Required<StitchOptions> = {
    minOverlap: options.minOverlap ?? 0.03,
    maxOverlap: options.maxOverlap ?? 0.85,
    minCorrelation: options.minCorrelation ?? 0.6,
    maxScale: clamp(options.maxScale ?? 0.08, 0, 0.3),
  };
  const done = native()?.stitched(images, opts);
  if (done) return { ...done, ok: isOk(done.seams) };
  const n = images.length;
  const W = images[0].width;
  const minW = Math.min(...images.map((im) => im.width));
  const shots: Shot[] = images.map((img) => {
    const lum = lumaPlane(img);
    const coarseHp = highPass(plane(lum, img, Math.min(COARSE, minW)));
    return { img, lum, coarseHp, coarse: signature(coarseHp), fine: plane(lum, img, Math.min(FINE, minW)) };
  });
  const fx = images.map((im) => im.width / W);
  // segment i: output rows [top, top + rows) show source row srcTop + (y − top) · srcStep
  const top: number[] = [0];
  const srcTop: number[] = [0];
  const srcStep: number[] = [fx[0]];
  const rows: number[] = [];
  const seamMap: (Mat | null)[] = [null];
  const overlaps: number[] = [];
  const scores: number[] = [];
  const seams: StitchSeam[] = [];
  const own = (i: number, y: number) => srcTop[i] + (y - top[i]) * srcStep[i];
  for (let i = 0; i + 1 < n; i++) {
    const A = images[i];
    const B = images[i + 1];
    const { match, confidence } = matchPair(shots[i], shots[i + 1], opts);
    let H = match?.H ?? null;
    let ya0 = A.height;
    if (H) {
      // the row of A that B's first row covers (centre column)
      const Hi = invert(H);
      ya0 = Hi ? apply(Hi, (W / 2) * fx[i + 1], 0)[1] : A.height;
      if (!(ya0 > 0 && ya0 < A.height - 1)) H = null;
    }
    if (!H || !match) {
      rows.push(Math.max(0, Math.floor((A.height - srcTop[i]) / srcStep[i] + 1e-6)));
      top.push(top[i] + rows[i]);
      srcTop.push(0);
      srcStep.push(fx[i + 1]);
      seamMap.push(null);
      overlaps.push(0);
      scores.push(0);
      seams.push({ overlap: 0, confidence: 0, scale: 1 });
      continue;
    }
    H = snap(H, A, B, ya0);
    const oA = A.height - ya0;
    const mid = ya0 + oA / 2;
    const yCut = quietRow(shots[i], shots[i + 1], H, mid - oA / 4, mid + oA / 4, mid);
    const Ys = Math.max(top[i] + 1, Math.round(top[i] + (yCut - srcTop[i]) / srcStep[i]));
    rows.push(Ys - top[i]);
    top.push(Ys);
    const xA = (W / 2) * fx[i];
    const yA = own(i, Ys);
    const yB = apply(H, xA, yA)[1];
    const yB2 = apply(H, xA, yA + srcStep[i])[1];
    srcTop.push(yB);
    srcStep.push(yB2 - yB);
    // output → segment i (its own map) → H: where B's pixels must come from at the seam
    seamMap.push(mul(H, [fx[i], 0, 0, 0, srcStep[i], srcTop[i] - top[i] * srcStep[i], 0, 0, 1]));
    const overlap = Math.round(oA / srcStep[i]);
    overlaps.push(overlap);
    scores.push(match.score);
    seams.push({
      overlap,
      confidence: Math.round(confidence * 1000) / 1000,
      scale: Math.round(((yB2 - yB) / srcStep[i]) * (fx[i] / fx[i + 1]) * 10000) / 10000,
    });
  }
  rows.push(Math.max(0, Math.floor((images[n - 1].height - srcTop[n - 1]) / srcStep[n - 1] + 1e-6)));
  const Hout = top[n - 1] + rows[n - 1];
  const out = new Uint8ClampedArray(W * Hout * 4);
  // below a matched seam the alignment eases into the segment's own map over D rows; across the
  // seam the two shots cross-fade over ±fade rows (they rarely share exposure)
  const D = seamMap.map((m, i) => {
    if (!m) return 0;
    // nothing to ease when the seam map is the segment's own map (e.g. exact crops)
    const ownMap = [fx[i], 0, 0, 0, srcStep[i], srcTop[i] - top[i] * srcStep[i], 0, 0, 1];
    if (m.every((v, k) => Math.abs(v - ownMap[k]) < 1e-9)) return 0;
    return Math.round(Math.min(0.5 * rows[i], Math.max(32, 0.5 * W)));
  });
  const fade = seamMap.map((m, i) => {
    if (!m) return 0;
    let aboveB = Infinity;
    for (const x of [0, W / 2, W]) aboveB = Math.min(aboveB, apply(m, x, top[i])[1] / srcStep[i]);
    const belowA = (images[i - 1].height - own(i - 1, top[i])) / srcStep[i - 1];
    return Math.max(0, Math.floor(Math.min(clamp(0.04 * W, 4, 40), aboveB - 2, belowA - 2, rows[i - 1] / 2, rows[i] / 2)));
  });
  const pt: [number, number] = [0, 0];
  const point = (i: number, x: number, y: number): [number, number] => {
    const sx = x * fx[i];
    const sy = own(i, y);
    const m = seamMap[i];
    const r = y - top[i];
    if (!m || r >= D[i]) {
      pt[0] = sx;
      pt[1] = sy;
      return pt;
    }
    const [hx, hy] = apply(m, x, y);
    const w = r <= 0 ? 0 : smoothstep(0, 1, r / D[i]);
    pt[0] = hx + (sx - hx) * w;
    pt[1] = hy + (sy - hy) * w;
    return pt;
  };
  const acc = new Float32Array(4);
  const placements: StitchPlacement[] = [];
  for (let i = 0; i < n; i++) {
    const src = images[i];
    const wholeRows = fx[i] === 1 && srcStep[i] === 1 && Number.isInteger(srcTop[i]);
    for (let r = 0; r < rows[i]; r++) {
      const y = top[i] + r;
      const o = y * W * 4;
      const yc = y + 0.5;
      // the neighbour to cross-fade with and its weight
      let j = -1;
      let t = 0;
      if (fade[i] > 0 && r < fade[i]) {
        j = i - 1;
        t = 0.5 - (r + 0.5) / (2 * fade[i]);
      } else if (i + 1 < n && fade[i + 1] > 0 && rows[i] - r <= fade[i + 1]) {
        j = i + 1;
        t = 0.5 - (rows[i] - r - 0.5) / (2 * fade[i + 1]);
      }
      if (j < 0 && wholeRows && (!seamMap[i] || r >= D[i])) {
        const sr = clamp(Math.floor(own(i, yc)), 0, src.height - 1);
        out.set(src.data.subarray(sr * W * 4, (sr + 1) * W * 4), o);
        continue;
      }
      for (let x = 0; x < W; x++) {
        const xc = x + 0.5;
        acc.fill(0);
        const p = point(i, xc, yc);
        sampleAdd(src, p[0], p[1], acc, 1 - t);
        if (j >= 0) {
          const q = point(j, xc, yc);
          sampleAdd(images[j], q[0], q[1], acc, t);
        }
        const k = o + x * 4;
        out[k] = acc[0];
        out[k + 1] = acc[1];
        out[k + 2] = acc[2];
        out[k + 3] = acc[3];
      }
    }
    const m = seamMap[i];
    const placement: StitchPlacement = { top: top[i], rows: rows[i], srcTop: srcTop[i], srcStep: srcStep[i], srcStepX: fx[i], blend: D[i] };
    if (m) placement.align = m.map((v) => v / m[8]);
    placements.push(placement);
  }
  return { image: { width: W, height: Hout, data: out }, overlaps, scores, ok: isOk(seams), seams, placements };
}

const isOk = (seams: readonly StitchSeam[]): boolean => seams.every((s) => s.overlap > 0 && s.confidence >= OK_CONFIDENCE);

/** Long receipts captured in segments → one image (overlap matching). */
export function stitchVertical(images: RgbaImage[], options?: StitchOptions): RgbaImage {
  return stitchVerticalDetailed(images, options).image;
}
