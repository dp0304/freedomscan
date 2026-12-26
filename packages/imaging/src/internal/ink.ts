/**
 * Black-and-white rendering: which pixels of a page are ink, and which are coloured ink (stamps,
 * seals, signatures). Like the tone looks it only works where the page has marks (sparse.ts): the
 * luma plane is filled with the paper level and computed in the other cells only.
 */
import { BarRows, type Bars, isBarInk } from "./bars.ts";
import { Chroma, chromaRamp } from "./chroma.ts";
import { opening } from "./morph.ts";
import type { Rgb } from "../types.ts";
import { boxDown8, paperDivider } from "./paper.ts";
import { PAD, range3, range5, type Spans } from "./rows.ts";
import { findWork, type SparsePage } from "./sparse.ts";
import { clamp, imax, imin } from "./util.ts";

/**
 * Cells without anything darker than this cannot hold ink: the threshold lies at ≤ 0.8 × the paper
 * level in text, and a faint stroke needs a depth of 22 levels.
 */
const MAYBE_INK = 236;

/** Coloured ink: opacity 0 … 255 per pixel, zero outside `spans` (per row of model cells). */
export interface ColourInk {
  alpha: Uint8Array;
  spans: Spans;
}

/** The luma of a page, prepared for `inkMask`. */
export interface InkPage {
  page: SparsePage;
  /** Luma of the normalized page where there are marks, the paper level everywhere else. */
  Y: Uint8Array;
  paper: number;
  /** Everything outside these spans is blank. */
  active: Spans;
  /** The spans in which Y was computed. */
  known: Spans;
  colour: ColourInk | null;
  /** Bars that are ink with letters of paper on them (their luma is stretched from one to the other). */
  bars: BarRows | null;
}

/** Radius of the window for the local ink and paper level. */
const rangeRadius = (w: number, h: number): number => Math.max(2, Math.round(Math.max(w, h) / 900));

/**
 * Prepare the luma plane. Under `colour` ink the luma is lifted towards the brightest channel: to
 * the threshold a stamp is then as light as paper, and only text printed below it stays dark.
 */
export function inkPage(page: SparsePage, { colour = null, bars: areas = null }: { colour?: ColourInk | null; bars?: Bars | null } = {}): InkPage {
  const { img, model, gain } = page;
  const { width: W, height: H } = img;
  const { rowEnd } = model.cells;
  const paper = Math.round(page.stats.paper);
  const bars = areas && new BarRows(areas, W, H, paper);
  const { active, need } = findWork(page, MAYBE_INK, rangeRadius(W, H) + 2);
  const Y = new Uint8Array(W * H).fill(paper);
  const px = new Int32Array(W);
  const divider = paperDivider(img, gain);
  for (let cy = 0, y = 0; cy < model.gh; cy++) {
    for (let first = true; y < rowEnd[cy]; y++, first = false) {
      const fresh = first || y % divider.group === 0;
      for (let k = need.start[cy]; k < need.start[cy + 1]; k++) {
        const a = need.from[k];
        const b = need.to[k];
        if (fresh) divider.prepare(y, a, b);
        divider.row(y, a, b, px, a, Y, y * W + a);
        bars?.stretch(y, a, b, Y, y * W);
        // (coloured cells are marks, so their pixels are all here)
        if (colour) liftColour(px, colour.alpha, Y, a, b, y * W);
      }
    }
  }
  return { page, Y, paper, active, known: need, colour, bars };
}

/** Y + (brightest channel − Y) · alpha for columns a … b − 1 of the row at o. */
function liftColour(px: Int32Array, alpha: Uint8Array, Y: Uint8Array, a: number, b: number, o: number): void {
  for (let x = a; x < b; x++) {
    const p = px[x];
    const y = Y[o + x];
    const top = imax(imax(p & 255, (p >>> 8) & 255), (p >>> 16) & 255);
    Y[o + x] = y + ((Math.imul((top - y) * alpha[o + x], 257) + 32768) >> 16);
  }
}

/** Local minimum and maximum luma around pixels: exact for a radius of 2, else in 2 × 2 blocks. */
class LocalRange {
  /** Results of column x are at (x >> shift) + PAD of `lo` and `hi`. */
  readonly shift: 0 | 1;
  readonly lo: Int32Array;
  readonly hi: Int32Array;
  private readonly min: Uint8Array;
  private readonly max: Uint8Array;
  private readonly w: number;
  private readonly h: number;
  private readonly r: number;

  constructor(p: InkPage, r: number) {
    const { width: W, height: H } = p.page.img;
    this.shift = r <= 2 ? 0 : 1;
    this.w = this.shift ? (W + 1) >> 1 : W;
    this.h = this.shift ? (H + 1) >> 1 : H;
    this.r = this.shift ? (r + 1) >> 1 : r;
    this.lo = new Int32Array(this.w + 2 * PAD);
    this.hi = new Int32Array(this.w + 2 * PAD);
    this.min = p.Y;
    this.max = p.Y;
    if (this.shift) {
      this.min = new Uint8Array(this.w * this.h).fill(p.paper);
      this.max = new Uint8Array(this.w * this.h).fill(p.paper);
      this.reduce(p, W, H);
    }
  }

  /** Extremes of the 2 × 2 blocks (window: ±(r + 1) pixels). */
  private reduce(p: InkPage, W: number, H: number): void {
    const { Y, known } = p;
    const { rowEnd } = p.page.model.cells;
    const { w, min, max } = this;
    for (let cy = 0, y0 = 0; cy < known.start.length - 1; y0 = rowEnd[cy++]) {
      if (known.start[cy] === known.start[cy + 1]) continue;
      for (let by = y0 >> 1; 2 * by < rowEnd[cy]; by++) {
        const top = 2 * by * W;
        const bot = 2 * by + 1 < H ? top + W : top;
        for (let k = known.start[cy]; k < known.start[cy + 1]; k++) {
          for (let bx = known.from[k] >> 1, e = (known.to[k] + 1) >> 1; bx < e; bx++) {
            const x0 = 2 * bx;
            const x1 = x0 + 1 < W ? x0 + 1 : x0;
            const p0 = Y[top + x0];
            const p1 = Y[top + x1];
            const p2 = Y[bot + x0];
            const p3 = Y[bot + x1];
            min[by * w + bx] = imin(imin(p0, p1), imin(p2, p3));
            max[by * w + bx] = imax(imax(p0, p1), imax(p2, p3));
          }
        }
      }
    }
  }

  /** Whether pixel row y has the same result as row y − 1. */
  repeats(y: number): boolean {
    return this.shift === 1 && (y & 1) === 1;
  }

  /** Compute pixel columns a … b − 1 of pixel row y. */
  row(y: number, a: number, b: number): void {
    const { w, h, r, lo, hi, min, max, shift } = this;
    const row = (d: number): number => clamp((y >> shift) + d, 0, h - 1) * w;
    const from = a >> shift;
    const to = ((b - 1) >> shift) + 1;
    const x0 = Math.max(0, from - r);
    const x1 = Math.min(w, to + r);
    range5(min, max, row(-2), row(-1), row(0), row(1), row(2), x0, x1, lo, hi);
    for (let d = 3; d <= r; d++) {
      for (const o of [row(-d), row(d)]) {
        for (let x = x0; x < x1; x++) {
          lo[x + PAD] = imin(lo[x + PAD], min[o + x]);
          hi[x + PAD] = imax(hi[x + PAD], max[o + x]);
        }
      }
    }
    if (x0 === 0) {
      lo.fill(lo[PAD], 0, PAD);
      hi.fill(hi[PAD], 0, PAD);
    }
    if (x1 === w) {
      lo.fill(lo[w - 1 + PAD], w + PAD);
      hi.fill(hi[w - 1 + PAD], w + PAD);
    }
    // along the row, in place: windows that start at i and double in width up to 2r + 1
    const lead = from - r + PAD;
    for (let width = 1, step = 1; width < 2 * r + 1; width += step) {
      step = Math.min(width, 2 * r + 1 - width);
      for (let i = lead, e = to + r + 1 - width - step + PAD; i < e; i++) {
        lo[i] = imin(lo[i], lo[i + step]);
        hi[i] = imax(hi[i], hi[i + step]);
      }
    }
    // the window around column x is the one that starts at x − r
    lo.copyWithin(from + PAD, lead, lead + to - from);
    hi.copyWithin(from + PAD, lead, lead + to - from);
  }
}

export interface InkMaskOptions {
  /** Sauvola window in px (default ≈ max(w, h) / 40, 15 … 151). */
  window?: number;
  /** Sauvola k (default 0.25). */
  k?: number;
  /**
   * Pixels darker than this are ink even inside large uniform areas — a local threshold alone
   * hollows solid blocks out to their outline. Within ±16 levels of it the 5×5 mean decides (one
   * clean contour where a photo's gradient crosses it). Default 0 (off).
   */
  solidBelow?: number;
}

/** Mean of the 5×5 neighbourhood (clipped at the borders). */
function mean5(Y: Uint8Array, w: number, h: number, x: number, y: number): number {
  const x0 = x < 2 ? 0 : x - 2;
  const x1 = x > w - 3 ? w - 1 : x + 2;
  const y0 = y < 2 ? 0 : y - 2;
  const y1 = y > h - 3 ? h - 1 : y + 2;
  let s = 0;
  for (let yy = y0; yy <= y1; yy++) for (let i = yy * w + x0, e = yy * w + x1; i <= e; i++) s += Y[i];
  return s / ((x1 - x0 + 1) * (y1 - y0 + 1));
}

/** Sauvola's threshold m · (1 + k (s / 128 − 1)) over ≈ `win` px windows, on a grid of blocks. */
function sauvolaGrid(p: InkPage, win: number, k: number): { T: Float32Array; bs: number; gw: number; gh: number } {
  const { Y, active, paper, bars } = p;
  const { width: w, height: h } = p.page.img;
  const { rowEnd } = p.page.model.cells;
  const bs = Math.max(1, Math.floor(win / 8));
  const gw = Math.ceil(w / bs);
  const gh = Math.ceil(h / bs);
  // integral images of the block sums (value, value², count): blank paper first, then the marks
  const IW = gw + 1;
  const sums = [new Float64Array(IW * (gh + 1)), new Float64Array(IW * (gh + 1)), new Float64Array(IW * (gh + 1))];
  const [I1, I2, IC] = sums;
  for (let by = 0; by < gh; by++) {
    const rows = Math.min(h, (by + 1) * bs) - by * bs;
    for (let bx = 0, i = (by + 1) * IW + 1; bx < gw; bx++, i++) {
      const c = rows * (Math.min(w, (bx + 1) * bs) - bx * bs);
      IC[i] = c;
      I1[i] = c * paper;
      I2[i] = c * paper * paper;
    }
  }
  // (a bar is no ink of the text beside it)
  const barred = new Uint8Array(bars ? w : 0);
  for (let cy = 0, y = 0; cy < active.start.length - 1; cy++) {
    for (; y < rowEnd[cy]; y++) {
      const o = y * w;
      const i = (((y / bs) | 0) + 1) * IW + 1;
      const some = bars?.row(y, barred);
      for (let k = active.start[cy]; k < active.start[cy + 1]; k++) {
        const b = active.to[k];
        for (let x = active.from[k], bx = (x / bs) | 0; x < b; bx++) {
          const e = Math.min(b, (bx + 1) * bs);
          const c = e - x;
          let a1 = 0;
          let a2 = 0;
          if (some) {
            for (; x < e; x++) {
              const v = barred[x] ? paper : Y[o + x];
              a1 += v;
              a2 += v * v;
            }
          } else
            for (; x < e; x++) {
              const v = Y[o + x];
              a1 += v;
              a2 += v * v;
            }
          I1[i + bx] += a1 - c * paper;
          I2[i + bx] += a2 - c * paper * paper;
        }
      }
    }
  }
  for (const I of sums) {
    for (let by = 1; by <= gh; by++) {
      for (let bx = 1, i = by * IW + 1, acc = 0; bx <= gw; bx++, i++) {
        acc += I[i];
        I[i] = I[i - IW] + acc;
      }
    }
  }
  const rb = Math.max(1, Math.round(win / (2 * bs)));
  const T = new Float32Array(gw * gh);
  for (let by = 0; by < gh; by++) {
    const y0 = Math.max(0, by - rb) * IW;
    const y1 = Math.min(gh, by + rb + 1) * IW;
    for (let bx = 0; bx < gw; bx++) {
      const x0 = Math.max(0, bx - rb);
      const x1 = Math.min(gw, bx + rb + 1);
      const area = (I: Float64Array): number => I[y1 + x1] - I[y0 + x1] - I[y1 + x0] + I[y0 + x0];
      const n = area(IC);
      const m = area(I1) / n;
      const v = area(I2) / n - m * m;
      T[by * gw + bx] = m * (1 + k * (Math.sqrt(Math.max(0, v)) / 128 - 1));
    }
  }
  return { T, bs, gw, gh };
}

/** Mask values: ink, and ink that was found as a faint ridge (odd: both are ink). */
const INK = 1;
const RESCUED = 3;

/**
 * Stroke-preserving binarization → mask (non-zero = ink).
 *  1. Sauvola (bilinear threshold surface) decides ink vs paper.
 *  2. Edge pixels are ink only up to the local midpoint between ink and paper (true stroke width
 *     instead of Sauvola's bold edges on soft camera captures).
 *  3. Thin, faint but *sharp* strokes (pencil, hairlines) are rescued along ridges (local minima
 *     across the stroke); blurry ridges — show-through from the back side — and coloured ink are not.
 *  4. Isolated specks are dropped.
 * In a bar with light letters (`InkPage.bars`) everything is ink up to halfway to the letters.
 */
export function inkMask(p: InkPage, opts: InkMaskOptions = {}): Uint8Array {
  const { Y, active, colour, bars } = p;
  const { width: w, height: h } = p.page.img;
  const { rowEnd } = p.page.model.cells;
  const maxSide = Math.max(w, h);
  const { T, bs, gw, gh } = sauvolaGrid(p, opts.window ?? Math.min(151, Math.max(15, Math.round(maxSide / 40))), opts.k ?? 0.25);
  const solidBelow = opts.solidBelow ?? 0;
  const solidNear = solidBelow > 0 ? solidBelow + 16 : 0;
  const solidSure = solidBelow - 16;
  const solidEdge = solidBelow + 48;
  const range = new LocalRange(p, rangeRadius(w, h));
  const { lo, hi, shift } = range;
  const step = maxSide > 2700 ? 2 : 1;
  const ws = step * w;
  const gx0 = new Int32Array(w);
  const gx1 = new Int32Array(w);
  const gfx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const u = clamp((x + 0.5) / bs - 0.5, 0, gw - 1);
    gx0[x] = Math.floor(u);
    gx1[x] = Math.min(gw - 1, gx0[x] + 1);
    gfx[x] = u - gx0[x];
  }
  const trow = new Float32Array(gw);
  const mask = new Uint8Array(w * h);
  const saturated = colour ? null : saturation(p.page);
  const barred = new Uint8Array(w); // (stays 0 without bars)
  for (let cy = 0, y = 0; cy < active.start.length - 1; cy++) {
    const s0 = active.start[cy];
    const s1 = active.start[cy + 1];
    for (let first = true; y < rowEnd[cy]; y++, first = false) {
      if (s0 === s1) continue;
      const v = clamp((y + 0.5) / bs - 0.5, 0, gh - 1);
      const j0 = Math.floor(v);
      const j1 = Math.min(gh - 1, j0 + 1);
      const fy = v - j0;
      for (let i = 0; i < gw; i++) trow[i] = T[j0 * gw + i] * (1 - fy) + T[j1 * gw + i] * fy;
      const row = y * w;
      const inY = y >= step && y < h - step;
      const again = !first && range.repeats(y);
      const some = bars?.row(y, barred);
      for (let k = s0; k < s1; k++) {
        const a = active.from[k];
        const b = active.to[k];
        if (!again) range.row(y, a, b);
        for (let x = a; x < b; x++) {
          const i = row + x;
          const yv = Y[i];
          const hv = hi[(x >> shift) + PAD];
          if (some && barred[x]) {
            if (isBarInk(yv, hv)) mask[i] = INK;
            continue;
          }
          // solid dark areas: clearly darker → ink; near the limit the 5×5 mean decides, so a smooth
          // gradient crossing it (photos) gets one clean contour instead of a band of noise specks.
          // (Stroke edges next to bright paper are left to the local threshold below.)
          if (yv < solidNear && (yv < solidSure || (hv < solidEdge && mean5(Y, w, h, x, y) < solidBelow))) {
            mask[i] = INK;
            continue;
          }
          if (hv - yv < 12) continue; // nothing darker than its surroundings here
          const t = trow[gx0[x]] * (1 - gfx[x]) + trow[gx1[x]] * gfx[x];
          if (yv <= t) {
            const lv = lo[(x >> shift) + PAD];
            const c = hv - lv;
            if (c >= 24 && yv > ((hv + lv) >> 1) + Math.max(4, c >> 3)) continue;
            mask[i] = INK;
            continue;
          }
          if (!inY || x < step || x >= w - step) continue;
          // ridge rescue: a faint stroke darker than both neighbours across it, with a sharp profile
          const depth = hv - yv;
          if (depth < 22) continue;
          const best = Math.max(
            Math.min(Y[i - step], Y[i + step]),
            Math.min(Y[i - ws], Y[i + ws]),
            Math.min(Y[i - ws - step], Y[i + ws + step]),
            Math.min(Y[i - ws + step], Y[i + ws - step]),
          ) - yv;
          if (best < 7 || best < 0.22 * depth) continue;
          if (colour ? colour.alpha[i] : saturated?.(x, y)) continue;
          mask[i] = RESCUED;
        }
      }
    }
  }
  // speck cleanup: drop isolated pixels (and rescued pixels with a single neighbour; light ones in a bar, too)
  for (let cy = 0, y = 0; cy < active.start.length - 1; cy++) {
    for (; y < rowEnd[cy]; y++) {
      if (y < 1 || y >= h - 1) continue;
      const some = bars?.row(y, barred);
      for (let k = active.start[cy]; k < active.start[cy + 1]; k++) {
        for (let x = Math.max(1, active.from[k]), i = y * w + x, e = y * w + Math.min(w - 1, active.to[k]); i < e; i++, x++) {
          const m = mask[i];
          if (!m && !(some && barred[x])) continue;
          const s =
            (mask[i - w - 1] & 1) + (mask[i - w] & 1) + (mask[i - w + 1] & 1) + (mask[i - 1] & 1) +
            (mask[i + 1] & 1) + (mask[i + w - 1] & 1) + (mask[i + w] & 1) + (mask[i + w + 1] & 1);
          if (!m) {
            if (s >= 7) mask[i] = INK;
          } else if (s === 0 || (s === 1 && m === RESCUED)) mask[i] = 0;
        }
      }
    }
  }
  return mask;
}

/** Test for clearly coloured pixels (brightest − darkest channel ≥ 40 on the normalized page). */
function saturation(page: SparsePage): (x: number, y: number) => boolean {
  const { img, model, gain } = page;
  const { gw, gh } = model;
  const { width: w, height: h, data } = img;
  return (x, y) => {
    const c = Math.min(gh - 1, ((y * gh) / h) | 0) * gw + Math.min(gw - 1, ((x * gw) / w) | 0);
    const i = 4 * (y * w + x);
    const r = Math.min(255, (data[i] * gain.r[c]) / 4096);
    const g = Math.min(255, (data[i + 1] * gain.g[c]) / 4096);
    const b = Math.min(255, (data[i + 2] * gain.b[c]) / 4096);
    return Math.max(r, g, b) - Math.min(r, g, b) >= 40;
  };
}

/** Coloured ink of a page (null when there is none): real colour, no fringes, no noise. */
export function colourInk(page: SparsePage): ColourInk | null {
  const { img, model, gain } = page;
  const { width: W, height: H } = img;
  const { rowEnd } = model.cells;
  const { coloured, colourNeed } = findWork(page, 0, 1);
  if (coloured.from.length === 0) return null;
  const divider = paperDivider(img, gain);
  const S = W + 2 * PAD;
  const RING = 4;
  const px = new Int32Array(RING * S);
  const Y = new Uint8Array(RING * S);
  const chroma = new Chroma(RING * S);
  const opacity = chromaRamp([14, 34], 255);
  const slot = (y: number): number => (clamp(y, 0, H - 1) % RING) * S + PAD;
  const strong = new Uint8Array(W * H);
  let any = 0;
  let loaded = 0;
  let cell = 0;
  for (let cy = 0, y = 0; cy < model.gh; cy++) {
    for (; y < rowEnd[cy]; y++) {
      for (; loaded < H && loaded <= y + 1; loaded++) {
        const newCell = loaded === rowEnd[cell];
        if (newCell) cell++;
        const o = slot(loaded);
        for (let k = colourNeed.start[cell]; k < colourNeed.start[cell + 1]; k++) {
          const a = colourNeed.from[k];
          const b = colourNeed.to[k];
          if (newCell || loaded % divider.group === 0) divider.prepare(loaded, a, b);
          divider.row(loaded, a, b, px, o + a, Y, o + a);
          for (const plane of [px, Y]) {
            if (a === 0) plane[o - 1] = plane[o];
            if (b === W) plane[o + W] = plane[o + W - 1];
          }
          chroma.load(px, Y, o + (a === 0 ? -1 : a), o + (b === W ? W + 1 : b));
        }
      }
      for (let k = coloured.start[cy]; k < coloured.start[cy + 1]; k++) {
        const a = coloured.from[k];
        const b = coloured.to[k];
        chroma.strength(slot(y - 1), slot(y), slot(y + 1), a, b, opacity, strong, y * W);
        for (let i = y * W + a, e = y * W + b; i < e; i++) any |= strong[i];
      }
    }
  }
  if (!any) return null;
  // isolated coloured pixels (noise, residual fringes) are not ink: < 3 strong ones in 3 × 3
  const ink = new Uint8Array(W * H);
  const near = new Int32Array(W + 2);
  for (let cy = 0, y = 0; cy < model.gh; cy++) {
    for (; y < rowEnd[cy]; y++) {
      const o = y * W;
      const up = Math.max(0, y - 1) * W;
      const down = Math.min(H - 1, y + 1) * W;
      for (let k = coloured.start[cy]; k < coloured.start[cy + 1]; k++) {
        const a = coloured.from[k];
        const b = coloured.to[k];
        const count = (x: number): number => (strong[up + x] >> 7) + (strong[o + x] >> 7) + (strong[down + x] >> 7);
        for (let x = a; x < b; x++) near[x + 1] = count(x);
        near[a] = count(Math.max(0, a - 1));
        near[b + 1] = count(Math.min(W - 1, b));
        for (let x = a; x < b; x++) if (near[x] + near[x + 1] + near[x + 2] >= 3) ink[o + x] = strong[o + x];
      }
    }
  }
  // close pinholes of the stamp texture so the seal reads as one solid colour
  const closed = extreme3(extreme3(ink, W, H, colourNeed, rowEnd, false), W, H, coloured, rowEnd, true);
  return { alpha: closed, spans: coloured };
}

/** 3 × 3 maximum (or minimum when `erode`) in spans; 0 elsewhere. */
function extreme3(src: Uint8Array, w: number, h: number, spans: Spans, rowEnd: Int32Array, erode: boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  const lo = new Int32Array(w + 2 * PAD);
  const hi = new Int32Array(w + 2 * PAD);
  const col = erode ? lo : hi;
  for (let cy = 0, y = 0; cy < spans.start.length - 1; cy++) {
    for (; y < rowEnd[cy]; y++) {
      const o = y * w;
      for (let k = spans.start[cy]; k < spans.start[cy + 1]; k++) {
        const a = spans.from[k];
        const b = spans.to[k];
        range3(src, src, Math.max(0, y - 1) * w, o, Math.min(h - 1, y + 1) * w, Math.max(0, a - 1), Math.min(w, b + 1), lo, hi);
        if (a === 0) col[PAD - 1] = col[PAD];
        if (b === w) col[PAD + w] = col[PAD + w - 1];
        if (erode) for (let x = a, i = a + PAD; x < b; x++, i++) out[o + x] = imin(imin(col[i - 1], col[i]), col[i + 1]);
        else for (let x = a, i = a + PAD; x < b; x++, i++) out[o + x] = imax(imax(col[i - 1], col[i]), col[i + 1]);
      }
    }
  }
  return out;
}

/** Black on white: packed pixels of a mask. */
export function printMask(mask: Uint8Array, p: InkPage): Int32Array {
  const { active } = p;
  const { width: w, height: h } = p.page.img;
  const { rowEnd } = p.page.model.cells;
  const out = new Int32Array(w * h).fill(-1);
  for (let cy = 0, y = 0; cy < active.start.length - 1; cy++) {
    for (; y < rowEnd[cy]; y++) {
      for (let k = active.start[cy]; k < active.start[cy + 1]; k++) {
        for (let i = y * w + active.from[k], e = y * w + active.to[k]; i < e; i++) out[i] = 0xff000000 | ((mask[i] & 1) - 1);
      }
    }
  }
  return out;
}

/** Takes the colour of bars out: they are printed in black and white. */
export function withoutColour(colour: ColourInk, bars: Bars, W: number, H: number): void {
  const rows = new BarRows(bars, W, H, 255);
  const at = new Uint8Array(W);
  for (let y = 0; y < H; y++) if (rows.row(y, at)) for (let x = 0, i = y * W; x < W; x++, i++) if (at[x]) colour.alpha[i] = 0;
}

/** Power of the transmittance of coloured ink on black-and-white pages, by its luma. */
const density = (y: number, white: number): number => 1.3 + 0.2 * clamp(Math.round((1.6 * (y / white) - 0.1) / 0.2), 0, 7);

/** An even colour as `paintColourInk` paints it. */
export function vividInk(rgb: Rgb, white: number): Rgb {
  const power = density(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2], white);
  return rgb.map((v) => 255 * Math.pow(Math.min(1, v / white), power)) as Rgb;
}

/**
 * Paint coloured ink over a black-and-white page: vivid on white, black where dark print lies under
 * or next to it (darker than `darkLimit` in every channel). Vivid = transmittance raised to a power,
 * like a denser layer of the same ink (Beer–Lambert), stronger for light ink: a pale seal turns
 * solid red, a dark pen stays its blue.
 */
export function paintColourInk(out: Int32Array, mask: Uint8Array, p: InkPage, colour: ColourInk, white: number, darkLimit: number): void {
  const { img, model, gain } = p.page;
  const { width: W } = img;
  const { rowEnd } = model.cells;
  // power curves for γ = 1.3 … 2.7, and the one for each luma: γ ≈ 1.2 + 1.6 · (Y / white)
  const pow = new Uint8Array(256 * 8);
  for (let g = 0; g < 8; g++) for (let v = 0; v < 256; v++) pow[g * 256 + v] = 255 * Math.pow(Math.min(1, v / white), 1.3 + g * 0.2) + 0.5;
  const curve = Int32Array.from({ length: 256 }, (_, v) => 256 * Math.round((density(v, white) - 1.3) / 0.2));
  const { spans, alpha } = colour;
  const divider = paperDivider(img, gain);
  const px = new Int32Array(W);
  const Y = new Uint8Array(W);
  for (let cy = 0, y = 0; cy < model.gh; cy++) {
    for (let first = true; y < rowEnd[cy]; y++, first = false) {
      const o = y * W;
      for (let k = spans.start[cy]; k < spans.start[cy + 1]; k++) {
        const a = spans.from[k];
        const b = spans.to[k];
        if (first || y % divider.group === 0) divider.prepare(y, a, b);
        divider.row(y, a, b, px, a, Y, a);
        for (let x = a; x < b; x++) {
          const f = alpha[o + x];
          if (!f) continue;
          const v = px[x];
          const r = v & 255;
          const g = (v >>> 8) & 255;
          const bl = (v >>> 16) & 255;
          if (f >= 64 ? Math.max(r, g, bl) <= darkLimit : mask[o + x] !== 0) {
            out[o + x] = 0xff000000;
            continue;
          }
          const c = curve[Y[x]];
          const w = f * 257; // f / 255 in 16-bit fixed point
          const R = 255 + ((Math.imul(pow[c + r] - 255, w) + 32768) >> 16);
          const G = 255 + ((Math.imul(pow[c + g] - 255, w) + 32768) >> 16);
          const B = 255 + ((Math.imul(pow[c + bl] - 255, w) + 32768) >> 16);
          out[o + x] = 0xff000000 | (B << 16) | (G << 8) | R;
        }
      }
    }
  }
}

/**
 * Solid dark areas (photos, filled blocks, large black shapes) — anything thicker than text
 * strokes — as 0 / 255 on a grid of f × f pixels (≈ 800 px): a morphological opening. A cell has to
 * be dark all over: on average, small dense characters (服, 限, 遵) are as dark as a grey fill.
 */
export function solidGrid(p: InkPage, darkBelow: number, minThickFrac = 0.006): { grid: Uint8Array; sw: number; sh: number; f: number } {
  const { width: w, height: h } = p.page.img;
  const f = Math.max(1, Math.ceil(Math.max(w, h) / 800));
  const { data, sw, sh } = boxDown8(p.Y, w, h, f);
  const specks = Math.floor(f * f * 0.12);
  for (let gy = 0, i = 0; gy < sh; gy++) {
    for (let gx = 0; gx < sw; gx++, i++) {
      let light = data[i] < darkBelow ? 0 : specks + 1;
      for (let y = gy * f; y < Math.min(h, (gy + 1) * f) && light <= specks; y++) {
        for (let x = gx * f; x < Math.min(w, (gx + 1) * f); x++) if (p.Y[y * w + x] >= darkBelow) light++;
      }
      data[i] = light > specks ? 0 : 255;
    }
  }
  const r = Math.max(2, Math.round((minThickFrac * Math.max(sw, sh)) / 2));
  return { grid: opening(data, sw, sh, r), sw, sh, f };
}
