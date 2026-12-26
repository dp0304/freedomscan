/**
 * A page in another language: the printed words come off the paper, and the new ones take their place
 * in the same size, weight and colour. What needs more room first runs on into the blank next to it,
 * then becomes smaller, together with the text around it. `@freedomscan/ocr/pieces` says what goes where.
 */
import { blendText, clearText, type Quad, type RgbaImage, type TextStyle } from "@freedomscan/imaging";
import { makeCanvas } from "../paint/canvas.ts";
import { drawText, layoutText, type TextLang, type TextLayout } from "../paint/text.ts";
import type { Ctx } from "../types.ts";
import { across, along, at, isWide, type Frame } from "./frame.ts";
import { finish, keepOthers, styleOf } from "./ink.ts";

/** Fractions of the picture. */
export type Corner = [x: number, y: number];

/** One piece of text on the paper: a paragraph, a cell, a label. */
export interface WordJob {
  id: string;
  /** What comes off the paper, line by line. */
  lines: readonly { quad: readonly Corner[]; text: string }[];
  /** What takes its place. */
  text: string;
  align: "left" | "center" | "right";
  /** How much further in the first line starts, in letter sizes. */
  indent: number;
  /** The middle of its height is the middle of the field (cells). */
  middle: boolean;
  /** Lines run from top to bottom: the corners start at their first letter. */
  vertical: boolean;
  /** Titles are bold more often than not. */
  title: boolean;
  /** Printed in a typeface with serifs (明體, Times), as whoever read the page says. It is measured here where nobody does. */
  serif?: boolean;
  /** Where the new words may go. */
  field: readonly Corner[];
  /** Nothing is taken off outside of this. */
  clip?: readonly Corner[];
  /** A stamp lies over it: what has another colour than the letters stays. */
  still?: boolean;
  /** What stands in one table has few sizes, in one column only one. */
  table?: string;
  column?: string;
}

/** Where a piece and its lines stand now. */
export interface WordPlace {
  id: string;
  quad: Corner[];
  lines: { text: string; quad: Corner[] }[];
}

export interface WordsSet {
  places: WordPlace[];
  /** Pieces that couldn't be set: their old words are still there. */
  failed: string[];
}

export interface SetWordsOptions {
  /** 0..1 */
  onProgress?: (done: number) => void;
  /** Called every few pieces: lets others go first, and throws when nobody waits any more. */
  pause?: () => Promise<void>;
}

/** A canvas of the processor: its pixels are read back over and over. */
function layerOf(width: number, height: number): Ctx {
  const g = makeCanvas(width, height).getContext("2d", { willReadFrequently: true }) as Ctx | null;
  if (!g) throw new Error("2D canvas is not available");
  return g;
}

type Point = { x: number; y: number };
const highOf = (q: readonly Point[]): number => Math.hypot(q[3]!.x - q[0]!.x + q[2]!.x - q[1]!.x, q[3]!.y - q[0]!.y + q[2]!.y - q[1]!.y) / 2;
const lettersOf = (s: string): number => Array.from(s.replace(/[\s\p{P}]/gu, "")).length;
const isWideText = (s: string): boolean => Array.from(s).filter(isWide).length > 0.3 * lettersOf(s);
/** Each value counts as often as it has letters. `part`: how many of the letters lie below it. */
function median(list: readonly { v: number; n: number }[], part = 0.5): number {
  const s = [...list].sort((a, b) => a.v - b.v);
  let left = s.reduce((n, x) => n + x.n, 0) * part;
  for (const x of s) if ((left -= x.n) <= 0) return x.v;
  return 0;
}
const alike = (a: number, b: number, by: number): boolean => Math.abs(Math.log(a / b)) < by;

/** One printed line in the frame of its piece: first and last ink, baseline. */
interface Row {
  u0: number;
  u1: number;
  v: number;
}
interface Seen {
  job: WordJob;
  /** Where the part of the page that is worked on begins, and its size. */
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** What comes off the paper. */
  areas: { u0: number; u1: number; v0: number; v1: number }[];
  style: TextStyle;
  /** u runs along the lines, v across them; 0 is the baseline of the line that was looked at. */
  f: Frame;
  rows: Row[];
  /** Middle of the line that was looked at. */
  centre: number;
  /** Letter size, in pixels. */
  em: number;
  letters: number;
  /** Height of its highest line, as the reader gave it. */
  tall: number;
  wide: boolean;
  /** How far the new words may go. */
  free: { u0: number; u1: number; v0: number; v1: number };
  bold: boolean;
  serif: boolean;
}

/** The first place along a way where something is printed. */
function until(px: RgbaImage, f: Frame, style: TextStyle, from: number, to: number, side0: number, side1: number, turned: boolean): number {
  const step = to >= from ? 1 : -1;
  // Specks of dust are no words.
  const few = Math.max(1, 0.07 * (side1 - side0));
  const limit = 0.3 * Math.max(...[0, 1, 2].map((k) => Math.abs(style.paper[k]! - style.color[k]!)));
  for (let a = from; (to - a) * step >= 0; a += step) {
    let dark = 0;
    for (let b = side0; b <= side1; b++) {
      const p = turned ? at(f, b, a) : at(f, a, b);
      const x = Math.round(p.x), y = Math.round(p.y);
      if (x < 0 || y < 0 || x >= px.width || y >= px.height) return a - step;
      const q = 4 * (y * px.width + x);
      if (Math.max(...[0, 1, 2].map((k) => Math.abs(style.paper[k]! - px.data[q + k]!))) > limit && ++dark > few) return a - step;
    }
  }
  return to;
}

/**
 * The lines around a cell reach into it when the table is a little crooked, and a date may sit right on the
 * border of the table below. They are no letters and stay where they are: how far in from each edge of a
 * printed line (left, right, top, bottom) the words begin; 0 where there is none.
 */
function walls(px: RgbaImage, q: readonly Point[]): [number, number, number, number] {
  const wide = Math.hypot(q[1]!.x - q[0]!.x, q[1]!.y - q[0]!.y), high = highOf(q);
  if (wide < 4 || high < 4) return [0, 0, 0, 0];
  const a = { x: (q[1]!.x - q[0]!.x) / wide, y: (q[1]!.y - q[0]!.y) / wide };
  const d = { x: (q[3]!.x - q[0]!.x) / high, y: (q[3]!.y - q[0]!.y) / high };
  const light = (u: number, v: number): number => {
    const x = Math.round(q[0]!.x + a.x * u + d.x * v), y = Math.round(q[0]!.y + a.y * u + d.y * v);
    if (x < 0 || y < 0 || x >= px.width || y >= px.height) return -1;
    const i = 4 * (y * px.width + x);
    return 0.3 * px.data[i]! + 0.59 * px.data[i + 1]! + 0.11 * px.data[i + 2]!;
  };
  const seen: number[] = [];
  for (let v = 0; v <= high; v += high / 12) for (let u = 0; u <= wide; u += wide / 40) seen.push(light(u, v));
  const paper = seen.filter((l) => l >= 0).sort((m, n) => n - m)[Math.floor(seen.length / 6)] ?? 255;
  const solid = (from: number, to: number, of: (n: number) => number): boolean => {
    let dark = 0, all = 0;
    for (let n = from; n <= to; n++) {
      const l = of(n);
      if (l < 0) continue;
      all++;
      if (l < paper - 30) dark++;
    }
    return all > 0.6 * (to - from) && dark >= 0.92 * all;
  };
  /** The last place that is a line, seen from the edge. A stroke of a letter isn't longer than the letter. */
  const end = (reach: number, is: (n: number) => boolean): number => {
    let last = 0;
    for (let n = -Math.round(0.15 * high); n <= reach; n++) if (is(n)) last = n + 2.5;
    return last;
  };
  const tall = (u: number): boolean => solid(-0.3 * high, 1.3 * high, (v) => light(u, v));
  const long = (v: number): boolean => solid(-0.3 * high, wide + 0.3 * high, (u) => light(u, v));
  return [end(0.6 * high, tall), end(0.6 * high, (n) => tall(wide - n)), end(0.25 * high, long), end(0.25 * high, (n) => long(high - n))];
}

/** What the printed words of a piece look like and where their lines run. */
function look(job: WordJob, g: Ctx, W: number, H: number): Seen | null {
  const spot = ([x, y]: Corner): Point => ({ x: x * W, y: y * H });
  const all = [...job.lines.flatMap((l) => l.quad), ...job.field].map(spot);
  const tall = Math.max(8, ...job.lines.map((l) => highOf(l.quad.map(spot))));
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - tall)), x1 = Math.min(W, Math.ceil(Math.max(...xs) + tall));
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - tall)), y1 = Math.min(H, Math.ceil(Math.max(...ys) + tall));
  if (x1 - x0 < 8 || y1 - y0 < 8) return null;
  const data = g.getImageData(x0, y0, x1 - x0, y1 - y0);
  const px: RgbaImage = { width: data.width, height: data.height, data: data.data };
  const here = (c: readonly Corner[]): Point[] => c.map(spot).map((p) => ({ x: p.x - x0, y: p.y - y0 }));
  const cell = job.clip ? here(job.clip) : null;
  /** Some air around the letters comes off with them, except where a border was in the way. */
  const air: [number, number, number, number][] = [];
  const quads = job.lines.map((l) => {
    const q = here(l.quad);
    if (job.vertical) return air.push([1, 1, 1, 1]), q as unknown as Quad;
    const [a, b, c, d] = walls(px, q);
    air.push([a ? 0 : 1, b ? 0 : 1, c ? 0 : 1, d ? 0 : 1]);
    const wide = Math.max(1, Math.hypot(q[1]!.x - q[0]!.x, q[1]!.y - q[0]!.y)), high = Math.max(1, highOf(q));
    const spotIn = (u: number, v: number): Point => ({
      x: q[0]!.x + (u / wide) * (q[1]!.x - q[0]!.x) + (v / high) * (q[3]!.x - q[0]!.x),
      y: q[0]!.y + (u / wide) * (q[1]!.y - q[0]!.y) + (v / high) * (q[3]!.y - q[0]!.y),
    });
    return [spotIn(a, c), spotIn(wide - b, c), spotIn(wide - b, high - d), spotIn(a, high - d)] as unknown as Quad;
  });
  // The line with the most letters says the most.
  const order = job.lines.map((l, i) => ({ i, n: lettersOf(l.text) })).sort((a, b) => b.n - a.n);
  let style: TextStyle | null = null;
  let told = 0;
  for (const { i } of order.slice(0, 3)) {
    told = i;
    try {
      style = styleOf(px, quads[i]!, job.lines[i]!.text);
    } catch {
      style = null;
    }
    if (style && style.size > 4) break;
  }
  if (!style || !(style.size > 4)) return null;
  const said = job.lines.map((l) => l.text).join("");
  const wide = isWideText(said);
  const angle = (style.angle * Math.PI) / 180;
  const f: Frame = { x: style.baseline.x, y: style.baseline.y, cos: Math.cos(angle), sin: Math.sin(angle) };
  const high = highOf(quads[told]!);
  const em = Math.min((wide ? 1.02 : 1.14) * high, Math.max(0.5 * high, style.size));
  const ext = (q: readonly Point[]) => {
    const u = q.map((p) => along(f, p.x, p.y)), v = q.map((p) => across(f, p.x, p.y));
    return { u0: Math.min(...u), u1: Math.max(...u), v0: Math.min(...v), v1: Math.max(...v) };
  };
  // Boxes of lines have some air around the letters: as much for every line as for the one that was measured.
  const own = ext(quads[told]!);
  // Ink that begins well outside of the box is something else: a logo in front of the name.
  let [left, right] = [own.u0, style.width - own.u1].map((d) => (d < 0.2 * em && d > -1.2 * em ? d : 0)) as [number, number];
  right = -right;
  // What was measured outside of a cell is its border: the letters end where the first ink is, coming from there.
  if (cell) {
    const [top, bottom] = [own.v0 + 0.2 * high, own.v1 - 0.2 * high];
    const air = (from: number, to: number): number => Math.abs(until(px, f, style, from, to, top, bottom, false) - from);
    left = own.u0 > 0 ? -air(own.u0 + 1, own.u0 + 0.6 * em) : Math.min(0, left);
    right = style.width > own.u1 ? air(own.u1 - 1, own.u1 - 0.6 * em) : Math.max(0, right);
  }
  const down = -(own.v0 + own.v1) / 2;
  const rows: Row[] = [];
  for (const q of quads) {
    const e = ext(q);
    const row = { u0: e.u0 - left, u1: e.u1 - right, v: (e.v0 + e.v1) / 2 + down };
    const same = rows.find((r) => Math.abs(r.v - row.v) < 0.5 * em);
    if (same) (same.u0 = Math.min(same.u0, row.u0)), (same.u1 = Math.max(same.u1, row.u1));
    else rows.push(row);
  }
  rows.sort((a, b) => a.v - b.v);
  const clip = cell ? ext(cell) : { u0: -Infinity, u1: Infinity, v0: -Infinity, v1: Infinity };
  const areas = quads.map((q, i) => {
    const e = ext(q);
    const [l, r, t, b] = air[i]!;
    return { u0: Math.max(clip.u0, e.u0 - 0.1 * em * l), u1: Math.min(clip.u1, e.u1 + 0.1 * em * r), v0: Math.max(clip.v0, e.v0 - 0.06 * em * t), v1: Math.min(clip.v1, e.v1 + 0.06 * em * b) };
  });

  // Into the blank beside the words, never over something that wasn't read: a logo, a line to write on, a picture.
  const free = ext(here(job.field));
  const [r0, r1] = [Math.min(...rows.map((r) => r.u0)), Math.max(...rows.map((r) => r.u1))];
  const [v0, v1] = [rows[0]!.v - 0.8 * em, rows[rows.length - 1]!.v + 0.16 * em];
  const [e0, e1, low] = [Math.min(...areas.map((a) => a.u0)), Math.max(...areas.map((a) => a.u1)), Math.max(...areas.map((a) => a.v1))];
  const gap = 0.35 * em;
  free.u1 = free.u1 > e1 + gap ? Math.max(r1, until(px, f, style, e1 + 1, free.u1, v0, v1, false) - gap) : Math.max(r1, free.u1);
  free.u0 = free.u0 < e0 - gap ? Math.min(r0, until(px, f, style, e0 - 1, free.u0, v0, v1, false) + gap) : Math.min(r0, free.u0);
  free.v1 = free.v1 > low + 2 ? Math.max(v1, until(px, f, style, low + 1, free.v1, r0, r1, true) - 0.1 * em) : Math.max(v1, free.v1);
  free.v0 = Math.min(v0, free.v0);
  return { job, x0, y0, w: px.width, h: px.height, areas, style, f, rows, centre: (own.v0 + own.v1) / 2, em, letters: lettersOf(said), tall, wide, free, bold: style.weight >= 650, serif: job.serif ?? style.family === "serif" };
}

const printed = (s: Seen): string => s.job.lines.map((l) => l.text).join("");

function resize(s: Seen, em: number): void {
  s.em = em;
  if (s.rows.length === 1) s.rows[0]!.v = s.centre + (s.wide ? 0.37 : 0.33) * em;
}

/** What stands below each other in a table and is no title of its column. */
const columnsOf = (list: readonly Seen[]): Seen[][] => list.map((s) => (s.job.column === undefined ? [] : list.filter((o) => o.job.column === s.job.column && alike(o.em, s.em, 0.13))));

/**
 * A few letters are easily measured wrong. The page knows better: which stroke is an ordinary one, which
 * sizes there are in a table, and that text of one size is of one weight, typeface and colour.
 */
function agree(list: readonly Seen[], columns: readonly (readonly Seen[])[]): void {
  const inside = columns.map((c) => median(c.map((o) => ({ v: o.em, n: o.letters }))));
  list.forEach((s, i) => columns[i]!.length > 1 && resize(s, inside[i]!));
  for (const s of list) {
    if (!s.job.table || s.letters > 5) continue;
    // Three that agree are right, however short they are.
    if (list.filter((o) => o !== s && o.job.table === s.job.table && alike(o.em, s.em, 0.05)).length > 1) continue;
    const others = list.filter((o) => o.job.table === s.job.table && o.letters > 3 && o !== s);
    if (others.length === 0 || others.some((o) => alike(o.em, s.em, 0.12))) continue;
    const next = others.reduce((a, b) => (Math.abs(Math.log(b.em / s.em)) < Math.abs(Math.log(a.em / s.em)) ? b : a));
    if (!alike(next.em, s.em, 0.6)) continue;
    // The amount to pay is printed large: its line is as much higher as its letters are.
    if (s.letters > 3 && s.em > 1.25 * next.em && s.tall > 1.25 * next.tall) continue;
    resize(s, next.em);
  }
  // Next to a longer text on the same line: one size, one baseline, and one weight unless it is plainly another.
  const beside = new Map<Seen, Seen>();
  for (const s of list) {
    if (s.job.table || s.job.vertical || s.letters > 5 || s.rows.length > 1) continue;
    const here = at(s.f, s.rows[0]!.u0, s.centre);
    const spot = (o: Seen): Point => ({ x: here.x + s.x0 - o.x0, y: here.y + s.y0 - o.y0 });
    const next = list
      .filter((o) => o !== s && !o.job.table && !o.job.vertical && o.rows.length === 1 && o.letters > 5 && alike(o.em, s.em, 0.45) && Math.abs(across(o.f, spot(o).x, spot(o).y) - o.centre) < 0.4 * o.em)
      .reduce<Seen | null>((a, b) => (a && a.letters >= b.letters ? a : b), null);
    if (!next) continue;
    beside.set(s, next);
    const base = at(next.f, along(next.f, spot(next).x, spot(next).y), next.rows[0]!.v);
    // Who got the size wrong got the strokes wrong as well.
    if (!alike(s.em, next.em, 0.13)) s.style = { ...s.style, stroke: (next.style.stroke / next.style.size) * s.style.size };
    s.em = next.em;
    s.rows[0]!.v = across(s.f, base.x + next.x0 - s.x0, base.y + next.y0 - s.y0);
  }
  const share = (s: Seen): number => s.style.stroke / s.style.size;
  const most = (some: readonly Seen[], of: (s: Seen) => number): number => median(some.map((s) => ({ v: of(s), n: s.letters })));
  const groups = list.map((s) => {
    const kind = list.filter((o) => o.job.table === s.job.table && o.job.title === s.job.title && alike(o.em, s.em, 0.12));
    // Labels are hardly smaller than values: the closest ones count, when there are enough of them.
    const near = kind.filter((o) => alike(o.em, s.em, 0.06));
    return near.reduce((n, o) => n + o.letters, 0) > 12 + s.letters ? near : kind;
  });
  const sizes = groups.map((g) => most(g, (o) => o.em));
  const known = list.reduce((n, s) => n + s.letters, 0) >= 60;
  const usual = most(list, share);
  const body = most(list, (s) => s.em);
  const heavy = list.map((s, i) => share(s) / most(groups[i]!, share));
  /** The other cells at the same height, and how many of them are heavier than most. */
  const cellsBeside = (s: Seen): [number, number] => {
    const here = at(s.f, s.rows[0]!.u0, s.centre);
    const row = list.flatMap((o, k) => (o !== s && o.job.table === s.job.table && Math.abs(across(o.f, here.x + s.x0 - o.x0, here.y + s.y0 - o.y0) - o.centre) < 0.5 * o.em ? [heavy[k]!] : []));
    return [row.length, row.filter((v) => v > 1.25).length];
  };
  const bold = list.map((s, i) => {
    const own = heavy[i]!;
    const group = most(groups[i]!, share);
    if (s.job.table && !s.job.title && s.letters <= 3 && own > 1.15) {
      // 書桌 has more strokes than 冷氣: two characters are bold in a row or a column of bold ones, not alone among the others.
      const [cells, thick] = cellsBeside(s);
      return group > 1.25 * usual || (thick > 0 && thick >= 0.5 * cells);
    }
    if (!known) return s.bold;
    // The titles of the columns are of one weight.
    if (s.job.table && s.job.title) return group > 1.15 * usual;
    // "ATM提款": the capitals are heavier than the signs beside them, and no more than that.
    if (s.job.table && s.letters <= 8 && /[A-Za-z]/.test(printed(s)) && isWideText(printed(s))) return own > 1.7;
    return own > 1.3 || (own > 0.77 && group > 1.25 * usual) || (s.job.title && s.em > 1.3 * body && share(s) > 0.85 * usual);
  });
  for (const [s, o] of beside) if (alike(share(s), share(o), 0.28)) bold[list.indexOf(s)] = bold[list.indexOf(o)]!;
  const grey = (c: readonly number[]): [number, number] => [c[0]! - c[1]!, c[1]! - c[2]!];
  const colours = list.map((s, i) => {
    const own = grey(s.style.color);
    const same = groups[i]!.filter((o) => {
      const c = grey(o.style.color);
      return Math.abs(c[0] - own[0]) < 24 && Math.abs(c[1] - own[1]) < 24 && Math.abs(o.style.color[1] - s.style.color[1]) < 90;
    });
    return [0, 1, 2].map((k) => Math.round(most(same, (o) => o.style.color[k]!))) as [number, number, number];
  });
  list.forEach((s, i) => {
    s.bold = bold[i]!;
    s.style = { ...s.style, color: colours[i]! };
    if (s.job.table) s.em = sizes[i]!;
  });
  /** How many of the letters have serifs. */
  const serifs = (some: readonly Seen[]): number => some.reduce((n, o) => n + (o.serif ? o.letters : 0), 0) / Math.max(1, some.reduce((n, o) => n + o.letters, 0));
  // Fine serifs are easily missed in a scan. On a page without any, a word or two that seem to have some have none.
  const few = serifs(list) > 1 / 3 ? 1 / 3 : 2 / 3;
  const serif = list.map((s, i) => {
    const like = (some: readonly Seen[]): Seen[] => some.filter((o) => o.bold === s.bold && alike(o.em, s.em, 0.12));
    const near = like(s.job.table ? groups[i]! : list.filter((o) => !o.job.table));
    const enough = (some: readonly Seen[]): boolean => some.reduce((n, o) => n + o.letters, 0) >= 30;
    // Two short cells that were taken for bold don't make a typeface: the whole page knows it. One longer
    // text of the kind does: "1. Safety" is printed like "2. Before the first use", whatever stands below them.
    const all = enough(near) ? near : enough(like(list)) || like(list).some((o) => o.letters > 12) ? like(list) : list;
    return serifs(all) > few;
  });
  list.forEach((s, i) => (s.serif = serif[i]!));
}

// Setting ---------------------------------------------------------------------------------------------

const CJK = /^(?:zh|ja|ko)\b/;
/** Languages that don't put blanks between words. */
const UNSPACED = /^(?:th|lo|km|my)\b/;

interface Setting {
  scale: number;
  /** What was laid out: the lines of `layout` say which part of it they show. */
  text: string;
  layout: TextLayout;
  /** Letters may be a little narrower than usual. */
  wide: number;
  /** The upper left corner of the layout, in `f`. */
  u: number;
  v: number;
  f: Frame;
}

/** Thai has no blanks between its words: they are marked for the layout, which would break anywhere else. */
function broken(text: string, language: string): string {
  if (!UNSPACED.test(language) || !("Segmenter" in Intl)) return text;
  return [...new Intl.Segmenter(language, { granularity: "word" }).segment(text)].map((s) => s.segment).join("\u200b");
}

/** The largest size, up to `limit`, at which the text has room. `slide`: it may begin further to the left. */
function fit(s: Seen, language: string, limit: number, slide = false): Setting {
  const { job, f, rows, em, free } = s;
  const cjk = CJK.test(language);
  const text = broken(job.text, language);
  // Chinese characters fill their square; letters of the same size look smaller.
  const full = em * (cjk && !s.wide ? 0.92 : 1);
  const lang = (language === "ja" || language === "ko" || language === "zh-Hans" || language === "zh-Hant" ? language : undefined) as TextLang | undefined;
  const spec = { font: s.serif ? ("serif" as const) : ("sans" as const), weight: s.bold ? (700 as const) : (400 as const), ...(lang ? { lang } : {}) };
  /** Before everything becomes small, Latin letters become a little narrower. */
  const narrow = (k: number): number => (cjk ? 1 : Math.max(0.88, 1 - 0.4 * (1 - k)));
  const first = rows[0]!, last = rows[rows.length - 1]!;
  const [r0, r1] = [Math.min(...rows.map((r) => r.u0)), Math.max(...rows.map((r) => r.u1))];
  const tight = cjk ? 1.26 : 1.16;
  /** The longest word at size 1: smaller letters are better than "Depart" and "ment". */
  const word = Math.max(0, ...(text.match(/[\p{Script=Latin}\d][\p{Script=Latin}\p{M}\d'’.,:@]*/gu) ?? []).map((w) => layoutText(w, { ...spec, size: 100 }).natural)) / 100;

  if (job.vertical) {
    // Columns from right to left for Chinese and Japanese. Letters lie on their side in a single column, and in a block they are set across.
    const [tallest, broad] = [r1 - r0, last.v - first.v + 1.1 * em];
    if (cjk || rows.length > 2) {
      const turn: Frame = { ...at(f, r0, last.v + 0.24 * em), cos: f.sin, sin: -f.cos };
      const [w, h] = cjk ? [broad, tallest * 1.02] : [broad, tallest];
      for (let k = limit; ; k -= 0.04) {
        const size = full * k;
        const step = cjk && rows.length > 1 ? (last.v - first.v) / (rows.length - 1) / size : 0;
        const l = layoutText(text, { ...spec, size, vertical: cjk, lineHeight: Math.max(tight, Math.min(step, 1.9)), maxWidth: cjk ? h : w });
        const ok = cjk ? l.width <= w + 0.3 * em && l.natural <= h + 0.5 : l.height <= h + 0.2 * em && l.natural <= w + 0.5;
        // The first column stands where the first one stood, at the right.
        if (ok || k < 0.46) return { scale: k, text, layout: l, wide: 1, u: cjk ? w - l.width : 0, v: 0, f: turn };
      }
    }
  }

  // A second line looks better than small letters, in a table and below a sentence that filled its line. A label of a few words stays in one.
  const least1 = (job.column !== undefined || lettersOf(job.text) > 30) && free.v1 - free.v0 > 2.3 * tight * full ? 0.86 : 0.7;
  if (rows.length === 1) {
    for (let k = limit; k > least1; k -= 0.04) {
      const size = full * k, wide = narrow(k);
      const l = layoutText(text, { ...spec, size });
      const need = l.natural * wide;
      const [from, to] = job.align === "left" ? [slide ? free.u0 : r0, free.u1] : job.align === "right" ? [free.u0, r1] : [free.u0, free.u1];
      if (l.lines.length > 1 || need > to - from + 0.5) continue;
      const u = job.align === "left" ? Math.min(r0, to - need) : job.align === "right" ? r1 - need : Math.min(Math.max((r0 + r1 - need) / 2, from), to - need);
      return { scale: k, text, layout: l, wide, u, v: first.v - 0.34 * (em - size) - l.lines[0]!.baseline, f };
    }
  }
  const mid = rows.reduce((n, r) => n + (r.u0 + r.u1) / 2, 0) / rows.length;
  const half = Math.max((r1 - r0) / 2, Math.min(mid - free.u0, free.u1 - mid));
  const [from, to] = job.align === "center" ? [mid - half, mid + half] : job.align === "right" ? [free.u0, r1] : [r0, free.u1];
  const pitch = rows.length > 1 ? (last.v - first.v) / (rows.length - 1) : 0;
  const [top, bottom] = [job.middle ? free.v0 : first.v - 0.9 * em, Math.max(last.v + 0.24 * em, free.v1)];
  for (let k = rows.length === 1 && least1 < 0.8 ? Math.min(limit, 0.9) : limit; ; k -= 0.04) {
    const size = full * k, wide = narrow(k);
    if (k > 0.62 && word * size * wide > to - from + 1) continue;
    const indent = job.align === "left" && job.indent > 0.8 ? "\u2003".repeat(Math.round((job.indent * em) / (size * wide))) : "";
    const said = indent + text;
    const lay = (step: number): TextLayout => layoutText(said, { ...spec, size, align: job.align, maxWidth: (to - from) / wide, lineHeight: step / size });
    const loose = Math.max(tight * size, Math.min(pitch || 1.4 * size, 1.75 * size));
    let l = lay(loose);
    const n = l.lines.length;
    const least = k < 0.46;
    if (l.natural * wide > to - from + 1 && !least) continue;
    if (n <= rows.length && pitch >= tight * size && !job.middle) {
      // On the old lines: rules and dots under them still fit.
      l = lay(pitch);
      return { scale: k, text: said, layout: l, wide, u: from, v: first.v - 0.12 * (em - size) - l.lines[0]!.baseline, f };
    }
    const ends = 0.3 * size;
    if ((n - 1) * tight * size + size + ends > bottom - top && !least) continue;
    const step = n > 1 ? Math.max(tight * size, Math.min(loose, (bottom - top - size - ends) / (n - 1))) : loose;
    if (step !== loose) l = lay(step);
    const high = (n - 1) * step + size;
    const centre = (first.v + last.v) / 2 - 0.34 * em;
    const start = job.middle || rows.length === 1 ? Math.max(top, Math.min(centre - high / 2, bottom - high)) : top + 0.04 * em;
    return { scale: k, text: said, layout: l, wide, u: from, v: start + (cjk ? 0.88 : 0.8) * size - l.lines[0]!.baseline, f };
  }
}

/** No text becomes smaller than this only to look like the ones around it. */
const FOLLOWS = 0.8;

/** Fresh from the page, where the neighbours change something, too. */
const piece = (s: Seen, g: Ctx): RgbaImage => {
  const now = g.getImageData(s.x0, s.y0, s.w, s.h);
  return { width: now.width, height: now.height, data: now.data };
};
const put = (s: Seen, out: RgbaImage, g: Ctx): void => g.putImageData(new ImageData(out.data as Uint8ClampedArray<ArrayBuffer>, out.width, out.height), s.x0, s.y0);

/** Off with the old words. */
function wipe(s: Seen, g: Ctx): void {
  const { f, style } = s;
  const px = piece(s, g);
  const areas = s.areas.filter((a) => a.u1 - a.u0 > 2 && a.v1 - a.v0 > 5);
  const bare = clearText(px, areas.map((a) => [at(f, a.u0, a.v0), at(f, a.u1, a.v0), at(f, a.u1, a.v1), at(f, a.u0, a.v1)] as unknown as Quad));
  for (const a of areas) finish(bare, px, f, a.u0, a.u1, a.v0, a.v1, style);
  // A label may have a colour of its own: what doesn't reach out of the printed lines is print.
  keepOthers(bare, px, style, s.job.still ? undefined : (part) => part.every((i) => {
    const x = i % px.width, y = (i - x) / px.width;
    const u = along(f, x, y), v = across(f, x, y);
    return areas.some((a) => u >= a.u0 - 1 && u <= a.u1 + 1 && v >= a.v0 - 1 && v <= a.v1 + 1);
  }));
  put(s, bare, g);
}

/** On with the new ones. */
function write(s: Seen, set: Setting, g: Ctx): void {
  const { em, style } = s;
  const bare = piece(s, g);
  const layer = layerOf(bare.width, bare.height);
  layer.setTransform(set.f.cos, set.f.sin, -set.f.sin, set.f.cos, set.f.x, set.f.y);
  layer.translate(set.u, set.v);
  layer.scale(set.wide, 1);
  drawText(layer, set.layout, 0, 0, { color: `rgb(${style.color.join(",")})` });
  layer.setTransform(1, 0, 0, 1, 0, 0);
  const drawn = layer.getImageData(0, 0, bare.width, bare.height);
  const out = blendText(bare, { width: drawn.width, height: drawn.height, data: drawn.data }, { ...style, blur: Math.min(style.blur, 0.02 * em) });
  put(s, out, g);
}

/** Where a piece and its lines stand now, as fractions of the page. */
function placeOf(s: Seen, { text, layout: l, wide, u, v, f }: Setting, W: number, H: number): WordPlace {
  const corners = (x0: number, y0: number, x1: number, y1: number): Corner[] =>
    [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]): Corner => {
      const p = at(f, u + x! * wide, v + y!);
      return [(p.x + s.x0) / W, (p.y + s.y0) / H];
    });
  const x0 = Math.min(...l.lines.map((r) => r.x)), x1 = Math.max(...l.lines.map((r) => r.x + r.width));
  return {
    id: s.job.id,
    quad: l.vertical ? corners(0, x0, l.width, x1) : corners(x0, 0, x1, l.height),
    lines: l.lines.map((r) => ({
      // Not from what was drawn: blanks are no ink, and who looks for "Example Street" would find nothing.
      text: text.slice(r.start, r.end).replace(/\u200b/g, "").trim(),
      quad: l.vertical ? corners(r.baseline - 0.5 * l.size, r.x, r.baseline + 0.5 * l.size, r.x + r.width) : corners(r.x, r.baseline - 0.82 * l.size, r.x + r.width, r.baseline + 0.2 * l.size),
    })),
  };
}

/** Where the words of a place end in the line of `s`, when they stand on it, before its own. */
function endBefore(place: WordPlace, s: Seen, W: number, H: number): number[] {
  const spots = place.quad.map(([x, y]) => [along(s.f, x * W - s.x0, y * H - s.y0), across(s.f, x * W - s.x0, y * H - s.y0)] as const);
  const [us, vs] = [spots.map((p) => p[0]), spots.map((p) => p[1])];
  const row = s.rows[0]!;
  return Math.min(...us) < row.u0 && Math.max(...vs) > row.v - 0.9 * s.em && Math.min(...vs) < row.v + 0.3 * s.em ? [Math.max(...us)] : [];
}

/**
 * Sets `jobs` in `language` on the page that is drawn on `page`, a canvas of the whole picture (made with
 * `willReadFrequently`: its pixels are read and written piece by piece).
 */
export async function setWords(page: Ctx, jobs: readonly WordJob[], language: string, { onProgress, pause }: SetWordsOptions = {}): Promise<WordsSet> {
  const { width: W, height: H } = page.canvas;
  const failed: string[] = [];
  const list: Seen[] = [];
  for (const [n, job] of jobs.entries()) {
    const s = look(job, page, W, H);
    if (s) list.push(s);
    else failed.push(job.id);
    if (n % 6 === 5) {
      onProgress?.((0.35 * n) / jobs.length);
      await pause?.();
    }
  }
  const columns = columnsOf(list);
  agree(list, columns);
  // Text that was one size stays one size: what has room enough follows what has not.
  const own = list.map((s) => fit(s, language, 1).scale);
  // The block at the right edge of a page has no room behind its lines: rather a little further to the left than small.
  const slides = list.map((s, i) => s.job.align === "left" && !s.job.vertical && s.rows.length === 1 && own[i]! < 0.86 && s.rows[0]!.u0 - s.free.u0 > 0.5 * s.em);
  const alone = own.map((k, i) => (slides[i] ? Math.max(k, fit(list[i]!, language, 1, true).scale) : k));
  const long = list.map((s) => lettersOf(s.job.text) * (CJK.test(language) ? 2 : 1) > 40);
  const together = list.map((s) => {
    const like = list.flatMap((o, i) => (o.bold === s.bold && Boolean(o.job.vertical) === Boolean(s.job.vertical) && alike(o.em, s.em, 0.12) ? [{ o, i, em: o.em, v: o.em * alone[i]!, n: o.letters }] : []));
    const letters = (some: typeof like): number => some.reduce((n, x) => n + x.n, 0);
    // The clauses of a contract are of one size, a few of the longest maybe smaller.
    if (letters(like.filter((x) => long[x.i])) > 0.5 * letters(like)) return Math.min(1, Math.max(FOLLOWS * median(like.map((x) => ({ v: x.em, n: x.n }))), median(like, 0.2)) / s.em);
    // Labels and cells: most of them say what the others follow.
    return median(like.filter(({ o }) => alike(o.em, s.em, 0.08) && o.rows.length > 1 === s.rows.length > 1).map(({ i }) => ({ v: alone[i]!, n: 1 })));
  });
  const below = columns.map((c) => {
    const all = c.map((o) => alone[list.indexOf(o)]!);
    // One long text makes the others smaller, but not tiny.
    return all.length > 1 ? Math.max(Math.min(...all), 0.75 * Math.max(...all)) : 1;
  });
  const most = list.map((_, i) => Math.min(together[i]!, below[i]!));
  const sets = list.map((s, i) => fit(s, language, Math.min(own[i]!, most[i]!)));
  for (const [i, s] of list.entries()) {
    if (!slides[i]) continue;
    // Up to the words beside it, as they stand now.
    const taken = list.flatMap((o, k) => (k === i ? [] : endBefore(placeOf(o, sets[k]!, W, H), s, W, H)));
    const slid = fit({ ...s, free: { ...s.free, u0: Math.min(s.rows[0]!.u0, Math.max(s.free.u0, ...taken.map((u) => u + 0.7 * s.em))) } }, language, most[i]!, true);
    if (slid.scale > sets[i]!.scale + 0.05) sets[i] = slid;
  }
  // All old words first: on a photo the lines lean and bend, and what is wiped for one reaches into the next.
  for (const [i, s] of list.entries()) {
    wipe(s, page);
    onProgress?.(0.4 + (0.3 * (i + 1)) / list.length);
    if (i % 4 === 3) await pause?.();
  }
  const places: WordPlace[] = [];
  for (const [i, s] of list.entries()) {
    write(s, sets[i]!, page);
    places.push(placeOf(s, sets[i]!, W, H));
    onProgress?.(0.7 + (0.3 * (i + 1)) / list.length);
    if (i % 4 === 3) await pause?.();
  }
  return { places, failed };
}
