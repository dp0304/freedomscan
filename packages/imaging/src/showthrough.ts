/**
 * Show-through / bleed-through removal (透字): the print on the back of thin paper shows through
 * as faint, blurred, usually mirrored marks.
 *
 * What separates it from real (front) marks is not darkness — faint pencil is as light as a ghost —
 * but sharpness: light scattered through the paper blurs the back print, so its edges are shallow
 * for its depth. On a ≤ 1800 px working copy:
 *
 *  1. Dark detail T = closing(Y) − Y (black top-hat; ignores shading and wide fills); marks start
 *     at 4.5 × the median detail (the paper's noise).
 *  2. Edge steepness R = max₅ₓ₅ |∇Y| / max₅ₓ₅ T, relative to the page's own text: R_text = median R
 *     at the peaks of its dark marks, per cell of a 6 × 6 grid (blur varies across a photo) —
 *     the camera's blur cancels. A page without dark marks has nothing to compare with: whatever is
 *     on it, a worn till slip say, is its content and stays.
 *  3. Marks (8-connected light detail above the noise floor, away from deep ink) are judged as a
 *     whole: depth-weighted mean R ≪ R_text, light (max T ≲ 90), the paper's own colour (not a
 *     coloured pen, stamp or carbon copy), not in a picture, no longer than a text line, no bigger
 *     than body text (not a book's gutter, not a heading washed out by glare) → ghost. Very light,
 *     compact, neutral marks get a little more leeway (at ≈ 100 dpi the paper's blur is under a
 *     pixel). A blurred ghost stroke is shallow everywhere; a pencil character has steep strokes
 *     even where its core blurs together, so it survives intact. R is taken from the mark's own
 *     edges and depth: the edges of dark print beside a ghost would make it look sharp.
 *  4. The back of a page is one ink behind one paper, so its ghosts are about equally deep all over
 *     it. A second look takes that depth, measured on the ghosts found, as the limit: what is deeper
 *     is ink of the front, whatever its edges look like — pale print, pencil, and above all print
 *     under a lamp's reflection, which is as soft as a ghost. The ghosts that touch it come free.
 *  5. Ghosts are lifted to the local background colour (the per-channel closing), so paper,
 *     tints and lighting stay exactly as they were.
 *
 * Faint but sharp strokes (pencil, hairlines, light-grey print) and everything dark are kept.
 */
import type { RgbaImage } from "./types.ts";
import { connectedRuns, type Runs } from "./internal/components.ts";
import { maxRect } from "./internal/morph.ts";
import { native } from "./internal/native.ts";
import { binomialBlur8, boxDown8, dilate8, estimatePaper, type PaperModel, upsample8, Upsampler } from "./internal/paper.ts";
import { fastDownscale, packedPixels } from "./internal/resample.ts";
import { pictureGrid } from "./internal/scan.ts";
import { assertImage, clamp, iabs, imax } from "./internal/util.ts";

export interface ShowThroughOptions {
  /** 0 … 1: how far ghosts are lifted to the background (default 1 = removed). */
  strength?: number;
  /**
   * Sharpness cut, relative to the page's text (default 0.75): marks whose edges are less steep
   * than this fraction of the text's are treated as show-through. Higher removes more.
   */
  sharpness?: number;
}

export interface ShowThroughAnalysis {
  /** 0 … 1 — how much show-through the page has (≥ 0.5: worth removing). */
  score: number;
  /** Fraction of the page covered by show-through marks. */
  ghostFraction: number;
  /**
   * Median edge steepness of the page's text (reference for the sharpness test): max |∇| ÷ depth
   * at the peaks of its dark marks — ≈ 0.75–0.85 on a crisp capture at any resolution, ≤ 0.6
   * with motion or focus blur.
   */
  textSharpness: number;
  /** Text peaks behind `textSharpness`. With too few of them (`leastText`) it is a default, 0.62, and nothing is taken for a ghost. */
  textMarks: number;
}

/** @internal */
export interface GhostMap {
  /** Working copy and its size. */
  small: RgbaImage;
  /** Ghost weight 0..255 at working resolution (`wide`: grown over the marks' soft rims). */
  g: Uint8Array;
  wide: boolean;
  /**
   * Per-channel closing (local background colour) at half working resolution — computed only
   * when the ghosts are lifted (empty planes until then).
   */
  bg: [Uint8Array, Uint8Array, Uint8Array];
  /** Closing radius (working px). */
  r: number;
  analysis: ShowThroughAnalysis;
}

const WORK_SIDE = 1800;
/** Cells per long side of the local text-sharpness reference. */
const REF_GRID = 6;
/** Cell size (working px) of the local paper colour. */
const PAPER_CELL = 32;
/** How much deeper than the page's typical ghost another one can be (bold print on the back, a thin stroke). */
const GHOST_RANGE = 1.8;
/**
 * And how deep it is at most: a share of the light on the paper (ink takes more than half of it, print of the other side hardly
 * ever a third). Where the paper has less than this share of its usual light, black print is no deeper than a ghost elsewhere,
 * and as soft: nothing is taken for a ghost there.
 */
const GHOST_MOST = 0.45;
const DARK = 0.4;
/** Share of the contrast that is left to a ghost in the brightest spot of a reflection. */
const VEILED = 0.4;
/** How deep the marks of the text are that the others are compared with, and those that tell more, on paper of this light and brighter; less light, less depth. */
const TEXT_DEPTH = 40;
const DEEP_TEXT = 100;
const BRIGHT = 180;
/** So near the edge (share of the side) nothing counts as text: what is dark there is mostly a rest of the table. */
const RIM = 0.03;
/** Fewer peaks are no text to compare with: a crease, a stain, a stroke of a pen. A line of print has more. */
const leastText = (side: number): number => 0.1 * side;

/** What the marks of a page are judged by, at working resolution. */
interface Detail {
  w: number;
  h: number;
  /** The page's pixels (RGBA). */
  d: Uint8ClampedArray;
  /** Dark detail and gradient, and their 5 × 5 maxima. */
  T: Uint8Array;
  Tm: Uint8Array;
  G: Uint8Array;
  Gm: Uint8Array;
  /** Dark detail above the paper's noise. */
  tMin: number;
  /** `ShowThroughOptions.sharpness`. */
  cut: number;
  /** Steepness of the page's text, by cells of `cs` px, `gw` in a row. */
  cellRef: Float64Array;
  cs: number;
  gw: number;
  /** The local paper colour and its luma, by cells of `PAPER_CELL` px, `pw` in a row; its usual luma. */
  paperRgb: Float64Array;
  light: Float64Array;
  usual: number;
  pw: number;
  pictures: Upsampler;
}

/** One look at the light marks of a page: `ghost`, `depth`, `count` and `cell` by component of `runs`. */
interface Look {
  runs: Runs;
  /** 0 … 1: how surely the mark comes from the back. */
  ghost: Float32Array;
  /** Its deepest pixel. */
  depth: Uint8Array;
  count: Float64Array;
  /** Paper cell of its centre. */
  cell: Int32Array;
  /** Area of the ghosts (px). */
  area: number;
}

/** Median bin of a 256-bin histogram stored at `at` (`total` = its sum). */
function medianBin(hist: Float64Array, at: number, total: number): number {
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[at + v];
    if (acc >= total / 2) return v;
  }
  return 255;
}

/** Luma smoothed by [1 2 1]² (σ ≈ 0.7): enough to quiet sensor noise, light enough to keep pencil sharp. */
function smoothLuma(img: RgbaImage): Uint8Array {
  const { width: w, height: h } = img;
  const px = packedPixels(img.data);
  const rows = [new Int32Array(w), new Int32Array(w), new Int32Array(w)];
  const line = new Int32Array(w + 2);
  const load = (y: number): void => {
    for (let x = 1, i = y * w; x <= w; x++, i++) {
      const p = px[i];
      line[x] = (77 * (p & 255) + 150 * ((p >>> 8) & 255) + 29 * ((p >>> 16) & 255) + 128) >> 8;
    }
    line[0] = line[1];
    line[w + 1] = line[w];
    const t = rows[y % 3];
    let l = line[0];
    let c = line[1];
    for (let x = 0; x < w; x++) {
      const r = line[x + 2];
      t[x] = l + 2 * c + r;
      l = c;
      c = r;
    }
  };
  const out = new Uint8Array(w * h);
  load(0);
  for (let y = 0; y < h; y++) {
    if (y + 1 < h) load(y + 1);
    const a = rows[Math.max(0, y - 1) % 3];
    const b = rows[y % 3];
    const c = rows[Math.min(h - 1, y + 1) % 3];
    for (let x = 0, o = y * w; x < w; x++, o++) out[o] = (a[x] + 2 * b[x] + c[x] + 8) >> 4;
  }
  return out;
}

/** Morphological closing (radius r) of a plane at half resolution: its smooth local background level. */
function closeHalf(src: Uint8Array, w: number, h: number, r: number): { data: Uint8Array; sw: number; sh: number } {
  const { data, sw, sh } = boxDown8(src, w, h, 2);
  const r2 = Math.max(1, Math.round(r / 2));
  return { data: dilate8(dilate8(data, sw, sh, r2), sw, sh, r2, true), sw, sh };
}

/** Dark detail: max(0, closing(Y) − Y), the half-resolution closing upsampled bilinearly. */
function darkDetail(Y: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const { data: c, sw, sh } = closeHalf(Y, w, h, r);
  const T = new Uint8Array(w * h);
  const row = new Int32Array(sw + 2); // the two nearest rows, weighted 3 : 1
  for (let y = 0; y < h; y++) {
    const j = y >> 1;
    const near = j * sw;
    const far = clamp(y & 1 ? j + 1 : j - 1, 0, sh - 1) * sw;
    for (let i = 0; i < sw; i++) row[i + 1] = 3 * c[near + i] + c[far + i];
    row[0] = row[1];
    row[sw + 1] = row[sw];
    const o = y * w;
    for (let x = 0, i = 1; x < w; x += 2, i++) {
      const t = ((3 * row[i] + row[i - 1] + 8) >> 4) - Y[o + x];
      T[o + x] = t & ~(t >> 31);
    }
    for (let x = 1, i = 1; x < w; x += 2, i++) {
      const t = ((3 * row[i] + row[i + 1] + 8) >> 4) - Y[o + x];
      T[o + x] = t & ~(t >> 31);
    }
  }
  return T;
}

/** Central-difference gradient magnitude: the larger of |dx| and |dy| over 2 px (0 on the border). */
function gradient(Y: Uint8Array, w: number, h: number): Uint8Array {
  const G = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let i = y * w + 1, e = (y + 1) * w - 1; i < e; i++) G[i] = imax(iabs(Y[i + 1] - Y[i - 1]), iabs(Y[i + w] - Y[i - w]));
  }
  return G;
}

/** Median of a byte plane. */
function medianOf(v: Uint8Array): number {
  const n = v.length;
  const h = new Int32Array(1024); // four tables: neighbouring values mostly share a bin
  let i = 0;
  for (; i + 3 < n; i += 4) {
    h[v[i]]++;
    h[256 + v[i + 1]]++;
    h[512 + v[i + 2]]++;
    h[768 + v[i + 3]]++;
  }
  for (; i < n; i++) h[v[i]]++;
  for (let k = 0, acc = 0; k < 256; k++) {
    acc += h[k] + h[256 + k] + h[512 + k] + h[768 + k];
    if (acc >= 0.5 * n) return k;
  }
  return 255;
}

/**
 * One look at the marks: 8-connected light dark-detail (T ≥ tMin, away from ink as deep as `limit`,
 * given per paper cell). Decided as a whole: one blurred ghost stroke is shallow everywhere, a pencil
 * character has steep strokes even where its core blurs together — per-pixel decisions would nibble
 * at it. The anti-aliased rims of real (deep) text are cut away first (deep ink within 3 px): otherwise
 * a ghost line touching a text line joins its sharp rims and is judged as text. Pictures (photos,
 * fills: non-paper in the paper model) are not touched either.
 * The second look knows the first one and how deep the ghosts of this page are (`typical`, as a share
 * of the light).
 */
function lookAt(page: Detail, limit: Uint8Array, first: Look | null, typical: number): Look {
  const { w, h, d, T, Tm, G, Gm, tMin, cellRef, cs, gw, paperRgb, light, usual, pw } = page;
  const n = w * h;
  const side = Math.max(w, h);
  const minSize = Math.max(12, Math.round((n / 4e6) * 30));
  const mark = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const rowCell = ((y / PAPER_CELL) | 0) * pw;
    for (let c = 0; c < pw; c++) {
      const top = limit[rowCell + c] - 1;
      for (let i = y * w + c * PAPER_CELL, e = y * w + Math.min(w, (c + 1) * PAPER_CELL); i < e; i++) mark[i] = (top - T[i]) >>> 31;
    }
  }
  const near = maxRect(mark, w, h, 3, 3);
  const weights = new Uint8Array(w);
  for (let y = 0; y < h; y++) {
    const b = y * w;
    for (let i = b, e = b + w; i < e; i++) mark[i] = ((T[i] - tMin) >>> 31 | near[i]) ^ 1;
    if (page.pictures.row(y, 0, w, weights)) for (let x = 0; x < w; x++) if (weights[x] >= 128) mark[b + x] = 0;
  }
  const runs = connectedRuns(mark, w, h);
  const m = runs.count;
  const count = new Float64Array(m + 1);
  const sumR = new Float64Array(m + 1);
  const sumW = new Float64Array(m + 1);
  const maxT = new Uint8Array(m + 1);
  const box = new Int32Array((m + 1) * 4); // x0 y0 x1 y1
  const sumXY = new Float64Array((m + 1) * 2);
  const sumRgb = new Float64Array((m + 1) * 3); // depth-weighted colour
  for (let k = 1; k <= m; k++) box.set([w, h, -1, -1], k * 4);
  for (let y = 0; y < h; y++) {
    for (let j = runs.start[y]; j < runs.start[y + 1]; j++) {
      const k = runs.component[j];
      const x0 = runs.from[j];
      const x1 = runs.to[j];
      const above = Math.max(0, y - 2) * w;
      const below = Math.min(h - 1, y + 2) * w;
      let sR = 0;
      let sT = 0;
      let top = maxT[k];
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let i = y * w + x0, e = y * w + x1, p = 4 * i; i < e; i++, p += 4) {
        // depth-weighted: a ghost's body outweighs faint rim pixels it may touch
        const t = T[i];
        let edge = Gm[i];
        let deep = Tm[i];
        // deep ink nearby: what `near` cuts away is left out of the 5 × 5 maxima (its 7 × 7 squares
        // cannot meet the window without covering one of its corners)
        const l = Math.max(0, i - y * w - 2);
        const r = Math.min(w - 1, i - y * w + 2);
        if (near[above + l] | near[above + r] | near[below + l] | near[below + r]) {
          edge = deep = 0;
          for (let v = above; v <= below; v += w) {
            for (let q = v + l; q <= v + r; q++) {
              if (near[q]) continue;
              if (G[q] > edge) edge = G[q];
              if (T[q] > deep) deep = T[q];
            }
          }
        }
        const R = edge / (deep + 4);
        sR += (R < 1.5 ? R : 1.5) * t;
        sT += t;
        if (t > top) top = t;
        sr += t * d[p];
        sg += t * d[p + 1];
        sb += t * d[p + 2];
      }
      const len = x1 - x0;
      count[k] += len;
      sumR[k] += sR;
      sumW[k] += sT;
      maxT[k] = top;
      sumRgb[k * 3] += sr;
      sumRgb[k * 3 + 1] += sg;
      sumRgb[k * 3 + 2] += sb;
      sumXY[k * 2] += (len * (x0 + x1 - 1)) / 2;
      sumXY[k * 2 + 1] += len * y;
      const q = k * 4;
      box[q] = Math.min(box[q], x0);
      box[q + 1] = Math.min(box[q + 1], y);
      box[q + 2] = Math.max(box[q + 2], x1 - 1);
      box[q + 3] = y;
    }
  }
  const pale = first && palePrint(first, runs, count, h, minSize);
  const ghost = new Float32Array(m + 1);
  const cell = new Int32Array(m + 1);
  const unsure: number[] = [];
  let area = 0;
  for (let k = 1; k <= m; k++) {
    const cnt = count[k];
    if (cnt < minSize || !(sumW[k] > 0)) continue;
    const bw = box[k * 4 + 2] - box[k * 4] + 1;
    const bh = box[k * 4 + 3] - box[k * 4 + 1] + 1;
    const ext = Math.max(bw, bh);
    // long bands (a book's gutter, shading along an edge) and big glyphs (headings, print washed
    // out by glare) are not show-through: a ghost of body text is a line high at most
    if (ext > 0.4 * side || Math.min(bw, bh) > 0.03 * side) continue;
    const cx = sumXY[k * 2] / cnt;
    const cy = sumXY[k * 2 + 1] / cnt;
    // colour relative to the local paper: the part of (mark − paper) off the paper's own direction
    cell[k] = ((cy / PAPER_CELL) | 0) * pw + ((cx / PAPER_CELL) | 0);
    const pc = cell[k] * 3;
    const Pr = paperRgb[pc];
    const Pg = paperRgb[pc + 1];
    const Pb = paperRgb[pc + 2];
    const Dr = sumRgb[k * 3] / sumW[k] - Pr;
    const Dg = sumRgb[k * 3 + 1] / sumW[k] - Pg;
    const Db = sumRgb[k * 3 + 2] / sumW[k] - Pb;
    const pp = Pr * Pr + Pg * Pg + Pb * Pb + 1e-6;
    const a = (Dr * Pr + Dg * Pg + Db * Pb) / pp;
    const er = Dr - a * Pr;
    const eg = Dg - a * Pg;
    const eb = Db - a * Pb;
    const relC = Math.sqrt(er * er + eg * eg + eb * eb) / (Math.abs(a) * Math.sqrt(pp) + 1e-6);
    const mt = maxT[k];
    const compact = ext * ext <= 12 * cnt;
    const RL = cellRef[((cy / cs) | 0) * gw + ((cx / cs) | 0)];
    const meanR = sumR[k] / sumW[k];
    let cut = page.cut;
    let ramp = 0.15;
    if (pale && pale[k]) {
      // a piece of pale print, as the first look saw it whole: only what is clearly shallow goes
      cut -= 0.1;
      ramp = 0.1;
    } else if (compact && relC < 0.06) {
      // A very light, neutral, compact mark is judged more leniently: at low resolution the extra
      // blur of the paper is under a pixel, so its steepness alone hardly differs from the text's.
      cut += 0.1 * (1 - clamp((mt - 35) / 25, 0, 1));
    }
    const hiR = cut * RL; // a mark this steep (on average) is front print
    const loR = (cut - ramp) * RL; // … this shallow is show-through
    if (first && compact && relC < 0.08 && meanR < 1.1 * RL && mt <= 1.25 * typical * Math.min(light[cell[k]], usual)) unsure.push(k);
    if (meanR >= hiR) continue;
    let f = clamp((hiR - meanR) / (hiR - loR), 0, 1);
    f = f * f * (3 - 2 * f);
    // light marks only (fade out 60 … 100) — the second look knows better what is too deep
    if (!first && mt > 60) f *= Math.max(0, 1 - (mt - 60) / 40);
    // coloured marks (stamps, highlighter, coloured pens, carbon copies) are front ink
    if (relC > 0.12) f *= Math.max(0, 1 - (relC - 0.12) / 0.13);
    if (f <= 0) continue;
    ghost[k] = f;
    area += f * cnt;
  }
  for (const k of amongGhosts(unsure, ghost, count, box, minSize)) {
    area += (1 - ghost[k]) * count[k];
    ghost[k] = 1;
  }
  return { runs, ghost, depth: maxT, count, cell, area };
}

/**
 * Marks of the second look that are pieces of pale front print: most of their pixels lie in a mark that
 * the first look, seeing it whole and clear of dark ink, took for print.
 */
function palePrint(first: Look, runs: Runs, count: Float64Array, h: number, minSize: number): Uint8Array {
  const { runs: was, ghost, depth, count: size } = first;
  const inside = new Float64Array(runs.count + 1);
  for (let y = 0; y < h; y++) {
    let q = was.start[y];
    for (let j = runs.start[y]; j < runs.start[y + 1]; j++) {
      while (q < was.start[y + 1] && was.to[q] <= runs.from[j]) q++;
      for (let z = q; z < was.start[y + 1] && was.from[z] < runs.to[j]; z++) {
        const c = was.component[z];
        if (ghost[c] === 0 && depth[c] < 60 && size[c] >= minSize) inside[runs.component[j]] += Math.min(runs.to[j], was.to[z]) - Math.max(runs.from[j], was.from[z]);
      }
    }
  }
  const pale = new Uint8Array(runs.count + 1);
  for (let k = 1; k <= runs.count; k++) pale[k] = inside[k] > 0.5 * count[k] ? 1 : 0;
  return pale;
}

/**
 * A dense glyph of the back can look as steep as print. Those of `unsure` (no deeper than the page's
 * ghosts are) whose neighbours on the line are ghosts, with hardly any light print among them, are
 * ghosts too.
 */
function amongGhosts(unsure: readonly number[], ghost: Float32Array, count: Float64Array, box: Int32Array, minSize: number): number[] {
  const open = new Uint8Array(ghost.length);
  for (const k of unsure) if (ghost[k] < 0.9) open[k] = 1;
  return unsure.filter((k) => {
    if (!open[k]) return false;
    const q = k * 4;
    const tall = Math.max(10, box[q + 3] - box[q + 1] + 1);
    const x0 = box[q] - 4 * tall;
    const x1 = box[q + 2] + 4 * tall;
    const y0 = box[q + 1] - 0.5 * tall;
    const y1 = box[q + 3] + 0.5 * tall;
    let ghosts = 0;
    let alike = 0;
    let print = 0;
    for (let i = 1, z = 4; i < ghost.length; i++, z += 4) {
      const wide = Math.min(x1, box[z + 2]) - Math.max(x0, box[z]) + 1;
      const high = Math.min(y1, box[z + 3]) - Math.max(y0, box[z + 1]) + 1;
      if (wide <= 0 || high <= 0 || count[i] < minSize) continue;
      const part = (count[i] * wide * high) / ((box[z + 2] - box[z] + 1) * (box[z + 3] - box[z + 1] + 1));
      if (open[i]) alike += part;
      else if (ghost[i] >= 0.5) ghosts += part;
      else print += part;
    }
    return ghosts >= 1.5 * alike && print <= 0.35 * ghosts;
  });
}

/**
 * @internal Ghost map of a page. `model` (the page's paper model, any resolution) can be passed
 * when the caller already has one — it only locates pictures, which are left alone.
 */
export function ghostMap(img: RgbaImage, sharpnessCut: number, withBackground: boolean, model?: PaperModel): GhostMap {
  const { image: small } = fastDownscale(img, WORK_SIDE);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const d = small.data;
  const Y = smoothLuma(small);
  const r = Math.max(3, Math.round(Math.max(w, h) / 160));
  const T = darkDetail(Y, w, h, r);
  const G = gradient(Y, w, h);
  const Gm = maxRect(G, w, h, 2, 2);
  const Tm = maxRect(T, w, h, 2, 2);
  // depth floor above the residual noise: most pixels are blank paper, so the median detail is
  // its noise (a 75th percentile is pulled up by the marks themselves on dense or ghosted pages)
  const tMin = Math.max(8, Math.round(4.5 * Math.max(1, medianOf(T))));
  const side = Math.max(w, h);
  // local paper colour (32 px cells of clean paper): a ghost darkens the paper's own colour, while
  // carbon copies, coloured pens and stamps move away from it
  const pw = Math.ceil(w / PAPER_CELL);
  const ph = Math.ceil(h / PAPER_CELL);
  const paperRgb = new Float64Array(pw * ph * 3);
  const paperN = new Float64Array(pw * ph);
  const all = [0, 0, 0, 0];
  for (let y = 0; y < h; y += 2) {
    const b = y * w;
    const rowCell = ((y / PAPER_CELL) | 0) * pw;
    for (let x = 0; x < w; x += 2) {
      const i = b + x;
      if (T[i] >= tMin || Tm[i] > 2 * tMin) continue;
      const p = i * 4;
      const c = rowCell + ((x / PAPER_CELL) | 0);
      paperRgb[c * 3] += d[p];
      paperRgb[c * 3 + 1] += d[p + 1];
      paperRgb[c * 3 + 2] += d[p + 2];
      paperN[c]++;
      all[0] += d[p];
      all[1] += d[p + 1];
      all[2] += d[p + 2];
      all[3]++;
    }
  }
  for (let c = 0; c < pw * ph; c++) {
    for (let k = 0; k < 3; k++) {
      paperRgb[c * 3 + k] = paperN[c] >= 8 ? paperRgb[c * 3 + k] / paperN[c] : all[3] > 0 ? all[k] / all[3] : 255;
    }
  }
  // the page's usual light; more than that is a lamp's reflection
  const light = new Float64Array(pw * ph);
  const lightHist = new Float64Array(256);
  let lit = 0;
  for (let c = 0; c < pw * ph; c++) {
    light[c] = Math.max(1, 0.299 * paperRgb[c * 3] + 0.587 * paperRgb[c * 3 + 1] + 0.114 * paperRgb[c * 3 + 2]);
    if (paperN[c] < 8) continue;
    lightHist[Math.min(255, Math.round(light[c]))]++;
    lit++;
  }
  const usual = lit > 0 ? Math.max(1, medianBin(lightHist, 0, lit)) : 255;

  // Reference steepness R_text = median R = max₅ₓ₅|∇| / max₅ₓ₅ T at the peaks of the page's dark
  // marks (its text; ghosts are never this deep) — page-wide and per cell of a coarse grid, as blur
  // varies across a photo (depth of field, motion). The camera's blur cancels out of R / R_text.
  const cs = Math.ceil(side / REF_GRID);
  const gw = Math.ceil(w / cs);
  const gh = Math.ceil(h / cs);
  const cells = gw * gh;
  const dim = Math.min(1, usual / BRIGHT);
  const [least, deep] = [Math.max(tMin, TEXT_DEPTH * dim), DEEP_TEXT * dim];
  const hist = [new Float64Array(256), new Float64Array(256)]; // peaks from `least` / from `deep` on
  const chist = [new Float64Array(cells * 256), new Float64Array(cells * 256)];
  const [rx, ry] = [Math.ceil(RIM * w), Math.ceil(RIM * h)];
  for (let y = ry; y < h - ry; y++) {
    const b = y * w;
    const rowCell = ((y / cs) | 0) * gw;
    for (let x = rx; x < w - rx; x++) {
      const i = b + x;
      const t = Tm[i];
      if (t < least || T[i] !== t) continue;
      const bin = Math.min(255, Math.round((Gm[i] / (t + 4)) * 100));
      const cell = (rowCell + ((x / cs) | 0)) * 256 + bin;
      hist[0][bin]++;
      chist[0][cell]++;
      if (t >= deep) {
        hist[1][bin]++;
        chist[1][cell]++;
      }
    }
  }
  let deepCount = 0;
  for (let v = 0; v < 256; v++) deepCount += hist[1][v];
  const ref = deepCount >= 200 ? 1 : 0; // the deep peaks when there are enough of them
  const H0 = hist[ref];
  const CH = chist[ref];
  let Rref = 0.62;
  let textMarks = 0;
  for (let v = 0; v < 256; v++) textMarks += H0[v];
  const told = textMarks > leastText(side);
  if (told) Rref = medianBin(H0, 0, textMarks) / 100;
  Rref = clamp(Rref, 0.3, 1.2);
  const cellRef = new Float64Array(cells).fill(Rref);
  {
    const raw = new Float64Array(cells).fill(-1);
    for (let c = 0; c < cells; c++) {
      let total = 0;
      for (let v = 0; v < 256; v++) total += CH[c * 256 + v];
      if (total >= 30) raw[c] = medianBin(CH, c * 256, total) / 100;
    }
    for (let cy = 0; cy < gh; cy++) {
      for (let cx = 0; cx < gw; cx++) {
        let sum = 0;
        let wt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const x = cx + dx;
            const y = cy + dy;
            if (x < 0 || y < 0 || x >= gw || y >= gh) continue;
            const v = raw[y * gw + x];
            if (v < 0) continue;
            const k = dx === 0 && dy === 0 ? 2 : 1;
            sum += k * v;
            wt += k;
          }
        }
        if (wt > 0) cellRef[cy * gw + cx] = clamp(sum / wt, 0.3, 1.2);
      }
    }
  }
  const paper = model ?? estimatePaper(small);
  const pictures = new Upsampler(pictureGrid(paper), paper.gw, paper.gh, w, h);
  const page: Detail = { w, h, d, T, Tm, G, Gm, tMin, cut: sharpnessCut, cellRef, cs, gw, paperRgb, light, usual, pw, pictures };
  // (1: no mark at all is looked at)
  const most = Uint8Array.from(light, (l) => (!told || l < DARK * usual ? 1 : Math.min(90, GHOST_MOST * l)));
  let look = lookAt(page, most, null, 0);
  if (look.area > 0.002 * n) {
    const hist = new Float64Array(256);
    let total = 0;
    for (let k = 1; k <= look.runs.count; k++) {
      const P = light[look.cell[k]];
      if (look.ghost[k] < 0.9 || P > 1.1 * usual) continue;
      hist[Math.min(255, Math.round((400 * look.depth[k]) / P))] += look.count[k];
      total += look.count[k];
    }
    if (total > 0.001 * n) {
      const typical = medianBin(hist, 0, total) / 400;
      const limit = new Uint8Array(pw * ph);
      for (let c = 0; c < pw * ph; c++) {
        // a reflection lies over the page like a veil: it adds light, and near white it takes contrast
        const veil = light[c] > usual ? clamp((262 - light[c]) / (262 - usual), VEILED, 1) : 1;
        const deepest = clamp(Math.round(GHOST_RANGE * typical * Math.min(light[c], usual) * veil), tMin + 6, Math.max(tMin + 6, most[c]));
        limit[c] = most[c] === 1 ? 1 : deepest;
      }
      look = lookAt(page, limit, look, typical);
    }
  }
  const { runs, ghost, area: ghostArea } = look;
  const g = new Uint8Array(n);
  if (ghostArea > 0) {
    for (let y = 0; y < h; y++) {
      for (let j = runs.start[y]; j < runs.start[y + 1]; j++) {
        const f = ghost[runs.component[j]];
        if (f > 0) g.fill(f * 255 + 0.5, y * w + runs.from[j], y * w + runs.to[j]);
      }
    }
  }
  const analysis: ShowThroughAnalysis = {
    score: clamp((ghostArea / n - 0.002) / 0.01, 0, 1),
    ghostFraction: ghostArea / n,
    textSharpness: Rref,
    textMarks,
  };
  const map: GhostMap = { small, g, wide: false, bg: [new Uint8Array(0), new Uint8Array(0), new Uint8Array(0)], r, analysis };
  if (withBackground) prepareLift(map);
  return map;
}

/** What lifting needs beyond the analysis: ghost weights over the soft rims, background colour. */
function prepareLift(map: GhostMap): void {
  const { width: w, height: h, data: d } = map.small;
  const n = w * h;
  if (!map.wide) {
    // cover the soft rims (dilate 2 px, soft edge); deep marks are protected at full resolution
    map.g = binomialBlur8(dilate8(map.g, w, h, 2), w, h, 5);
    map.wide = true;
  }
  if (!map.bg[0].length) {
    for (let c = 0; c < 3; c++) {
      const ch = new Uint8Array(n);
      for (let i = 0, p = c; i < n; i++, p += 4) ch[i] = d[p];
      map.bg[c] = closeHalf(ch, w, h, map.r).data; // half resolution: ⌈w/2⌉ × ⌈h/2⌉
    }
  }
}

/** Measure show-through (deterministic; ≤ 1800 px working copy). */
export function detectShowThrough(img: RgbaImage): ShowThroughAnalysis {
  assertImage(img, "detectShowThrough");
  return ghostsOn(img, 0.75).analysis;
}

/**
 * Remove show-through: faint, blurred marks are lifted to the local background colour. Text,
 * faint sharp strokes (pencil), coloured ink and pictures are kept; lighting is not changed.
 */
export function removeShowThrough(img: RgbaImage, opts: ShowThroughOptions = {}): RgbaImage {
  assertImage(img, "removeShowThrough");
  const strength = clamp(opts.strength ?? 1, 0, 1);
  const cut = clamp(opts.sharpness ?? 0.75, 0.4, 1);
  if (strength === 0) return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  return ghostsOn(img, cut).lifted(strength);
}

/** What shows through a page, and how it looks without. */
export interface Ghosts {
  analysis: ShowThroughAnalysis;
  /** The page with its ghosts lifted to the background colour (`strength` 0 … 1). */
  lifted(strength?: number): RgbaImage;
}

/** @internal the analysis behind `detectShowThrough` / `removeShowThrough` (used by `autoFix`); arguments as for `ghostMap`. */
export function ghostsOn(img: RgbaImage, sharpnessCut: number, model?: PaperModel): Ghosts {
  const told = native()?.ghosts(img, sharpnessCut, model);
  let map: GhostMap | undefined;
  const own = (): GhostMap => (map ??= ghostMap(img, sharpnessCut, false, model));
  return {
    analysis: told ?? own().analysis,
    lifted: (strength = 1) => (told && native()?.withoutGhosts(img, sharpnessCut, model, strength)) ?? liftGhosts(img, own(), strength),
  };
}

/** @internal Lift the ghosts of `map` to the background colour. */
export function liftGhosts(img: RgbaImage, map: GhostMap, strength = 1): RgbaImage {
  const W = img.width;
  const H = img.height;
  const src = img.data;
  const out = new Uint8ClampedArray(src);
  if (!(map.analysis.ghostFraction > 0)) return { width: W, height: H, data: out };
  prepareLift(map);
  const { small, g, bg } = map;
  const gFull = upsample8(g, small.width, small.height, W, H);
  // bilinear lookup of the background colour (half of the working resolution), only on rows /
  // pixels with ghosts
  const sw = Math.ceil(small.width / 2);
  const sh = Math.ceil(small.height / 2);
  const sx = small.width / 2 / W;
  const sy = small.height / 2 / H;
  const x0 = new Int32Array(W);
  const x1 = new Int32Array(W);
  const fx = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    let u = (x + 0.5) * sx - 0.5;
    if (u < 0) u = 0;
    if (u > sw - 1) u = sw - 1;
    x0[x] = Math.floor(u);
    x1[x] = Math.min(sw - 1, x0[x] + 1);
    fx[x] = u - x0[x];
  }
  const rows = [new Float32Array(sw), new Float32Array(sw), new Float32Array(sw)];
  const k0 = strength / 255;
  for (let y = 0; y < H; y++) {
    const b = y * W;
    let any = 0;
    for (let x = 0; x < W; x++) any |= gFull[b + x];
    if (!any) continue;
    let v = (y + 0.5) * sy - 0.5;
    if (v < 0) v = 0;
    if (v > sh - 1) v = sh - 1;
    const j0 = Math.floor(v);
    const j1 = Math.min(sh - 1, j0 + 1);
    const fy = v - j0;
    for (let c = 0; c < 3; c++) {
      const P = bg[c];
      const row = rows[c];
      for (let i = 0; i < sw; i++) row[i] = P[j0 * sw + i] * (1 - fy) + P[j1 * sw + i] * fy;
    }
    for (let x = 0; x < W; x++) {
      const gv = gFull[b + x];
      if (!gv) continue;
      const k = gv * k0;
      const p = (b + x) * 4;
      const f = fx[x];
      for (let c = 0; c < 3; c++) {
        const row = rows[c];
        const target = row[x0[x]] * (1 - f) + row[x1[x]] * f;
        const s = src[p + c];
        const depth = target - s;
        // ghosts are never deep: ink more than ≈ 60 levels below the background is front print
        if (depth > 0) out[p + c] = s + depth * (depth <= 55 ? k : depth >= 85 ? 0 : (k * (85 - depth)) / 30);
      }
    }
  }
  return { width: W, height: H, data: out };
}
