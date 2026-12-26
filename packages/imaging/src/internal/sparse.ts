/**
 * A page seen through its paper model: which grid cells (2–5 px) are blank paper, and where the
 * others are. Four fifths of a typical page are blank, and the model's downscale already knows the
 * darkest pixel and the mean colour of every cell — so the renderers (look.ts, ink.ts) find out for
 * free where they have to work.
 */
import type { RgbaImage } from "../types.ts";
import { maxRect } from "./morph.ts";
import { type PaperGain, paperDivider, paperGain, type PaperModel } from "./paper.ts";
import { packedPixels } from "./resample.ts";
import { findSpans, type Spans } from "./rows.ts";

export interface ToneStats {
  /** Typical paper luma after normalization (≈ 245–255). */
  paper: number;
  /** Typical luma of ink cores (median of clearly dark pixels); NaN when there is no ink. */
  ink: number;
  /** 0.5th percentile luma of the whole page. */
  dark: number;
  /** Fraction of pixels clearly darker than paper (< 0.55 · paper). */
  inkFraction: number;
}

/** Tone statistics from a 256-bin luma histogram of the paper-normalized page. */
export function statsOfHistogram(hist: ArrayLike<number>): ToneStats {
  const total = (lo: number, hi: number): number => {
    let t = 0;
    for (let i = lo; i <= hi; i++) t += hist[i];
    return t;
  };
  const pct = (p: number, lo = 0, hi = 255): number => {
    const t = total(lo, hi);
    if (!t) return NaN;
    let acc = 0;
    for (let i = lo; i <= hi; i++) {
      acc += hist[i];
      if (acc >= p * t) return i;
    }
    return hi;
  };
  const n = total(0, 255);
  const paper = Math.max(160, pct(0.5, 128, 255) || 250);
  const inkHi = Math.floor(0.55 * paper);
  const inkCount = total(0, inkHi);
  return { paper, ink: inkCount >= 0.0005 * n ? pct(0.5, 0, inkHi) : NaN, dark: pct(0.005), inkFraction: inkCount / n };
}

/** Tint (|R − Y| + |B − Y| of a cell's mean) from which a cell counts as coloured. */
const TINT = 5;

/** A page with its paper model, summarized per model cell. All values are relative to the paper. */
export interface SparsePage {
  img: RgbaImage;
  model: PaperModel;
  gain: PaperGain;
  /** Mean colour of each cell (packed RGBA) and its luma. */
  mean: Int32Array;
  luma: Uint8Array;
  /** Darkest green of each cell; 0 for cells that are not paper (or not opaque). */
  darkest: Uint8Array;
  /** Tint of each cell's mean colour. */
  tint: Uint8Array;
  /** Tone statistics of the full-size page (computed when first needed). */
  readonly stats: ToneStats;
}

/** The page of a model: the filters of one page share it (as they share the model, see `paperOf`). */
const pages = new WeakMap<PaperModel, SparsePage>();

export function sparsePage(img: RgbaImage, model: PaperModel): SparsePage {
  const known = pages.get(model);
  if (known && known.img.data === img.data) return known;
  const gain = paperGain(model);
  const n = model.gw * model.gh;
  const small = packedPixels(model.small.data);
  const mean = new Int32Array(n);
  const luma = new Uint8Array(n);
  const darkest = new Uint8Array(n);
  const tint = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = small[i];
    const r = Math.min(255, ((p & 255) * gain.r[i]) / 4096);
    const g = Math.min(255, (((p >>> 8) & 255) * gain.g[i]) / 4096);
    const b = Math.min(255, (((p >>> 16) & 255) * gain.b[i]) / 4096);
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    mean[i] = (p & 0xff000000) | ((b + 0.5) << 16) | ((g + 0.5) << 8) | (r + 0.5);
    luma[i] = y + 0.5;
    tint[i] = Math.min(255, Math.abs(r - y) + Math.abs(b - y));
    darkest[i] = model.paper[i] && p >>> 24 === 255 ? Math.min(255, (model.cells.darkest[i] * gain.g[i]) / 4096) : 0;
  }
  let stats: ToneStats | null = null;
  const page: SparsePage = {
    img,
    model,
    gain,
    mean,
    luma,
    darkest,
    tint,
    get stats() {
      return (stats ??= statsOfHistogram(lumaHistogram(page)));
    },
  };
  pages.set(model, page);
  return page;
}

/** Luma of single pixels relative to the paper. */
export function lumaAt({ img, model, gain }: SparsePage): (x: number, y: number) => number {
  const { gw, gh } = model;
  const { width: W, height: H, data } = img;
  return (x, y) => {
    const c = Math.min(gh - 1, ((y * gh) / H) | 0) * gw + Math.min(gw - 1, ((x * gw) / W) | 0);
    const i = 4 * (y * W + x);
    return (0.299 * data[i] * gain.r[c] + 0.587 * data[i + 1] * gain.g[c] + 0.114 * data[i + 2] * gain.b[c]) / 4096;
  };
}

/** Luma this close to the paper cannot change any of the statistics but the paper's own median. */
const STATS_BLANK = 225;

/**
 * Luma histogram of the normalized page: blank cells through their mean, the pixels of all other
 * cells one by one (on every second or third row of a large page).
 */
function lumaHistogram(p: SparsePage): Float64Array {
  const { img, model } = p;
  const { gw, gh, cells } = model;
  const { colEnd, rowEnd } = cells;
  const hist = new Float64Array(256);
  const marks = new Uint8Array(gw * gh);
  for (let cy = 0, i = 0, y0 = 0; cy < gh; y0 = rowEnd[cy++]) {
    for (let cx = 0, x0 = 0; cx < gw; x0 = colEnd[cx++], i++) {
      if (p.darkest[i] >= STATS_BLANK) hist[p.luma[i]] += (rowEnd[cy] - y0) * (colEnd[cx] - x0);
      else marks[i] = 1;
    }
  }
  const step = Math.max(1, Math.round(img.height / gh / 2));
  const spans = findSpans(marks, gw, gh, colEnd, 0);
  const divider = paperDivider(img, p.gain);
  const px = new Int32Array(img.width);
  const Y = new Uint8Array(img.width);
  const count = new Int32Array(256);
  for (let cy = 0, y = 0; cy < gh; cy++) {
    for (; y < rowEnd[cy]; y += step) {
      for (let k = spans.start[cy]; k < spans.start[cy + 1]; k++) {
        const a = spans.from[k];
        const b = spans.to[k];
        divider.prepare(y, a, b);
        divider.row(y, a, b, px, 0, Y, 0);
        for (let i = 0; i < b - a; i++) count[Y[i]]++;
      }
    }
  }
  for (let v = 0; v < 256; v++) hist[v] += step * count[v];
  return hist;
}

/** Where a renderer has to work. */
export interface Work {
  /** Cells that are not blank paper. */
  active: Spans;
  /** The same with the surroundings its filters read. */
  need: Spans;
  /** Cells with colour (stamps, coloured ink, photos …) and their rims. */
  coloured: Spans;
  /** The same with one more pixel on each side. */
  colourNeed: Spans;
}

/**
 * Cells whose darkest pixel is at least `white` and that have no tint are blank. `reach` = radius of
 * the renderer's filters in pixels.
 */
export function findWork(p: SparsePage, white: number, reach: number): Work {
  const { gw, gh, cells } = p.model;
  const { colEnd } = cells;
  const n = gw * gh;
  const marks = new Uint8Array(n);
  let colour: Uint8Array = new Uint8Array(n);
  if (gw === p.img.width) {
    // a small image, analysed pixel by pixel: just do all of it
    const all = findSpans(marks.fill(1), gw, gh, colEnd, 0);
    return { active: all, need: all, coloured: all, colourNeed: all };
  }
  const { tint, darkest } = p;
  for (let i = 0; i < n; i++) {
    const tinted = (TINT - 1 - tint[i]) >>> 31; // (sign bits: no branches to mispredict)
    marks[i] = tinted | ((darkest[i] - white) >>> 31);
    colour[i] = tinted;
  }
  colour = maxRect(colour, gw, gh, 1, 1);
  for (let i = 0; i < n; i++) colour[i] &= marks[i];
  const cell = Math.min(p.img.width / gw, p.img.height / gh);
  const grown = (m: Uint8Array, px: number): Spans => {
    const r = Math.ceil((px + 1) / cell);
    return findSpans(maxRect(m, gw, gh, r, r), gw, gh, colEnd, 12);
  };
  return {
    active: findSpans(marks, gw, gh, colEnd, 12),
    need: grown(marks, reach),
    coloured: findSpans(colour, gw, gh, colEnd, 6),
    colourNeed: grown(colour, 1),
  };
}
