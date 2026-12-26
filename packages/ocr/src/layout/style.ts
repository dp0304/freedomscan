/**
 * Weight, serifs and colour of a line, measured on its own pixels.
 *
 * A stroke is measured by the sum of its darkness across its width: blur and low resolution spread
 * a stroke but keep that sum. Serif faces (Times, Songti) have thin horizontal and thick vertical
 * strokes, sans faces (Arial, Heiti) even ones.
 */
import type { Bounds, Rgb, RgbaImage, TextLine } from "../types.ts";
import { isTurned, weightedMedian } from "./frame.ts";
import { fitSpaces, type Item, sizeOf, snapSizes } from "./items.ts";
import type { OnWhite } from "./pixels.ts";
import { CJK_CHAR } from "./text.ts";

export interface Strokes {
  /** Darkness sums of a typical vertical and horizontal stroke, grey levels × page px. */
  stem: number;
  bar: number;
  ground: number;
  ink: number;
  color: Rgb;
  /** Light print on a dark ground. */
  inverse: boolean;
}

const MAX_COLUMNS = 320;

/** Collects the darkness of each stroke along a scan line; strokes that touch are divided at the lightest point between them. */
class Runs {
  readonly sums: number[] = [];
  private sum = 0;
  private peak = 0;
  private valley = Infinity;
  private atValley = 0;
  private readonly least: number;
  constructor(least: number) {
    this.least = least;
  }
  add(v: number): void {
    if (v <= 0) return this.end();
    if (this.peak && v > this.valley + 0.3 * this.peak && this.valley < 0.62 * this.peak) {
      if (this.atValley > this.least) this.sums.push(this.atValley);
      this.sum -= this.atValley;
      this.peak = v;
      this.valley = Infinity;
    }
    this.sum += v;
    if (v > this.peak) {
      this.peak = v;
      this.valley = Infinity;
    } else if (v < this.valley) {
      this.valley = v;
      this.atValley = this.sum - v / 2;
    }
  }
  end(): void {
    if (this.sum > this.least) this.sums.push(this.sum);
    this.sum = this.peak = 0;
    this.valley = Infinity;
  }
}

const quantile = (v: number[], q: number): number => v.sort((a, b) => a - b)[Math.floor(q * (v.length - 1))] ?? 0;

/**
 * Samples the line from the original picture, so that thin strokes are not lost in the small copy.
 * `stamps`: boxes of the page whose ink lies over the line.
 */
export function measureStrokes(img: RgbaImage, toImage: number, line: TextLine, stamps: readonly Bounds[] = [], onWhite?: OnWhite | null): Strokes | null {
  const [a, b, , d] = line.quad;
  const long = line.vertical ? d : b;
  const short = line.vertical ? b : d;
  const lenPx = Math.hypot(long.x - a.x, long.y - a.y) * toImage;
  const thickPx = Math.hypot(short.x - a.x, short.y - a.y) * toImage;
  const h = Math.min(80, Math.round(thickPx));
  if (h < 6 || lenPx < 6) return null;
  const s = h / thickPx;
  const w = Math.min(MAX_COLUMNS, Math.round(lenPx * s));
  // A long line is judged by its middle part.
  const skip = (lenPx * s - w) / 2;
  const ux = ((long.x - a.x) * toImage) / (lenPx * s);
  const uy = ((long.y - a.y) * toImage) / (lenPx * s);
  const vx = ((short.x - a.x) * toImage) / h;
  const vy = ((short.y - a.y) * toImage) / h;
  const gray = new Float32Array(w * h);
  const hist = new Uint32Array(256);
  const rim = new Uint32Array(256);
  const { data, width: iw, height: ih } = img;
  for (let y = 0; y < h; y++) {
    let px = a.x * toImage + (skip + 0.5) * ux + (y + 0.5) * vx - 0.5;
    let py = a.y * toImage + (skip + 0.5) * uy + (y + 0.5) * vy - 0.5;
    for (let x = 0; x < w; x++, px += ux, py += uy) {
      const x0 = px < 0 ? 0 : px >= iw - 1 ? iw - 2 : px | 0;
      const y0 = py < 0 ? 0 : py >= ih - 1 ? ih - 2 : py | 0;
      const fx = px < 0 ? 0 : px - x0 > 1 ? 1 : px - x0;
      const fy = py < 0 ? 0 : py - y0 > 1 ? 1 : py - y0;
      const p = (y0 * iw + x0) * 4;
      const q = p + iw * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w01 = fx * (1 - fy);
      const w10 = (1 - fx) * fy;
      const w11 = fx * fy;
      const v =
        0.299 * (data[p]! * w00 + data[p + 4]! * w01 + data[q]! * w10 + data[q + 4]! * w11) +
        0.587 * (data[p + 1]! * w00 + data[p + 5]! * w01 + data[q + 1]! * w10 + data[q + 5]! * w11) +
        0.114 * (data[p + 2]! * w00 + data[p + 6]! * w01 + data[q + 2]! * w10 + data[q + 6]! * w11);
      gray[y * w + x] = v;
      hist[v | 0]!++;
      if (y === 0 || y === h - 1) rim[v | 0]!++;
    }
  }
  const level = (counts: Uint32Array, n: number, share: number) => {
    let left = share * n;
    for (let v = 0; v < 256; v++) if ((left -= counts[v]!) <= 0) return v;
    return 255;
  };
  // Boxes are a little larger than the text, so their upper and lower edges show the ground; where a
  // box reaches over the edge of a coloured band, the most frequent shade inside is the ground.
  let ground = level(rim, 2 * w, 0.5);
  let same = 0;
  for (let v = Math.max(0, ground - 24); v < Math.min(256, ground + 25); v++) same += rim[v]!;
  if (same < 1.5 * w) {
    let best = -1;
    for (let v = 0; v < 256; v += 4) {
      let c = 0;
      for (let q = Math.max(0, v - 4); q < Math.min(256, v + 8); q++) c += hist[q]!;
      if (c > best) {
        best = c;
        ground = v + 2;
      }
    }
  }
  const lo = level(hist, w * h, 0.015);
  const hi = level(hist, w * h, 0.985);
  const inverse = hi - ground > ground - lo;
  const ink = inverse ? hi : lo;
  const span = Math.abs(ground - ink);
  if (span < 25) return null;

  const sign = inverse ? -1 : 1;
  const floor = 0.08 * span;
  // The characters of a vertical column stand upright: along the line runs down their vertical strokes.
  const upright = line.vertical && !isTurned(line);
  const across = new Runs((upright ? 0.35 : 0.6) * span);
  const down = new Runs((upright ? 0.6 : 0.35) * span);
  for (let i = 0; i < gray.length; i++) {
    const v = sign * (ground - gray[i]!);
    gray[i] = v < floor ? 0 : v;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0, o = y * w; x < w; x++, o++) across.add(gray[o]!);
    across.end();
  }
  for (let x = 0; x < w; x += 2) {
    for (let y = 0, o = x; y < h; y++, o += w) down.add(gray[o]!);
    down.end();
  }
  if (across.sums.length < 6 || down.sums.length < 6) return null;

  // Colour: the darkest (or lightest) part of the strokes. Under a stamp its ink mixes in, so what
  // sticks out decides, even if it is little: the text of the stamp itself never leaves its box.
  const all = [0, 0, 0, 0]; // sums of red, green and blue, number of pixels
  const free = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (gray[y * w + x]! < 0.8 * span) continue;
    const px = a.x * toImage + (skip + x + 0.5) * ux + (y + 0.5) * vx;
    const py = a.y * toImage + (skip + x + 0.5) * uy + (y + 0.5) * vy;
    const o = (Math.max(0, Math.min(ih - 1, py | 0)) * iw + Math.max(0, Math.min(iw - 1, px | 0))) * 4;
    for (let c = 0; c < 3; c++) all[c]! += data[o + c]!;
    all[3]!++;
    if (!stamps.length || stamps.some((b) => px > b[0] * toImage && px < b[2] * toImage && py > b[1] * toImage && py < b[3] * toImage)) continue;
    for (let c = 0; c < 3; c++) free[c]! += data[o + c]!;
    free[3]!++;
  }
  const [red, green, blue, n] = (free[3]! >= 15 ? free : all) as [number, number, number, number];
  const px = 1 / (toImage * s);
  const [stems, bars] = upright ? [down.sums, across.sums] : [across.sums, down.sums];
  // Strokes of small Han characters run into each other, which only the thinner ones escape.
  const seen = [red, green, blue].map((v) => Math.round(v / Math.max(1, n))) as Rgb;
  const color = onWhite ? onWhite((toImage * (a.x + line.quad[2].x)) / 2, (toImage * (a.y + line.quad[2].y)) / 2, seen) : seen;
  return { stem: quantile(stems, CJK_CHAR.test(line.text) ? 0.28 : 0.4) * px, bar: quantile(bars, 0.15) * px, ground, ink, color, inverse };
}

const chroma = (c: Rgb): number => Math.max(...c) - Math.min(...c);

/** Black and grey print is black; only real colours are kept. */
const inkColor = (c: Rgb, inverse: boolean): Rgb | undefined => {
  if (inverse) return chroma(c) < 40 && Math.min(...c) > 150 ? [255, 255, 255] : c;
  return chroma(c) < 38 ? undefined : c;
};

export interface Weighed {
  item: Item;
  strokes: Strokes;
  /** Share of Han and kana among the characters. */
  cjk: number;
  /** Vertical stroke, em. */
  weight: number;
  /** Horizontal ÷ vertical stroke. */
  contrast: number;
}

/** Strokes of all lines, compared with one ink level: thin and small print never reaches full black. */
export function weigh(items: readonly Item[], img: RgbaImage, toImage: number, stamps?: readonly Bounds[], onWhite?: OnWhite | null): Weighed[] {
  const found = items.flatMap((item) => {
    const strokes = item.line.style ? null : measureStrokes(img, toImage, item.line, item.covered ? stamps : [], onWhite);
    return strokes ? [{ item, strokes }] : [];
  });
  const plain = found.filter((f) => !f.strokes.inverse && chroma(f.strokes.color) < 38);
  const ink = quantile(plain.flatMap((f) => new Array<number>(Math.min(20, f.item.text.length)).fill(f.strokes.ink)), 0.05);
  return found.map(({ item, strokes: m }) => {
    const span = plain.length && !m.inverse && chroma(m.color) < 38 ? Math.max(m.ground - ink, m.ground - m.ink) : Math.abs(m.ground - m.ink);
    const letters = Array.from(item.text.replace(/\s/g, ""));
    return { item, strokes: m, cjk: letters.filter((c) => CJK_CHAR.test(c)).length / letters.length, weight: m.stem / span / item.size, contrast: m.bar / Math.max(1e-6, m.stem) };
  });
}

/** Vertical stroke of common regular faces, em. */
const REGULAR = { cjk: { serif: 0.074, sans: 0.082 }, latin: { serif: 0.09, sans: 0.097 } };
const SERIF_BELOW = 0.61;

const byLength = (list: readonly Weighed[], value: (f: Weighed) => number): number =>
  weightedMedian(list.map((f) => ({ v: value(f), w: Math.min(40, f.item.text.length) })));

/** Style and type size for lines that came without them. `stamps`: their boxes on the page. */
export function measureStyles(items: readonly Item[], img: RgbaImage, toImage: number, stamps?: readonly Bounds[], onWhite?: OnWhite | null): void {
  const found = weigh(items, img, toImage, stamps, onWhite);
  for (const cjk of [true, false]) {
    const group = found.filter((f) => f.cjk > 0.3 === cjk);
    if (!group.length) continue;
    // A page has one main face; a line has another one only when it clearly looks different.
    const main = byLength(group, (f) => f.contrast) < SERIF_BELOW;
    const usual = byLength(group, (f) => f.item.size);
    const faces = group.map((f) => {
      // Headings of one size are set in one face, and together they have more letters to show it.
      const alike = Math.abs(f.item.size / usual - 1) < 0.1 ? [f] : group.filter((g) => Math.abs(g.item.size / f.item.size - 1) < 0.06);
      const letters = alike.reduce((n, g) => n + g.item.text.replace(/\s/g, "").length, 0);
      // A few small letters do not show their face.
      const doubt = f.item.size < 1.3 * usual && letters < 12 ? 0.24 : 0.12;
      return byLength(alike, (g) => g.contrast) < SERIF_BELOW + (main ? doubt : -doubt) ? "serif" : "sans";
    });
    group.forEach((f, i) => {
      const family = faces[i]!;
      const size = sizeOf(f.item, { family, bold: false });
      f.weight *= f.item.size / size;
      f.item.size = size;
      f.item.style = { size, bold: false, family };
    });
    const regular = (f: Weighed) => f.cjk * REGULAR.cjk[f.item.style.family as "serif"] + (1 - f.cjk) * REGULAR.latin[f.item.style.family as "serif"];
    // Blur and low resolution thicken small print more than large print.
    const body = byLength(group, (f) => f.item.size);
    const swell = Math.max(0, byLength(group.filter((f) => Math.abs(f.item.size / body - 1) < 0.12), (f) => f.weight / regular(f)) - 1);
    for (const f of group) {
      const { item, strokes } = f;
      const r = body / item.size;
      const expected = regular(f) * (1 + swell * (r < 1 ? r * r : r));
      const { family } = item.style;
      const bold = f.weight > expected * (f.cjk > 0.5 ? (family === "serif" ? 1.14 : 1.18) : 1.24);
      const color = inkColor(strokes.color, strokes.inverse);
      if (bold) item.size = sizeOf(item, { family, bold });
      item.style = { size: item.size, bold, family, ...(color ? { color } : {}) };
    }
  }
  snapSizes(items);
  fitSpaces(items);
}
