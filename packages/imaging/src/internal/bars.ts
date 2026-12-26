/**
 * Coloured bars and boxes in black and white. A threshold knows ink and paper; a bar in between with
 * white letters on it is neither, and its letters drown in it or run together. Here such a bar is solid
 * ink and its letters are what is lighter than its own ground, however light that is itself; and a tint
 * that carries black letters is paper, with a line around it where the shade alone told the box from
 * the page (the bars of a chart, the slices of a pie).
 */
import { type Fills, PLAIN, REVERSED, TINT } from "./fills.ts";
import { maxRect } from "./morph.ts";
import { lumaOf } from "./util.ts";

/** Blur of the edge of a bar in pixels of the planes, with the pale line that some have around them: it would be ink by itself. */
const EDGE = 3;
/** Luma that the ground of a bar gets, and least luma of a letter on it: noise stays below. */
export const BAR_INK = 20;
const LETTER = 60;

export interface Bars {
  /** The planes of `Fills`. */
  w: number;
  h: number;
  /** Luma of the ground of a bar, a little beyond its edge, too; 0 where there is none. */
  level: Uint8Array;
}

/** The bars of a page whose colour (packed) is `wanted`; null when there are none. */
export function barsOf({ w, h, kind, ground, bars, tint }: Fills, wanted: (colour: number) => boolean = () => true): Bars | null {
  const take = Array.from(bars, wanted);
  if (!take.includes(true)) return null;
  const level = new Uint8Array(w * h);
  for (let i = 0; i < level.length; i++) if ((kind[i] === REVERSED || kind[i] === PLAIN) && take[tint[i]]) level[i] = Math.max(1, lumaOf(ground[i]));
  const wide = maxRect(level, w, h, EDGE, EDGE);
  for (let i = 0; i < level.length; i++) if (!kind[i]) level[i] = wide[i];
  return { w, h, level };
}

/** Makes the ground of bars black and their letters white, row by row. */
export class BarRows {
  private readonly bars: Bars;
  private readonly H: number;
  private readonly paper: number;
  /** Column of the planes for each column of the page. */
  private readonly xs: Int32Array;
  private readonly used: Uint8Array;
  private readonly tables: (Uint8Array | undefined)[] = [];

  constructor(bars: Bars, W: number, H: number, paper: number) {
    const { w, h, level } = bars;
    this.bars = bars;
    this.H = H;
    this.paper = paper;
    this.xs = Int32Array.from({ length: W }, (_, x) => Math.min(w - 1, Math.floor(((x + 0.5) * w) / W)));
    this.used = Uint8Array.from({ length: h }, (_, y) => (level.subarray(y * w, (y + 1) * w).some((v) => v > 0) ? 1 : 0));
  }

  /** Where row y of the page has its bars in `level`: −1 when there are none. */
  private at(y: number): number {
    const row = Math.min(this.bars.h - 1, Math.floor(((y + 0.5) * this.bars.h) / this.H));
    return this.used[row] ? row * this.bars.w : -1;
  }

  /** Per column of row y whether it belongs to a bar, to `out`; false when there is none in this row. */
  row(y: number, out: Uint8Array): boolean {
    const o = this.at(y);
    if (o < 0) return false;
    const { xs, bars } = this;
    for (let x = 0; x < out.length; x++) out[x] = bars.level[o + xs[x]];
    return true;
  }

  /** The luma of columns a … b − 1 of row y, in place at `Y[o + x]`. */
  stretch(y: number, a: number, b: number, Y: Uint8Array, o: number): void {
    const at = this.at(y);
    if (at < 0) return;
    const { xs, tables, paper } = this;
    const { level } = this.bars;
    for (let x = a; x < b; x++) {
      const g = level[at + xs[x]];
      if (!g) continue;
      const table = (tables[g] ??= Uint8Array.from({ length: 256 }, (_, v) => (v <= g ? (v * BAR_INK) / g : Math.min(paper, BAR_INK + ((v - g) * (paper - BAR_INK)) / Math.max(1, paper - g)))));
      Y[o + x] = table[Y[o + x]];
    }
  }
}

/** The tints or the bars of a page by their colour (1 …; 0 = elsewhere, and where it is not `wanted`), for `outline`; null when there are none. */
export function areasOf(fills: Fills, what: "tints" | "bars", wanted: (colour: number) => boolean = () => true): Uint8Array | null {
  const { w, h, kind, tint } = fills;
  const take = Array.from(fills[what], wanted);
  if (!take.includes(true)) return null;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) if ((what === "tints" ? kind[i] === TINT : kind[i] === REVERSED || kind[i] === PLAIN) && take[tint[i]]) out[i] = tint[i] + 1;
  return out;
}

/** Whether a pixel of a bar (stretched) is ink: up to halfway to the lightest one around it, the core of a letter. */
export const isBarInk = (y: number, lightest: number): boolean => y < Math.max(LETTER, (BAR_INK + lightest) >> 1);

/**
 * The areas of `areasOf` pixel by pixel: near an edge `inside` tells whether a pixel is as dark as area k, so that it runs where the photo has it.
 */
export function pixelsOf(areas: Uint8Array, { w, h }: { w: number; h: number }, W: number, H: number, inside: (i: number, x: number, y: number, k: number) => boolean): Uint8Array {
  const most = maxRect(areas, w, h, 2, 2);
  const least = maxRect(areas, w, h, 2, 2, true);
  const at = Int32Array.from({ length: w + 1 }, (_, x) => Math.ceil((x * W) / w - 0.5));
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor(((y + 0.5) * h) / H)) * w;
    for (let x = 0; x < w; x++) {
      const j = row + x;
      if (!most[j]) continue;
      const from = y * W + at[x];
      if (least[j]) out.fill(areas[j], from, y * W + at[x + 1]);
      else {
        const k = areas[j] || most[j];
        for (let X = at[x], i = from; X < at[x + 1]; X++, i++) if (inside(i, X, y, k)) out[i] = k;
      }
    }
  }
  return out;
}

/** Draws a line along the inner edges of areas (`pixelsOf`); `between`: only where two of them meet. */
export function outline(out: Int32Array, W: number, H: number, area: Uint8Array, colour: number, between = false): void {
  const thick = Math.max(2, Math.round(Math.max(W, H) / 1200));
  const near = maxRect(area, W, H, thick, thick, !between);
  for (let i = 0; i < area.length; i++) if (area[i] && (between ? near[i] > area[i] : near[i] < area[i])) out[i] = colour;
}

/**
 * Bars to save ink: pale ground, black letters. `out` = the page in black and white (`mask` = its ink, `Y` = its luma with
 * the bars stretched), `area` = the pixels of the bars, `pale` = the gray that a luma becomes.
 */
export function paleBars(out: Int32Array, mask: Uint8Array, Y: Uint8Array, W: number, H: number, area: Uint8Array, { level }: Bars, fills: Fills, pale: Uint8Array): void {
  const { w, h } = fills;
  const luma = Array.from(fills.bars, lumaOf);
  const xs = Int32Array.from({ length: W }, (_, x) => Math.min(w - 1, Math.floor(((x + 0.5) * w) / W)));
  for (let y = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor(((y + 0.5) * h) / H)) * w;
    for (let x = 0, i = y * W; x < W; x++, i++) {
      const k = area[i];
      if (!k && !level[row + xs[x]]) continue;
      // (dark letters are darker than the ground)
      const dark = Y[i] < BAR_INK * 0.6;
      const g = k ? luma[k - 1] : 255;
      if (k ? !mask[i] || (dark && g >= 75) : dark) out[i] = 0xff000000 | 0;
      else out[i] = 0xff000000 | Math.imul(k ? pale[Math.round(g)] : 255, 0x010101);
    }
  }
}
