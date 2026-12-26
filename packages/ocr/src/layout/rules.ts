/**
 * Printed lines: table borders, underlines, separators. A pixel belongs to a horizontal line when it
 * is darker than the paper a few pixels above *and* below it; averaging along the line first makes
 * hair lines and dotted lines stand out from noise. Long, thin, straight runs of such pixels remain.
 */
import type { Bounds, Rgb, RgbaImage } from "../types.ts";
import { type Analysis, type OnWhite, paperAt } from "./pixels.ts";

/** Lines of the frame, frame px. `at` is y for horizontal and x for vertical ones. */
export interface Line {
  at: number;
  from: number;
  to: number;
  width: number;
  /** Known for lines that did not come from a picture. */
  color?: Rgb;
}

export interface Rules {
  h: Line[];
  v: Line[];
}

/** A line as found: `at` at `mid`, rising by `slope`. */
interface Traced extends Line {
  mid: number;
  slope: number;
}

/** Half the longest thickness a line can have, analysis px. */
const REACH = 5;
/** Averaging along the line: ± px. */
const SMOOTH = 7;

/** `text`: boxes of the text lines, frame px. */
export function findRules(a: Analysis, minLength: number, text: readonly Bounds[]): Rules {
  const min = Math.max(28, minLength * a.k);
  const boxes = text.map((b) => b.map((v) => v * a.k) as Bounds);
  const { width: w, height: h, gray } = a;
  const across: Field = { gray, w, h, paper: (x, y) => paperAt(a, x, y) };
  const down: Field = { gray: transpose(gray, w, h), w: h, h: w, paper: (x, y) => paperAt(a, y, x) };
  const find = (f: Field, own: readonly Bounds[], margin: number) => trace(ridge(f.gray, f.w, f.h), f.w, f.h, min).flatMap((l) => printed(l, f, own, min * 0.8, margin));
  const scale = (l: Line): Line => ({ at: (l.at + 0.5) / a.k, from: l.from / a.k, to: l.to / a.k, width: l.width / a.k });
  return {
    h: find(across, boxes, 0.04).map(scale),
    // First letters of a column stand exactly above each other: a stroke next to a box counts as part of its text.
    v: find(down, boxes.map(([x0, y0, x1, y1]): Bounds => [y0, x0, y1, x1]), 0.3).map(scale),
  };
}

interface Field {
  gray: Uint8Array;
  w: number;
  h: number;
  paper(x: number, y: number): number;
}

/**
 * Strokes of letters line up too. What tells a printed line apart is that it goes on where there is
 * no text: between words, or between rows for a vertical line. Under or over a text (underlines,
 * borders that touch it) it must at least be unbroken. Returns the unbroken parts with exact ends.
 */
function printed(l: Traced, f: Field, boxes: readonly Bounds[], min: number, margin: number): Line[] {
  const from = Math.max(0, Math.floor(l.from));
  const to = Math.min(f.w, Math.ceil(l.to));
  const n = to - from;
  if (n < 8) return [];
  const y = (x: number) => Math.min(f.h - 2, Math.max(1, Math.round(l.at + l.slope * (x - l.mid))));
  const depth = new Uint8Array(n);
  /** Another line crosses here: dark on both sides as well, which says nothing about this one. */
  const crossed = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const r = y(from + i);
    const o = r * f.w + from + i;
    const v = Math.min(f.gray[o - f.w]!, f.gray[o]!, f.gray[o + f.w]!);
    const d = Math.max(0, f.paper(from + i, r) - v);
    hist[(depth[i] = d)]!++;
    // The blur next to a crossing line says nothing either.
    if (r > REACH && r < f.h - REACH - 1 && Math.max(f.gray[o - (REACH + 1) * f.w]!, f.gray[o + (REACH + 1) * f.w]!) - v < 0.45 * d) crossed.fill(1, Math.max(0, i - 3), i + 4);
  }
  let usual = 255;
  for (let left = n * 0.4; usual > 0 && (left -= hist[usual]!) > 0; ) usual--;
  const level = Math.max(5, usual * 0.4);

  const covered = new Uint8Array(n);
  const near: { s: number; e: number; edge: number; height: number }[] = [];
  for (const [x0, y0, x1, y1] of boxes) {
    const s = Math.max(0, Math.floor(x0) - from);
    const e = Math.min(n, Math.ceil(x1) - from);
    if (s >= e) continue;
    const height = Math.min(y1 - y0, x1 - x0);
    const passes = (i: number): -1 | 0 | 1 => (y(from + i) < y0 - margin * height ? -1 : y(from + i) > y1 + margin * height ? 1 : 0);
    let [first, last] = [s, e];
    if (passes((s + e) / 2)) {
      if (passes(s) === passes(e)) continue;
      // A row of strokes that leans runs through the letters at one end, although its middle is out of them.
      while (first < last && passes(first)) first++;
      while (last > first && passes(last - 1)) last--;
      if (first === last) continue;
    }
    covered.fill(1, first, last);
    const at = y(from + (first + last) / 2);
    near.push({ s: first, e: last, edge: Math.min(at - y0, y1 - at) / height, height });
  }
  let dark = 0;
  for (let i = 0; i < n; i++) if (depth[i]! >= level) dark++;
  // Solid lines have no holes; dashes and dots leave regular ones.
  const hole = dark > 0.8 * n ? 6 : 13;
  const out: Line[] = [];
  for (let a = 0; a < n; ) {
    if (depth[a]! < level) {
      a++;
      continue;
    }
    let b = a + 1;
    for (let k = b; k < n && k - b <= hole; k++) if (depth[k]! >= level) b = k + 1;
    if (b - a >= min && isLine(a, b)) out.push({ at: y(from + (a + b) / 2), from: from + a, to: from + b, width: l.width });
    a = b;
  }
  return out;

  function isLine(a: number, b: number): boolean {
    let free = 0;
    let seen = 0;
    let on = 0;
    for (let i = a; i < b; i++) {
      const d = depth[i]! >= level;
      if (d) on++;
      if (covered[i] || crossed[i]) continue;
      free++;
      if (d) seen++;
    }
    if (free >= Math.max(12, Math.min(0.3 * (b - a), 60))) return seen >= 0.45 * free;
    const own = near.filter((t) => t.s < b && t.e > a);
    const tall = Math.max(...own.map((t) => t.height));
    const edge = Math.min(...own.map((t) => t.edge));
    const solid = on >= 0.985 * (b - a);
    // Inside the box the feet of the letters ("座位超過") make a chain with hardly a hole; a real line has none.
    if (edge > 0) return solid && edge < 0.25 && b - a >= 1.8 * tall;
    // Beside the box no stroke of a letter is longer than the letter: that is the short border of a table row.
    if (solid) return b - a >= 1.4 * tall;
    return on >= (b - a > 4 * tall ? 0.88 : 0.95) * (b - a) && b - a >= 1.8 * tall;
  }
}

function transpose(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  // Blocks keep both sides in the cache.
  const B = 32;
  for (let y0 = 0; y0 < h; y0 += B) for (let x0 = 0; x0 < w; x0 += B) {
    const y1 = Math.min(h, y0 + B);
    const x1 = Math.min(w, x0 + B);
    for (let y = y0; y < y1; y++) for (let x = x0, i = y * w + x0; x < x1; x++, i++) out[x * h + y] = src[i]!;
  }
  return out;
}

/** 1 where the row, averaged over 15 px, is darker than the rows `REACH` above and below. */
function ridge(gray: Uint8Array, w: number, h: number): Uint8Array {
  const n = 2 * SMOOTH + 1;
  const soft = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = gray[o]! * (SMOOTH + 1);
    for (let x = 1; x <= SMOOTH; x++) s += gray[o + Math.min(w - 1, x)]!;
    for (let x = 0; x < w; x++) {
      soft[o + x] = s;
      s += gray[o + (x + SMOOTH + 1 < w ? x + SMOOTH + 1 : w - 1)]! - gray[o + (x - SMOOTH > 0 ? x - SMOOTH : 0)]!;
    }
  }
  const out = new Uint8Array(w * h);
  const T = 7 * n;
  for (let y = 1; y < h - 1; y++) {
    const o = y * w;
    const up = Math.max(0, y - REACH) * w;
    const down = Math.min(h - 1, y + REACH) * w;
    for (let x = 0; x < w; x++) {
      const v = soft[o + x]! + T;
      if (v < soft[up + x]! && v < soft[down + x]!) out[o + x] = 1;
    }
  }
  return out;
}

interface Run {
  x0: number;
  x1: number;
  y: number;
}

interface Track {
  x0: number;
  x1: number;
  /** Sum over the runs, weighted by length. */
  sy: number;
  sxy: number;
  sx: number;
  sxx: number;
  n: number;
  yMin: number;
  yMax: number;
  runs: Run[];
}

/** Connects runs of neighbouring rows; along the line they may be `join` px apart. `runs` are sorted by row, then x. */
function connect(runs: readonly Run[], join: number): Track[] {
  const tracks: Track[] = [];
  const merged = new Map<Track, Track>();
  const root = (t: Track): Track => {
    let r = t;
    while (merged.has(r)) r = merged.get(r)!;
    return r;
  };
  const absorb = (t: Track, r: Run) => {
    const len = r.x1 - r.x0;
    const mid = (r.x0 + r.x1) / 2;
    t.x0 = Math.min(t.x0, r.x0);
    t.x1 = Math.max(t.x1, r.x1);
    t.sy += r.y * len;
    t.sx += mid * len;
    t.sxy += mid * r.y * len;
    t.sxx += (mid * mid + (len * len) / 12) * len;
    t.n += len;
    t.yMin = Math.min(t.yMin, r.y);
    t.yMax = Math.max(t.yMax, r.y);
    t.runs.push(r);
  };
  // Runs of the row above, to connect to.
  let open: { run: Run; track: Track }[] = [];
  let y = -2;
  for (let i = 0; i < runs.length; ) {
    const row = runs[i]!.y;
    // A run may reach over one empty row.
    open = row - y > 2 ? [] : open.filter((p) => p.run.y >= row - 2);
    y = row;
    const next: { run: Run; track: Track }[] = [];
    let k = 0;
    for (; i < runs.length && runs[i]!.y === row; i++) {
      const run = runs[i]!;
      while (k < open.length && open[k]!.run.x1 < run.x0 - join) k++;
      let track: Track | null = null;
      for (let j = k; j < open.length && open[j]!.run.x0 <= run.x1 + join; j++) {
        if (open[j]!.run.x1 < run.x0 - join) continue;
        const t = root(open[j]!.track);
        if (!track) track = t;
        else if (t !== track) {
          // Two pieces meet: keep one.
          track.x0 = Math.min(track.x0, t.x0);
          track.x1 = Math.max(track.x1, t.x1);
          for (const f of ["sy", "sx", "sxy", "sxx", "n"] as const) track[f] += t[f];
          track.yMin = Math.min(track.yMin, t.yMin);
          track.yMax = Math.max(track.yMax, t.yMax);
          for (const r of t.runs) track.runs.push(r);
          merged.set(t, track);
        }
      }
      if (!track) tracks.push((track = { x0: run.x0, x1: run.x1, sy: 0, sxy: 0, sx: 0, sxx: 0, n: 0, yMin: row, yMax: row, runs: [] }));
      absorb(track, run);
      next.push({ run, track });
    }
    for (const p of open) if (p.run.y === row - 1 && !next.some((q) => q.run.x0 <= p.run.x1 && q.run.x1 >= p.run.x0)) next.push(p);
    open = next.sort((a, b) => a.run.x0 - b.run.x0);
  }
  return tracks.filter((t) => !merged.has(t));
}

/** Runs of ridge pixels, joined along the line. */
function trace(mask: Uint8Array, w: number, h: number, min: number): Traced[] {
  const runs: Run[] = [];
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; ) {
      if (!mask[o + x]) {
        x++;
        continue;
      }
      let e = x + 1;
      while (e < w && mask[o + e]) e++;
      if (e - x >= 9) runs.push({ x0: x, x1: e, y });
      x = e;
    }
  }
  const out: Traced[] = [];
  const add = (t: Track): boolean => {
    const len = t.x1 - t.x0;
    const thick = t.n / len;
    // Text and pictures leave blobs; a line is thin along its whole length.
    if (thick > REACH * 1.9 || t.yMax - t.yMin > 3 + len * 0.012 + thick || t.n < len * 0.6) return false;
    const mid = t.sx / t.n;
    const spread = t.sxx / t.n - mid * mid;
    const slope = spread > 1 ? (t.sxy / t.n - (mid * t.sy) / t.n) / spread : 0;
    out.push({ at: t.sy / t.n, from: t.x0, to: t.x1, width: Math.max(1, thick), mid, slope });
    return true;
  };
  for (const t of connect(runs, 10)) {
    if (t.x1 - t.x0 < min || add(t)) continue;
    // Something else stands at the end of the line; without the reach over gaps they may come apart.
    for (const part of connect(t.runs.sort((a, b) => a.y - b.y || a.x0 - b.x0), 0)) if (part.x1 - part.x0 >= min) add(part);
  }
  return joinCollinear(out, 2.5, 28);
}

/** Pieces of one line (broken print, dashes): same position, small gap. */
export function joinCollinear<T extends Line>(lines: readonly T[], off: number, gap: number): T[] {
  const out: T[] = [];
  for (const l of lines.slice().sort((a, b) => a.from - b.from)) {
    const m = out.find((o) => Math.abs(o.at - l.at) <= off && l.from - o.to <= gap && l.from >= o.from - gap);
    if (!m) {
      out.push({ ...l });
      continue;
    }
    const a = m.to - m.from;
    const b = l.to - l.from;
    m.at = (m.at * a + l.at * b) / Math.max(1e-6, a + b);
    if (b > a) Object.assign(m, { ...l, at: m.at, from: m.from, width: m.width });
    m.width = Math.max(m.width, l.width);
    m.to = Math.max(m.to, l.to);
  }
  return out;
}

/**
 * How lines look: their colour (undefined when black or grey), their width in px of the page as far
 * as ink shows it (a blurred hair line is not a thick one), and whether they are broken into dashes.
 * `lines` are pieces from (x0, y0) to (x1, y1) in px of the page.
 */
export function lookOf(img: RgbaImage, toImage: number, lines: readonly { x0: number; y0: number; x1: number; y1: number; width: number }[], onWhite?: OnWhite | null): { color?: Rgb; width: number; dashed: boolean } {
  const luma = (o: number) => 0.299 * img.data[o]! + 0.587 * img.data[o + 1]! + 0.114 * img.data[o + 2]!;
  const ink: { v: number; c: Rgb; sum: number }[] = [];
  const paper: number[] = [];
  for (const l of lines) {
    const len = Math.hypot(l.x1 - l.x0, l.y1 - l.y0) * toImage;
    const n = Math.max(2, Math.min(lines.length > 4 ? 12 : 240, Math.round(len / 2)));
    const flat = Math.abs(l.x1 - l.x0) >= Math.abs(l.y1 - l.y0);
    const reach = Math.ceil(l.width * toImage * 0.5 + 2);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = (l.x0 + (l.x1 - l.x0) * t) * toImage;
      const y = (l.y0 + (l.y1 - l.y0) * t) * toImage;
      let best = -1;
      let [bx, by] = [0, 0];
      let light = 0;
      const across: number[] = [];
      for (let d = -reach; d <= reach; d++) {
        const px = Math.round(flat ? x : x + d);
        const py = Math.round(flat ? y + d : y);
        if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
        const o = (py * img.width + px) * 4;
        if (best < 0 || luma(o) < luma(best)) [best, bx, by] = [o, px, py];
        light = Math.max(light, luma(o));
        across.push(luma(o));
      }
      if (best < 0) continue;
      const c: Rgb = [img.data[best]!, img.data[best + 1]!, img.data[best + 2]!];
      ink.push({ v: luma(best), sum: across.reduce((s, v) => s + light - v, 0), c: onWhite ? onWhite(bx, by, c) : c });
      paper.push(light);
    }
  }
  if (!ink.length) return { width: 1, dashed: false };
  const ground = paper.sort((a, b) => a - b)[paper.length >> 1]!;
  const sorted = ink.slice().sort((a, b) => a.v - b.v);
  const dark = sorted[Math.floor(sorted.length * 0.1)]!.v;
  // Between dashes the darkest pixel is paper.
  const blank = ink.filter((i) => i.v > ground - 0.35 * (ground - dark)).length;
  const strong = sorted.slice(0, Math.max(1, Math.round(0.4 * (ink.length - blank))));
  const color = [0, 1, 2].map((c) => Math.round(strong.reduce((s, i) => s + i.c[c]!, 0) / strong.length)) as Rgb;
  const colored = Math.max(...color) - Math.min(...color) > 40;
  // Grey lines are drawn in black later: a hair line spread over three rows is as much ink as one row.
  const full = Math.max(60, ground - (colored ? 0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2] : 30));
  const amount = strong.map((i) => i.sum).sort((p, q) => p - q)[strong.length >> 1]!;
  return { width: amount / full / toImage, dashed: ink.length >= 12 && blank > 0.2 * ink.length && blank < 0.8 * ink.length, ...(colored ? { color } : {}) };
}
