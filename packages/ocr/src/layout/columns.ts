/**
 * Page columns. Lines that follow each other at an even distance and fill the same width are running
 * text; where two such stretches stand side by side, the blank between them is a gutter. It reaches
 * up and down to the next thing that crosses it, and there a new band of the page begins.
 */
import type { Bounds } from "../types.ts";
import type { Item } from "./items.ts";
import { isAcross } from "./rows.ts";
import { median } from "./text.ts";

export interface Column<T> {
  x0: number;
  x1: number;
  items: Item[];
  things: T[];
}

/** A strip of the page from edge to edge, with one or more columns. */
export interface Band<T> {
  y0: number;
  y1: number;
  columns: Column<T>[];
}

interface Chain {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  lines: number;
}

const second = (v: number[], largest: boolean): number => {
  const s = v.sort((a, b) => (largest ? b - a : a - b));
  // One line that sticks out does not move the edge of the column.
  return s.length > 3 ? s[1]! : s[0]!;
};

function chainsOf(items: readonly Item[]): Item[][] {
  const list = items.filter((i) => isAcross(i) && i.x1 - i.x0 >= 4 * i.size).sort((a, b) => a.cy - b.cy);
  const next = new Map<Item, Item>();
  const prev = new Map<Item, Item>();
  list.forEach((a, i) => {
    for (let k = i + 1; k < list.length; k++) {
      const b = list[k]!;
      const d = b.cy - a.cy;
      if (d > 2.5 * a.size) break;
      if (d < 0.8 * a.size || b.size / a.size > 1.16 || a.size / b.size > 1.16) continue;
      const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      if (overlap < 0.5 * Math.min(a.x1 - a.x0, b.x1 - b.x0) || Math.abs(a.x0 - b.x0) > 3.2 * a.size) continue;
      const other = prev.get(b);
      if (other && b.cy - other.cy <= d) continue;
      if (other) next.delete(other);
      next.set(a, b);
      prev.set(b, a);
      break;
    }
  });
  const out: Item[][] = [];
  for (const i of list) {
    if (prev.has(i)) continue;
    const chain = [i];
    for (let n = next.get(i); n; n = next.get(n)) chain.push(n);
    out.push(chain);
  }
  return out;
}

/** Stretches of running text: at least four lines, most of which fill the width. */
function runningText(items: readonly Item[]): Chain[] {
  const out: Chain[] = [];
  for (const c of chainsOf(items)) {
    if (c.length < 4) continue;
    // A byline or caption that stands off from the text does not belong to the column.
    const pitch = median(c.slice(1).map((i, k) => i.cy - c[k]!.cy));
    const width0 = median(c.map((i) => i.x1 - i.x0));
    const off = (i: Item, near: Item) => Math.abs(i.cy - near.cy) > 1.4 * pitch && i.x1 - i.x0 < 0.75 * width0;
    if (off(c[0]!, c[1]!)) c.shift();
    if (off(c[c.length - 1]!, c[c.length - 2]!)) c.pop();
    if (c.length < 4) continue;
    const em = c[0]!.size;
    const x0 = second(c.map((i) => i.x0), false);
    const x1 = second(c.map((i) => i.x1), true);
    const width = x1 - x0;
    if (width < 8 * em) continue;
    const full = c.filter((i) => i.x1 >= x1 - Math.max(2.2 * em, 0.22 * width)).length;
    if (full < 0.55 * c.length) continue;
    out.push({ x0, x1, y0: c[0]!.cy - 0.6 * em, y1: c[c.length - 1]!.cy + 0.6 * em, lines: c.length });
  }
  return out;
}

export function splitBands<T extends { box: Bounds }>(items: readonly Item[], things: readonly T[], em: number, left: number, right: number): Band<T>[] {
  const chains = runningText(items);
  // A table or picture beside running text is a column too.
  const blocks: Chain[] = things.filter((t) => t.box[3] - t.box[1] > 4 * em).map((t) => ({ x0: t.box[0], x1: t.box[2], y0: t.box[1], y1: t.box[3], lines: 0 }));
  const gutters: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const all = [...chains, ...blocks];
  for (const a of all) for (const b of all) {
    if (a === b || (!a.lines && !b.lines) || a.x1 + 0.6 * em > b.x0) continue;
    const y0 = Math.max(a.y0, b.y0);
    const y1 = Math.min(a.y1, b.y1);
    if (y1 - y0 < 3.2 * em) continue;
    // Something between them? Then they are not neighbours.
    if (all.some((c) => c !== a && c !== b && c.x0 >= a.x1 && c.x1 <= b.x0 && Math.min(c.y1, y1) - Math.max(c.y0, y0) > 0)) continue;
    const g = { x0: a.x1, x1: b.x0, y0: Math.min(a.y0, b.y0), y1: Math.max(a.y1, b.y1) };
    const same = gutters.find((o) => Math.min(o.x1, g.x1) - Math.max(o.x0, g.x0) >= 0.5 * em && !crossed(Math.max(o.x0, g.x0), Math.min(o.x1, g.x1), Math.min(o.y1, g.y1), Math.max(o.y0, g.y0)));
    if (same) {
      same.x0 = Math.max(same.x0, g.x0);
      same.x1 = Math.min(same.x1, g.x1);
      same.y0 = Math.min(same.y0, g.y0);
      same.y1 = Math.max(same.y1, g.y1);
    } else gutters.push(g);
  }
  function crossed(x0: number, x1: number, y0: number, y1: number): boolean {
    const m = 0.2 * (x1 - x0);
    return items.some((i) => i.cy > y0 && i.cy < y1 && i.x0 < x1 - m && i.x1 > x0 + m) || things.some((t) => t.box[3] > y0 && t.box[1] < y1 && t.box[0] < x1 - m && t.box[2] > x0 + m);
  }
  const everything = [...items.map((i): Bounds => [i.x0, i.cy - 0.5 * i.size, i.x1, i.cy + 0.5 * i.size]), ...things.map((t) => t.box)];
  const y0 = Math.min(...everything.map((b) => b[1]), 0) - 1;
  const y1 = Math.max(...everything.map((b) => b[3]), 1) + 1;
  // Each gutter reaches to the nearest thing that crosses it.
  for (const g of gutters) {
    const m = 0.2 * (g.x1 - g.x0);
    // A line in the middle of the page over the columns heads all of them, also when it is short.
    const center = (left + right) / 2;
    const across = everything.filter((b) => (b[0] < g.x1 - m && b[2] > g.x0 + m) || (b[3] < g.y0 && Math.abs((b[0] + b[2]) / 2 - center) < 0.8 * em && b[2] - b[0] < 0.6 * (right - left)));
    const mid = (g.y0 + g.y1) / 2;
    // The crossing must lie outside the part that is known to be a gutter.
    const above = across.filter((b) => b[3] <= Math.max(g.y0 + em, 0) || (b[3] < mid && b[1] < g.y0));
    const below = across.filter((b) => b[1] >= g.y1 - em || (b[1] > mid && b[3] > g.y1));
    g.y0 = Math.max(y0, ...above.map((b) => b[3]));
    g.y1 = Math.min(y1, ...below.map((b) => b[1]));
  }
  const cuts = [...new Set([y0, ...gutters.flatMap((g) => [g.y0, g.y1]), y1])].sort((a, b) => a - b);
  const bands: Band<T>[] = [];
  let key = "";
  for (let i = 1; i < cuts.length; i++) {
    const [a, b] = [cuts[i - 1]!, cuts[i]!];
    const active = gutters.filter((g) => g.y0 <= a + 1e-6 && g.y1 >= b - 1e-6).sort((p, r) => p.x0 - r.x0);
    const k = active.map((g) => g.x0).join();
    const last = bands[bands.length - 1];
    if (last && k === key) {
      last.y1 = b;
      continue;
    }
    key = k;
    bands.push({ y0: a, y1: b, columns: [...active, null].map((g, c) => ({ x0: c ? active[c - 1]!.x1 : left, x1: g ? g.x0 : right, items: [], things: [] })) });
  }
  if (!bands.length) bands.push({ y0, y1, columns: [{ x0: left, x1: right, items: [], things: [] }] });
  const place = (x: number, y: number): Column<T> => {
    const band = bands.find((b) => y < b.y1) ?? bands[bands.length - 1]!;
    return band.columns.find((c, i) => i === band.columns.length - 1 || x < (c.x1 + band.columns[i + 1]!.x0) / 2)!;
  };
  for (const i of items) place((i.x0 + i.x1) / 2, i.cy).items.push(i);
  for (const t of things) place((t.box[0] + t.box[2]) / 2, (t.box[1] + t.box[3]) / 2).things.push(t);
  return bands.map((b) => ({ ...b, columns: b.columns.filter((c) => c.items.length || c.things.length) })).filter((b) => b.columns.length);
}
