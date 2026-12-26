/**
 * Pieces of a picture that occur twice (copy and paste, clone stamp). Print repeats itself all the
 * time, but the grain of a photo never does: two places with the same grain are one and its copy
 * (`findCopies`). Where saving has wiped out the grain, copied print is still more alike than the
 * same words ever are that were printed twice and photographed (`findCopiedPrint`).
 */
import { boxBlur } from "./channel.ts";
import type { Grain } from "./dct.ts";
import { labelComponents } from "./components.ts";
import { imax, imin } from "./util.ts";
import type { Rect } from "../types.ts";

export interface CopiedPiece {
  /** The two places (which is the original can't be told from this). */
  a: Rect;
  b: Rect;
  /** Blocks of 8×8 pixels that are the same. */
  blocks: number;
}

/** Half the side of the patches of print that are compared. */
const REACH = 7;
const AREA = (2 * REACH + 1) ** 2;

/** Places with much detail in both directions, the clearest ones: corners and crossings of strokes. */
function landmarks(Y: Float32Array, w: number, h: number, most: number): Int32Array {
  const xx = new Float32Array(w * h);
  const yy = new Float32Array(w * h);
  const xy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      const a = Y[i + 1] - Y[i - 1];
      const b = Y[i + w] - Y[i - w];
      xx[i] = a * a;
      yy[i] = b * b;
      xy[i] = a * b;
    }
  }
  const a = boxBlur(xx, w, h, 2);
  const b = boxBlur(yy, w, h, 2);
  const c = boxBlur(xy, w, h, 2);
  for (let i = 0; i < a.length; i++) a[i] = (a[i] * b[i] - c[i] * c[i]) / (a[i] + b[i] + 1);
  const found: number[] = [];
  const m = REACH + 1;
  for (let y = m; y < h - m; y++) {
    next: for (let x = m, i = y * w + m; x < w - m; x++, i++) {
      const v = a[i];
      if (v < 250 || v < a[i - 1] || v < a[i + 1] || v < a[i - w] || v < a[i + w]) continue;
      for (let q = -3; q <= 3; q++) for (let u = -3; u <= 3; u++) if (a[i + q * w + u] > v) continue next;
      found.push(i);
    }
  }
  if (found.length > most) found.sort((p, q) => a[q] - a[p]).length = most;
  return Int32Array.from(found);
}

/** Copied words and digits: at least three landmarks that moved together and are far more alike than print is by nature. */
export function findCopiedPrint(Y: Float32Array, w: number, h: number): CopiedPiece[] {
  const spots = landmarks(Y, w, h, 7000);
  const n = spots.length;
  if (n < 200) return [];
  const mean = new Float32Array(n);
  const spread = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    let q = 0;
    for (let v = -REACH; v <= REACH; v++) {
      for (let i = spots[k] + v * w - REACH, e = i + 2 * REACH; i <= e; i++) {
        s += Y[i];
        q += Y[i] * Y[i];
      }
    }
    mean[k] = s / AREA;
    spread[k] = Math.sqrt(Math.max(0, q / AREA - mean[k] * mean[k]));
  }
  const order = Array.from({ length: n }, (_, k) => k).sort((p, q) => mean[p] - mean[q]);
  // the most similar other place of each
  const least = new Float32Array(n).fill(60 * 60 * AREA);
  const mate = new Int32Array(n).fill(-1);
  for (let p = 0; p < n; p++) {
    const k = order[p];
    const i = spots[k];
    const y = (i / w) | 0;
    for (let q = p + 1; q < n && mean[order[q]] - mean[k] < 3; q++) {
      const o = order[q];
      if (Math.abs(spread[o] - spread[k]) > 4) continue;
      const j = spots[o];
      const dy = ((j / w) | 0) - y;
      if (Math.abs(dy) < 16 && Math.abs(j - i - dy * w) < 16) continue;
      const limit = Math.max(least[k], least[o]);
      let s = 0;
      for (let v = -REACH; v <= REACH && s < limit; v++) {
        for (let a = i + v * w - REACH, b = j + v * w - REACH, e = a + 2 * REACH; a <= e; a++, b++) s += (Y[a] - Y[b]) * (Y[a] - Y[b]);
      }
      if (s < least[k]) {
        least[k] = s;
        mate[k] = o;
      }
      if (s < least[o]) {
        least[o] = s;
        mate[o] = k;
      }
    }
  }
  const far = least.map((s) => Math.sqrt(s / AREA));
  const moved = new Map<number, number[]>();
  for (let k = 0; k < n; k++) {
    const o = mate[k];
    if (o < 0 || (mate[o] === k && o < k)) continue; // (each pair once)
    const [i, j] = spots[k] < spots[o] ? [spots[k], spots[o]] : [spots[o], spots[k]];
    const key = (((j / w) | 0) - ((i / w) | 0)) * 65536 + (j % w) - (i % w) + 32768;
    const list = moved.get(key);
    if (list) list.push(k);
    else moved.set(key, [k]);
  }
  const sorted = far.slice().sort();
  const out: CopiedPiece[] = [];
  for (const [key, list] of moved) {
    if (list.length < 3) continue;
    const dx = (key % 65536) - 32768;
    const dy = Math.floor(key / 65536);
    const alike = list.map((k) => far[k]).sort((p, q) => p - q)[list.length >> 1];
    // what print on this page is like that was not copied
    const usual = sorted[imin(n - 1, Math.floor(0.01 * n) + 2 * list.length)];
    const inStep = dx % 8 === 0 && dy % 8 === 0; // (strong compression makes equal print equal there)
    if (alike > (list.length < 5 ? 0.5 : 0.6) * usual || (inStep && (list.length < 8 || alike > 0.4 * usual))) continue;
    let [x0, y0, x1, y1] = [w, h, 0, 0];
    for (const k of list) {
      const i = Math.min(spots[k], spots[mate[k]]);
      x0 = imin(x0, i % w);
      x1 = imax(x1, i % w);
      y0 = imin(y0, (i / w) | 0);
      y1 = imax(y1, (i / w) | 0);
    }
    if (x1 - x0 > 0.6 * w || y1 - y0 > 0.4 * h || (x1 - x0) * (y1 - y0) > 9000 * list.length) continue;
    const a = { x: x0 - REACH, y: y0 - REACH, width: x1 - x0 + 2 * REACH + 1, height: y1 - y0 + 2 * REACH + 1 };
    out.push({ a, b: { ...a, x: a.x + dx, y: a.y + dy }, blocks: 5 * list.length });
  }
  return out.length > 4 ? [] : out; // (made on a computer: equal letters are equal everywhere)
}

const BITS = 22;
/** Pairs of places within 12×12 pixels; which is brighter gives one bit each. */
function pairs(): Int8Array {
  const out = new Int8Array(4 * BITS);
  let s = 12345;
  const next = (): number => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) >>> 16) % 12;
  for (let k = 0; k < BITS; k++) {
    do for (let j = 0; j < 4; j++) out[4 * k + j] = next();
    while (Math.abs(out[4 * k] - out[4 * k + 2]) + Math.abs(out[4 * k + 1] - out[4 * k + 3]) < 3);
  }
  return out;
}

export function findCopies(Y: Float32Array, w: number, h: number, grain: Grain): CopiedPiece[] {
  const cols = w >> 3;
  const rows = h >> 3;
  if (cols < 8 || rows < 8) return [];
  // even blocks with grain in them: print has structure of its own, painted areas have none
  const even = new Uint8Array(cols * rows);
  let usable = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let lo = 255;
      let hi = 0;
      let sum = 0;
      let fine = 0;
      for (let y = 0; y < 8; y++) {
        for (let x = 0, i = (8 * r + y) * w + 8 * c; x < 8; x++, i++) {
          const v = Y[i];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          sum += v;
          if (x && y) fine += Math.abs(v - Y[i - 1] - Y[i - w] + Y[i - w - 1]);
        }
      }
      const s = grain.level * grain.gain[imin(255, (sum / 64) | 0)];
      // (mean of |second difference| is 1.6 standard deviations for fine noise, less for coarse)
      if (hi - lo < 9 * s + 2 && fine / 49 > 0.35 * s && lo > 4 && hi < 251) {
        even[r * cols + c] = 1;
        usable++;
      }
    }
  }
  if (usable < 60) return [];
  const some = pairs();
  const at = Int32Array.from({ length: 2 * BITS }, (_, k) => some[2 * k + 1] * w + some[2 * k]);
  const keyOf = (i: number): number => {
    let key = 0;
    for (let k = 0; k < 2 * BITS; k += 2) key = (key << 1) | (Y[i + at[k]] > Y[i + at[k + 1]] ? 1 : 0);
    return key;
  };
  const open = (x: number, y: number): boolean => even[(y >> 3) * cols + (x >> 3)] === 1 && even[((y + 11) >> 3) * cols + ((x + 11) >> 3)] === 1;
  const W = 8 * cols - 12;
  const H = 8 * rows - 12;
  // every place by its key
  const start = new Uint32Array((1 << BITS) + 1);
  const keys = new Int32Array(usable * 64);
  const place = new Int32Array(usable * 64);
  let n = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!open(x, y)) continue;
      const i = y * w + x;
      const key = keyOf(i);
      keys[n] = key;
      place[n++] = i;
      start[key + 1]++;
    }
  }
  for (let k = 0; k < 1 << BITS; k++) start[k + 1] += start[k];
  const fill = start.slice(0, 1 << BITS);
  const list = new Int32Array(n);
  for (let j = 0; j < n; j++) list[fill[keys[j]]++] = place[j];
  // every third place both ways looks for others like it; copies agree in how far apart they are
  const shifts = new Float64Array(imin(4_000_000, 4 * n + 16));
  let m = 0;
  for (let j = 0; j < n; j++) {
    const i = place[j];
    const y = (i / w) | 0;
    const x = i - y * w;
    if (x % 3 || y % 3) continue;
    const from = start[keys[j]];
    const to = start[keys[j] + 1];
    if (to - from > 24) continue; // (a pattern, not grain)
    for (let q = from; q < to && m < shifts.length; q++) {
      const o = list[q];
      if (o <= i) continue;
      const v = (o / w) | 0;
      const dx = o - v * w - x;
      const dy = v - y;
      if (Math.abs(dx) + dy > 16) shifts[m++] = dy * 65536 + dx + 32768;
    }
  }
  const s = shifts.subarray(0, m).sort();
  const peaks: { votes: number; dx: number; dy: number }[] = [];
  for (let j = 0; j < m; ) {
    let e = j;
    while (e < m && s[e] === s[j]) e++;
    if (e - j >= 6) peaks.push({ votes: e - j, dx: (s[j] % 65536) - 32768, dy: Math.floor(s[j] / 65536) });
    j = e;
  }
  peaks.sort((a, b) => b.votes - a.votes);
  if (peaks.length > 40) return []; // (a printed pattern that repeats)
  // equal rules and letters are no copies: the place itself has to have grain, and much of it
  const grainy = (a: Rect): boolean => {
    let n = 0;
    let all = 0;
    for (let r = a.y >> 3; r < (a.y + a.height) >> 3; r++) {
      for (let c = a.x >> 3; c < (a.x + a.width) >> 3; c++) {
        all++;
        n += even[r * cols + c];
      }
    }
    return n >= 6 && n > 0.25 * all;
  };
  const out: CopiedPiece[] = [];
  for (const p of peaks.slice(0, 8)) out.push(...sameAt(Y, w, h, p.dx, p.dy, grain).filter((c) => c.blocks >= 10 && grainy(c.a)));
  return out.length > 6 ? [] : out; // (screens and woven paper repeat all over)
}

/** Areas that equal those (dx, dy) further on, but for less than a third of the grain. */
function sameAt(Y: Float32Array, w: number, h: number, dx: number, dy: number, grain: Grain): CopiedPiece[] {
  const x0 = imax(0, -dx);
  const x1 = imin(w, w - dx);
  const cols = (x1 - x0) >> 2;
  const rows = (h - dy) >> 2;
  if (cols < 4 || rows < 4) return [];
  // sums over 4×4 pixels, then joined to 8×8
  const sum = new Float32Array(cols * rows);
  const sq = new Float32Array(cols * rows);
  const own = new Float32Array(cols * rows);
  const light = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let y = 4 * r; y < 4 * r + 4; y++) {
      const a = y * w + x0;
      const b = (y + dy) * w + x0 + dx;
      for (let c = 0, x = 0, k = r * cols; c < cols; c++, k++) {
        for (let q = 0; q < 4; q++, x++) {
          const d = Y[a + x] - Y[b + x];
          sum[k] += d;
          sq[k] += d * d;
          light[k] += Y[a + x];
          own[k] += Y[a + x] * Y[a + x];
        }
      }
    }
  }
  const same = new Uint8Array(cols * rows);
  for (let r = 0; r + 1 < rows; r++) {
    for (let c = 0; c + 1 < cols; c++) {
      const k = r * cols + c;
      const four = (v: Float32Array): number => v[k] + v[k + 1] + v[k + cols] + v[k + cols + 1];
      const vary = four(sq) / 64 - (four(sum) / 64) ** 2;
      const mean = four(light) / 64;
      const s = grain.level * grain.gain[imin(255, mean | 0)];
      const there = four(own) / 64 - mean * mean; // (nothing there to compare: painted)
      if (vary < 0.3 * 2 * s * s && there > 0.3 * s * s) same[k] = same[k + 1] = same[k + cols] = same[k + cols + 1] = 1;
    }
  }
  const parts = labelComponents(same, cols, rows, true);
  const out: CopiedPiece[] = [];
  for (let l = 1; l <= parts.count; l++) {
    if (parts.area[l] < 24) continue; // (six blocks of 8×8)
    const a = { x: x0 + 4 * parts.minX[l], y: 4 * parts.minY[l], width: 4 * (parts.maxX[l] - parts.minX[l] + 1), height: 4 * (parts.maxY[l] - parts.minY[l] + 1) };
    if (parts.area[l] * 16 < 0.4 * a.width * a.height) continue;
    out.push({ a, b: { ...a, x: a.x + dx, y: a.y + dy }, blocks: Math.round(parts.area[l] / 4) });
  }
  return out;
}
