/**
 * What saving a picture as JPEG twice leaves in it. The first time every coefficient of a block is
 * rounded to multiples of a step, the second time to multiples of another one: 0, 5, 10, 15 become
 * 0, 6, 9, 15 when the steps are 5 and 3, and 3 or 12 hardly ever occur. What was drawn or pasted in
 * between was rounded only once, and there all values are as frequent as their neighbours.
 *
 * Which values are rare is seen in the picture itself, so the first steps need not be known (nor how
 * many times it was saved before).
 */
import { blockAt } from "./dct.ts";
import { imax, imin } from "./util.ts";

/** Values (in steps) that are looked at; larger ones are rare. */
const MOST = 40;
/** Share of values that don't keep to the rule, for whatever reason. */
const ODD = 0.04;

/**
 * How frequent the values 1…most would be if they were rounded only once: a smooth curve with the
 * same number of values in every stretch (Poisson regression with a price on bends; close to 0, where
 * the many even places are, it may bend).
 */
function usualOf(often: Float64Array, most: number): Float64Array {
  const g = new Float64Array(most);
  for (let i = 0; i < most; i++) {
    let s = 0.5;
    let n = 0;
    for (let j = imax(0, i - 2); j <= imin(most - 1, i + 2); j++, n++) s += often[j + 1];
    g[i] = Math.log(s / n);
  }
  const a = new Float64Array(3 * most); // (row i: its entry on the diagonal and the two before it)
  for (let turn = 0; turn < 8; turn++) {
    a.fill(0);
    for (let i = 0; i < most; i++) {
      const mean = Math.exp(g[i]);
      const weight = mean / (1 + 0.02 * mean); // (no curve is exact: thousands count as much as fifty)
      a[3 * i] += weight;
      g[i] = weight * (g[i] + Math.max(-1, Math.min(4, (often[i + 1] - mean) / mean)));
      if (i + 2 >= most) continue;
      const price = i === 0 ? 3 : i === 1 ? 30 : 300;
      a[3 * i] += price;
      a[3 * i + 3] += 4 * price;
      a[3 * i + 4] -= 2 * price;
      a[3 * i + 6] += price;
      a[3 * i + 7] -= 2 * price;
      a[3 * i + 8] += price;
    }
    for (let i = 0; i < most; i++) {
      if (i > 1) a[3 * i + 2] /= a[3 * i - 6];
      if (i > 0) a[3 * i + 1] = (a[3 * i + 1] - (i > 1 ? a[3 * i + 2] * a[3 * i - 2] : 0)) / a[3 * i - 3];
      a[3 * i] = Math.sqrt(Math.max(1e-12, a[3 * i] - (i > 0 ? a[3 * i + 1] ** 2 : 0) - (i > 1 ? a[3 * i + 2] ** 2 : 0)));
      g[i] = (g[i] - (i > 0 ? a[3 * i + 1] * g[i - 1] : 0) - (i > 1 ? a[3 * i + 2] * g[i - 2] : 0)) / a[3 * i];
    }
    for (let i = most - 1; i >= 0; i--) {
      g[i] = (g[i] - (i + 1 < most ? a[3 * i + 4] * g[i + 1] : 0) - (i + 2 < most ? a[3 * i + 8] * g[i + 2] : 0)) / a[3 * i];
    }
  }
  // small values are always more frequent than larger ones
  for (let i = imin(6, most - 1); i-- > 0; ) g[i] = Math.max(g[i], g[i + 1]);
  return g.map(Math.exp);
}

export interface Twice {
  cols: number;
  rows: number;
  /** Per block: above 0 if it was rounded twice like the rest, below 0 if only once (logarithms of how much more likely). */
  score: Float32Array;
  /** Per block: what `score` would be on average if it had been rounded only once (below 0; 0: says nothing, or the same as a block before it). */
  once: Float32Array;
}

/** Kinds of blocks, for `savedTwice`. Each has its own idea of what is usual. */
export const LEFT_OUT = 0;
export const OPEN = 1;
/** With white or black at the end of the scale, where the ripples were cut off: they keep to the rule less exactly. */
export const CUT = 2;
/** The same with colours next to the white or black: still less exactly. */
export const CUT_COLOUR = 3;
const KINDS = 4;

/** `steps` are those of the last saving, whose blocks begin at (x, y). */
export function savedTwice(Y: Float32Array, w: number, h: number, x: number, y: number, steps: ArrayLike<number>, kind: Uint8Array): Twice {
  const cols = (w - x) >> 3;
  const rows = (h - y) >> 3;
  const n = cols * rows;
  const values = new Uint8Array(64 * n);
  const often = new Float64Array(KINDS * 64 * (MOST + 1));
  const part = Float64Array.from({ length: 64 }, (_, k) => 1 / steps[k]);
  const c = new Float64Array(64);
  // what a computer drew comes back many times, always with the same values: it counts once
  const known = new Int32Array(1 << 16);
  const again = new Uint8Array(n);
  for (let r = 0, i = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++, i++) {
      if (!kind[i]) continue;
      blockAt(Y, w, x + 8 * q, y + 8 * r, c);
      const from = 64 * i;
      let mix = 17;
      for (let k = 1; k < 64; k++) {
        const v = (Math.abs(c[k]) * part[k] + 0.5) | 0;
        if (!v) continue;
        mix = Math.imul(mix ^ (k << 8) ^ v, 0x01000193);
        if (v <= MOST) values[from + k] = v;
      }
      const slot = (mix ^ (mix >>> 15)) & 0xffff;
      if (known[slot] === mix) {
        again[i] = 1;
        continue;
      }
      known[slot] = mix;
      const table = kind[i] * 64 * (MOST + 1);
      for (let k = 1; k < 64; k++) if (values[from + k]) often[table + k * (MOST + 1) + values[from + k]]++;
    }
  }
  const says = new Float32Array(KINDS * 64 * (MOST + 1));
  const usually = new Float32Array(KINDS * 64);
  for (let t = 1; t < KINDS; t++) {
    for (let k = 1; k < 64; k++) {
      const o = (64 * t + k) * (MOST + 1);
      const here = often.subarray(o, o + MOST + 1);
      let most = MOST;
      for (let tail = 0; most > 5 && (tail += here[most]) < 15; ) most--;
      let all = 0;
      for (let v = 1; v <= most; v++) all += here[v];
      if (all < 150) continue;
      const usual = usualOf(here, most);
      let sum = 0;
      for (let v = 1; v <= most; v++) sum += usual[v - 1];
      for (let v = 1; v <= most; v++) {
        const s = Math.log((1 - ODD) * (((here[v] + 3) * sum) / ((usual[v - 1] + 3) * all)) + ODD);
        says[o + v] = s;
        usually[64 * t + k] += (s * usual[v - 1]) / sum;
      }
    }
  }
  const score = new Float32Array(n);
  const once = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!kind[i] || again[i]) continue;
    const table = 64 * kind[i];
    let s = 0;
    let e = 0;
    for (let k = 1, o = 64 * i + 1; k < 64; k++, o++) {
      if (!values[o]) continue;
      s += says[(table + k) * (MOST + 1) + values[o]];
      e += usually[table + k];
    }
    score[i] = s;
    once[i] = e;
  }
  return { cols, rows, score, once };
}

/** A rectangle of cells. */
export interface Patch {
  x: number;
  y: number;
  w: number;
  h: number;
  sum: number;
}

/** The rectangle whose values together are largest, at most `tallest` cells high (the best run of every set of rows). */
export function largestSum(v: Float32Array, cols: number, rows: number, tallest: number): Patch {
  const best: Patch = { x: 0, y: 0, w: 0, h: 0, sum: 0 };
  const add = new Float32Array(cols);
  for (let top = 0; top < rows; top++) {
    add.fill(0);
    for (let r = top; r < imin(rows, top + tallest); r++) {
      let sum = 0;
      let from = 0;
      for (let c = 0, i = r * cols; c < cols; c++, i++) {
        add[c] += v[i];
        if (sum <= 0) {
          sum = 0;
          from = c;
        }
        sum += add[c];
        if (sum > best.sum) {
          best.x = from;
          best.y = top;
          best.w = c - from + 1;
          best.h = r - top + 1;
          best.sum = sum;
        }
      }
    }
  }
  return best;
}
