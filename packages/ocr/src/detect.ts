/**
 * Text detection: page → text line boxes (PP-OCRv6 detector + DB post-processing).
 *
 * The network predicts, per pixel, how likely it lies in the shrunk core of a text line. Pixels
 * above `threshold` form components; each component's minimum-area rectangle is kept when the
 * mean probability inside it reaches `boxThreshold`, then grown back by the shrink distance
 * (area × ratio ÷ perimeter). Numbers follow the model's published configuration.
 */
import { resize, type RgbaImage } from "@freedomscan/imaging";
import { convexHull, minAreaRect, readingQuad, type RotRect } from "./geometry.ts";
import type { Pt, Tensor, TextMap, TextQuad } from "./types.ts";

export interface DetectOptions {
  /** Longest side the page is analysed at, px (rounded to a multiple of 32). Default 1280. */
  maxSide?: number;
  threshold?: number;
  boxThreshold?: number;
  unclipRatio?: number;
}

export interface TextRegion {
  quad: TextQuad;
  score: number;
}

export const DETECT_DEFAULTS = { maxSide: 1280, threshold: 0.2, boxThreshold: 0.45, unclipRatio: 1.4 };
const MAX_REGIONS = 3000;
/** Shortest side of a shrunk core, in network pixels. */
const MIN_SIDE = 3;

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** (v/255 − mean) / std per byte value. The model takes B, G, R planes with these in plane order. */
const PLANE_LUT = MEAN.map((m, c) => Float32Array.from({ length: 256 }, (_, v) => (v / 255 - m) / STD[c]!));

const to32 = (v: number) => Math.max(32, Math.round(v / 32) * 32);

export function detectionInput(img: RgbaImage, maxSide: number): Tensor {
  const s = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = to32(img.width * s);
  const h = to32(img.height * s);
  const small = w === img.width && h === img.height ? img : resize(img, w, h);
  const n = w * h;
  const data = new Float32Array(n * 3);
  const [lb, lg, lr] = PLANE_LUT as [Float32Array, Float32Array, Float32Array];
  const d = small.data;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    data[i] = lb[d[p + 2]!]!;
    data[n + i] = lg[d[p + 1]!]!;
    data[2 * n + i] = lr[d[p]!]!;
  }
  return { data, dims: [1, 3, h, w] };
}

/** Horizontal run of core pixels in one row. */
interface Run {
  y: number;
  x0: number;
  x1: number;
  label: number;
}

/** 8-connected components of `map > threshold`, as runs grouped by component. */
function componentRuns(map: TextMap["data"], w: number, h: number, threshold: number): Run[][] {
  const parent: number[] = [];
  const find = (a: number): number => {
    let r = a;
    while (parent[r] !== r) r = parent[r]!;
    while (parent[a] !== r) {
      const next = parent[a]!;
      parent[a] = r;
      a = next;
    }
    return r;
  };
  const runs: Run[] = [];
  let prevStart = 0;
  let prevEnd = 0;
  for (let y = 0; y < h; y++) {
    const rowStart = runs.length;
    const o = y * w;
    let x = 0;
    while (x < w) {
      while (x < w && map[o + x]! <= threshold) x++;
      if (x >= w) break;
      const x0 = x;
      while (x < w && map[o + x]! > threshold) x++;
      const run: Run = { y, x0, x1: x - 1, label: -1 };
      // Join every run of the row above that touches this one (8-neighbourhood).
      for (let k = prevStart; k < prevEnd; k++) {
        const up = runs[k]!;
        if (up.x0 > run.x1 + 1) break;
        if (up.x1 < run.x0 - 1) continue;
        if (run.label < 0) run.label = find(up.label);
        else {
          const a = find(run.label);
          const b = find(up.label);
          if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
          run.label = Math.min(a, b);
        }
      }
      if (run.label < 0) {
        run.label = parent.length;
        parent.push(run.label);
      }
      runs.push(run);
    }
    prevStart = rowStart;
    prevEnd = runs.length;
  }
  const groups = new Map<number, Run[]>();
  for (const r of runs) {
    const root = find(r.label);
    const g = groups.get(root);
    if (g) g.push(r);
    else groups.set(root, [r]);
  }
  return [...groups.values()];
}

/** Mean of `map` inside a convex quad (pixel centres, rows clipped to the polygon). */
function meanInside(map: TextMap["data"], w: number, h: number, quad: Pt[]): number {
  const y0 = Math.max(0, Math.floor(Math.min(...quad.map((p) => p.y))));
  const y1 = Math.min(h - 1, Math.ceil(Math.max(...quad.map((p) => p.y))));
  let sum = 0;
  let n = 0;
  for (let y = y0; y <= y1; y++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 4; i++) {
      const a = quad[i]!;
      const b = quad[(i + 1) & 3]!;
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      if (y < top - 0.5 || y > bottom + 0.5) continue;
      if (bottom - top < 1e-3) {
        lo = Math.min(lo, a.x, b.x);
        hi = Math.max(hi, a.x, b.x);
        continue;
      }
      const t = Math.min(1, Math.max(0, (y - a.y) / (b.y - a.y)));
      const x = a.x + (b.x - a.x) * t;
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    const xa = Math.max(0, Math.round(lo));
    const xb = Math.min(w - 1, Math.round(hi));
    for (let x = xa; x <= xb; x++) sum += map[y * w + x]!;
    if (xb >= xa) n += xb - xa + 1;
  }
  return n ? sum / n : 0;
}

/**
 * Decode a probability map into line rectangles in network pixels, best first. Byte maps
 * (0..255, what the native module returns) and float maps (0..1) give the same boxes.
 */
export function decodeDetection(map: TextMap["data"], w: number, h: number, opts: DetectOptions = {}): { rect: RotRect; score: number }[] {
  const unit = map instanceof Uint8Array ? 255 : 1;
  const threshold = (opts.threshold ?? DETECT_DEFAULTS.threshold) * unit;
  const boxThreshold = opts.boxThreshold ?? DETECT_DEFAULTS.boxThreshold;
  const ratio = opts.unclipRatio ?? DETECT_DEFAULTS.unclipRatio;
  const out: { rect: RotRect; score: number }[] = [];
  for (const runs of componentRuns(map, w, h, threshold)) {
    const pts: Pt[] = [];
    for (const r of runs) {
      pts.push({ x: r.x0, y: r.y });
      if (r.x1 !== r.x0) pts.push({ x: r.x1, y: r.y });
    }
    const rect = minAreaRect(convexHull(pts));
    if (Math.min(rect.w, rect.h) < MIN_SIDE) continue;
    const score = meanInside(map, w, h, readingQuad(rect)) / unit;
    if (score < boxThreshold) continue;
    const grow = (rect.w * rect.h * ratio) / (2 * (rect.w + rect.h));
    const grown: RotRect = { ...rect, w: rect.w + 2 * grow, h: rect.h + 2 * grow };
    if (Math.min(grown.w, grown.h) < MIN_SIDE + 2) continue;
    out.push({ rect: grown, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, MAX_REGIONS);
}

/** Text regions in picture pixels, best first. */
export function regionsFromMap(map: TextMap, opts: DetectOptions = {}): TextRegion[] {
  const { width: w, height: h, scaleX: sx, scaleY: sy } = map;
  const clampX = (v: number) => Math.min(w * sx, Math.max(0, v));
  const clampY = (v: number) => Math.min(h * sy, Math.max(0, v));
  return decodeDetection(map.data, w, h, opts).map(({ rect, score }) => ({
    // +0.5: network pixel centres → picture coordinates
    quad: readingQuad(rect).map((p) => ({ x: clampX((p.x + 0.5) * sx), y: clampY((p.y + 0.5) * sy) })) as TextQuad,
    score,
  }));
}
