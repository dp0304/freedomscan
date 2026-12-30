/**
 * Watermarks (去浮水印): large pale letters or a logo across the page, or a small line repeated all
 * over it, printed behind the text or laid over it by an app. They have one thing in common: a single
 * light tone, the same everywhere. So the tone is found first (a peak in the darkness of strokes that
 * is neither paper nor print), then the strokes that have it are judged by what no part of a form or
 * a text does: they are much broader than print, run at an angle, or print runs across them. Only then
 * is anything changed, and only there: the mark's tone is mapped back to the paper's, the print over
 * it to the tone of the print elsewhere.
 */
import { largePictures } from "./looks.ts";
import { connectedRuns, type Runs } from "./internal/components.ts";
import { dilatePacked, maxRect } from "./internal/morph.ts";
import { native } from "./internal/native.ts";
import { gaussFromBoxes, paperDivider, type PaperGain, type PaperModel, paperOf, Upsampler } from "./internal/paper.ts";
import { fillUnknown } from "./internal/pullpush.ts";
import { fastDownscale, packedPixels } from "./internal/resample.ts";
import { sparsePage } from "./internal/sparse.ts";
import { assertImage, clamp, median, smoothstep } from "./internal/util.ts";
import type { Rgb, RgbaImage } from "./types.ts";

export interface WatermarkResult {
  /** A watermark was found (and removed). */
  found: boolean;
  /** 0 … 1: how sure that is. */
  confidence: number;
  /** The page without it; the given image itself when nothing was found. */
  image: RgbaImage;
}

export interface RemoveWatermarkOptions {
  /** Least confidence to act on (default 0.5). */
  minConfidence?: number;
}

/** Longest side of the image the mark is looked for in. */
const WORK = 1600;

/** Finds a watermark and takes it out; print, stamps, table lines and handwriting stay. */
export function removeWatermark(img: RgbaImage, opts: RemoveWatermarkOptions = {}): WatermarkResult {
  assertImage(img, "removeWatermark");
  const { minConfidence = 0.5 } = opts;
  const done = native()?.unmarked(img, minConfidence, true);
  if (done) return { ...done, image: done.image ?? img };
  const mark = findMark(img, minConfidence);
  if (!mark) return { found: false, confidence: 0, image: img };
  if (!mark.found) return { found: false, confidence: mark.confidence, image: img };
  return { found: true, confidence: mark.confidence, image: lift(img, mark) };
}

/** Only the question whether there is one (about a third of the work). */
export function detectWatermark(img: RgbaImage, opts: RemoveWatermarkOptions = {}): { found: boolean; confidence: number } {
  assertImage(img, "detectWatermark");
  const { minConfidence = 0.5 } = opts;
  const done = native()?.unmarked(img, minConfidence, false);
  if (done) return { found: done.found, confidence: done.confidence };
  const mark = findMark(img, minConfidence);
  return { found: mark?.found ?? false, confidence: mark?.confidence ?? 0 };
}

/** The page at working size, relative to its paper. */
interface View {
  w: number;
  h: number;
  gain: PaperGain;
  /** Colours relative to the paper (packed, paper ≈ 255). */
  rel: Int32Array;
  /** Darkness by the darkest channel. */
  dark: Uint8Array;
  /** Darkness of blank paper per channel, and how much it varies. */
  base: Rgb;
  noise: number;
  /** Pictures: 255 = nothing to look for here. */
  picture: Uint8Array | null;
  /** Shaded cells (the head of a table): their darkness has been taken off `rel` and `dark`. */
  cells: readonly Cell[];
}

/** A shaded cell at working size (right / bottom exclusive) and its darkness per channel. */
interface Cell {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  tone: Rgb;
}

interface Mark {
  found: boolean;
  confidence: number;
  view: View;
  /** Darkness of the mark per channel, relative to the paper (base taken off). */
  tone: Rgb;
  /** 1 = the mark's strokes. */
  strokes: Uint8Array;
  /** 1 = print and other things on the page, with their soft edges. */
  print: Uint8Array;
}

/**
 * Paper without anything on it, broad strokes included: lightest colours around, over 1/20 of the
 * page. (The usual paper model takes broad pale strokes for shading.)
 */
function wideGround(model: PaperModel): PaperGain {
  const { gw, gh, small } = model;
  const r = Math.max(3, Math.round(Math.max(gw, gh) / 40));
  const closed = dilatePacked(dilatePacked(packedPixels(small.data), gw, gh, r), gw, gh, r, true);
  const channel = new Uint8Array(gw * gh);
  const plane = (shift: number): Float32Array => {
    for (let i = 0; i < closed.length; i++) channel[i] = (closed[i] >>> shift) & 255;
    const p = gaussFromBoxes(channel, gw, gh, r / 2.5);
    for (let i = 0; i < p.length; i++) p[i] = (4096 * 255) / Math.max(1, p[i]);
    return p;
  };
  return { gw, gh, r: plane(0), g: plane(8), b: plane(16) };
}

function viewOf(img: RgbaImage): View {
  const model = paperOf(img);
  const a = fastDownscale(img, WORK).image;
  const { width: w, height: h } = a;
  const gain = wideGround(model);
  const divider = paperDivider(a, gain);
  const rel = new Int32Array(w * h);
  const dark = new Uint8Array(w * h);
  const hist = [0, 1, 2, 3].map(() => new Uint32Array(256));
  for (let y = 0, i = 0; y < h; y++) {
    if (y % divider.group === 0) divider.prepare(y, 0, w);
    divider.row(y, 0, w, rel, y * w, null, 0);
    for (const e = i + w; i < e; i++) {
      const p = rel[i];
      const r = 255 - (p & 255);
      const g = 255 - ((p >>> 8) & 255);
      const b = 255 - ((p >>> 16) & 255);
      const d = r > g ? (r > b ? r : b) : g > b ? g : b;
      dark[i] = d;
      hist[0][r]++;
      hist[1][g]++;
      hist[2][b]++;
      hist[3][d]++;
    }
  }
  const at = (t: Uint32Array, q: number): number => {
    let n = 0;
    for (let v = 0; v < 40; v++) n += t[v];
    for (let v = 0, acc = 0; v < 40; v++) if ((acc += t[v]) >= q * n) return v;
    return 0;
  };
  return {
    w,
    h,
    gain,
    rel,
    dark,
    base: [at(hist[0], 0.5), at(hist[1], 0.5), at(hist[2], 0.5)],
    noise: at(hist[3], 0.8) - at(hist[3], 0.5),
    picture: picturesOf(img, model, w, h),
    cells: [],
  };
}

/** The same view with the shading of some cells taken off: they are paper of another colour. */
function unshaded(v: View, cells: readonly Cell[]): View {
  const rel = new Int32Array(v.rel);
  const dark = new Uint8Array(v.dark);
  for (const { x0, y0, x1, y1, tone } of cells) {
    for (let y = y0; y < y1; y++) {
      for (let i = y * v.w + x0, e = y * v.w + x1; i < e; i++) {
        const p = rel[i];
        const r = Math.min(255, (p & 255) + tone[0]);
        const g = Math.min(255, ((p >>> 8) & 255) + tone[1]);
        const b = Math.min(255, ((p >>> 16) & 255) + tone[2]);
        rel[i] = (p & 0xff000000) | (b << 16) | (g << 8) | r;
        dark[i] = 255 - Math.min(r, g, b);
      }
    }
  }
  return { ...v, rel, dark, cells };
}

/** Large pictures; pale areas are none (a broad letter of the mark may look like one). */
function picturesOf(img: RgbaImage, model: PaperModel, w: number, h: number): Uint8Array | null {
  const { gw, gh } = model;
  const large = largePictures(sparsePage(img, model));
  if (!large.includes(255)) return null;
  const runs = connectedRuns(large, gw, gh, false);
  const area = new Int32Array(runs.count + 1);
  const strong = new Int32Array(runs.count + 1);
  const small = packedPixels(model.small.data);
  const [R, G, B] = model.level;
  eachRun(runs, gh, (y, a, b, c) => {
    area[c] += b - a;
    for (let i = y * gw + a, e = y * gw + b; i < e; i++) {
      const p = small[i];
      if ((p & 255) < 0.5 * R || ((p >>> 8) & 255) < 0.5 * G || ((p >>> 16) & 255) < 0.5 * B) strong[c]++;
    }
  });
  const grid = new Uint8Array(gw * gh);
  let any = false;
  eachRun(runs, gh, (y, a, b, c) => {
    if (strong[c] < 0.05 * area[c]) return;
    grid.fill(255, y * gw + a, y * gw + b);
    any = true;
  });
  if (!any) return null;
  const wide = maxRect(grid, gw, gh, 3, 3);
  const out = new Uint8Array(w * h);
  const up = new Upsampler(wide, gw, gh, w, h);
  for (let y = 0; y < h; y++) up.row(y, 0, w, out, y * w);
  return out;
}

const eachRun = (runs: Runs, h: number, f: (y: number, a: number, b: number, c: number) => void): void => {
  for (let y = 0; y < h; y++) for (let k = runs.start[y]; k < runs.start[y + 1]; k++) f(y, runs.from[k], runs.to[k], runs.component[k]);
};

/** Darkest tone that still is a watermark rather than print. */
const DARKEST = 112;

/**
 * Tones that many strokes share: peaks in the colours of ridge pixels, which are as dark as their
 * neighbours along the stroke and no lighter than those across it (soft edges of print are).
 */
function tonesOf(v: View): Rgb[] {
  const { w, h, rel, dark, base, noise, picture } = v;
  const near = 4 + 1.5 * noise;
  const lo = Math.max(...base) + Math.max(6, 2 * noise);
  const B = 32; // bins of 4 levels
  const count = new Uint32Array(B * B * B);
  const across = [
    [1, w],
    [w, 1],
    [w + 1, w - 1],
    [w - 1, w + 1],
  ];
  const bin = (d: number): number => (d < 0 ? 0 : d > 127 ? 31 : d >> 2);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      const d = dark[i];
      if (d < lo || d > DARKEST + 12 || picture?.[i]) continue;
      let ridge = false;
      for (let k = 0; k < 4 && !ridge; k++) {
        const [e, f] = across[k];
        ridge = Math.abs(d - dark[i - e]) <= near && Math.abs(d - dark[i + e]) <= near && dark[i - f] <= d + near && dark[i + f] <= d + near;
      }
      if (!ridge) continue;
      const p = rel[i];
      count[(bin(255 - (p & 255) - base[0]) * B + bin(255 - ((p >>> 8) & 255) - base[1])) * B + bin(255 - ((p >>> 16) & 255) - base[2])]++;
    }
  }
  const sum = boxed(count, B);
  const peaks: { mass: number; tone: Rgb }[] = [];
  const least = 0.0025 * w * h;
  for (let r = 0; r < B; r++) {
    for (let g = 0; g < B; g++) {
      for (let b = 0; b < B; b++) {
        const i = (r * B + g) * B + b;
        const m = sum[i];
        if (m < least || 0.299 * r + 0.587 * g + 0.114 * b < 1.5 || Math.max(r, g, b) < 3 || Math.max(r, g, b) > DARKEST / 4) continue;
        if (!isTop(sum, B, r, g, b)) continue;
        // the mean of what is around the peak
        const s = [0, 0, 0];
        let n = 0;
        for (let u = Math.max(0, r - 1); u <= Math.min(B - 1, r + 1); u++) {
          for (let e = Math.max(0, g - 1); e <= Math.min(B - 1, g + 1); e++) {
            for (let z = Math.max(0, b - 1); z <= Math.min(B - 1, b + 1); z++) {
              const c = count[(u * B + e) * B + z];
              n += c;
              s[0] += c * (4 * u + (u ? 2 : 0));
              s[1] += c * (4 * e + (e ? 2 : 0));
              s[2] += c * (4 * z + (z ? 2 : 0));
            }
          }
        }
        peaks.push({ mass: m, tone: [s[0] / n, s[1] / n, s[2] / n] });
      }
    }
  }
  return peaks
    .sort((a, b) => b.mass - a.mass)
    .slice(0, 4)
    .map((p) => p.tone);
}

/** Sums over 3 × 3 × 3 bins. */
function boxed(count: Uint32Array, B: number): Uint32Array {
  let cur = count;
  for (const step of [1, B, B * B]) {
    const next = new Uint32Array(cur.length);
    for (let i = 0; i < cur.length; i++) {
      const k = Math.floor(i / step) % B;
      next[i] = cur[i] + (k > 0 ? cur[i - step] : 0) + (k < B - 1 ? cur[i + step] : 0);
    }
    cur = next;
  }
  return cur;
}

/** Nothing larger within two bins (ties: the first one). */
function isTop(sum: Uint32Array, B: number, r: number, g: number, b: number): boolean {
  const i = (r * B + g) * B + b;
  const m = sum[i];
  for (let u = Math.max(0, r - 2); u <= Math.min(B - 1, r + 2); u++) {
    for (let v = Math.max(0, g - 2); v <= Math.min(B - 1, g + 2); v++) {
      for (let z = Math.max(0, b - 2); z <= Math.min(B - 1, b + 2); z++) {
        const j = (u * B + v) * B + z;
        if (sum[j] > m || (sum[j] === m && j < i)) return false;
      }
    }
  }
  return true;
}

/** Kinds of shapes with the mark's tone. */
const LETTER = 1;
const BAR = 2; // filled: a straight stroke, or a cell or a highlighted line of the page
const SCRAP = 3; // too small to tell

/** What speaks for a tone being a watermark. */
interface Evidence {
  strokes: Uint8Array;
  print: Uint8Array;
  /** Area of its strokes, and of what has the tone but another shape, as a share of the page. */
  area: number;
  other: number;
  /** Share of the area in strokes broader than 9 pixels (1.7 mm on A4: no print but the largest). */
  broad: number;
  /** Print that runs across its strokes, relative to their area. */
  crossed: number;
  /** How far its letters are turned (−45 … 45°), and how well its edges agree on that (0 … 1). */
  angle: number;
  lines: number;
  /** Darkness of the tone. */
  depth: number;
  /** Shaded cells and highlighted lines that have this tone. */
  cells: Cell[];
}

function judge(v: View, tone: Rgb): Evidence {
  const { w, h, rel, dark, base, noise, picture } = v;
  const n = w * h;
  const [tr, tg, tb] = tone;
  const power = tr * tr + tg * tg + tb * tb;
  const depth = Math.max(tr, tg, tb);
  const upper = 1 + Math.max(0.3, (3 * noise) / depth);
  const off = Math.max(9 + noise, 0.4 * depth);
  const like = new Uint8Array(n);
  const print = new Uint8Array(n);
  const lo = 0.6 * depth + 10;
  for (let i = 0; i < n; i++) {
    const p = rel[i];
    const r = 255 - (p & 255) - base[0];
    const g = 255 - ((p >>> 8) & 255) - base[1];
    const b = 255 - ((p >>> 16) & 255) - base[2];
    const t = (r * tr + g * tg + b * tb) / power;
    const e2 = r * r + g * g + b * b - t * t * power;
    if (t > 0.4 && t < upper && e2 < off * off) like[i] = t > 0.75 ? 2 : 1;
    else if ((t >= upper || e2 >= off * off) && dark[i] > lo) print[i] = 1;
  }
  const soft = maxRect(print, w, h, 2, 2);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = like[i] && !soft[i] && !picture?.[i] ? 1 : 0;
  // shapes are judged as if the print over them were not there: it is closed over
  const side = Math.max(w, h);
  const gap = Math.max(2, Math.round(side / 320));
  const shape = maxRect(maxRect(mask, w, h, gap, gap), w, h, gap, gap, true);
  for (let i = 0; i < n; i++) shape[i] = mask[i] | (shape[i] & soft[i]);
  const runs = connectedRuns(shape, w, h);
  const size = runs.count + 1;
  const full = new Int32Array(size);
  const area = new Int32Array(size);
  const core = new Int32Array(size);
  const over = new Int32Array(size);
  const box = new Int32Array(4 * size);
  for (let c = 0; c < size; c++) box.set([w, h, 0, 0], 4 * c);
  eachRun(runs, h, (y, a, b, c) => {
    full[c] += b - a;
    for (let i = y * w + a, e = y * w + b; i < e; i++) {
      area[c] += mask[i];
      if (print[i]) over[c]++;
      else if (mask[i] && like[i] === 2) core[c]++;
    }
    if (a < box[4 * c]) box[4 * c] = a;
    if (y < box[4 * c + 1]) box[4 * c + 1] = y;
    if (b > box[4 * c + 2]) box[4 * c + 2] = b;
    box[4 * c + 3] = y + 1;
  });
  const blankIn = counter(shape, soft, w, h);
  const own = new Uint8Array(size);
  const evidence: Evidence = { strokes: mask, print: soft, area: 0, other: 0, broad: 0, crossed: 0, angle: 0, lines: 0, depth, cells: [] };
  let covered = 0;
  let largest = 0;
  for (let c = 1; c < size; c++) {
    const toned = core[c] > 0.5 * area[c];
    if (area[c] < 6) {
      if (toned) own[c] = SCRAP;
      continue;
    }
    const bw = box[4 * c + 2] - box[4 * c];
    const bh = box[4 * c + 3] - box[4 * c + 1];
    const thin = Math.min(bw, bh);
    if (thin <= 5 && Math.max(bw, bh) >= 4 * thin) {
      if (toned && Math.max(bw, bh) < 0.03 * side) own[c] = SCRAP;
      continue; // a rule
    }
    // a filled cell, a highlighted line: hardly any blank paper within its bounds
    const solid = thin >= 10 && blankIn(box[4 * c], box[4 * c + 1], box[4 * c + 2], box[4 * c + 3]) < 0.12 * bw * bh;
    if (solid || core[c] < 0.3 * area[c]) {
      evidence.other += area[c] / n;
      if (toned) own[c] = BAR; // or a straight stroke of a letter?
      if (toned && solid && bw * bh > 0.0004 * n) evidence.cells.push({ x0: box[4 * c], y0: box[4 * c + 1], x1: box[4 * c + 2], y1: box[4 * c + 3], tone });
      continue;
    }
    own[c] = LETTER;
    largest = Math.max(largest, area[c]);
    evidence.area += area[c] / n;
    evidence.crossed += over[c];
    covered += full[c];
  }
  if (evidence.area < 0.001) return evidence;
  evidence.crossed /= covered;
  const letters = (): void => {
    shape.fill(0);
    eachRun(runs, h, (y, a, b, c) => {
      if (own[c] === LETTER) shape.fill(1, y * w + a, y * w + b);
    });
  };
  letters();
  const half = Math.max(2, Math.round(side / 400));
  const eroded = maxRect(shape, w, h, half, half, true);
  const inner = new Int32Array(size);
  eachRun(runs, h, (y, a, b, c) => {
    for (let i = y * w + a, e = y * w + b; i < e; i++) inner[c] += eroded[i];
  });
  let wide = 0;
  for (let c = 1; c < size; c++) wide += inner[c];
  evidence.broad = wide / covered;
  if (evidence.broad > 0.15) {
    // a mark of broad letters: small thin ones (print washed out by glare has the same tone) are none
    // of it unless they hang on those
    for (let c = 1; c < size; c++) {
      if (own[c] !== LETTER || inner[c] >= 0.4 * evidence.broad * full[c]) continue;
      if (Math.min(box[4 * c + 2] - box[4 * c], box[4 * c + 3] - box[4 * c + 1]) < side / 50) own[c] = SCRAP;
    }
    letters();
  }
  // bars and scraps are part of it when letters are next to them
  const reach = Math.round(side / 14);
  const beside = maxRect(shape, w, h, 8, 8);
  const close = new Uint8Array(size);
  eachRun(runs, h, (y, a, b, c) => {
    if (own[c] === SCRAP) for (let i = y * w + a, e = y * w + b; i < e; i++) if (beside[i]) close[c] = 1;
  });
  // (a bar has exactly the mark's tone: the fill of a table's head has one of its own)
  const mean = new Float64Array(4 * size);
  eachRun(runs, h, (y, a, b, c) => {
    if (own[c] !== BAR) return;
    for (let i = y * w + a, e = y * w + b; i < e; i++) {
      if (like[i] !== 2 || !mask[i]) continue;
      const p = rel[i];
      mean[4 * c] += 255 - (p & 255) - base[0];
      mean[4 * c + 1] += 255 - ((p >>> 8) & 255) - base[1];
      mean[4 * c + 2] += 255 - ((p >>> 16) & 255) - base[2];
      mean[4 * c + 3]++;
    }
  });
  for (let c = 1; c < size; c++) {
    if (own[c] !== BAR || area[c] > 2 * largest) continue;
    if (tone.some((t, q) => Math.abs(mean[4 * c + q] / mean[4 * c + 3] - t) > Math.max(4, 0.15 * depth))) continue;
    for (let o = 1; o < size && !close[c]; o++) {
      if (own[o] !== LETTER || area[o] < 0.2 * area[c]) continue;
      const dx = Math.max(box[4 * o] - box[4 * c + 2], box[4 * c] - box[4 * o + 2]);
      const dy = Math.max(box[4 * o + 1] - box[4 * c + 3], box[4 * c + 1] - box[4 * o + 3]);
      if (dx < reach && dy < reach) close[c] = 1;
    }
    if (close[c]) evidence.other -= area[c] / n;
  }
  eachRun(runs, h, (y, a, b, c) => {
    if (own[c] !== LETTER && !close[c]) mask.fill(0, y * w + a, y * w + b);
  });
  Object.assign(evidence, turnOf(dark, mask, soft, w, h));
  return evidence;
}

/** Counts the pixels of a box that are neither in `a` nor in `b` (summed area table). */
function counter(a: Uint8Array, b: Uint8Array, w: number, h: number): (x0: number, y0: number, x1: number, y1: number) => number {
  const sums = new Int32Array((w + 1) * (h + 1));
  for (let y = 0, i = 0; y < h; y++) {
    let row = 0;
    for (let x = 0, o = (y + 1) * (w + 1) + 1; x < w; x++, i++, o++) {
      if (!(a[i] | b[i])) row++;
      sums[o] = sums[o - w - 1] + row;
    }
  }
  return (x0, y0, x1, y1) => sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0];
}

/**
 * How far the strokes are turned, −45 … 45°: letters consist mostly of strokes along and across the
 * line of writing, so the directions of their edges, taken modulo 90°, point there. `lines` = how
 * well they agree (0 … 1). Works on any scrap of a letter, however little the print leaves of it.
 */
function turnOf(dark: Uint8Array, mask: Uint8Array, soft: Uint8Array, w: number, h: number): { angle: number; lines: number } {
  let c = 0;
  let s = 0;
  let sum = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      if (!mask[i] || soft[i - 1] | soft[i + 1] | soft[i - w] | soft[i + w]) continue;
      const gx = dark[i + 1] - dark[i - 1] + 0.5 * (dark[i + 1 - w] + dark[i + 1 + w] - dark[i - 1 - w] - dark[i - 1 + w]);
      const gy = dark[i + w] - dark[i - w] + 0.5 * (dark[i + w - 1] + dark[i + w + 1] - dark[i - w - 1] - dark[i - w + 1]);
      const m2 = gx * gx + gy * gy;
      if (m2 < 64) continue;
      // |g| · e^(4iθ)
      const a = gx * gx - gy * gy;
      const b = 2 * gx * gy;
      const m = Math.sqrt(m2);
      const k = 1 / (m2 * m);
      c += (a * a - b * b) * k;
      s += 2 * a * b * k;
      sum += m;
    }
  }
  if (!sum) return { angle: 0, lines: 0 };
  return { angle: (-Math.atan2(s, c) * 45) / Math.PI, lines: Math.hypot(c, s) / sum };
}

function confidenceOf(e: Evidence): number {
  if (e.area < 0.003) return 0;
  const turned = smoothstep(5, 9, Math.abs(e.angle)) * smoothstep(0.12, 0.25, e.lines);
  const signs = 0.55 * smoothstep(0.12, 0.3, e.broad) + 0.4 * smoothstep(0.008, 0.03, e.crossed) + 0.6 * turned;
  // strokes of one tone, not odds and ends; and the paler, the less likely print
  const pure = smoothstep(0.3, 0.6, e.area / (e.area + e.other));
  return clamp(signs, 0, 1) * pure * (1 - 0.6 * smoothstep(70, DARKEST, e.depth));
}

function findMark(img: RgbaImage, least: number): Mark | null {
  if (Math.max(img.width, img.height) < 300) return null;
  let view = viewOf(img);
  const judged = tonesOf(view).map((tone) => {
    const evidence = judge(view, tone);
    return { tone, evidence, confidence: confidenceOf(evidence) };
  });
  if (!judged.length) return null;
  const best = judged.reduce((a, b) => (b.confidence > a.confidence ? b : a));
  const found = best.confidence >= least;
  let { strokes, print } = best.evidence;
  const cells = judged.filter((j) => j !== best).flatMap((j) => j.evidence.cells);
  if (found && cells.length) {
    // the mark may run across shaded cells: look again with their shading off
    view = unshaded(view, cells);
    ({ strokes, print } = judge(view, best.tone));
  }
  return { found, confidence: best.confidence, view, tone: best.tone, strokes, print };
}

/** Darkness of the mark and of the blank paper around it, on a grid of `CELL`-pixel cells (r, g, b). */
interface Tones {
  gw: number;
  gh: number;
  mark: Float32Array;
  paper: Float32Array;
}
const CELL = 24;

/** The mark's tone from place to place: light and printer are not quite the same everywhere. */
function localTones(m: Mark, inside: Uint8Array): Tones {
  const { w, h, rel, dark, base, noise } = m.view;
  const gw = Math.ceil(w / CELL);
  const gh = Math.ceil(h / CELL);
  const near = maxRect(m.strokes, w, h, 3, 3);
  const blank = Math.max(...base) + 0.5 * Math.min(12 + noise, Math.max(...m.tone));
  const planes = [0, 1].map(() => ({ sum: new Float32Array(3 * gw * gh), n: new Int32Array(gw * gh) }));
  for (let y = 0, i = 0; y < h; y++) {
    const row = Math.floor(y / CELL) * gw;
    for (let x = 0; x < w; x++, i++) {
      const k = inside[i] ? 0 : near[i] || m.print[i] || dark[i] > blank ? -1 : 1;
      if (k < 0) continue;
      const c = row + Math.floor(x / CELL);
      const p = rel[i];
      const { sum, n } = planes[k];
      sum[3 * c] += 255 - (p & 255);
      sum[3 * c + 1] += 255 - ((p >>> 8) & 255);
      sum[3 * c + 2] += 255 - ((p >>> 16) & 255);
      n[c]++;
    }
  }
  const [mark, paper] = planes.map(({ sum, n }, k) => {
    const known = new Uint8Array(n.length);
    for (let c = 0; c < n.length; c++) {
      if (n[c] < 24) continue;
      known[c] = 1;
      for (let q = 0; q < 3; q++) sum[3 * c + q] /= n[c];
    }
    const typical = k === 0 ? m.tone.map((t, q) => t + base[q]) : base;
    if (!fillUnknown(sum, known, gw, gh)) for (let i = 0; i < sum.length; i++) sum[i] = typical[i % 3];
    // nothing far from the typical tone: that would be something else
    for (let i = 0; i < sum.length; i++) sum[i] = clamp(sum[i], typical[i % 3] - 10, typical[i % 3] + 10);
    return sum;
  });
  return { gw, gh, mark, paper };
}

/**
 * How print on the mark compares with print beside it, per channel: 1 / contrast. A mark laid over
 * the page veils the print, one behind it does not; either way the print is to be equally dark inside
 * and outside. Compared within small areas, where the print is most likely of one kind. `ink`: the
 * colour (darkness per channel) of coloured print, if there is any.
 */
function printGain(m: Mark, cover: Uint8Array): { gain: Rgb; ink: Rgb | null } {
  const { w, h, rel, dark, base } = m.view;
  const beside = maxRect(m.strokes, w, h, 24, 24);
  const T = 80;
  const tw = Math.ceil(w / T);
  const sum = new Float64Array(8 * tw * Math.ceil(h / T)); // outside: r g b n, inside: r g b n
  let plain = 0;
  let coloured = 0;
  const ink = [0, 0, 0];
  const black = unmixer(m.tone, [1, 1, 1]);
  const shares: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      const d = dark[i];
      // centres of strokes
      if (d < 110 || !beside[i] || dark[i - 1] > d || dark[i + 1] > d || dark[i - w] > d || dark[i + w] > d) continue;
      const side = cover[i] === 0 ? 0 : cover[i] === 255 && cover[i - 1] === 255 && cover[i + 1] === 255 ? 1 : 2;
      const p = rel[i];
      const v = [255 - (p & 255) - base[0], 255 - ((p >>> 8) & 255) - base[1], 255 - ((p >>> 16) & 255) - base[2]];
      if (black && cover[i] > 100 && Math.min(v[0], v[1], v[2]) > 130) shares.push(black.a[0] * v[0] + black.a[1] * v[1] + black.a[2] * v[2]);
      if (side > 1) continue;
      const spread = Math.max(v[0], v[1], v[2]) - Math.min(v[0], v[1], v[2]);
      if (side === 0) {
        if (spread > 45) {
          coloured++;
          for (let q = 0; q < 3; q++) ink[q] += v[q];
          continue;
        }
        plain++;
      } else if (spread > 45 + Math.max(...m.tone)) continue;
      const o = 8 * (Math.floor(y / T) * tw + Math.floor(x / T)) + 4 * side;
      for (let q = 0; q < 3; q++) sum[o + q] += v[q];
      sum[o + 3]++;
    }
  }
  // A veil dims all channels alike, and more than its darkness on paper tells (its ink is not
  // black). It is one when a coloured mark shows its colour even on black print.
  const depth = Math.max(...m.tone);
  shares.sort((a, b) => b - a);
  const veil = shares.length >= 12 && shares[Math.floor(0.3 * shares.length)] > 0.5; // (some are not covered after all)
  const most = 510 / (255 - depth) - 1;
  const gain = m.tone.map((t, q) => {
    const ratios: number[] = [];
    for (let o = 0; o < sum.length; o += 8) {
      if (sum[o + 3] < 12 || sum[o + 7] < 12) continue;
      ratios.push(sum[o + q] / sum[o + 3] / Math.max(40, sum[o + 4 + q] / sum[o + 7] - t));
    }
    const least = 255 / (255 - (veil ? depth : t));
    return ratios.length >= 4 ? clamp(median(ratios), least, most) : veil ? 195 / Math.max(120, 195 - depth) : least;
  }) as Rgb;
  return { gain, ink: coloured > 0.1 * (coloured + plain) ? (ink.map((v) => v / coloured) as Rgb) : null };
}

/**
 * Share of the mark at every pixel (0 … 255): seen beside the print, inferred under it. Close to
 * print, two kinds of pixels still tell: paper-white ones (ink of either kind only darkens), and flat
 * ones that have the mark's tone (the soft edges of letters are steep).
 */
function coverage(m: Mark): Uint8Array {
  const { w, h, rel, dark, base, noise } = m.view;
  const { strokes, print, tone } = m;
  const [tr, tg, tb] = tone;
  const power = tr * tr + tg * tg + tb * tb;
  const near = 3 + 1.2 * noise;
  const around = maxRect(strokes, w, h, 10, 10);
  // 0 = blank paper, 1 = mark, 2 = hidden by print
  const seen = new Uint8Array(w * h);
  for (let i = 0; i < seen.length; i++) {
    if (!print[i]) {
      seen[i] = strokes[i];
      continue;
    }
    seen[i] = 2;
    if (!around[i] || i < w || i >= seen.length - w) continue;
    const p = rel[i];
    const r = 255 - (p & 255) - base[0];
    const g = 255 - ((p >>> 8) & 255) - base[1];
    const b = 255 - ((p >>> 16) & 255) - base[2];
    const t = (r * tr + g * tg + b * tb) / power;
    if (t < 0.25) seen[i] = 0;
    else if (t > 0.7 && t < 1.3 && r * r + g * g + b * b - t * t * power < 0.06 * power + 60) {
      const d = dark[i];
      if (Math.abs(d - dark[i - 1]) <= near && Math.abs(d - dark[i + 1]) <= near && Math.abs(d - dark[i - w]) <= near && Math.abs(d - dark[i + w]) <= near) seen[i] = 1;
    }
  }
  const sums = [1, 2].map((kind) => {
    const s = new Int32Array((w + 1) * (h + 1));
    for (let y = 0, i = 0; y < h; y++) {
      let row = 0;
      for (let x = 0, o = (y + 1) * (w + 1) + 1; x < w; x++, i++, o++) {
        if (seen[i] === kind) row++;
        s[o] = s[o - w - 1] + row;
      }
    }
    return s;
  });
  const inBox = (s: Int32Array, x0: number, y0: number, x1: number, y1: number): number => s[y1 * (w + 1) + x1] - s[y0 * (w + 1) + x1] - s[y1 * (w + 1) + x0] + s[y0 * (w + 1) + x0];
  const out = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (seen[i] < 2) {
        out[i] = seen[i] ? 255 : 0;
        continue;
      }
      if (!around[i]) continue;
      for (const r of [1, 2, 3, 5, 8, 13]) {
        const x0 = Math.max(0, x - r);
        const y0 = Math.max(0, y - r);
        const x1 = Math.min(w, x + r + 1);
        const y1 = Math.min(h, y + r + 1);
        const all = (x1 - x0) * (y1 - y0);
        const known = all - inBox(sums[1], x0, y0, x1, y1);
        if (known < Math.max(3, 0.2 * all) && r < 13) continue;
        // (the border of the mark is sharp: decide rather than blur)
        if (known) out[i] = 255 * smoothstep(0.3, 0.7, inBox(sums[0], x0, y0, x1, y1) / known) + 0.5;
        break;
      }
    }
  }
  return out;
}

/**
 * Splits a colour into mark and ink: a · v = share of the mark, n · v = what neither explains. Null
 * when the two are too much alike.
 */
function unmixer(tone: Rgb, ink: Rgb): { a: Rgb; n: Rgb } | null {
  const [t, k] = [tone, ink];
  const n: Rgb = [t[1] * k[2] - t[2] * k[1], t[2] * k[0] - t[0] * k[2], t[0] * k[1] - t[1] * k[0]];
  const nn = n[0] ** 2 + n[1] ** 2 + n[2] ** 2;
  const tt = t[0] ** 2 + t[1] ** 2 + t[2] ** 2;
  const kk = k[0] ** 2 + k[1] ** 2 + k[2] ** 2;
  if (nn < 0.12 * tt * kk) return null; // (sin² of the angle between them)
  // a ⟂ ink, a · tone = 1, in the plane of the two: (k × n) / nn
  const a: Rgb = [k[1] * n[2] - k[2] * n[1], k[2] * n[0] - k[0] * n[2], k[0] * n[1] - k[1] * n[0]];
  const l = Math.sqrt(nn);
  return { a: a.map((x) => x / nn) as Rgb, n: n.map((x) => x / l) as Rgb };
}

/** The page without the mark. */
function lift(img: RgbaImage, m: Mark): RgbaImage {
  const { width: W, height: H } = img;
  const { w, h, gain } = m.view;
  const depth = Math.max(...m.tone);
  const cover = coverage(m);
  const inside = maxRect(m.strokes, w, h, 1, 1, true);
  const tones = localTones(m, inside);
  const { gain: over, ink } = printGain(m, cover);
  const src = packedPixels(img.data);
  const out = new Int32Array(src);
  // where to look at all, what of it is print, what is well inside
  const zone = maxRect(cover, w, h, 2, 2);
  const around = maxRect(m.strokes, w, h, 10, 10);
  for (let i = 0; i < zone.length; i++) if (around[i] && m.print[i]) zone[i] = 255;
  for (let i = 0; i < inside.length; i++) inside[i] = inside[i] ? 255 : 0;
  const print = m.print.map((v) => (v ? 255 : 0));
  const planes = [zone, cover, print, inside].map((p) => new Upsampler(p, w, h, W, H));
  const rows = planes.map(() => new Uint8Array(W));
  // the colour of a coloured mark shows how much of it there is even on print
  const inks = [[1, 1, 1] as Rgb, ...(ink ? [ink] : [])].map((k) => unmixer(m.tone, k)).filter((u) => u !== null);
  const divider = paperDivider(img, gain);
  const rel = new Int32Array(W);
  const tone = new Float32Array(3);
  const paper = new Float32Array(3);
  const v = new Float32Array(3);
  const cells = m.view.cells.map((c) => ({ x0: Math.round((c.x0 * W) / w), x1: Math.round((c.x1 * W) / w), y0: Math.round((c.y0 * H) / h), y1: Math.round((c.y1 * H) / h), tone: c.tone }));
  let group = -1;
  for (let y = 0; y < H; y++) {
    if (!planes[0].row(y, 0, W, rows[0])) continue;
    for (let k = 1; k < 4; k++) planes[k].row(y, 0, W, rows[k]);
    if (Math.floor(y / divider.group) !== group) {
      group = Math.floor(y / divider.group);
      divider.prepare(y, 0, W);
    }
    divider.row(y, 0, W, rel, 0, null, 0);
    const [Z, C, P, I] = rows;
    const shaded = cells.filter((c) => y >= c.y0 && y < c.y1);
    const gy = clamp(((y + 0.5) * h) / (H * CELL) - 0.5, 0, tones.gh - 1);
    const j0 = Math.floor(gy);
    const fy = gy - j0;
    const j1 = Math.min(tones.gh - 1, j0 + 1);
    for (let x = 0, i = y * W; x < W; x++, i++) {
      if (!Z[x]) continue;
      const p = src[i];
      const q = rel[x];
      const gx = clamp(((x + 0.5) * w) / (W * CELL) - 0.5, 0, tones.gw - 1);
      const i0 = Math.floor(gx);
      const fx = gx - i0;
      const i1 = Math.min(tones.gw - 1, i0 + 1);
      const cell = shaded.length ? shaded.find((c) => x >= c.x0 && x < c.x1) : undefined;
      let along = 0;
      let power = 0;
      for (let c = 0; c < 3; c++) {
        const mix = (g: Float32Array): number => {
          const a = g[3 * (j0 * tones.gw + i0) + c];
          const b = g[3 * (j0 * tones.gw + i1) + c];
          const d = g[3 * (j1 * tones.gw + i0) + c];
          const e = g[3 * (j1 * tones.gw + i1) + c];
          return (a + (b - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy;
        };
        paper[c] = mix(tones.paper);
        tone[c] = mix(tones.mark) - paper[c];
        v[c] = 255 - ((q >>> (8 * c)) & 255) - paper[c] - (cell ? cell.tone[c] : 0);
        along += v[c] * tone[c];
        power += tone[c] * tone[c];
      }
      const t = clamp(along / Math.max(1, power), 0, 1.6);
      // on blank paper as much is taken off as is there, inside a stroke all of it (and the grain
      // stays); print is mapped so that it comes out as dark as elsewhere
      const own = t + (1 - t) * smoothstep(180, 250, I[x]);
      const s = P[x] / 255;
      // (no more of the mark than the pixel is dark, in any channel)
      let cover_ = C[x] / 255;
      if (s > 0 && inks.length) {
        let fit = 12 + 0.1 * (v[0] + v[1] + v[2]);
        fit *= fit;
        for (const u of inks) {
          const share = u.a[0] * v[0] + u.a[1] * v[1] + u.a[2] * v[2];
          const off = (u.n[0] * v[0] + u.n[1] * v[1] + u.n[2] * v[2]) ** 2;
          if (off >= fit || share > 1.4) continue;
          fit = off;
          cover_ = clamp(share, 0, 1);
        }
      }
      for (let c = 0; c < 3; c++) if (tone[c] > 0.4 * depth) cover_ = Math.min(cover_, Math.max(0, v[c]) / tone[c]);
      let px = p & 0xff000000;
      for (let c = 0; c < 3; c++) {
        const plain = own * tone[c];
        const printed = cover_ * (v[c] - (v[c] - tone[c]) * over[c]);
        const less = plain + (printed - plain) * s;
        const shown = (q >>> (8 * c)) & 255;
        const value = (p >>> (8 * c)) & 255;
        px |= clamp(Math.round((value * (shown + less)) / Math.max(1, shown)), 0, 255) << (8 * c);
      }
      out[i] = px;
    }
  }
  return { width: W, height: H, data: new Uint8ClampedArray(out.buffer) };
}
