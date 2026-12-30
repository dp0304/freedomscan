/**
 * The history a JPEG leaves in the pixels. Saving rounds the coefficients of every 8×8 block to
 * multiples of a step, and decoded pixels still show it, even after the picture was saved again
 * with finer steps. A piece that was pasted or drawn later doesn't fit: its values lie anywhere.
 */
import { blockAt } from "./dct.ts";
import { cos } from "./trig.ts";
import { median } from "./util.ts";

/** Coefficients looked at: the coarse ones, which are seldom rounded to nothing. */
const LOW = [1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40];
const N = LOW.length;

export interface Lattice {
  /** Where the blocks begin: 0…7. */
  x: number;
  y: number;
  /** Steps per coefficient (row by row, 64), 0 where unknown or too fine to tell. */
  steps: Float64Array;
  /** How sure: mean fit of the known steps, 0.35…1. */
  fit: number;
}

/** Brightness as JPEG computes it, not rounded: rounding would blur the lattice. */
export function exactLuma(data: Uint8ClampedArray, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) out[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  return out;
}

/** One turn of the cosine in 256 steps. */
const WAVE = Float64Array.from({ length: 256 }, (_, i) => cos((i * Math.PI) / 128));

/** The coefficients in `LOW` of all blocks of a grid, or of every `every`-th in both directions. */
function coefficients(Y: Float32Array, w: number, h: number, gx: number, gy: number, every: number): Float32Array {
  const cols = Math.floor((w - gx) / 8);
  const rows = Math.floor((h - gy) / 8);
  const b = new Float64Array(64);
  const out = new Float32Array(Math.ceil(cols / every) * Math.ceil(rows / every) * N);
  let o = 0;
  for (let r = 0; r < rows; r += every) {
    for (let c = 0; c < cols; c += every) {
      blockAt(Y, w, gx + 8 * c, gy + 8 * r, b);
      for (let k = 0; k < N; k++) out[o++] = b[LOW[k]];
    }
  }
  return out;
}

/**
 * The largest step whose multiples these values are, judged by the mean of cos(2π·v/step): 1 on the
 * multiples, 0 when there is no relation. Values below 0.4 steps say nothing about it.
 */
function stepOf(v: Float32Array, k: number): { step: number; fit: number } {
  // (a computer draws the same thing many times: any few values would look like a rule. Once each)
  const some = new Set<number>();
  for (let i = k; i < v.length; i += N) if (v[i] > 0.9 || v[i] < -0.9) some.add(Math.abs(v[i]));
  let best = { step: 0, fit: 0 };
  if (some.size < 60) return best;
  const all: { step: number; fit: number }[] = [];
  for (let q = 2; q <= 60; q++) {
    let s = 0;
    let n = 0;
    const turn = 256 / q;
    for (const a of some) {
      if (a < 0.4 * q) continue;
      s += WAVE[(a * turn + 0.5) & 255];
      n++;
    }
    const fit = n ? s / n : 0;
    if (n >= 40 && fit > 0.35 && fit * Math.sqrt(2 * n) > 9) all.push({ step: q, fit });
  }
  const top = Math.max(0, ...all.map((a) => a.fit));
  for (const a of all) if (a.fit >= 0.75 * top) best = a; // (divisors of the step fit as well)
  return best;
}

function latticeAt(v: Float32Array, x: number, y: number, first = N): Lattice | null {
  const steps = new Float64Array(64);
  let fit = 0;
  let known = 0;
  for (let k = 0; k < first; k++) {
    const s = stepOf(v, k);
    if (!s.step) continue;
    steps[LOW[k]] = s.step;
    fit += s.fit;
    known++;
  }
  return known >= Math.min(4, first - 1) ? { x, y, steps, fit: fit / known } : null;
}

/** The lattice of the greater part of a picture; null for pictures without one. */
export function findLattice(Y: Float32Array, w: number, h: number): Lattice | null {
  if (w < 80 || h < 80) return null;
  const every = (blocks: number): number => Math.max(1, Math.floor(Math.sqrt((w * h) / 64 / blocks)));
  const here = latticeAt(coefficients(Y, w, h, 0, 0, every(6000)), 0, 0);
  if (here) return here;
  // cut to size since: the blocks begin somewhere else. The four coarsest coefficients tell where
  let best: Lattice | null = null;
  for (let g = 1; g < 64; g++) {
    const l = latticeAt(coefficients(Y, w, h, g & 7, g >> 3, every(1200)), g & 7, g >> 3, 4);
    if (l && (!best || l.fit > best.fit)) best = l;
  }
  return best && latticeAt(coefficients(Y, w, h, best.x, best.y, every(6000)), best.x, best.y);
}

/**
 * Where the blocks of the file's own table begin in this picture, and the table as it lies there
 * (a picture turned by its Exif orientation has rows and columns swapped, or begins with what was
 * left over at the other end). Null if these are not the pixels of the file.
 */
export function placeOf(Y: Float32Array, w: number, h: number, table: ArrayLike<number>): { x: number; y: number; steps: Float64Array } | null {
  const every = Math.max(1, Math.floor(Math.sqrt((w * h) / 64 / 2500)));
  const tables = [Float64Array.from({ length: 64 }, (_, k) => table[k]), Float64Array.from({ length: 64 }, (_, k) => table[8 * (k & 7) + (k >> 3)])];
  // (white grounds cut the ripples off, and little of the rule is left: 0.2. By chance it is 0.05)
  let best = { x: 0, y: 0, steps: tables[0], fit: 0.17 };
  let found = false;
  for (const [x, y] of [[0, 0], [w & 7, h & 7], [w & 7, 0], [0, h & 7]]) {
    if (best.fit > 0.6) break;
    const v = coefficients(Y, w, h, x, y, every);
    for (const steps of tables) {
      let fit = 0;
      let most = 0;
      for (let k = 0; k < N; k++) {
        const q = steps[LOW[k]];
        if (q < 2) continue;
        let s = 0;
        let n = 0;
        for (let i = k; i < v.length; i += N) {
          const a = Math.abs(v[i]);
          if (a < 0.5 * q) continue;
          s += WAVE[((a * 256) / q + 0.5) & 255];
          n++;
        }
        if (n < 30) continue;
        fit += s / n;
        most += Math.exp(-1.7 / (q * q)); // (as close as pixels rounded to whole numbers can come)
      }
      if (most < 1 || fit <= best.fit * most) continue;
      best = { x, y, steps, fit: fit / most };
      found = true;
    }
  }
  return found ? best : null;
}

/** Blocks with colours cut off at 0 or 255: what the JPEG said there is lost. */
function cutOff(data: Uint8ClampedArray, w: number, l: Lattice, cols: number, rows: number): Uint8Array {
  const out = new Uint8Array(cols * rows);
  for (let y = 0; y < 8 * rows; y++) {
    for (let x = 0, p = 4 * ((l.y + y) * w + l.x), o = (y >> 3) * cols; x < 8 * cols; x++, p += 4) {
      // (0 and 255 are the two values that have nothing above the lowest bit after adding one)
      if (((data[p] + 1) & 254) === 0 || ((data[p + 1] + 1) & 254) === 0 || ((data[p + 2] + 1) & 254) === 0) out[o + (x >> 3)]++;
    }
  }
  return out;
}

/** Per block: evidence that it shares the history (> 0) or not (< 0); 0 if nothing can be said. */
export function agreement(Y: Float32Array, data: Uint8ClampedArray, w: number, h: number, l: Lattice): { cols: number; rows: number; score: Float32Array } {
  const cols = Math.floor((w - l.x) / 8);
  const rows = Math.floor((h - l.y) / 8);
  const v = coefficients(Y, w, h, l.x, l.y, 1);
  const score = new Float32Array(cols * rows);
  const often = new Uint32Array(64 * 32); // (how far off, in 64ths; steps go up to 60)
  for (let k = 0; k < N; k++) {
    const q = l.steps[LOW[k]];
    if (q < 2) continue;
    const n = cols * rows;
    const off = new Float32Array(n);
    often.fill(0);
    let some = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(v[i * N + k]);
      off[i] = Math.abs(a - q * Math.round(a / q));
      if (a <= 0.5 * q) continue;
      often[(64 * off[i]) | 0]++;
      some++;
    }
    // how closely the picture as a whole keeps to the multiples; the rest may lie anywhere
    let mid = 0;
    if (some > 40) for (let left = some >> 1; (left -= often[mid]) > 0; ) mid++;
    const s = Math.max(0.22, 1.4826 * (some > 40 ? (mid + 0.5) / 64 : median(off)));
    const peak = (0.97 * q) / (s * Math.sqrt(2 * Math.PI));
    for (let i = 0; i < n; i++) score[i] += Math.max(-3.4, Math.min(2, Math.log(peak * Math.exp(-0.5 * (off[i] / s) ** 2) + 0.03)));
  }
  const cut = cutOff(data, w, l, cols, rows);
  for (let i = 0; i < score.length; i++) if (cut[i] > 0 && score[i] < 0) score[i] = 0;
  return { cols, rows, score };
}
