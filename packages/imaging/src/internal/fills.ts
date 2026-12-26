/**
 * What is printed as an area and not as a stroke: the shaded head of a table, the bar behind a title,
 * a coloured box, the bars of a chart, a picture. To whoever looks for strokes an area is ground like
 * the paper: ink is what is darker than the colour right around it, a pen stroke on a blue cell has
 * its own colour and not the cell's, and where a stroke is taken off, the cell's colour comes back.
 *
 * Areas are found by what strokes cannot be: even in colour and broader than any pen. From these
 * cores they grow through the gaps between the letters that stand on them, up to their edges. A
 * highlighter leaves an area, too, but somebody drew it: it is not counted here.
 */
import type { RgbaImage } from "../types.ts";
import { closeMask } from "./binmorph.ts";
import { connectedRuns } from "./components.ts";
import { dilatePacked, maxRect, opening } from "./morph.ts";
import { paperDivider, paperGain, type PaperModel, paperOf } from "./paper.ts";
import { fastDownscale, packedPixels } from "./resample.ts";
import { clamp, lumaOf } from "./util.ts";

export interface Fills {
  /** Size of the planes; they cover the page. */
  w: number;
  h: number;
  /** Colour of the ground relative to the paper, packed like a pixel (255 = as the paper). */
  ground: Int32Array;
  /** The same, with every area grown by the blur of its edges: ink is darker than this. */
  least: Int32Array;
  /** Areas of a strong colour, a logo for example: box in shares of the page, colour relative to the paper. */
  coloured: { x0: number; y0: number; x1: number; y1: number; cb: number; cr: number }[];
  /**
   * `TINT` where the ground of a box, a band or part of a picture has one light colour all over and nothing lighter on it (a darker one in
   * a bar with black letters), `REVERSED` in bars with light letters on them, `PLAIN` in all others of one colour, `SOLID_AREA` in pictures;
   * 0 = paper, and what is as solid but may be a thick stroke.
   */
  kind: Uint8Array;
  /** The colours of the tints, packed, and those of the bars (`REVERSED`, `PLAIN`); the same wherever they are the same to the eye. */
  tints: Int32Array;
  bars: Int32Array;
  /** Which of them a pixel of a tint or of a bar has. */
  tint: Uint8Array;
}
export const TINT = 1;
export const SOLID_AREA = 2;
export const REVERSED = 3;
export const PLAIN = 4;

/** Longest side of the planes: 4 pixels per millimetre of an A4 page. */
const SIDE = 1200;
/** Darkness (of the darkest channel) from which even ground is not the paper any more, and where the model of the paper has seen the edges of something printed. */
const SHADE = 14;
const PALER = 7;
/** Most that an even area changes from one pixel to the next but one, and from its own mean. */
const EVEN = 10;
const GRAIN = 26;
/** Half the breadth that no stroke has, in pixels of a page SIDE long (with the soft edges ≈ 3 mm). */
const CORE = 4.4;
/** Fewer black pixels are no area but a square of a QR code, a bullet, a filled bubble of an answer sheet: 4 × 4 mm. */
const LEAST = 250;
/** Difference of the channels up to which an area is gray or black. */
const DULL = 14;
/** Chroma from which a colour is strong: more than a tint has. */
const STRONG = 35;
/** The same for a solid mark with letters in it (a number in a disc): more than the bubbles of an answer sheet. */
const DISC = 6.5;
/** Darkness of a solid mark, breadth of the letters in it, and how much of it they leave. */
const SOLID = 60;
const LETTER = 4;
const LEFT = 0.68;
/** Share of such a mark that is one piece of ground. A QR code or a line of bold letters is as dark, but in many pieces. */
const PIECE = 0.2;
/** The colour of an area still counts this far from it, between letters that hide it. */
const REACH = 12;
/** What is further from any area, in cells of the paper model, has no say in it. */
const MARGIN = 15;
/** Blur of an edge. */
const EDGE = 2;
/** Luma and chroma that every highlighter has at least: printed tints are paler. */
const DRAWN = 165;
const NEON = 27;
/** Nothing that is printed is as light and as yellow … */
const YELLOW = { light: 225, chroma: 35 };
/** … other colours are, but the edges of an area that is printed do not waver (in pixels, over a centimetre). */
const WAVER = 0.6;
/** Least luma of a tint, and of a bar with black letters on it (where white ones would be as easy to read); most that it is off its own mean, and share of it that has to keep to that: of an area in a colour of its own, and in one that is known. */
const LIGHT = 128;
const DIM = 75;
const FLAT = 8;
const SAME = 0.8;
const HALF = 0.5;
/** So much lighter (white letters, white lines) or darker than the ground, and share of an area that is. */
const LIGHTER = 30;
const LETTERS = 0.012;
/** Half the breadth of the thickest light letters on a bar (3 mm: a title). What is broader is a box or a window. */
const THICK = 6;
/**
 * A bar with letters on it, and not a piece of a photograph with something light in it: letters are most of what is light
 * on it, and it is the larger part of itself; it has one colour, and fills its rectangle (or the rows between its ends, when there is a
 * white box in it), or it is long and as straight as nothing else.
 */
const BAR = { letters: 0.7, most: 0.55, flat: 0.75, full: 0.88, even: 0.95, straight: 0.97, long: 4 };
/** Colours that differ less than this were meant to be the same. */
const ALIKE = 7;
/**
 * The smallest box in pixels, and steps to its edge from which any shape is one. Otherwise its breadth,
 * how much of its rectangle it fills, and with light letters on it how long it is (two bold letters that
 * touch are not) or how well it fills it: the cell of a chart. A small one is a window in a picture (whole,
 * and nothing in it) or round.
 */
const BOX = { pixels: 600, deep: 11, breadth: 14, full: 0.8, long: 2.5, small: 300, whole: 0.97, clear: 7, round: 1.03, cell: 0.95 };
/** Radius of the surroundings that a pale stroke on a tint is compared with, and how much darker it is. */
const TINT_REACH = 9;
const STROKE_ON_TINT = 6;

const known = new WeakMap<PaperModel, Fills | null>();

/** The areas of a page, null when it has none; remembered with the model of its paper. */
export function fillsOf(img: RgbaImage): Fills | null {
  const model = paperOf(img);
  let f = known.get(model);
  if (f === undefined) known.set(model, (f = findFills(img, model)));
  return f;
}

/** A part of the page: w × h cells or pixels from (x0, y0) on. */
interface Window {
  x0: number;
  y0: number;
  w: number;
  h: number;
}

/** An area, or the pieces of one: the cells of a table row, what letters and pen strokes have left in one. */
interface Look {
  /** Mean colour of its even pixels, relative to the paper, and their number. */
  r: number;
  g: number;
  b: number;
  size: number;
  /** All its pixels and the box around them, the sums of their x, y, x², y² and xy, and the most steps from an even pixel to its edge (or to a letter in it). */
  pixels: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  sums: number[];
  deep: number;
  /** Pixels between the first and the last one of its rows. */
  rows: number;
  /** How many even pixels keep to the mean, how many pixels are darker than it, how many lighter than an area with black letters on it can be, and how many of these are strokes of letters. */
  flat: number;
  darker: number;
  lighter: number;
  letters: number;
}

/** The areas 1 … in a window. */
interface Part {
  at: Window;
  /** Smoothed colours (relative to the paper). */
  mean: Int32Array;
  /** Per pixel: its area (0: none, −1: paper) and the pixel whose colour it has. */
  area: Int32Array;
  like: Int32Array;
  /** By area: what it looks like by itself, and together with the pieces beside it that have the same colour. */
  single: Look[];
  whole: Look[];
}

/** How much darker than the paper a colour is (packed, relative to it) in the darkest channel. */
const darkness = (p: number): number => {
  const r = p & 255;
  const g = (p >>> 8) & 255;
  const b = (p >>> 16) & 255;
  return 255 - (r < g ? (r < b ? r : b) : g < b ? g : b);
};

const far = (p: number, r: number, g: number, b: number): number => {
  const dr = (p & 255) - r;
  const dg = ((p >>> 8) & 255) - g;
  const db = ((p >>> 16) & 255) - b;
  return Math.max(dr < 0 ? -dr : dr, dg < 0 ? -dg : dg, db < 0 ? -db : db);
};

function findFills(img: RgbaImage, model: PaperModel): Fills | null {
  const windows = windowsOf(model);
  if (!windows.length) return null;
  const { gw, gh, tints: pale, pattern } = model;
  const small = fastDownscale(img, SIDE).image;
  const { width: w, height: h } = small;
  const scale = Math.max(w, h) / SIDE;
  const divider = paperDivider(small, paperGain(model));
  const parts: Part[] = [];
  for (const cells of windows) {
    const x0 = Math.floor((cells.x0 * w) / gw);
    const y0 = Math.floor((cells.y0 * h) / gh);
    const at = { x0, y0, w: Math.ceil(((cells.x0 + cells.w) * w) / gw) - x0, h: Math.ceil(((cells.y0 + cells.h) * h) / gh) - y0 };
    const page = new Int32Array(at.w * at.h);
    // (the colours in the paper of a photographed screen are no print)
    const floor = new Uint8Array(at.w * at.h).fill(SHADE + pattern);
    for (let y = 0, o = 0; y < at.h; y++, o += at.w) {
      if (y === 0 || (y0 + y) % divider.group === 0) divider.prepare(y0 + y, x0, x0 + at.w);
      divider.row(y0 + y, x0, x0 + at.w, page, o, null, 0);
      if (!pale) continue;
      const row = Math.min(gh - 1, Math.floor(((y0 + y + 0.5) * gh) / h)) * gw;
      for (let x = 0; x < at.w; x++) if (pale[row + Math.min(gw - 1, (((x0 + x + 0.5) * gw) / w) | 0)]) floor[o + x] = PALER + pattern;
    }
    const part = areasIn(page, at, floor, scale, Math.max(w, h));
    if (part) parts.push(part);
  }
  if (!parts.length) return null;
  const n = w * h;
  const tints = new Palette();
  const bars = new Palette();
  const kinds = kindsOf(parts, scale, tints, bars);
  const fills: Fills = { w, h, ground: new Int32Array(n).fill(-1), least: new Int32Array(n).fill(-1), coloured: [], kind: new Uint8Array(n), tint: new Uint8Array(n), tints: tints.colours(), bars: bars.colours() };
  for (const p of parts) put(p, kinds, fills, scale);
  return fills;
}

/** Where areas can be, on the grid of the model, with all that has a say in them: a look at the small picture of the page tells. Most pages have none. */
function windowsOf({ gw, gh, small, r, g, b, tints, pattern }: PaperModel): Window[] {
  const px = packedPixels(small.data);
  const closed = dilatePacked(dilatePacked(px, gw, gh, 3), gw, gh, 3, true);
  const shade = new Uint8Array(gw * gh);
  const solid = new Uint8Array(gw * gh);
  const dark = (p: number, i: number): number => 255 * (1 - Math.min((p & 255) / Math.max(1, r[i]), ((p >>> 8) & 255) / Math.max(1, g[i]), ((p >>> 16) & 255) / Math.max(1, b[i])));
  for (let i = 0; i < shade.length; i++) {
    if (tints?.[i] || dark(closed[i], i) >= 0.7 * SHADE + pattern) shade[i] = 1;
    if (dark(px[i], i) >= 0.7 * SOLID) solid[i] = 1;
  }
  // (letters in a disc hide it from the first of them)
  const areas = opening(shade, gw, gh, 1);
  const marks = opening(closeMask(solid, gw, gh, 2), gw, gh, 2);
  for (let i = 0; i < areas.length; i++) areas[i] |= marks[i];
  if (!areas.includes(1)) return [];
  const all = maxRect(areas, gw, gh, MARGIN, MARGIN);
  // Cut along free rows, then along free columns, then rows again …
  const windows: Window[] = [];
  const cut = (at: Window, rows: boolean, whole: boolean): void => {
    const pieces = stretches(all, gw, at, rows);
    for (const piece of pieces) {
      if (whole && pieces.length === 1) windows.push(piece);
      else cut(piece, !rows, pieces.length === 1);
    }
  };
  cut({ x0: 0, y0: 0, w: gw, h: gh }, true, false);
  return windows;
}

/** The pieces of a window between its rows (or columns) without anything. */
function stretches(mask: Uint8Array, W: number, { x0, y0, w, h }: Window, rows: boolean): Window[] {
  const used = new Uint8Array(rows ? h : w);
  for (let y = 0; y < h; y++) {
    const o = (y0 + y) * W + x0;
    if (rows) used[y] = mask.subarray(o, o + w).includes(1) ? 1 : 0;
    else for (let x = 0; x < w; x++) used[x] |= mask[o + x];
  }
  const out: Window[] = [];
  for (let a = used.indexOf(1); a >= 0; ) {
    const b = used.indexOf(0, a);
    const e = b < 0 ? used.length : b;
    out.push(rows ? { x0, y0: y0 + a, w, h: e - a } : { x0: x0 + a, y0, w: e - a, h });
    a = used.indexOf(1, e);
  }
  return out;
}

/** 3 × 3 means, per channel of packed pixels. */
function soften(p: Int32Array, w: number, h: number): Int32Array {
  const lo = new Int32Array(w * h);
  const hi = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = y * w; x < w; x++, i++) {
      const a = p[x > 0 ? i - 1 : i];
      const c = p[i];
      const d = p[x + 1 < w ? i + 1 : i];
      lo[i] = (a & 0xff00ff) + (c & 0xff00ff) + (d & 0xff00ff);
      hi[i] = ((a >>> 8) & 255) + ((c >>> 8) & 255) + ((d >>> 8) & 255);
    }
  }
  const out = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = y > 0 ? -w : 0;
    const down = y + 1 < h ? w : 0;
    for (let i = y * w, e = i + w; i < e; i++) {
      const l = lo[i + up] + lo[i] + lo[i + down];
      const g = hi[i + up] + hi[i] + hi[i + down];
      out[i] = ((l & 0xffff) * 7282 + 32768) >>> 16 | ((g * 7282 + 32768) >>> 16) << 8 | (((l >>> 16) * 7282 + 32768) >>> 16) << 16;
    }
  }
  return out;
}

/**
 * The areas in a window: `page` = its pixels relative to the paper, `floor` = darkness from which even
 * ground there is not the paper any more, `side` = the longest side of the page.
 */
function areasIn(page: Int32Array, at: Window, floor: Uint8Array, scale: number, side: number): Part | null {
  const { w, h } = at;
  const n = w * h;
  const mean = soften(page, w, h);
  // Even ground that is not paper.
  const even = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let i = y * w + 1, e = (y + 1) * w - 1; i < e; i++) {
      const p = mean[i];
      if (darkness(p) < floor[i]) continue;
      const left = mean[i - 1];
      if (far(mean[i + 1], left & 255, (left >>> 8) & 255, (left >>> 16) & 255) > EVEN) continue;
      const up = mean[i - w];
      if (far(mean[i + w], up & 255, (up >>> 8) & 255, (up >>> 16) & 255) > EVEN) continue;
      if (far(page[i], p & 255, (p >>> 8) & 255, (p >>> 16) & 255) <= GRAIN) even[i] = 1;
    }
  }
  // Areas have a core that no stroke has.
  const deep = depth(even, w, h);
  const runs = connectedRuns(even, w, h, false);
  const { count } = runs;
  const core = Math.max(2, Math.round(CORE * scale));
  const least = LEAST * scale * scale;
  const cores = new Int32Array(count + 1);
  const size = new Int32Array(count + 1);
  const deepest = new Uint8Array(count + 1);
  const heart = new Int32Array(count + 1);
  const each = (fn: (k: number, from: number, to: number) => void): void => {
    for (let y = 0; y < h; y++) for (let q = runs.start[y]; q < runs.start[y + 1]; q++) fn(runs.component[q], y * w + runs.from[q], y * w + runs.to[q]);
  };
  each((k, from, to) => {
    size[k] += to - from;
    for (let i = from; i < to; i++) {
      if (deep[i] >= core) cores[k]++;
      if (deep[i] <= deepest[k]) continue;
      deepest[k] = deep[i];
      heart[k] = i;
    }
  });
  for (let k = 1; k <= count; k++) {
    if (!cores[k] || size[k] >= least) continue;
    const p = mean[heart[k]];
    const r = p & 255;
    const g = (p >>> 8) & 255;
    const b = (p >>> 16) & 255;
    if (255 - Math.max(r, g, b) >= SOLID && Math.max(r, g, b) - Math.min(r, g, b) <= DULL) cores[k] = 0;
  }
  const marks = solidMarks(page, w, h, scale);
  if (marks) {
    const inside = new Int32Array(count + 1);
    const mark = new Int32Array(count + 1);
    each((k, from, to) => {
      for (let i = from; i < to; i++) {
        if (!marks.at[i]) continue;
        inside[k]++;
        mark[k] = marks.at[i];
      }
    });
    for (let k = 1; k <= count; k++) if (2 * inside[k] > size[k] && inside[k] >= PIECE * marks.size[mark[k]]) cores[k] += inside[k];
  }
  if (!cores.some((v) => v >= 4)) return null;
  const area = new Int32Array(n);
  const like = new Int32Array(n);
  const front = new Int32Array(n);
  let ends = 0;
  each((k, from, to) => {
    if (cores[k] < 4) return;
    for (let i = from; i < to; i++) {
      area[i] = k;
      like[i] = i;
      front[ends++] = i;
    }
  });
  // The paper has a core as well: what is white and thin may be a letter on a dark bar.
  const light = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (!area[i] && darkness(page[i]) < floor[i]) light[i] = 1;
  const wide = depth(light, w, h);
  const spots = connectedRuns(light, w, h, false);
  const broad = new Uint8Array(spots.count + 1);
  const box = Array.from({ length: spots.count + 1 }, () => [w, h, 0, 0]);
  for (let y = 0; y < h; y++) {
    for (let q = spots.start[y]; q < spots.start[y + 1]; q++) {
      const k = spots.component[q];
      const [from, to] = [spots.from[q], spots.to[q]];
      const b = box[k];
      if (from < b[0]) b[0] = from;
      if (y < b[1]) b[1] = y;
      if (to > b[2]) b[2] = to;
      b[3] = y;
      for (let i = y * w + from; i < y * w + to; i++) if (wide[i] > broad[k]) broad[k] = wide[i];
    }
  }
  // (as thick as those of a title, too, when the bar goes on above and below it)
  const gap = Math.max(2, Math.round((EDGE + 3) * scale));
  const within = ([x0, y0, x1, y1]: readonly number[]): boolean =>
    [y0 - gap, y1 + gap].every((y) => {
      if (y < 0 || y >= h) return false;
      let bar = 0;
      for (let i = y * w + x0; i < y * w + x1; i++) if (area[i] > 0) bar++;
      return bar >= 0.8 * (x1 - x0);
    });
  const paper = Uint8Array.from(broad, (v, k) => (v >= core && !(v <= THICK * scale && within(box[k])) ? 1 : 0));
  for (let y = 0; y < h; y++) for (let q = spots.start[y]; q < spots.start[y + 1]; q++) if (paper[spots.component[q]]) area.fill(-1, y * w + spots.from[q], y * w + spots.to[q]);
  // Through the gaps between letters, as long as the colour is the same.
  const grow = (): void => {
    for (let q = 0; q < ends; q++) {
      const i = front[q];
      const c = mean[like[i]];
      const x = i % w;
      const take = (j: number): void => {
        if (area[j] || far(page[j], c & 255, (c >>> 8) & 255, (c >>> 16) & 255) > EVEN) return;
        area[j] = area[i];
        like[j] = like[i];
        front[ends++] = j;
      };
      if (x > 0) take(i - 1);
      if (x + 1 < w) take(i + 1);
      if (i >= w) take(i - w);
      if (i + w < n) take(i + w);
    }
    ends = 0;
  };
  grow();
  // A pen stroke can cut off a corner that is too small to be an area by itself.
  const reach = Math.round(REACH * scale);
  if (even.some((v, i) => v && !area[i])) {
    const over = area.slice();
    const as = like.slice();
    nearest(over, as, w, h, reach);
    for (let i = 0; i < n; i++) {
      if (area[i] || !even[i] || over[i] <= 0) continue;
      const c = mean[as[i]];
      if (far(mean[i], c & 255, (c >>> 8) & 255, (c >>> 16) & 255) > EVEN) continue;
      area[i] = over[i];
      like[i] = as[i];
      front[ends++] = i;
    }
    grow();
  }
  strokesOnTints(mean, area, count, w, h, Math.round(TINT_REACH * scale));
  drawn(page, mean, area, count, deepest, w, h, reach, side);
  if (!area.some((k) => k > 0)) return null;
  straight(area, like, w, h, 2 * reach);
  const open = Uint8Array.from(area, (k) => (k ? 0 : 1));
  nearest(area, like, w, h, reach);
  thickLetters(page, mean, area, like, open, w, h);
  return { at, mean, area, like, ...looksOf(page, mean, even, area, deepest, w, h, scale) };
}

/**
 * The middle of a thick letter on a bar is too far from the ground for `nearest`: spots of pixels
 * that were `open` before it (neither area nor paper), mostly lighter than the ground, with nothing but areas around them.
 */
function thickLetters(page: Int32Array, mean: Int32Array, area: Int32Array, like: Int32Array, open: Uint8Array, w: number, h: number): void {
  for (let i = 0; i < area.length; i++) if (area[i] > 0) open[i] = 0;
  const runs = connectedRuns(open, w, h, false);
  // (−1: not one of them)
  const lit = new Int32Array(runs.count + 1);
  const size = new Int32Array(runs.count + 1);
  for (const pass of [0, 1]) {
    for (let y = 0; y < h; y++) {
      for (let q = runs.start[y]; q < runs.start[y + 1]; q++) {
        const k = runs.component[q];
        if (lit[k] < 0) continue;
        const [from, to] = [y * w + runs.from[q], y * w + runs.to[q]];
        if (pass) {
          if (2 * lit[k] <= size[k]) continue;
          area.fill(area[from - 1], from, to);
          like.fill(like[from - 1], from, to);
          continue;
        }
        if (y === 0 || y === h - 1 || runs.from[q] === 0 || runs.to[q] === w || area[from - 1] <= 0 || area[to] <= 0) lit[k] = -1;
        const ground = lit[k] < 0 ? 0 : lumaOf(mean[like[from - 1]]) + LIGHTER / 3;
        for (let i = from; i < to && lit[k] >= 0; i++) {
          if ((area[i - w] <= 0 && !open[i - w]) || (area[i + w] <= 0 && !open[i + w])) lit[k] = -1;
          else if (lumaOf(page[i]) > ground) lit[k]++;
        }
        size[k] += to - from;
      }
    }
  }
}

/** What the areas look like, one by one and with their neighbours (see `Part`). */
function looksOf(page: Int32Array, mean: Int32Array, even: Uint8Array, area: Int32Array, deepest: Uint8Array, w: number, h: number, scale: number): Pick<Part, "single" | "whole"> {
  const count = deepest.length - 1;
  const single = Array.from({ length: count + 1 }, (_, k): Look => ({ r: 0, g: 0, b: 0, size: 0, pixels: 0, x0: w, y0: h, x1: -1, y1: -1, sums: [0, 0, 0, 0, 0], deep: deepest[k], rows: 0, flat: 0, darker: 0, lighter: 0, letters: 0 }));
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; ) {
      const k = area[i];
      if (k <= 0) {
        x++;
        i++;
        continue;
      }
      const o = single[k];
      const a = x;
      for (; x < w && area[i] === k; x++, i++) {
        if (!even[i]) continue;
        const p = mean[i];
        o.r += p & 255;
        o.g += (p >>> 8) & 255;
        o.b += (p >>> 16) & 255;
        o.size++;
      }
      if (a < o.x0) o.x0 = a;
      if (x > o.x1 + 1) o.x1 = x - 1;
      if (y < o.y0) o.y0 = y;
      o.y1 = y;
      const n = x - a;
      const middle = (a + x - 1) / 2;
      o.pixels += n;
      o.sums[0] += n * middle;
      o.sums[1] += n * y;
      o.sums[2] += n * (middle * middle + (n * n - 1) / 12);
      o.sums[3] += n * y * y;
      o.sums[4] += n * middle * y;
    }
  }
  for (const o of single) if (o.size) (o.r /= o.size), (o.g /= o.size), (o.b /= o.size);
  // Neighbours of nearly the same colour belong together.
  const lead = Int32Array.from({ length: count + 1 }, (_, k) => k);
  const top = (k: number): number => {
    while (lead[k] !== k) k = lead[k] = lead[lead[k]];
    return k;
  };
  const meet = (a: number, b: number): void => {
    const [p, q] = [single[a], single[b]];
    if (top(a) !== top(b) && Math.max(Math.abs(p.r - q.r), Math.abs(p.g - q.g), Math.abs(p.b - q.b)) < ALIKE) lead[top(b)] = top(a);
  };
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const k = area[i];
      if (k <= 0) continue;
      if (x > 0 && area[i - 1] > 0 && area[i - 1] !== k) meet(area[i - 1], k);
      if (y > 0 && area[i - w] > 0 && area[i - w] !== k) meet(area[i - w], k);
    }
  }
  const whole = single.map((o, k) => (top(k) === k ? { ...o, sums: [...o.sums] } : o));
  for (let k = 1; k <= count; k++) {
    lead[k] = top(k);
    const t = whole[lead[k]];
    const o = single[k];
    whole[k] = t;
    if (top(k) === k || !o.pixels) continue;
    const n = Math.max(1, t.size + o.size);
    t.r += ((o.r - t.r) * o.size) / n;
    t.g += ((o.g - t.g) * o.size) / n;
    t.b += ((o.b - t.b) * o.size) / n;
    t.size += o.size;
    t.pixels += o.pixels;
    t.x0 = Math.min(t.x0, o.x0);
    t.y0 = Math.min(t.y0, o.y0);
    t.x1 = Math.max(t.x1, o.x1);
    t.y1 = Math.max(t.y1, o.y1);
    t.deep = Math.max(t.deep, o.deep);
    for (let c = 0; c < 5; c++) t.sums[c] += o.sums[c];
  }
  // What is lighter than the ground of an area, well inside of it (its edge is blurred), and the rows of an area with all that is in them.
  const deep = 4;
  const bright = new Uint8Array(w * h);
  let any = false;
  const from = new Int32Array(count + 1);
  const last = new Int32Array(count + 1);
  const row = new Int32Array(count + 1).fill(-1);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const k = area[i];
      if (k <= 0) continue;
      const o = whole[k];
      const t = lead[k];
      if (row[t] !== y) {
        if (row[t] >= 0) o.rows += last[t] - from[t] + 1;
        row[t] = y;
        from[t] = x;
      }
      last[t] = x;
      if (even[i]) {
        if (far(mean[i], o.r, o.g, o.b) <= FLAT) o.flat++;
        continue;
      }
      const p = page[i];
      const d = 0.299 * ((p & 255) - o.r) + 0.587 * (((p >>> 8) & 255) - o.g) + 0.114 * (((p >>> 16) & 255) - o.b);
      if (d >= -LIGHTER && d <= LIGHTER) continue;
      if (x < deep || x + deep >= w || y < deep || y + deep >= h || area[i - deep] <= 0 || area[i + deep] <= 0 || area[i - deep * w] <= 0 || area[i + deep * w] <= 0) continue;
      if (d < 0) {
        o.darker++;
        continue;
      }
      o.lighter++;
      bright[i] = 1;
      any = true;
    }
  }
  for (let k = 1; k <= count; k++) if (row[k] >= 0) whole[k].rows += last[k] - from[k] + 1;
  if (!any) return { single, whole };
  const wide = depth(bright, w, h);
  const marks = connectedRuns(bright, w, h);
  const broad = new Uint8Array(marks.count + 1);
  for (const pass of [0, 1]) {
    for (let y = 0; y < h; y++) {
      for (let q = marks.start[y]; q < marks.start[y + 1]; q++) {
        const [a, b] = [y * w + marks.from[q], y * w + marks.to[q]];
        const k = marks.component[q];
        if (pass) {
          if (broad[k] <= THICK * scale) whole[area[a]].letters += b - a;
        } else for (let i = a; i < b; i++) if (wide[i] > broad[k]) broad[k] = wide[i];
      }
    }
  }
  return { single, whole };
}

/** The rectangle that is spread as wide as an area, at any slope, and how full it is: a disc has a little more in it, everything with bays and holes less. */
function rectangle({ pixels, sums }: Look): { length: number; breadth: number; full: number } {
  const [x, y, xx, yy, xy] = sums.map((v) => v / pixels);
  const [a, b, c] = [xx - x * x, yy - y * y, xy - x * y];
  const root = Math.hypot((a - b) / 2, c);
  const length = Math.sqrt(12 * ((a + b) / 2 + root));
  const breadth = Math.sqrt(12 * Math.max(0, (a + b) / 2 - root));
  return { length, breadth, full: pixels / (length * breadth) };
}

/**
 * Whether an area is a box, a disc, a band, a bar or part of a picture, and no thick stroke of a
 * marker, no letter as large as a hand and no character that has run together: broader than any
 * stroke, or straight and filled.
 */
function isBox(o: Look, scale: number): boolean {
  const { pixels, size, flat, deep, lighter } = o;
  const n = pixels / (scale * scale);
  if (n < BOX.small) return false;
  if (n >= BOX.pixels && deep >= BOX.deep * scale) return true;
  const { length, breadth, full } = rectangle(o);
  if (n < BOX.pixels) return full >= (deep >= BOX.clear * scale ? BOX.whole : BOX.round);
  if (breadth < BOX.breadth * scale || full < BOX.full) return false;
  return lighter <= LETTERS * pixels || length >= BOX.long * breadth || (full >= BOX.cell && flat >= SAME * size);
}

/** Whether such a box is a bar with light letters on it (see `BAR`). */
function isReversed(o: Look): boolean {
  const { pixels, size, flat, lighter, letters, rows } = o;
  if (letters < LETTERS * pixels || letters < BAR.letters * lighter || lighter > BAR.most * pixels) return false;
  const { length, breadth, full } = rectangle(o);
  if (flat >= BAR.flat * size && full >= BAR.full) return true;
  if (flat >= BAR.even * size && rows >= BAR.full * length * breadth) return true;
  return full >= BAR.straight && length >= BAR.long * breadth;
}

/** Whether an area is as light as a tint, or a bar that has black letters on it. */
function isLight(o: Look): boolean {
  const luma = 0.299 * o.r + 0.587 * o.g + 0.114 * o.b;
  return luma >= LIGHT || (luma >= DIM && o.darker >= LETTERS * o.pixels && o.flat >= BAR.even * o.size && rectangle(o).full >= BAR.full);
}

/** Colours that are the same to the eye count as one. */
class Palette {
  private readonly found: { r: number; g: number; b: number; n: number }[] = [];

  /** The number of the colour of an area; −1 when it is a new one and there is no room for it (or it is not to be `added`). */
  add(o: Look, added = true): number {
    const { found } = this;
    let best = -1;
    let off = ALIKE;
    for (let t = 0; t < found.length; t++) {
      const f = found[t];
      const d = Math.max(Math.abs(f.r - o.r), Math.abs(f.g - o.g), Math.abs(f.b - o.b));
      if (d < off) (off = d), (best = t);
    }
    if (!added || (best < 0 && found.length === 255)) return best;
    if (best < 0) best = found.push({ r: o.r, g: o.g, b: o.b, n: 0 }) - 1;
    const f = found[best];
    f.n += o.size;
    f.r += ((o.r - f.r) * o.size) / f.n;
    f.g += ((o.g - f.g) * o.size) / f.n;
    f.b += ((o.b - f.b) * o.size) / f.n;
    return best;
  }

  colours(): Int32Array {
    return Int32Array.from(this.found, (f) => 0xff000000 | (Math.round(f.b) << 16) | (Math.round(f.g) << 8) | Math.round(f.r));
  }
}

interface Kind {
  kind: number;
  /** Its colour in the palette of its kind. */
  tint: number;
}

/** What the areas are: tints are light, of one colour, with nothing lighter on them. (What is missing is paper, or may be a thick stroke.) */
function kindsOf(parts: readonly Part[], scale: number, tints: Palette, bars: Palette): Map<Look, Kind> {
  const kinds = new Map<Look, Kind>();
  // Big ones first: the small ones of nearly the same colour take theirs, also when something in them hides that they are even.
  const boxes = [...new Set(parts.flatMap((p) => p.whole))].filter((o) => o.size && isBox(o, scale)).sort((a, b) => b.size - a.size);
  const light = boxes.filter((o) => o.lighter <= LETTERS * o.pixels && isLight(o));
  for (const least of [SAME, HALF]) {
    for (const o of light) {
      if (kinds.has(o) || o.flat < least * o.size) continue;
      const tint = tints.add(o, least === SAME);
      if (tint >= 0) kinds.set(o, { kind: TINT, tint });
    }
  }
  for (const o of boxes) {
    if (kinds.has(o)) continue;
    const kind = isReversed(o) ? REVERSED : o.lighter <= LETTERS * o.pixels && o.flat >= BAR.even * o.size ? PLAIN : SOLID_AREA;
    const tint = kind === SOLID_AREA ? 0 : bars.add(o);
    kinds.set(o, tint < 0 ? { kind: SOLID_AREA, tint: 0 } : { kind, tint });
  }
  return kinds;
}

/** Enters a window in the planes of the page. */
function put({ at, mean, area, like, single, whole }: Part, kinds: Map<Look, Kind>, fills: Fills, scale: number): void {
  const { w, h } = at;
  const ground = new Int32Array(w * h).fill(-1);
  for (let i = 0; i < ground.length; i++) if (area[i] > 0) ground[i] = mean[like[i]] | 0xff000000;
  const least = dilatePacked(ground, w, h, Math.max(1, Math.round(EDGE * scale)), true);
  const kind = Uint8Array.from(whole, (o) => kinds.get(o)?.kind ?? 0);
  const tint = Uint8Array.from(whole, (o) => kinds.get(o)?.tint ?? 0);
  for (let y = 0, i = 0; y < h; y++) {
    const o = (at.y0 + y) * fills.w + at.x0;
    fills.ground.set(ground.subarray(i, i + w), o);
    fills.least.set(least.subarray(i, i + w), o);
    for (let x = 0; x < w; x++, i++) {
      if (area[i] <= 0) continue;
      fills.kind[o + x] = kind[area[i]];
      fills.tint[o + x] = tint[area[i]];
    }
  }
  for (const { r, g, b, size, x0, y0, x1, y1 } of single) {
    const cb = -0.1687 * r - 0.3313 * g + 0.5 * b;
    const cr = 0.5 * r - 0.4187 * g - 0.0813 * b;
    if (size >= LEAST * scale * scale && Math.hypot(cb, cr) >= STRONG) fills.coloured.push({ x0: (at.x0 + x0) / fills.w, y0: (at.y0 + y0) / fills.h, x1: (at.x0 + x1 + 1) / fills.w, y1: (at.y0 + y1 + 1) / fills.h, cb, cr });
  }
}

/** Dark marks that stay solid when the light letters in them are left out: bars, discs with a number. Which one a pixel belongs to (0: none), and their sizes. */
function solidMarks(page: Int32Array, w: number, h: number, scale: number): { at: Int32Array; size: Int32Array } | null {
  const dark = new Uint8Array(page.length);
  for (let i = 0; i < dark.length; i++) {
    const p = page[i];
    if (255 - Math.min(p & 255, (p >>> 8) & 255, (p >>> 16) & 255) >= SOLID) dark[i] = 1;
  }
  const r = Math.max(1, Math.round(LETTER * scale));
  const whole = closeMask(dark, w, h, r);
  const deep = depth(whole, w, h);
  const runs = connectedRuns(whole, w, h, false);
  const total = new Int32Array(runs.count + 1);
  const left = new Int32Array(runs.count + 1);
  const deepest = new Uint8Array(runs.count + 1);
  const least = DISC * scale;
  const at = new Int32Array(page.length);
  let any = false;
  for (const pass of [0, 1]) {
    for (let y = 0; y < h; y++) {
      for (let q = runs.start[y]; q < runs.start[y + 1]; q++) {
        const k = runs.component[q];
        const solid = deepest[k] >= least && left[k] >= LEFT * total[k];
        for (let i = y * w + runs.from[q], e = y * w + runs.to[q]; i < e; i++) {
          if (pass) {
            if (solid) at[i] = k;
            if (solid) any = true;
            continue;
          }
          total[k]++;
          left[k] += dark[i];
          if (deep[i] > deepest[k]) deepest[k] = deep[i];
        }
      }
    }
  }
  return any ? { at, size: total } : null;
}

/** Steps (diagonal ones too) from every pixel of a mask to the next one outside it, at most 255. */
function depth(mask: Uint8Array, w: number, h: number): Uint8Array {
  const d = new Uint8Array(mask.length);
  for (let y = 1; y < h - 1; y++) for (let i = y * w + 1, e = (y + 1) * w - 1; i < e; i++) if (mask[i]) d[i] = Math.min(254, d[i - 1], d[i - w - 1], d[i - w], d[i - w + 1]) + 1;
  for (let y = h - 2; y > 0; y--) for (let i = (y + 1) * w - 2, e = y * w; i > e; i--) if (mask[i]) d[i] = Math.min(d[i], Math.min(254, d[i + 1], d[i + w - 1], d[i + w], d[i + w + 1]) + 1);
  return d;
}

/**
 * Pencil on a tint can be so soft that it passes for even ground. In an area of one colour what is
 * darker than its surroundings is a stroke; a picture may have as many shades as it likes.
 */
function strokesOnTints(mean: Int32Array, area: Int32Array, count: number, w: number, h: number, r: number): void {
  // The surroundings in blocks of 4 × 4 pixels.
  const bw = (w + 3) >> 2;
  const bh = (h + 3) >> 2;
  const light = new Uint8Array(area.length);
  let sum: Int32Array = new Int32Array(bw * bh);
  let num: Int32Array = new Int32Array(bw * bh);
  for (let y = 0, i = 0; y < h; y++) {
    const row = (y >> 2) * bw;
    for (let x = 0; x < w; x++, i++) {
      if (area[i] <= 0) continue;
      const p = mean[i];
      const l = (77 * (p & 255) + 150 * ((p >>> 8) & 255) + 29 * ((p >>> 16) & 255) + 128) >> 8;
      light[i] = l;
      sum[row + (x >> 2)] += l;
      num[row + (x >> 2)]++;
    }
  }
  const m = Math.max(1, Math.round((2 * r + 1) / 8 - 0.5));
  sum = blockSums(sum, bw, bh, m);
  num = blockSums(num, bw, bh, m);
  const total = new Int32Array(count + 1);
  const alike = new Int32Array(count + 1);
  const darker = new Uint8Array(area.length);
  for (let y = 0, i = 0; y < h; y++) {
    const row = (y >> 2) * bw;
    for (let x = 0; x < w; x++, i++) {
      const k = area[i];
      if (k <= 0) continue;
      const d = sum[row + (x >> 2)] / num[row + (x >> 2)] - light[i];
      total[k]++;
      if (d >= STROKE_ON_TINT) darker[i] = 1;
      else if (d > -STROKE_ON_TINT) alike[k]++;
    }
  }
  for (let i = 0; i < area.length; i++) if (darker[i] && alike[area[i]] > 0.8 * total[area[i]]) area[i] = 0;
}

/** Sums over (2r + 1)² cells; there is nothing outside. */
function blockSums(v: Int32Array, w: number, h: number, r: number): Int32Array {
  const rows = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let x = 0; x < Math.min(r, w); x++) s += v[o + x];
    for (let x = 0; x < w; x++) {
      if (x + r < w) s += v[o + x + r];
      if (x > r) s -= v[o + x - r - 1];
      rows[o + x] = s;
    }
  }
  const out = new Int32Array(w * h);
  const s = new Int32Array(w);
  for (let y = 0; y < Math.min(r, h); y++) for (let x = 0; x < w; x++) s[x] += rows[y * w + x];
  for (let y = 0; y < h; y++) {
    if (y + r < h) for (let x = 0; x < w; x++) s[x] += rows[(y + r) * w + x];
    if (y > r) for (let x = 0; x < w; x++) s[x] -= rows[(y - r - 1) * w + x];
    out.set(s, y * w);
  }
  return out;
}

/** Takes out what a highlighter drew: light, of a colour that prints rarely, no broader than its tip, along a line of text, on paper all around. */
function drawn(page: Int32Array, mean: Int32Array, area: Int32Array, count: number, deepest: Uint8Array, w: number, h: number, reach: number, side: number): void {
  const sum = Array.from({ length: 4 }, () => new Float64Array(count + 1));
  for (let i = 0; i < area.length; i++) {
    const k = area[i];
    if (k <= 0) continue;
    const p = mean[i];
    sum[0][k] += p & 255;
    sum[1][k] += (p >>> 8) & 255;
    sum[2][k] += (p >>> 16) & 255;
    sum[3][k]++;
  }
  const colourOf = (k: number): { light: number; chroma: number } => {
    const [r, g, b] = sum.map((s) => s[k] / sum[3][k]);
    return { light: 0.299 * r + 0.587 * g + 0.114 * b, chroma: Math.hypot(0.5 * r - 0.4187 * g - 0.0813 * b, -0.1687 * r - 0.3313 * g + 0.5 * b) };
  };
  let may = false;
  for (let k = 1; k <= count && !may; k++) may = sum[3][k] > 0 && colourOf(k).light >= DRAWN - EVEN && colourOf(k).chroma >= NEON - EVEN;
  if (!may) return;
  // Letters may have cut it into pieces, one behind the other.
  const whole = Int32Array.from({ length: count + 1 }, (_, k) => k);
  const top = (k: number): number => {
    while (whole[k] !== k) k = whole[k] = whole[whole[k]];
    return k;
  };
  for (let y = 0; y < h; y++) {
    for (let i = y * w, e = i + w, before = 0, at = 0; i < e; i++) {
      const k = area[i];
      if (k <= 0) continue;
      if (before && before !== k && i - at <= reach && top(before) !== top(k) && [0, 1, 2].every((c) => Math.abs(sum[c][k] / sum[3][k] - sum[c][before] / sum[3][before]) <= EVEN)) whole[top(k)] = top(before);
      before = k;
      at = i;
    }
  }
  const most = new Uint8Array(count + 1);
  for (let k = 1; k <= count; k++) {
    const t = top(k);
    whole[k] = t;
    if (deepest[k] > most[t]) most[t] = deepest[k];
    if (t !== k) for (const s of sum) s[t] += s[k];
  }
  // (breadth and height, and how much of each row between its ends is covered by letters)
  const x0 = new Int32Array(count + 1).fill(w);
  const x1 = new Int32Array(count + 1);
  const y0 = new Int32Array(count + 1).fill(h);
  const y1 = new Int32Array(count + 1);
  const gaps = new Int32Array(count + 1);
  const last = new Int32Array(count + 1).fill(-1);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (area[i] <= 0) continue;
      const k = whole[area[i]];
      if (last[k] >= y * w) gaps[k] += i - last[k] - 1;
      last[k] = i;
      if (x < x0[k]) x0[k] = x;
      if (x > x1[k]) x1[k] = x;
      if (y < y0[k]) y0[k] = y;
      if (y > y1[k]) y1[k] = y;
    }
  }
  const neon = new Uint8Array(count + 1);
  let any = false;
  const tip = (0.045 * side) / 2;
  for (let k = 1; k <= count; k++) {
    if (!sum[3][k] || whole[k] !== k) continue;
    const { light, chroma } = colourOf(k);
    if (light < DRAWN || chroma < NEON || most[k] > tip || x1[k] - x0[k] <= y1[k] - y0[k] || gaps[k] <= 0.02 * sum[3][k]) continue;
    if ((light < YELLOW.light || chroma < YELLOW.chroma) && wavering(area, whole, k, [x0[k], y0[k], x1[k], y1[k]], w) < (WAVER * side) / SIDE) continue;
    neon[k] = 1;
    any = true;
  }
  if (!any) return;
  // What comes after its edge: paper, or a printed line, or another area?
  const free = new Float64Array(count + 1);
  const all = new Float64Array(count + 1);
  const look = (k: number, i: number, step: number, room: number): void => {
    let lined = false;
    const own = 0.299 * sum[0][k] + 0.587 * sum[1][k] + 0.114 * sum[2][k];
    for (let s = 1, j = i + step; s <= Math.min(5, room); s++, j += step) {
      if (area[j] === -1) {
        all[k]++;
        if (!lined) free[k]++;
        return;
      }
      if (area[j] > 0) {
        if (whole[area[j]] !== k) all[k]++;
        return; // (or a letter on it)
      }
      const p = page[j];
      if (0.299 * (p & 255) + 0.587 * ((p >>> 8) & 255) + 0.114 * ((p >>> 16) & 255) < own / sum[3][k] - 30) lined = true;
    }
  };
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const a = area[i];
      if (a <= 0 || !neon[whole[a]]) continue;
      const k = whole[a];
      if (x > 0 && area[i - 1] !== a) look(k, i, -1, x);
      if (x + 1 < w && area[i + 1] !== a) look(k, i, 1, w - 1 - x);
      if (y > 0 && area[i - w] !== a) look(k, i, -w, y);
      if (y + 1 < h && area[i + w] !== a) look(k, i, w, h - 1 - y);
    }
  }
  // (nothing but lines around it: the filled part of a drawing)
  for (let k = 1; k <= count; k++) if (!all[k] || free[k] < 0.6 * all[k]) neon[k] = 0;
  for (let i = 0; i < area.length; i++) if (area[i] > 0 && neon[whole[area[i]]]) area[i] = -1;
}

/** How far the upper and the lower edge of an area are from straight, over a centimetre: the median, in pixels. */
function wavering(area: Int32Array, whole: Int32Array, k: number, [x0, y0, x1, y1]: readonly number[], w: number): number {
  const n = x1 - x0 + 1;
  const edges = [new Float32Array(n).fill(-1), new Float32Array(n).fill(-1)];
  for (let y = y0; y <= y1; y++) {
    for (let x = 0, i = y * w + x0; x < n; x++, i++) {
      if (area[i] <= 0 || whole[area[i]] !== k) continue;
      if (edges[0][x] < 0) edges[0][x] = y;
      edges[1][x] = y;
    }
  }
  const lag = Math.min(40, Math.floor(n / 3));
  const off: number[] = [];
  for (const e of edges) for (let x = lag; x + lag < n; x++) if (e[x - lag] >= 0 && e[x] >= 0 && e[x + lag] >= 0) off.push(Math.abs(e[x] - (e[x - lag] + e[x + lag]) / 2));
  return off.length ? off.sort((a, b) => a - b)[off.length >> 1] : 0;
}

/** A stroke across the edge of a box leaves the edge straight: what has the same area on both sides, up and down or left and right, has it, too. */
function straight(area: Int32Array, like: Int32Array, w: number, h: number, most: number): void {
  const n = area.length;
  const gap = new Uint8Array(n);
  const from = new Int32Array(n);
  /** `size` pixels after a, `step` apart, without an area between two of the same. */
  const close = (a: number, step: number, size: number): void => {
    const b = a + (size + 1) * step;
    for (let s = 0, t = a + step; s < size; s++, t += step) if (!gap[t] || size < gap[t]) (gap[t] = size), (from[t] = 2 * s < size ? a : b);
  };
  const above = new Int32Array(w).fill(-1);
  for (let y = 0, i = 0; y < h; y++) {
    let left = -1;
    for (let x = 0; x < w; x++, i++) {
      const k = area[i];
      if (!k) continue;
      if (left >= 0 && i - left > 1 && i - left - 1 <= most && area[left] === k) close(left, 1, i - left - 1);
      left = i;
      const a = above[x];
      if (a >= 0 && i - a > w && i - a <= (most + 1) * w && area[a] === k) close(a, w, (i - a) / w - 1);
      above[x] = i;
    }
  }
  for (let i = 0; i < n; i++) if (gap[i]) (area[i] = area[from[i]]), (like[i] = like[from[i]]);
}

/** Gives every pixel without an area the area (and colour) of the nearest pixel that has one, within `reach`. */
function nearest(area: Int32Array, like: Int32Array, w: number, h: number, reach: number): void {
  const FAR = 1 << 20;
  const d = new Int32Array(area.length);
  for (let i = 0; i < d.length; i++) d[i] = area[i] ? 0 : FAR;
  const take = (i: number, j: number, step: number): void => {
    if (d[j] + step >= d[i]) return;
    d[i] = d[j] + step;
    area[i] = area[j];
    like[i] = like[j];
  };
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!d[i]) continue;
      if (x > 0) take(i, i - 1, 3);
      if (y > 0) {
        take(i, i - w, 3);
        if (x > 0) take(i, i - w - 1, 4);
        if (x + 1 < w) take(i, i - w + 1, 4);
      }
    }
  }
  for (let y = h - 1, i = area.length - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--, i--) {
      if (!d[i]) continue;
      if (x + 1 < w) take(i, i + 1, 3);
      if (y + 1 < h) {
        take(i, i + w, 3);
        if (x + 1 < w) take(i, i + w + 1, 4);
        if (x > 0) take(i, i + w - 1, 4);
      }
      if (d[i] > 3 * reach) area[i] = -1;
    }
  }
}

/** Where the pixels of a page lie in the planes of its fills: `at(x, y)` after `row(y)`. */
export function cellsOf({ w, h }: Fills, W: number, H: number): { xs: Int32Array; row: (y: number) => number } {
  return { xs: Int32Array.from({ length: W }, (_, x) => Math.min(w - 1, Math.floor(((x + 0.5) * w) / W))), row: (y) => Math.min(h - 1, Math.floor(((y + 0.5) * h) / H)) * w };
}

/**
 * The colour (relative to the paper) that ink on an area of colour `ground` would have on the paper itself.
 * Thin ink lets the area shine through and is as much darker than it as it would be darker than paper; where
 * ink covers, its colour is its own: black on green is no purple.
 */
export function onPaper(rgb: Float32Array, ground: number): void {
  const [r, g, b] = rgb;
  const R = Math.min(255, (r * 255) / Math.max(1, ground & 255));
  const G = Math.min(255, (g * 255) / Math.max(1, (ground >>> 8) & 255));
  const B = Math.min(255, (b * 255) / Math.max(1, (ground >>> 16) & 255));
  const l = 0.299 * R + 0.587 * G + 0.114 * B;
  const own = 0.299 * r + 0.587 * g + 0.114 * b;
  const t = l / 255;
  rgb[0] = l + t * (R - l) + (1 - t) * (r - own);
  rgb[1] = l + t * (G - l) + (1 - t) * (g - own);
  rgb[2] = l + t * (B - l) + (1 - t) * (b - own);
}

/** Ground colour at one pixel of the page relative to the paper, 0 … 1 per channel. */
export function groundAt(fills: Fills, x: number, y: number, W: number, H: number, out: Float32Array): void {
  const p = fills.ground[clamp(Math.floor(((y + 0.5) * fills.h) / H), 0, fills.h - 1) * fills.w + clamp(Math.floor(((x + 0.5) * fills.w) / W), 0, fills.w - 1)];
  out[0] = (p & 255) / 255;
  out[1] = ((p >>> 8) & 255) / 255;
  out[2] = ((p >>> 16) & 255) / 255;
}
