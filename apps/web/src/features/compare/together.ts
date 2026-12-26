/**
 * Two papers that scroll as one: which height of the second belongs to which of the first. What both say is the
 * measure (lines that stand once in either, and the places of the differences); in between it goes evenly.
 *
 * Heights are counted in pages here (2.25 = a quarter down the third page), so they hold for every size of the window.
 */
import type { OcrPage } from "@freedomscan/core";
import type { Change, Fit } from "@freedomscan/core/compare";

/** The same place on both papers. */
export interface Pair {
  a: number;
  b: number;
}

/** A line as it is told apart from others: letters and digits only. */
const saidIn = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Lines that stand exactly once in a paper. The key of a short one ("第二條") would be found by accident, a long one not. */
function once(pages: readonly OcrPage[]): Map<string, number> {
  const at = new Map<string, number>();
  for (const [i, p] of pages.entries()) {
    for (const l of p.lines) {
      const key = saidIn(l.text);
      if (key.length < 4) continue;
      at.set(key, at.has(key) ? -1 : i + l.box[1]);
    }
  }
  return at;
}

/** The longest row of pairs that go down on both papers. `pairs`: in the order of the first. */
export function downwards(pairs: readonly Pair[]): Pair[] {
  const ends: number[] = [];
  const before = new Int32Array(pairs.length).fill(-1);
  pairs.forEach(({ b }, i) => {
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[ends[mid]!]!.b < b) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) before[i] = ends[lo - 1]!;
    ends[lo] = i;
  });
  const out: Pair[] = [];
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]!) out.push(pairs[i]!);
  return out.reverse();
}

export function pairsOf(a: readonly OcrPage[], b: readonly OcrPage[], changes: readonly Change[]): Pair[] {
  const [left, right] = [once(a), once(b)];
  const found: Pair[] = [];
  for (const [key, y] of left) {
    const z = right.get(key);
    if (y >= 0 && z !== undefined && z >= 0) found.push({ a: y, b: z });
  }
  const page = (pages: readonly OcrPage[], n: number): number => pages.findIndex((p) => p.page === n);
  for (const c of changes) {
    const [p, q] = [c.a.places[0], c.b.places[0]];
    if (c.kind !== "moved" && p && q) found.push({ a: page(a, p.page) + p.box[1], b: page(b, q.page) + q.box[1] });
  }
  return downwards(found.sort((x, y) => x.a - y.a || x.b - y.b));
}

/** Where the pages of one paper stand on the screen, in px. */
export interface Column {
  tops: readonly number[];
  heights: readonly number[];
  /** All of it, with the room above and below. */
  height: number;
}

export function columnOf(sizes: readonly { width: number; height: number }[], width: number, gap: number, room: { above: number; below: number }): Column {
  const tops: number[] = [];
  const heights: number[] = [];
  let y = room.above;
  for (const s of sizes) {
    tops.push(y);
    heights.push((width * s.height) / s.width);
    y += heights.at(-1)! + gap;
  }
  return { tops, heights, height: (sizes.length ? y - gap : y) + room.below };
}

/** 2.25 → px. */
export function pxAt(c: Column, y: number): number {
  const p = Math.min(c.tops.length - 1, Math.max(0, Math.floor(y)));
  return p < 0 ? 0 : c.tops[p]! + (y - p) * c.heights[p]!;
}

/** From which height of one column to which of the other, both ways. */
export interface Together {
  toB(y: number): number;
  toA(y: number): number;
}

/** Steps of the table, px. */
const STEP = 8;
/** Where a paragraph is new, the other paper waits. Over this many px it slows down and starts again, instead of jumping. */
const SOFT = 96;

/** Every {@link STEP} px down one column the height in the other, evened out. */
function table(points: readonly (readonly [number, number])[], height: number): Float32Array {
  const n = Math.ceil(height / STEP) + 1;
  const raw = new Float32Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    // The last step may lie a little below the end: the line just goes on.
    const y = i * STEP;
    while (k < points.length - 2 && points[k + 1]![0] <= y) k++;
    const [[x0, y0], [x1, y1]] = [points[k]!, points[k + 1]!];
    raw[i] = x1 > x0 ? y0 + ((y - x0) / (x1 - x0)) * (y1 - y0) : y1;
  }
  const reach = Math.round(SOFT / STEP);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // Fewer neighbours near the ends, so that the first and the last line stay where they are.
    const r = Math.min(reach, i, n - 1 - i);
    let sum = 0;
    for (let j = i - r; j <= i + r; j++) sum += raw[j]!;
    out[i] = sum / (2 * r + 1);
  }
  return out;
}

const lookUp = (t: Float32Array, y: number): number => {
  const at = Math.min(t.length - 1, Math.max(0, y / STEP));
  const i = Math.floor(at);
  const next = t[Math.min(t.length - 1, i + 1)]!;
  return t[i]! + (at - i) * (next - t[i]!);
};

export function together(a: Column, b: Column, pairs: readonly Pair[]): Together {
  const points: [number, number][] = [[0, 0]];
  for (const p of pairs) {
    const [x, y] = [pxAt(a, p.a), pxAt(b, p.b)];
    const last = points.at(-1)!;
    // Two lines of one row, or a pair that the room above the first page has overtaken.
    if (x > last[0] + 1 && y > last[1] + 1) points.push([x, y]);
  }
  const last = points.at(-1)!;
  if (a.height > last[0] && b.height > last[1]) points.push([a.height, b.height]);
  if (points.length < 2) return { toA: (y) => y, toB: (y) => y };
  const right = table(points, a.height);
  const left = table(points.map(([x, y]) => [y, x] as const), b.height);
  return { toB: (y) => lookUp(right, y), toA: (y) => lookUp(left, y) };
}

/**
 * How far the other one is scrolled. At the top the first lines belong together, at the bottom the last ones, and on
 * the way down the line that is held moves from the upper edge of the window to its lower one.
 */
export function follow(top: number, own: { height: number; view: number }, other: { height: number; view: number }, to: (y: number) => number): number {
  const most = Math.max(0, own.height - own.view);
  const share = most > 0 ? Math.min(1, Math.max(0, top / most)) : 0;
  const y = to(top + share * own.view);
  return Math.min(Math.max(0, other.height - other.view), Math.max(0, y - share * other.view));
}

/** Both papers scrolled so that one place stands at the same height on either, `want` px below the edge if it can be. */
export function level(a: number, b: number, view: number, most: { a: number; b: number }, want: number): { a: number; b: number } {
  const edge = Math.min(48, view / 8);
  // Neither can be scrolled above its beginning or below its end.
  const lo = Math.max(edge, a - most.a, b - most.b);
  const hi = Math.min(view - edge, a, b);
  const h = lo <= hi ? Math.min(hi, Math.max(lo, want)) : want;
  const at = (y: number, max: number): number => Math.min(max, Math.max(0, y - h));
  return { a: at(a, most.a), b: at(b, most.b) };
}

/** Room beside the words when an enlarged paper moves sideways, px. */
const BESIDE = 24;

/**
 * How far to the side both papers go, `reach` being from where to where the words stand on either (what matters more
 * first). They stay where they are when everything is in sight; where not all of it fits, the words begin at the left.
 */
export function sideways(reach: readonly [number, number][], pane: { scrollLeft: number; clientWidth: number }, full: number): number {
  const { scrollLeft: now, clientWidth: view } = pane;
  if (full <= view || !reach.length || reach.every(([x0, x1]) => x0 >= now + BESIDE && x1 <= now + view - BESIDE)) return now;
  const [lo, hi] = [Math.min(...reach.map((r) => r[0])), Math.max(...reach.map((r) => r[1]))];
  const [first, last] = hi - lo <= view - 2 * BESIDE ? [lo, hi] : reach[0]!;
  const to = last - first <= view - 2 * BESIDE ? (first + last - view) / 2 : first - BESIDE;
  return Math.min(full - view, Math.max(0, to));
}

/** A page of the other paper, and where it lies on this one (shares of this page). */
export interface Laid {
  page: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Which page of the other paper belongs over page `page` of paper `on`, and where, so that the same words cover each other.
 * `chosen`: the difference somebody looks at. Where text was put in, everything below it stands lower: then it is the lines
 * around this one that lie exactly on each other.
 */
export function laid(over: readonly Fit[], on: "a" | "b", page: number, chosen?: Change | null): Laid | null {
  const fits = over.filter((f) => f[on] === page);
  if (!fits.length) return null;
  const places = chosen && { a: chosen.a.places[0], b: chosen.b.places[0] };
  // Two pages that became one: the one the difference is on, or the one that lies on it most evenly.
  const fit = fits.find((f) => places?.a?.page === f.a && places.b?.page === f.b) ?? fits.reduce((p, q) => (Math.abs(q.y[1]) < Math.abs(p.y[1]) ? q : p));
  const [kx, dx] = fit.x;
  const ky = fit.y[0];
  const middle = ([, y0, , y1]: readonly number[]): number => (y0! + y1!) / 2;
  const here = places?.a && places.b && places.a.page === fit.a && places.b.page === fit.b;
  const dy = here ? middle(places.b!.box) - ky * middle(places.a!.box) : fit.y[1];
  return on === "b" ? { page: fit.a, left: dx, top: dy, width: kx, height: ky } : { page: fit.b, left: -dx / kx, top: -dy / ky, width: 1 / kx, height: 1 / ky };
}
