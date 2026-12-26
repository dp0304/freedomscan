/** A table in the making: the edges of its grid, what is printed between the cells, and the text in them. */
import { type Gap, type Item, splitItem } from "./items.ts";
import { visualRows } from "./rows.ts";
import type { Line } from "./rules.ts";

export interface GridCell {
  r: number;
  c: number;
  rs: number;
  cs: number;
  items: Item[];
}

export interface Grid {
  xs: number[];
  ys: number[];
  /** `h[r][c]`: a line is printed above row r (r = rows: below the last one) in column c. */
  h: boolean[][];
  /** `v[r][c]`: a line is printed left of column c (c = columns: right of the last one) in row r. */
  v: boolean[][];
  cells: GridCell[];
  headerRows: number;
  /** Text flows in columns that are not separated by lines. */
  aligned: boolean;
}

/** Share of [from, to] that the lines cover. */
export function coverage(lines: readonly Line[], from: number, to: number): number {
  const parts = lines
    .map((l): [number, number] => [Math.max(from, l.from), Math.min(to, l.to)])
    .filter(([a, b]) => b > a)
    .sort((p, q) => p[0] - q[0]);
  let sum = 0;
  let at = from;
  for (const [a, b] of parts) {
    if (b <= at) continue;
    sum += b - Math.max(a, at);
    at = b;
  }
  return sum / Math.max(1e-6, to - from);
}

/** Cells of a grid where neighbours without a line between them belong together. */
export function cellsOf(rows: number, columns: number, h: readonly (readonly boolean[])[], v: readonly (readonly boolean[])[]): GridCell[] {
  const parent = Array.from({ length: rows * columns }, (_, i) => i);
  const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a]!)));
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
    const i = r * columns + c;
    if (c + 1 < columns && !v[r]![c + 1]) parent[find(i + 1)] = find(i);
    if (r + 1 < rows && !h[r + 1]![c]) parent[find(i + columns)] = find(i);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < parent.length; i++) {
    const root = find(i);
    const g = groups.get(root);
    if (g) g.push(i);
    else groups.set(root, [i]);
  }
  const out: GridCell[] = [];
  for (const g of groups.values()) {
    const rs = g.map((i) => Math.floor(i / columns));
    const cs = g.map((i) => i % columns);
    const [r0, r1, c0, c1] = [Math.min(...rs), Math.max(...rs), Math.min(...cs), Math.max(...cs)];
    if (g.length === (r1 - r0 + 1) * (c1 - c0 + 1)) {
      out.push({ r: r0, c: c0, rs: r1 - r0 + 1, cs: c1 - c0 + 1, items: [] });
      continue;
    }
    // Not a rectangle (a piece of a line was missed): rows of it, joined where they are alike.
    const own = new Set(g);
    const done: GridCell[] = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (!own.has(r * columns + c)) continue;
        let e = c;
        while (e < c1 && own.has(r * columns + e + 1) && !v[r]![e + 1]) e++;
        const above = done.find((d) => d.r + d.rs === r && d.c === c && d.cs === e - c + 1);
        if (above && Array.from({ length: e - c + 1 }, (_, k) => h[r]![c + k]).every((x) => !x)) above.rs++;
        else done.push({ r, c, rs: 1, cs: e - c + 1, items: [] });
        c = e;
      }
    }
    out.push(...done);
  }
  return out.sort((a, b) => a.r - b.r || a.c - b.c);
}

/** Position of the first character behind `x`, for a border that runs through a line without a visible gap. */
function gapAt(item: Item, x: number): Gap | null {
  let best: Gap | null = null;
  let dist = 0.7 * item.size;
  for (const g of item.gaps) {
    const d = x < g.x0 ? g.x0 - x : x > g.x1 ? x - g.x1 : 0;
    if (d < dist) {
      dist = d;
      best = g;
    }
  }
  if (best) return best;
  const { spans } = item.line;
  const n = spans.length / 2;
  const w = item.right - item.left;
  for (let i = 1; i < n; i++) if (item.left + ((spans[2 * i]! + spans[2 * i + 1]!) / 2) * w > x) return { index: i, x0: x, x1: x };
  return null;
}

/** Divides an item where borders at `xs` run through it. */
export function cutAt(item: Item, xs: readonly number[]): Item[] {
  const cuts: Gap[] = [];
  for (const x of xs) {
    if (x < item.x0 + 0.35 * item.size || x > item.x1 - 0.35 * item.size) continue;
    const g = gapAt(item, x);
    if (g && !cuts.some((c) => c.index === g.index)) cuts.push(g);
  }
  return splitItem(item, cuts);
}

/** Puts text into cells: lines are divided at printed borders, each part goes where its middle lies. */
export function fillCells(g: Grid, items: readonly Item[]): void {
  const rowOf = (y: number) => indexIn(g.ys, y);
  const at = new Map<string, GridCell>();
  for (const c of g.cells) for (let r = c.r; r < c.r + c.rs; r++) for (let k = c.c; k < c.c + c.cs; k++) at.set(`${r},${k}`, c);
  for (const item of items) {
    const r = rowOf(item.cy);
    const borders = item.turned || item.line.vertical ? [] : g.xs.filter((_, c) => c > 0 && c < g.xs.length - 1 && at.get(`${r},${c - 1}`) !== at.get(`${r},${c}`));
    for (const part of cutAt(item, borders)) at.get(`${r},${indexIn(g.xs, (part.x0 + part.x1) / 2)}`)?.items.push(part);
  }
}

/** Interval of `edges` that holds `v`; values outside belong to the first or last one. */
export function indexIn(edges: readonly number[], v: number): number {
  let i = 0;
  while (i < edges.length - 2 && v >= edges[i + 1]!) i++;
  return i;
}

/** Items of a cell in reading order, as rows. */
export const cellRows = (items: readonly Item[]): Item[][] => visualRows(items).map((r) => r.items);
