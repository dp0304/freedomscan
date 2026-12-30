/**
 * Places of a photo described by rings: the colours, the edges and the unevenness in seven rings
 * around a point, relative to the size of the thing looked for. That doesn't change when a thing is
 * turned, and with running sums it is cheap enough for every place at several sizes. A linear
 * classifier over these numbers says how much a place looks like the things rather than like the rest
 * of the photo (`judge`, `peaksOf`); `strangeness` says how far it is from what they have in common.
 */
import type { RgbaImage } from "../types.ts";
import { boxBlur } from "./channel.ts";
import { type Patches, patchesOf } from "./outline.ts";
import { fastDownscale } from "./resample.ts";
import { clamp, imax, imin } from "./util.ts";

/** Radius of the example in cells. */
const R0 = 7;
/** Outer edges of the rings, as parts of the radius. */
const RINGS = [0.3, 0.55, 0.78, 0.96, 1.14, 1.42, 1.85];
const CHANNELS = 5;
export const DIMS = RINGS.length * CHANNELS;
/** Sizes looked for, compared with the example; the outer ones only if things turn out to differ much. */
export const SIZES = [0.5, 0.6, 0.71, 0.84, 1, 1.19, 1.41, 1.68, 2];
/** Logarithm of the step from one to the next. */
const NEXT = Math.log(1.19);

export interface Field {
  /** Size in cells, without the margin. */
  w: number;
  h: number;
  margin: number;
  /** Cells per pixel of the photo. */
  scale: number;
  /** Radius of the example in cells. */
  radius: number;
  /** Per row the running sums of the channels: brightness against the surroundings, two colours, edges, brightness². */
  sums: Float32Array;
  stride: number;
  /** The first three channels per cell, slightly smoothed. */
  cells: Float32Array;
  /** The photo for outlines, finer than the cells. */
  patches: Patches;
}

export function fieldOf(img: RgbaImage, radius: number): Field {
  const side = Math.max(img.width, img.height);
  const small = fastDownscale(img, Math.round(Math.min(1500, side, (side * R0) / radius))).image;
  const { width: w, height: h, data } = small;
  const scale = w / img.width;
  const r = radius * scale;
  const n = w * h;
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.3 * data[4 * i] + 0.59 * data[4 * i + 1] + 0.11 * data[4 * i + 2];
  const around = boxBlur(L, w, h, imax(3, Math.round(6 * r)));
  const margin = Math.ceil(RINGS[RINGS.length - 1] * SIZES[SIZES.length - 1] * r) + 2;
  const stride = (w + 2 * margin + 1) * CHANNELS;
  const sums = new Float32Array(stride * (h + 2 * margin));
  for (let y = -margin; y < h + margin; y++) {
    const row = imin(h - 1, imax(0, y)) * w;
    const up = y > 0 && y < h ? w : 0;
    const down = y >= 0 && y < h - 1 ? w : 0;
    let o = (y + margin) * stride + CHANNELS;
    for (let x = -margin; x < w + margin; x++, o += CHANNELS) {
      const c = imin(w - 1, imax(0, x));
      const i = row + c;
      const v = L[i] - around[i];
      const dx = L[c < w - 1 ? i + 1 : i] - L[c > 0 ? i - 1 : i];
      const dy = L[i + down] - L[i - up];
      const p = 4 * i;
      sums[o] = sums[o - 5] + v;
      sums[o + 1] = sums[o - 4] + data[p] - data[p + 1];
      sums[o + 2] = sums[o - 3] + 0.5 * (data[p] + data[p + 1]) - data[p + 2];
      sums[o + 3] = sums[o - 2] + Math.sqrt(dx * dx + dy * dy);
      sums[o + 4] = sums[o - 1] + (v * v) / 16;
    }
  }
  const cells = new Float32Array(3 * n);
  for (let y = 0; y < h; y++) {
    const [a, b] = [(imax(0, y - 1) + margin) * stride, (imin(h - 1, y + 1) + margin) * stride];
    for (let x = 0; x < w; x++) {
      const o = (x + margin - 1) * CHANNELS;
      const e = o + 3 * CHANNELS;
      const m = (y + margin) * stride;
      for (let c = 0; c < 3; c++) cells[3 * (y * w + x) + c] = (sums[a + e + c] - sums[a + o + c] + sums[m + e + c] - sums[m + o + c] + sums[b + e + c] - sums[b + o + c]) / 9;
    }
  }
  return { w, h, margin, scale, radius: r, sums, stride, cells, patches: patchesOf(img, Math.round(Math.min(1600, side, (side * 22) / radius)), true) };
}

/** The rows of the discs for one size: from `x − half` to `x + half`. */
interface Discs {
  rows: { ring: number; dy: number; half: number }[];
  /** Cells per ring. */
  area: Float64Array;
}

function discsOf(radius: number): Discs {
  const rows: Discs["rows"] = [];
  const area = new Float64Array(RINGS.length);
  RINGS.forEach((k, ring) => {
    const r = k * radius;
    for (let dy = -Math.floor(r); dy <= r; dy++) {
      const half = Math.round(Math.sqrt(r * r - dy * dy) - 0.2);
      if (half < 0) continue;
      rows.push({ ring, dy, half });
      area[ring] += 2 * half + 1;
    }
  });
  return { rows, area };
}

/** Description of single places, `DIMS` numbers each. */
export function describe(f: Field, size: number, places: ArrayLike<number>): Float32Array {
  const d = discsOf(size * f.radius);
  const [wide, high] = [f.w + 2 * f.margin, f.h + 2 * f.margin];
  const n = places.length / 2;
  const out = new Float32Array(n * DIMS);
  const disc = new Float64Array(DIMS);
  for (let j = 0; j < n; j++) {
    const x = Math.round(places[2 * j]) + f.margin;
    const y = Math.round(places[2 * j + 1]) + f.margin;
    disc.fill(0);
    // (what is found may lie beside the photo, and be so large that a ring reaches beyond the margin)
    for (const q of d.rows) {
      const row = imin(high - 1, imax(0, y + q.dy)) * f.stride;
      const a = row + imin(wide, imax(0, x - q.half)) * CHANNELS;
      const b = row + imin(wide, imax(0, x + q.half + 1)) * CHANNELS;
      for (let c = 0; c < CHANNELS; c++) disc[q.ring * CHANNELS + c] += f.sums[b + c] - f.sums[a + c];
    }
    ringsOf(disc, d.area, out, j * DIMS);
  }
  return out;
}

/** Sums over discs to means over rings; the last channel becomes the spread of the brightness. */
function ringsOf(disc: Float64Array, area: Float64Array, out: Float32Array, o: number): void {
  for (let k = RINGS.length - 1; k >= 0; k--) {
    const inner = k ? area[k - 1] : 0;
    const n = Math.max(1, area[k] - inner);
    for (let c = 0; c < CHANNELS; c++) out[o + k * CHANNELS + c] = (disc[k * CHANNELS + c] - (k ? disc[(k - 1) * CHANNELS + c] : 0)) / n;
    const m = out[o + k * CHANNELS];
    out[o + k * CHANNELS + 4] = Math.sqrt(Math.max(0, 16 * out[o + k * CHANNELS + 4] - m * m));
  }
}

export interface Peak {
  x: number;
  y: number;
  size: number;
  score: number;
}

/** Answer of the classifier: weights · description − offset; about 1 on the things, 0 elsewhere. */
export interface Judge {
  weights: Float64Array;
  offset: number;
}

export interface Stats {
  mean: Float64Array;
  cov: Float64Array;
}

export function statsOf(v: Float32Array): Stats {
  const n = v.length / DIMS;
  const mean = new Float64Array(DIMS);
  const cov = new Float64Array(DIMS * DIMS);
  for (let j = 0; j < v.length; j++) mean[j % DIMS] += v[j] / n;
  for (let j = 0; j < n; j++) {
    for (let a = 0; a < DIMS; a++) {
      const p = v[j * DIMS + a] - mean[a];
      for (let b = 0; b <= a; b++) cov[a * DIMS + b] += (p * (v[j * DIMS + b] - mean[b])) / n;
    }
  }
  for (let a = 0; a < DIMS; a++) for (let b = 0; b < a; b++) cov[b * DIMS + a] = cov[a * DIMS + b];
  return { mean, cov };
}

/** Linear discriminant between the mean of the things and that of the rest, for the given spread. */
export function judge(things: Float64Array, rest: Float64Array, cov: Float64Array, ridge: number): Judge {
  const A = cov.slice();
  for (let a = 0; a < DIMS; a++) A[a * DIMS + a] = A[a * DIMS + a] * (1 + ridge) + 0.5;
  const d = Float64Array.from(things, (v, k) => v - rest[k]);
  const weights = solve(A, d);
  let gap = 0;
  for (let k = 0; k < DIMS; k++) gap += weights[k] * d[k];
  let offset = 0;
  for (let k = 0; k < DIMS; k++) {
    weights[k] /= gap;
    offset += weights[k] * rest[k];
  }
  return { weights, offset };
}

/** The Cholesky factor of a symmetric positive matrix, in place (lower half). */
function factor(A: Float64Array, n: number): Float64Array {
  for (let j = 0; j < n; j++) {
    for (let k = 0; k < j; k++) A[j * n + j] -= A[j * n + k] ** 2;
    A[j * n + j] = Math.sqrt(Math.max(1e-9, A[j * n + j]));
    for (let i = j + 1; i < n; i++) {
      for (let k = 0; k < j; k++) A[i * n + j] -= A[i * n + k] * A[j * n + k];
      A[i * n + j] /= A[j * n + j];
    }
  }
  return A;
}

/** First half of solving with a factor. */
function halfway(L: Float64Array, x: Float64Array): Float64Array {
  const n = x.length;
  for (let i = 0; i < n; i++) {
    let v = x[i];
    for (let k = 0, o = i * n; k < i; k++, o++) v -= L[o] * x[k];
    x[i] = v / L[i * n + i];
  }
  return x;
}

/** Solves A·x = b for a symmetric positive A, which is lost. */
export function solve(A: Float64Array, b: Float64Array): Float64Array {
  const n = b.length;
  const L = factor(A, n);
  const x = halfway(L, b.slice());
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i] -= L[k * n + i] * x[k];
    x[i] /= L[i * n + i];
  }
  return x;
}

/** What the things have in common: their mean description, and the factor of how they differ. */
export interface Kind {
  mean: Float64Array;
  L: Float64Array;
}

export function kindOf(mean: Float64Array, cov: Float64Array): Kind {
  const L = cov.slice();
  for (let k = 0; k < DIMS; k++) L[k * DIMS + k] += 0.5;
  return { mean, L: factor(L, DIMS) };
}

/** How far a description is from that of the things, measured by how they differ among themselves. */
export function strangeness(kind: Kind, v: Float32Array): number {
  const d = Float64Array.from(v, (q, k) => q - kind.mean[k]);
  halfway(kind.L, d);
  let s = 0;
  for (let k = 0; k < DIMS; k++) s += d[k] * d[k];
  return s / DIMS;
}

/** The answer at every second place for one size. */
function scan(f: Field, size: number, g: Judge): Float32Array {
  const d = discsOf(size * f.radius);
  const cols = (f.w + 1) >> 1;
  const rows = (f.h + 1) >> 1;
  const out = new Float32Array(cols * rows).fill(-g.offset);
  const disc = RINGS.map(() => new Float32Array(cols * CHANNELS));
  for (let r = 0; r < rows; r++) {
    for (const q of disc) q.fill(0);
    for (const q of d.rows) {
      const into = disc[q.ring];
      const a = (2 * r + q.dy + f.margin) * f.stride + (f.margin - q.half) * CHANNELS;
      addRow(into, f.sums, a, a + (2 * q.half + 1) * CHANNELS);
    }
    for (let k = 0; k < RINGS.length; k++) addRing(out, r * cols, disc[k], k ? disc[k - 1] : null, d.area[k] - (k ? d.area[k - 1] : 0), g.weights, k * CHANNELS);
  }
  return out;
}

function addRow(into: Float32Array, sums: Float32Array, a: number, b: number): void {
  for (let i = 0; i < into.length; i += CHANNELS, a += 2 * CHANNELS, b += 2 * CHANNELS) {
    into[i] += sums[b] - sums[a];
    into[i + 1] += sums[b + 1] - sums[a + 1];
    into[i + 2] += sums[b + 2] - sums[a + 2];
    into[i + 3] += sums[b + 3] - sums[a + 3];
    into[i + 4] += sums[b + 4] - sums[a + 4];
  }
}

function addRing(out: Float32Array, o: number, disc: Float32Array, inner: Float32Array | null, area: number, w: Float64Array, k: number): void {
  const n = 1 / Math.max(1, area);
  const [w0, w1, w2, w3, w4] = [w[k], w[k + 1], w[k + 2], w[k + 3], w[k + 4]];
  for (let i = 0; i < disc.length; i += CHANNELS, o++) {
    const l = (disc[i] - (inner ? inner[i] : 0)) * n;
    const q = (disc[i + 4] - (inner ? inner[i + 4] : 0)) * n * 16 - l * l;
    out[o] +=
      w0 * l + w1 * (disc[i + 1] - (inner ? inner[i + 1] : 0)) * n + w2 * (disc[i + 2] - (inner ? inner[i + 2] : 0)) * n + w3 * (disc[i + 3] - (inner ? inner[i + 3] : 0)) * n + w4 * (q > 0 ? Math.sqrt(q) : 0);
  }
}

/** Peaks over place and size, strongest first; nothing closer to a stronger one than `apart` radii. */
export function peaksOf(f: Field, g: Judge, least: number, apart: number, [from, to]: [number, number]): Peak[] {
  const sizes = SIZES.slice(from, to + 1);
  const maps = sizes.map((s) => scan(f, s, g));
  const cols = (f.w + 1) >> 1;
  const rows = (f.h + 1) >> 1;
  const all: Peak[] = [];
  for (let s = 0; s < sizes.length; s++) {
    const m = maps[s];
    for (let y = 0; y < rows; y++) {
      next: for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const v = m[i];
        if (v < least) continue;
        for (let t = imax(0, s - 1); t <= imin(sizes.length - 1, s + 1); t++) {
          for (let q = imax(0, y - 1); q <= imin(rows - 1, y + 1); q++) for (let u = imax(0, x - 1); u <= imin(cols - 1, x + 1); u++) if (maps[t][q * cols + u] > v) continue next;
        }
        // (between the places and sizes looked at: the top of a parabola)
        const top = (a: number, b: number): number => clamp((a - b) / (2 * (a + b - 2 * v) || -1), -0.5, 0.5);
        const dx = x > 0 && x < cols - 1 ? top(m[i - 1], m[i + 1]) : 0;
        const dy = y > 0 && y < rows - 1 ? top(m[i - cols], m[i + cols]) : 0;
        const ds = s > 0 && s < sizes.length - 1 ? top(maps[s - 1][i], maps[s + 1][i]) : 0;
        all.push({ x: 2 * (x + dx), y: 2 * (y + dy), size: sizes[s] * Math.exp(ds * NEXT), score: v });
      }
    }
  }
  all.sort((a, b) => b.score - a.score);
  // greedy, with a grid for the neighbours
  const cell = Math.max(1, apart * f.radius * sizes[sizes.length - 1]);
  const grid = new Map<number, Peak[]>();
  const out: Peak[] = [];
  for (const p of all) {
    const [cx, cy] = [Math.floor(p.x / cell), Math.floor(p.y / cell)];
    let free = true;
    for (let v = cy - 1; v <= cy + 1 && free; v++) for (let u = cx - 1; u <= cx + 1 && free; u++) for (const o of grid.get(v * 65536 + u) ?? []) if (Math.hypot(o.x - p.x, o.y - p.y) < (apart * f.radius * (o.size + p.size)) / 2) free = false;
    if (!free) continue;
    out.push(p);
    const key = cy * 65536 + cx;
    grid.set(key, [...(grid.get(key) ?? []), p]);
  }
  return out;
}

/** The answer at one place. */
export function answer(f: Field, g: Judge, p: { x: number; y: number; size: number }): number {
  return describe(f, p.size, [p.x, p.y]).reduce((s, v, k) => s + v * g.weights[k], -g.offset);
}
