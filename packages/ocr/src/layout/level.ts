/**
 * Photos taken from the side. Rows open like a fan there and columns lean towards each other, while every later step
 * counts on rows that run level and columns that stand upright. Such a page is laid out as it would look from above, and
 * then put back. How the camera was held is read off the lines, so no edge of the paper has to be in the picture. A page
 * that was cut out and straightened is level and stays as it is.
 */
import { applyHomography, computeHomography, type Quad, warpPerspective } from "@freedomscan/imaging";
import { boundsOf, dist, quadOf, unionBounds } from "../geometry.ts";
import type { Bounds, DocBlock, DocPage, PageRule, Pt, TextLine, TextQuad } from "../types.ts";
import type { LayoutInput } from "./index.ts";

/** How the text lies on the picture: all rows point at one place far to the side, all columns at one far above or below. */
interface Hold {
  /** The middle of the text, px. */
  x: number;
  y: number;
  /** The row through it falls by this angle, radians. */
  angle: number;
  /** One over the distance to where the rows meet, per px. */
  rows: number;
  /** How the column through the middle leans, px per px, and one over the distance to where the columns meet. */
  lean: number;
  columns: number;
}

const RAD = Math.PI / 180;
/** Rows have to open by this much from the top of the text to its bottom, and by more than chance makes of the boxes (times the likely error). */
const FAN = 1 * RAD;
const SURE = 2;
/** Columns have to lean by this much, and more edges of lines to stand below each other than do so on the page as it is. */
const LEAN = 1 * RAD;
const VOTES = 1.15;
/** Half of the text may get larger or smaller by no more than this: beyond it the lines were misunderstood. */
const DEEP = 0.35;
/** Kept around the text, as a share of its longer side. */
const MARGIN = 0.1;

interface Row {
  left: Pt;
  right: Pt;
  thick: number;
}
const middle = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const rowsOf = (lines: readonly TextLine[]): Row[] =>
  lines.flatMap((l) => {
    if (l.vertical || !l.text.trim()) return [];
    const [a, b, c, d] = l.quad;
    const [p, q] = [middle(a, d), middle(b, c)];
    const thick = (dist(a, d) + dist(b, c)) / 2;
    return [p.x < q.x ? { left: p, right: q, thick } : { left: q, right: p, thick }];
  });

/** Point of the picture → point on the level page, both counted from the middle of the text. */
function levelPoint(h: Hold, p: Pt): Pt {
  const [cos, sin] = [Math.cos(h.angle), Math.sin(h.angle)];
  const [x, y] = [p.x - h.x, p.y - h.y];
  const [u, v] = [cos * x + sin * y, cos * y - sin * x];
  const near = 1 - h.rows * u;
  const [a, b] = [u / near, v / near];
  const high = 1 - h.columns * b;
  return { x: (a - h.lean * b) / high, y: b / high };
}
/** The same as a matrix. */
function matrixOf(h: Hold): number[] {
  const [cos, sin] = [Math.cos(h.angle), Math.sin(h.angle)];
  const times = (a: readonly number[], b: readonly number[]): number[] => Array.from({ length: 9 }, (_, i) => [0, 1, 2].reduce((s, k) => s + a[i - (i % 3) + k]! * b[3 * k + (i % 3)]!, 0));
  const turned = [cos, sin, -cos * h.x - sin * h.y, -sin, cos, sin * h.x - cos * h.y, 0, 0, 1];
  return times([1, -h.lean, 0, 0, 1, 0, 0, -h.columns, 1], times([1, 0, 0, 0, 1, 0, -h.rows, 0, 1], turned));
}

/** Half of the weight lies below. */
function middling(v: { v: number; w: number }[]): number {
  v.sort((a, b) => a.v - b.v);
  const half = v.reduce((s, x) => s + x.w, 0) / 2;
  let s = 0;
  return v.find((x) => (s += x.w) >= half)?.v ?? 0;
}

/** v = at + by · x through most of the points; `noise`: how far each may be off. `sure`: `by`, in units of its likely error. */
function lineThrough(points: readonly { x: number; v: number; noise: number }[]): { at: number; by: number; sure: number } | null {
  if (points.length < 4) return null;
  const pairs = points.flatMap((p, i) => points.slice(i + 1).flatMap((q) => (p.x === q.x ? [] : [{ v: (q.v - p.v) / (q.x - p.x), w: Math.abs(p.x - q.x) / Math.hypot(p.noise, q.noise) }])));
  let by = middling(pairs);
  let at = middling(points.map((p) => ({ v: p.v - by * p.x, w: 1 / p.noise })));
  let sure = 0;
  for (let round = 0; round < 6; round++) {
    let [n, x, v, xx, xv, off] = [0, 0, 0, 0, 0, 0];
    for (const p of points) {
      const e = p.v - at - by * p.x;
      // Lines that say something else than most lose their say.
      const w = 1 / (p.noise ** 2 + (e / 2) ** 2);
      n += w;
      x += w * p.x;
      v += w * p.v;
      xx += w * p.x * p.x;
      xv += w * p.x * p.v;
      off += w * e * e;
    }
    const spread = xx - (x * x) / n;
    if (!(spread > 0)) return null;
    by = (xv - (x * v) / n) / spread;
    at = (v - by * x) / n;
    sure = Math.abs(by) / Math.sqrt(Math.max(1, off / (points.length - 2)) / spread);
  }
  return { at, by, sure };
}

/** The slope of a row follows from how far up it stands. Pieces of one row, a label and its value, say it better than each alone. */
function rowsHold(rows: readonly Row[], x: number, y: number): { angle: number; rows: number; sure: number } {
  const point = (a: Pt, b: Pt, noise: number) => {
    const slope = (b.y - a.y) / (b.x - a.x);
    return { x: (a.y + b.y) / 2 - y - slope * ((a.x + b.x) / 2 - x), v: slope, noise };
  };
  const own = rows.flatMap(({ left, right, thick }) => {
    const long = right.x - left.x;
    // How a short line lies is a guess.
    return long < 3.5 * thick || Math.abs(right.y - left.y) > 0.5 * long ? [] : [point(left, right, Math.hypot((0.045 * thick) / long, 0.016))];
  });
  // Hardly any line is long enough: then the pieces of rows have to do.
  let fit = lineThrough(own) ?? { at: middling(own.map((p) => ({ v: p.v, w: 1 / p.noise }))), by: 0, sure: 0 };
  // slope = tan(angle) - rows / cos(angle) · height
  const hold = ({ at, by }: { at: number; by: number }): Hold => ({ x, y, angle: Math.atan(at), rows: -by * Math.cos(Math.atan(at)), lean: 0, columns: 0 });
  for (let round = 0; round < 4; round++) {
    const h = hold(fit);
    const level = rows
      .map((r) => ({ from: middle(r.left, r.right), y: levelPoint(h, middle(r.left, r.right)).y, left: levelPoint(h, r.left).x, right: levelPoint(h, r.right).x, thick: r.thick }))
      .sort((a, b) => a.left - b.left);
    const links = level.flatMap((p, i) => {
      const next = level.slice(i + 1).find((q) => q.left > p.right && Math.abs(q.y - p.y) < 0.4 * Math.min(p.thick, q.thick) && Math.max(p.thick, q.thick) < 1.5 * Math.min(p.thick, q.thick));
      const long = next ? next.from.x - p.from.x : 0;
      return next && long > 3.5 * p.thick ? [point(p.from, next.from, Math.hypot((0.07 * p.thick) / long, 0.003))] : [];
    });
    fit = lineThrough([...own, ...links]) ?? fit;
  }
  const { angle, rows: open } = hold(fit);
  return { angle, rows: open, sure: fit.sure };
}

/** Columns stand upright when most lines begin, end or have their middle at the same few places. `gain`: how much more they do so than on the page as it is. */
function columnsHold(rows: readonly Row[], wide: number, tall: number): { lean: number; columns: number; gain: number } {
  const bin = 0.3 * rows.map((r) => r.thick).sort((a, b) => a - b)[rows.length >> 1]!;
  const edges = [rows.map((r) => r.left), rows.map((r) => r.right), rows.map((r) => middle(r.left, r.right))];
  const reach = wide / 2;
  const votes = (lean: number, columns: number): number => {
    let sum = 0;
    for (const edge of edges) {
      const at = new Map<number, number>();
      for (const p of edge) {
        const place = (p.x - lean * p.y) / (1 - columns * p.y) / bin;
        const low = Math.floor(place);
        // Shared by two bins, or a column on the border of one would count half.
        at.set(low, (at.get(low) ?? 0) + 1 - (place - low));
        at.set(low + 1, (at.get(low + 1) ?? 0) + place - low);
      }
      for (const [k, n] of at) sum += n * n + n * (at.get(k + 1) ?? 0);
    }
    return sum * (1 - 0.1 * (lean / 0.2) ** 2 - 0.1 * ((columns * reach) / 0.15) ** 2);
  };
  const flat = votes(0, 0);
  let best = { lean: 0, columns: 0, votes: flat };
  const look = (step: number, leans: number, narrows: number) => {
    const from = best;
    for (let i = -leans; i <= leans; i++) {
      for (let j = -narrows; j <= narrows; j++) {
        const [lean, columns] = [from.lean + i * step, from.columns + (j * step) / reach];
        if (Math.abs((columns * tall) / 2) > DEEP) continue;
        const n = votes(lean, columns);
        if (n > best.votes) best = { lean, columns, votes: n };
      }
    }
  };
  look(0.01, 24, 16);
  look(0.0025, 4, 4);
  return { lean: best.lean, columns: best.columns, gain: best.votes / flat };
}

/** How a photo was held, by the lines on it; null: from above, or nobody can tell. */
export function holdOf(lines: readonly TextLine[]): Hold | null {
  const rows = rowsOf(lines);
  if (rows.length < 6) return null;
  const [xs, ys] = [rows.flatMap((r) => [r.left.x, r.right.x]), rows.flatMap((r) => [r.left.y, r.right.y])];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [x, y, wide, tall] = [(x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0];
  const own = rowsHold(rows, x, y);
  const opens = own.sure >= SURE && Math.abs(own.rows) * tall >= FAN && (Math.abs(own.rows) * wide) / 2 < DEEP;
  const hold: Hold = { x, y, angle: own.angle, rows: opens ? own.rows : 0, lean: 0, columns: 0 };
  const { lean, columns, gain } = columnsHold(rows.map((r) => ({ left: levelPoint(hold, r.left), right: levelPoint(hold, r.right), thick: r.thick })), wide, tall);
  const leans = gain >= VOTES && Math.max(Math.abs(lean), Math.abs(columns) * wide) >= LEAN;
  return opens || leans ? { ...hold, ...(leans ? { lean, columns } : {}) } : null;
}

const WAS = Symbol("line of the photo");
type Levelled = TextLine & { [WAS]?: TextLine };

/** The page as it looks from above, and how what is found there gets back onto the photo; null for a page that is level already. */
export function levelled(input: LayoutInput): { input: LayoutInput; back: (page: DocPage) => DocPage } | null {
  // What a file says of its own page is level.
  const hold = input.exact || input.rules ? null : holdOf(input.lines);
  if (!hold) return null;
  const to = matrixOf(hold);
  const quads = input.lines.map((l) => l.quad.map((p) => applyHomography(to, p)) as TextQuad);
  const all = unionBounds(quads.map(boundsOf));
  const edge = MARGIN * Math.max(all[2] - all[0], all[3] - all[1]);
  const [x0, y0] = [Math.floor(all[0] - edge), Math.floor(all[1] - edge)];
  const [width, height] = [Math.ceil(all[2] + edge) - x0, Math.ceil(all[3] + edge) - y0];
  const whole = quadOf([0, 0, input.width, input.height]);
  const seen = (p: Pt): Pt => {
    const q = applyHomography(to, p);
    return { x: q.x - x0, y: q.y - y0 };
  };
  const inverse = computeHomography(whole.map(seen), whole);
  if (!inverse || width * height > 3 * input.width * input.height) return null;
  const from = (p: Pt): Pt => applyHomography(inverse, p);
  const box = (b: Bounds, map = from): Bounds => boundsOf(quadOf(b).map(map) as TextQuad);

  const lines = input.lines.map((l): Levelled => {
    const quad = l.quad.map(seen) as TextQuad;
    return { ...l, quad, bounds: boundsOf(quad), [WAS]: l };
  });
  const { pixels, unread } = input;
  const k = pixels ? pixels.width / input.width : 1;
  const corner = (p: Pt): Pt => {
    const q = from(p);
    return { x: q.x * k, y: q.y * k };
  };
  const picture = pixels && warpPerspective(pixels, quadOf([0, 0, width, height]).map(corner) as Quad, { width: Math.round(width * k), height: Math.round(height * k) });

  const lineBack = (l: Levelled): TextLine => {
    const { [WAS]: was, ...line } = l;
    if (was && was.text === line.text) return { ...was, ...(line.style ? { style: line.style } : {}) };
    const quad = line.quad.map(from) as TextQuad;
    return { ...line, quad, bounds: boundsOf(quad) };
  };
  const blockBack = (b: DocBlock, rtl: boolean): DocBlock => {
    if (b.type !== "table") return { ...b, box: box(b.box) };
    const [cx, cy] = [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2];
    // Columns of a page that is read from right to left count from its right edge.
    const across = (x: number): number => (rtl ? input.width - from({ x: width - x, y: cy }).x : from({ x, y: cy }).x);
    return { ...b, box: box(b.box), cells: b.cells.map((c) => ({ ...c, box: box(c.box) })), rowEdges: b.rowEdges.map((y) => from({ x: cx, y }).y), columnEdges: b.columnEdges.map(across) };
  };
  const rule = (r: PageRule): PageRule => {
    const [a, b] = [from({ x: r.x0, y: r.y0 }), from({ x: r.x1, y: r.y1 })];
    return { ...r, x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  };
  return {
    input: { ...input, width, height, lines, ...(picture ? { pixels: picture } : {}), ...(unread ? { unread: unread.map((b) => box(b, seen)) } : {}) },
    back: (page) => ({ ...page, width: input.width, height: input.height, lines: page.lines.map(lineBack), blocks: page.blocks.map((b) => blockBack(b, !!page.rtl)), ...(page.rules ? { rules: page.rules.map(rule) } : {}) }),
  };
}
