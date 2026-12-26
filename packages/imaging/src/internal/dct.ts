/**
 * The 8×8 cosine transform, which JPEG works in, and what it is good for here: measuring the grain
 * of a picture for each frequency, finding the block grid and the quality it was saved with, and
 * cleaning: noise, block edges and the ripple around print are many small coefficients, edges are
 * few large ones, so dropping the small ones over many shifted blocks takes away only the former.
 */
import { clamp, imax, imin, median } from "./util.ts";

const C4 = Math.SQRT1_2;
const C6 = Math.cos((6 * Math.PI) / 16);
const C2M6 = Math.cos((2 * Math.PI) / 16) - C6;
const C2P6 = Math.cos((2 * Math.PI) / 16) + C6;

/** Forward transform of 8 values (Arai, Agui, Nakajima): frequency u comes out times √8·SCALE[u]. */
function forward(v: Float64Array, o: number, s: number): void {
  const a0 = v[o] + v[o + 7 * s];
  const a7 = v[o] - v[o + 7 * s];
  const a1 = v[o + s] + v[o + 6 * s];
  const a6 = v[o + s] - v[o + 6 * s];
  const a2 = v[o + 2 * s] + v[o + 5 * s];
  const a5 = v[o + 2 * s] - v[o + 5 * s];
  const a3 = v[o + 3 * s] + v[o + 4 * s];
  const a4 = v[o + 3 * s] - v[o + 4 * s];
  const b0 = a0 + a3;
  const b3 = a0 - a3;
  const b1 = a1 + a2;
  const b2 = a1 - a2;
  v[o] = b0 + b1;
  v[o + 4 * s] = b0 - b1;
  const z1 = (b2 + b3) * C4;
  v[o + 2 * s] = b3 + z1;
  v[o + 6 * s] = b3 - z1;
  const c0 = a4 + a5;
  const c1 = a5 + a6;
  const c2 = a6 + a7;
  const z5 = (c0 - c2) * C6;
  const z2 = C2M6 * c0 + z5;
  const z4 = C2P6 * c2 + z5;
  const z3 = c1 * C4;
  const z11 = a7 + z3;
  const z13 = a7 - z3;
  v[o + 5 * s] = z13 + z2;
  v[o + 3 * s] = z13 - z2;
  v[o + s] = z11 + z4;
  v[o + 7 * s] = z11 - z4;
}

/** The way back, from values of `forward`; the result is 8 times too large (64 after both ways). */
function backward(v: Float64Array, o: number, s: number): void {
  const p0 = v[o];
  const p1 = v[o + 2 * s];
  const p2 = v[o + 4 * s];
  const p3 = v[o + 6 * s];
  const t10 = p0 + p2;
  const t11 = p0 - p2;
  const t13 = p1 + p3;
  const t12 = (p1 - p3) * Math.SQRT2 - t13;
  const e0 = t10 + t13;
  const e3 = t10 - t13;
  const e1 = t11 + t12;
  const e2 = t11 - t12;
  const q1 = v[o + s];
  const q3 = v[o + 3 * s];
  const q5 = v[o + 5 * s];
  const q7 = v[o + 7 * s];
  const z13 = q5 + q3;
  const z10 = q5 - q3;
  const z11 = q1 + q7;
  const z12 = q1 - q7;
  const o7 = z11 + z13;
  const z5 = (z10 + z12) * 1.8477590650225735;
  const o6 = z5 - 2.613125929752753 * z10 - o7;
  const o5 = (z11 - z13) * Math.SQRT2 - o6;
  const o4 = z5 - 1.0823922002923938 * z12 - o5;
  v[o] = e0 + o7;
  v[o + 7 * s] = e0 - o7;
  v[o + s] = e1 + o6;
  v[o + 6 * s] = e1 - o6;
  v[o + 2 * s] = e2 + o5;
  v[o + 5 * s] = e2 - o5;
  v[o + 3 * s] = e3 + o4;
  v[o + 4 * s] = e3 - o4;
}

const SCALE = Array.from({ length: 8 }, (_, k) => (k ? Math.SQRT2 * Math.cos((k * Math.PI) / 16) : 1));

/** `forward` both ways gives each coefficient times this; divide for the values JPEG uses. */
export const COEF_SCALE = Float64Array.from({ length: 64 }, (_, k) => 8 * SCALE[k >> 3] * SCALE[k & 7]);

/** Coefficients (as JPEG counts them, row = vertical frequency) of the block at (x, y), into `out`. */
export function blockAt(Y: ArrayLike<number>, w: number, x: number, y: number, out: Float64Array): void {
  for (let r = 0, k = 0; r < 8; r++) for (let c = 0, i = (y + r) * w + x; c < 8; c++, k++, i++) out[k] = Y[i];
  for (let r = 0; r < 8; r++) forward(out, 8 * r, 1);
  for (let c = 0; c < 8; c++) forward(out, c, 8);
  for (let k = 0; k < 64; k++) out[k] /= COEF_SCALE[k];
}

// ---------------------------------------------------------------------------------------------
// Grain
// ---------------------------------------------------------------------------------------------

export interface Grain {
  /** Standard deviation of the noise in each coefficient. */
  sigma: Float64Array;
  /** The same as one number: standard deviation per pixel (0…255). */
  level: number;
  /** Factor on `sigma` by brightness (256 entries): dark parts of a photo are noisier. */
  gain: Float32Array;
}

/**
 * Noise of a picture, from its even parts. Which parts are even is judged by the coarse
 * coefficients for the noise in the fine ones, and the other way round: noise in one says nothing
 * about noise in the other, so picking the quietest blocks doesn't make it look smaller than it is.
 */
export function grainOf(Y: Uint8Array, w: number, h: number): Grain {
  const none: Grain = { sigma: new Float64Array(64), level: 0, gain: new Float32Array(256).fill(1) };
  const step = 8 * imax(1, Math.ceil(Math.sqrt((w * h) / 64 / 9000)));
  const max = Math.floor((w - 5) / step + 1) * Math.floor((h - 3) / step + 1);
  if (w < 40 || h < 40) return none;
  const coef = new Float32Array(64 * max);
  const low = new Float32Array(max);
  const high = new Float32Array(max);
  const mean = new Float32Array(max);
  const b = new Float64Array(64);
  let n = 0;
  // (off the grid of JPEG blocks at 0, 8, 16…: on it, rounded coefficients look free of noise)
  for (let y = 3; y + 8 <= h; y += step) {
    for (let x = 5; x + 8 <= w; x += step) {
      let clipped = 0;
      for (let r = 0; r < 8; r += 2) for (let c = 0; c < 8; c += 2) if (((Y[(y + r) * w + x + c] + 3) & 255) < 7) clipped++;
      if (clipped > 1) continue;
      blockAt(Y, w, x, y, b);
      let lo = 0;
      let hi = 0;
      for (let k = 1; k < 64; k++) {
        const f = (k >> 3) + (k & 7);
        if (f < 4) lo += b[k] * b[k];
        else if (f < 9) hi += b[k] * b[k];
      }
      coef.set(b, 64 * n);
      low[n] = lo;
      high[n] = hi;
      mean[n] = b[0] / 8;
      n++;
    }
  }
  if (n < 24) return none;
  const quietest = (by: Float32Array, from: Int32Array, share: number, least: number): Int32Array => {
    const o = from.slice().sort((p, q) => by[p] - by[q]);
    return o.subarray(0, imin(o.length, imax(least, Math.round(share * o.length))));
  };
  const all = Int32Array.from({ length: n }, (_, k) => k);
  const forFine = quietest(low, all, 0.06, 40);
  const forCoarse = quietest(high, all, 0.06, 40);
  const spread = (blocks: Int32Array, k: number): number => median(Float32Array.from(blocks, (q) => Math.abs(coef[64 * q + k]))) / 0.6745;
  const sigma = new Float64Array(64);
  let sum = 0;
  for (let k = 1; k < 64; k++) {
    sigma[k] = spread((k >> 3) + (k & 7) < 4 ? forCoarse : forFine, k);
    sum += sigma[k] ** 2;
  }
  // even parts can still have a gradient: the coarsest coefficients are not trusted beyond the next
  for (const [k, by] of [[1, 9], [8, 9], [2, 10], [16, 17], [9, 18]] as const) sigma[k] = Math.min(sigma[k], 1.6 * Math.max(sigma[by], sigma[18]));
  // Fur and leaves are everywhere the same and pass for noise, but not in the calmest corner: a block
  // of noise never has less than half of its mean energy (33 coefficients, one block in fifty).
  const calm = high.slice(0, n).sort()[Math.floor(0.02 * n)] / (33 * 0.5);
  let fine = 0;
  for (let k = 1; k < 64; k++) if ((k >> 3) + (k & 7) >= 4 && (k >> 3) + (k & 7) < 9) fine += sigma[k] ** 2 / 33;
  const less = fine > 1.2 * calm ? Math.sqrt((1.2 * calm) / fine) : 1;
  for (let k = 1; k < 64; k++) sigma[k] *= less;
  const level = less * Math.sqrt(sum / 63);
  if (level < 0.05) return { ...none, sigma, level };
  // by brightness: the same measure within eight steps of it
  const known: { at: number; g: number }[] = [];
  for (let q = 0; q < 8; q++) {
    const here = all.filter((i) => mean[i] >= 32 * q && mean[i] < 32 * (q + 1));
    if (here.length < 60) continue;
    const even = quietest(low, here, 0.1, 24);
    const ratio: number[] = [];
    for (let k = 1; k < 64; k++) {
      const f = (k >> 3) + (k & 7);
      if (f >= 4 && f < 9 && sigma[k] > 0) ratio.push(spread(even, k) / sigma[k]);
    }
    const g = median(ratio);
    if (g < 1.8) known.push({ at: 32 * q + 16, g: Math.max(0.5, g) }); // (more is print or the like, not noise)
  }
  const gain = none.gain;
  if (known.length > 1) {
    for (let v = 0, k = 0; v < 256; v++) {
      while (k < known.length - 2 && v > known[k + 1].at) k++;
      const t = clamp((v - known[k].at) / (known[k + 1].at - known[k].at), 0, 1);
      gain[v] = known[k].g + (known[k + 1].g - known[k].g) * t;
    }
  }
  return { sigma, level, gain };
}

// ---------------------------------------------------------------------------------------------
// Traces of JPEG
// ---------------------------------------------------------------------------------------------

/** Brightness table of the JPEG standard (row by row), which nearly all encoders scale. */
const TABLE = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64,
  78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

/** Steps the brightness coefficients are rounded to at a quality of 1…100. */
export function jpegSteps(quality: number, table: ArrayLike<number> = TABLE): Float64Array {
  const s = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  return Float64Array.from({ length: 64 }, (_, k) => clamp(Math.floor(((table[k] ?? 99) * s + 50) / 100), 1, 255));
}

export interface JpegGrid {
  /** Where the blocks begin: 0…7. */
  x: number;
  y: number;
  /** How much larger the steps at block edges are than elsewhere: 0 none, 0.1 visible, 1 twice. */
  strength: number;
}

/** The grid of 8×8 blocks a picture was saved in; strength 0 when there is no sign of one. */
export function jpegGrid(Y: Uint8Array, w: number, h: number): JpegGrid {
  // A step is counted by how much it exceeds the slopes on both sides, and only up to a few levels:
  // edges of the picture itself are much larger and lie anywhere.
  const along = (n: number, m: number, d: number, e: number): { at: number; strength: number } => {
    const sum = new Float64Array(8);
    const count = new Float64Array(8);
    const skip = imax(1, Math.floor(m / 700));
    for (let j = 1; j < m - 1; j += skip) {
      for (let i = 2, p = j * e + 2 * d; i < n - 1; i++, p += d) {
        const s = Math.abs(Y[p] - Y[p - d]) - 0.5 * (Math.abs(Y[p - d] - Y[p - 2 * d]) + Math.abs(Y[p + d] - Y[p]));
        sum[i & 7] += s > 6 ? 6 : s < -6 ? -6 : s;
        count[i & 7]++;
      }
    }
    let at = 0;
    for (let q = 0; q < 8; q++) {
      sum[q] /= count[q] || 1;
      if (sum[q] > sum[at]) at = q;
    }
    const rest = Array.from(sum).filter((_, q) => q !== at);
    const mid = median(rest);
    const vary = median(rest.map((v) => Math.abs(v - mid)));
    const over = sum[at] - mid;
    return { at, strength: over > 0.03 && over > 6 * vary ? over : 0 };
  };
  if (w < 48 || h < 48) return { x: 0, y: 0, strength: 0 };
  const a = along(w, h, 1, w);
  const b = along(h, w, w, 1);
  return { x: a.at, y: b.at, strength: Math.min(a.strength, b.strength) };
}

/**
 * The quality a picture was saved with, told from its coefficients, which are still near multiples
 * of the steps they were rounded to. null when they are not (never a JPEG, scaled since, or so
 * good that nothing shows).
 */
export function jpegQuality(Y: Uint8Array, w: number, h: number, grid: { x: number; y: number }): number | null {
  const step = 8 * imax(1, Math.ceil(Math.sqrt((w * h) / 64 / 6000)));
  const b = new Float64Array(64);
  const LOW = [1, 8, 2, 9, 16, 3, 10, 17, 24, 11, 18, 25, 4, 32];
  const values: number[][] = LOW.map(() => []);
  for (let y = grid.y; y + 8 <= h; y += step) {
    for (let x = grid.x; x + 8 <= w; x += step) {
      let clipped = false;
      for (let r = 0; r < 8 && !clipped; r++) for (let c = 0; c < 8; c++) if (((Y[(y + r) * w + x + c] + 1) & 255) < 2) clipped = true;
      if (clipped) continue; // (cut off at black or white after rounding)
      blockAt(Y, w, x, y, b);
      for (let k = 0; k < LOW.length; k++) if (Math.abs(b[LOW[k]]) > 1.6) values[k].push(b[LOW[k]]);
    }
  }
  // distance to the nearest multiple, in steps: 0.25 on average when there is no relation
  const off = new Map<string, number>();
  const offOf = (k: number, q: number): number => {
    const key = `${k}/${q}`;
    let r = off.get(key);
    if (r === undefined) {
      let s = 0;
      let n = 0;
      for (const v of values[k]) {
        const t = Math.abs(v) / q;
        if (t < 0.5) continue; // (small ones fit any large step)
        s += Math.abs(t - Math.round(t));
        n++;
      }
      // values that vanish between two multiples count against a step as well
      const lost = values[k].length - n;
      r = values[k].length < 40 ? Number.NaN : (s + 0.25 * lost) / values[k].length;
      off.set(key, r);
    }
    return r;
  };
  let best = -1;
  let bestScore = Infinity;
  for (let quality = 10; quality <= 95; quality++) {
    const steps = jpegSteps(quality);
    let s = 0;
    let n = 0;
    for (let k = 0; k < LOW.length; k++) {
      const q = steps[LOW[k]];
      const o = q >= 3 ? offOf(k, q) : Number.NaN;
      if (Number.isNaN(o)) continue;
      // rounding the pixels alone puts coefficients 0.3 off: what a fitting step of this size shows
      s += o - 0.24 / q;
      n++;
    }
    if (n < 4) continue;
    s /= n;
    if (s < bestScore) {
      bestScore = s;
      best = quality;
    }
  }
  return bestScore < 0.09 ? best : null;
}

// ---------------------------------------------------------------------------------------------
// Cleaning
// ---------------------------------------------------------------------------------------------

/** Whether one of a block's coefficients is greater than its limit (both squared). */
function strokeIn(b: Float64Array, squares: Float64Array, times: number): boolean {
  for (let k = 1; k < 64; k++) if (b[k] * b[k] > times * squares[k]) return true;
  return false;
}

/**
 * A plane without the coefficients smaller than `limit` (64, as JPEG counts them; times `gain` by
 * brightness), averaged over blocks at every second column and fourth row. Blocks that need fewer
 * coefficients count more, which keeps ripples off even areas next to an edge. `print`: the limit is
 * multiplied by this in blocks with a coefficient of twice the limit, which is a stroke: next to it a
 * thinner one may lie.
 *
 * Neighbouring blocks share their columns, so the vertical transforms are done once per column and
 * strip of rows, both ways; only the horizontal ones are done per block, and on the way back only
 * for rows that have something left.
 */
export function shrink(Y: Uint8Array, w: number, h: number, limit: Float64Array, gain: Float32Array | null = null, print = 1): Uint8Array {
  const out = new Uint8Array(w * h);
  const S = w + 16;
  const strip = new Float64Array(8 * S); // vertical coefficients of each column
  const back = new Float64Array(8 * S);
  const weight = new Float64Array(S);
  const sum = new Float64Array(8 * w); // ring of rows
  const norm = new Float64Array(8 * w);
  const b = new Float64Array(64);
  const t = new Float64Array(64);
  const left = new Int32Array(8);
  for (let k = 0; k < 64; k++) t[k] = (limit[k] * COEF_SCALE[k]) ** 2;
  for (let y0 = -4; y0 < h; y0 += 4) {
    for (let r = 0; r < 8; r++) {
      const row = imin(h - 1, imax(0, y0 + r)) * w;
      const o = r * S + 8;
      for (let x = 0; x < w; x++) strip[o + x] = Y[row + x];
      strip.fill(Y[row], o - 8, o);
      strip.fill(Y[row + w - 1], o + w, o + w + 8);
    }
    for (let x = 0; x < S; x++) forward(strip, x, S);
    back.fill(0);
    weight.fill(0);
    for (let x0 = 2; x0 < w + 8; x0 += 2) {
      for (let v = 0, k = 0, p = x0; v < 8; v++, k += 8, p += S) {
        b[k] = strip[p];
        b[k + 1] = strip[p + 1];
        b[k + 2] = strip[p + 2];
        b[k + 3] = strip[p + 3];
        b[k + 4] = strip[p + 4];
        b[k + 5] = strip[p + 5];
        b[k + 6] = strip[p + 6];
        b[k + 7] = strip[p + 7];
        forward(b, k, 1);
      }
      let g = 1;
      if (gain) {
        g = gain[imax(0, imin(255, (b[0] / 64) | 0))];
        g *= g;
      }
      if (print < 1 && strokeIn(b, t, 4 * g)) g *= print * print;
      let kept = 0;
      for (let v = 0, k = 0; v < 8; v++) {
        let some = 0;
        for (let u = 0; u < 8; u++, k++) {
          const c = b[k];
          if (c * c > t[k] * g || k === 0) some++;
          else b[k] = 0;
        }
        left[v] = some;
        kept += some;
      }
      const m = 1 / kept;
      for (let i = x0; i < x0 + 8; i++) weight[i] += m;
      if (kept === 1) {
        const c = b[0] * m;
        for (let i = x0; i < x0 + 8; i++) back[i] += c;
        continue;
      }
      for (let v = 0, k = 0, p = x0; v < 8; v++, k += 8, p += S) {
        if (!left[v]) continue;
        backward(b, k, 1);
        back[p] += m * b[k];
        back[p + 1] += m * b[k + 1];
        back[p + 2] += m * b[k + 2];
        back[p + 3] += m * b[k + 3];
        back[p + 4] += m * b[k + 4];
        back[p + 5] += m * b[k + 5];
        back[p + 6] += m * b[k + 6];
        back[p + 7] += m * b[k + 7];
      }
    }
    for (let x = 8; x < w + 8; x++) backward(back, x, S);
    for (let r = 0; r < 8; r++) {
      const q = ((y0 + r) & 7) * w;
      const o = r * S + 8;
      for (let x = 0; x < w; x++) {
        sum[q + x] += back[o + x];
        norm[q + x] += weight[x + 8];
      }
    }
    for (let y = y0; y < y0 + 4; y++) {
      const q = (y & 7) * w;
      if (y >= 0 && y < h) {
        for (let x = 0, i = y * w; x < w; x++, i++) {
          const v = sum[q + x] / (64 * norm[q + x]) + 0.5;
          out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
      sum.fill(0, q, q + w);
      norm.fill(0, q, q + w);
    }
  }
  return out;
}
