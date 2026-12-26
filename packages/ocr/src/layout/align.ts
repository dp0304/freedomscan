/**
 * Tables without (or with few) printed lines, found from blanks that go through several rows.
 *
 * All ways to divide the rows into tables and running text are compared: every blank between two
 * texts that continues a gutter counts for a table, a text that runs across a gutter counts against
 * it, and each table has a fixed cost so that a few accidental blanks do not make one.
 */
import { cutAt, coverage, type Grid, type GridCell } from "./grid.ts";
import type { Item } from "./items.ts";
import { type Piece, piecesOf, type Row } from "./rows.ts";
import type { Line } from "./rules.ts";
import { isBlankMark, isNumeric, median } from "./text.ts";

/** Rows [from, to] with the blanks between their columns. */
export interface AlignedTable {
  from: number;
  to: number;
  gutters: [number, number][];
}

/** Cost of a table, in blanks. */
const COST = 3.4;
const MIN_GUTTER = 0.55;

export function alignRows(rows: readonly Row[], em: number, rules: readonly Line[], left: number, right: number): AlignedTable[] {
  const q = 0.2 * em;
  const n = Math.max(1, Math.ceil((right - left) / q) + 2);
  const bin = (x: number) => Math.min(n, Math.max(0, Math.round((x - left) / q)));
  const R = rows.length;
  if (R < 2) return [];
  const own = rows.map(piecesOf);
  // Dot leaders and wide spaces inside running text are no reason to call it a table.
  const multi = own.map((p) => p.length > 1);
  const { pieces, joined } = withNeighbours(rows, own, em);
  const gaps = pieces.map((list) =>
    list.slice(1).flatMap((p, k): { a: number; b: number; w: number }[] => {
      const before = list[k]!;
      const wide = p.x0 - before.x1;
      const a = bin(before.x1);
      const b = bin(p.x0);
      // Numbers behind the blank speak for a column.
      return b > a ? [{ a, b, w: (wide >= 0.9 * em || (p.item !== before.item && wide >= 0.6 * em) ? 1 : 0.5) * (isNumeric(pieceText(p)) ? 1.3 : 1) }] : [];
    }),
  );
  const spans = pieces.map((list) => list.map((p): [number, number] => [bin(p.x0), Math.max(bin(p.x0) + 1, bin(p.x1))]));
  // A rule along the table right above a row or below it.
  const ruled = (y0: number, y1: number, x0: number, x1: number) => rules.some((l) => l.at > y0 && l.at < y1 && coverage([l], x0, x1) > 0.8);
  const parted = rows.map((r, i) => i > 0 && ruled(rows[i - 1]!.cy, r.cy, Math.min(r.items[0]!.x0, rows[i - 1]!.items[0]!.x0), Math.max(r.items[r.items.length - 1]!.x1, rows[i - 1]!.items[rows[i - 1]!.items.length - 1]!.x1)));

  const best = new Float64Array(R + 1);
  const from = new Int32Array(R + 1).fill(-1);
  const found: (AlignedTable["gutters"] | null)[] = new Array(R + 1).fill(null);
  const cover = new Uint16Array(n);
  const support = new Float32Array(n);
  const options: { i: number; j: number; score: number; gutters: AlignedTable["gutters"] }[][] = rows.map(() => []);
  for (let i = 0; i < R; i++) {
    if (!multi[i]) continue;
    cover.fill(0);
    support.fill(0);
    let count = 0;
    let mild = 0;
    let penalty = 0;
    let x0 = Infinity;
    let x1 = -Infinity;
    const pitch: number[] = [];
    for (let j = i; j < R; j++) {
      if (j > i) {
        const d = rows[j]!.cy - rows[j - 1]!.cy;
        const usual = median(pitch) || d;
        // Lines between the rows explain any distance.
        if (!parted[j]) {
          if (d > Math.max(3.4 * em, 2.6 * usual)) penalty += 2;
          else if (pitch.length > 1 && d > 1.65 * usual && d > 2 * em && mild < 2) {
            penalty += 1;
            mild++;
          }
        }
        if (d > 9 * em) break;
        pitch.push(d);
      }
      if (!multi[j]) continue;
      count++;
      x0 = Math.min(x0, pieces[j]![0]!.x0);
      x1 = Math.max(x1, pieces[j]![pieces[j]!.length - 1]!.x1);
      for (const [a, b] of spans[j]!) for (let x = a; x < b; x++) cover[x]!++;
      for (const g of gaps[j]!) for (let x = g.a; x < g.b; x++) support[x]! += g.w;
      if (j === i) continue;
      const g = guttersOf(cover, support, count, n);
      if (!g.length) continue;
      // A table starts and ends with a row that fills it: information above it often shares one gutter.
      if (gutterGaps(gaps[i]!, g) < 0.4 * g.length || gutterGaps(gaps[j]!, g) < 0.4 * g.length) continue;
      let score = -COST - penalty;
      for (let r = i; r <= j; r++) {
        // A blank counts once, however many empty columns it spans.
        if (multi[r]) score += gutterGaps(gaps[r]!, g);
        else if (!joined[r]) score -= 0.35;
        for (const [a, b] of spans[r]!) for (const e of g) if (a < e.a && b > e.b) score -= multi[r] ? 1 : 0.8;
      }
      const above = i > 0 ? rows[i - 1]!.y1 : rows[i]!.y0 - 3 * em;
      const below = j + 1 < R ? rows[j + 1]!.y0 : rows[j]!.y1 + 3 * em;
      if (ruled(above, rows[i]!.y0 + 0.2 * em, x0, x1)) score += 1;
      if (ruled(rows[j]!.y1 - 0.2 * em, below, x0, x1)) score += 1;
      if (score > 0) options[j]!.push({ i, j, score, gutters: g.map((e): [number, number] => [left + e.a * q, left + e.b * q]) });
    }
  }
  for (let j = 0; j < R; j++) {
    best[j + 1] = best[j]!;
    for (const o of options[j]!) {
      const v = best[o.i]! + o.score;
      if (v > best[j + 1]!) {
        best[j + 1] = v;
        from[j + 1] = o.i;
        found[j + 1] = o.gutters;
      }
    }
  }
  const out: AlignedTable[] = [];
  for (let j = R; j > 0; ) {
    if (from[j]! < 0) j--;
    else {
      out.push({ from: from[j]!, to: j - 1, gutters: found[j]! });
      j = from[j]!;
    }
  }
  return out.reverse().map((t, k, list) => {
    const after = list[k + 1]?.from ?? R;
    return withTotals(rows, withinRules(rows, t, list[k - 1]?.to ?? -1, after, rules, em), after, em);
  });
}

/**
 * Next to a cell of two lines a single line stands in the middle, so the texts of one table row are
 * at different heights. A lone text that reaches into the height of a row and stands in one of its
 * blanks speaks for the columns of that row.
 */
function withNeighbours(rows: readonly Row[], pieces: readonly Piece[][], em: number): { pieces: Piece[][]; joined: boolean[] } {
  const out = pieces.map((p) => p.slice());
  const joined = rows.map(() => false);
  rows.forEach((r, i) => {
    const p = pieces[i]!;
    if (p.length !== 1) return;
    let best = -1;
    let most = 0.12 * em;
    for (let j = Math.max(0, i - 2); j <= Math.min(rows.length - 1, i + 2); j++) {
      const o = rows[j]!;
      const over = Math.min(r.y1, o.y1) - Math.max(r.y0, o.y0);
      if (pieces[j]!.length > 1 && over > most) [best, most] = [j, over];
    }
    if (best < 0) return;
    const [x0, x1] = [p[0]!.x0, p[0]!.x1];
    if (pieces[best]!.some((q) => q.x0 < x1 + 0.6 * em && q.x1 > x0 - 0.6 * em)) return;
    joined[i] = true;
    // The second line of the same cell adds nothing new.
    if (out[best]!.some((q) => q.x0 < x1 + 0.6 * em && q.x1 > x0 - 0.6 * em)) return;
    out[best]!.push(p[0]!);
    out[best]!.sort((a, b) => a.x0 - b.x0);
  });
  return { pieces: out, joined };
}

/** Sums under a table fill only a few of its columns: a number that lines up with the numbers above, and a word. */
function withTotals(rows: readonly Row[], t: AlignedTable, after: number, em: number): AlignedTable {
  const own = rows.slice(t.from, t.to + 1);
  const ends = own.flatMap((r) => piecesOf(r).filter((p) => isNumeric(pieceText(p))).map((p) => p.x1));
  const pitch = median(own.slice(1).map((r, i) => r.cy - own[i]!.cy));
  let { to } = t;
  while (to + 1 < after) {
    const r = rows[to + 1]!;
    const p = piecesOf(r);
    if (r.cy - rows[to]!.cy > Math.max(1.5 * pitch, 2.4 * em) || p.length < 2) break;
    const sums = p.filter((x) => isNumeric(pieceText(x)));
    if (!sums.length || !sums.every((x) => ends.filter((e) => Math.abs(e - x.x1) < 0.45 * em).length >= Math.min(2, own.length - 1))) break;
    to++;
  }
  return { ...t, to };
}

/** Rows between the outer lines of a table belong to it, also title rows that fill only a few columns. */
function withinRules(rows: readonly Row[], t: AlignedTable, before: number, after: number, rules: readonly Line[], em: number): AlignedTable {
  const own = rows.slice(t.from, t.to + 1);
  const x0 = Math.min(...own.map((r) => r.items[0]!.x0));
  const x1 = Math.max(...own.map((r) => r.items[r.items.length - 1]!.x1));
  const across = rules.filter((l) => l.from < x0 + 1.5 * em && l.to > x1 - 1.5 * em && l.at > rows[t.from]!.y0 - 7 * em && l.at < rows[t.to]!.y1 + 7 * em);
  // Lines of one table have the same ends; they may be much wider than its centred columns.
  const lines = across.filter((l) => across.filter((o) => Math.abs(o.from - l.from) < 0.7 * em && Math.abs(o.to - l.to) < 0.7 * em).length > 1);
  if (lines.length < 2) return t;
  let { from, to } = t;
  const top = lines.filter((l) => l.at < rows[from]!.cy && l.at > rows[from]!.cy - 6 * em).map((l) => l.at);
  const bottom = lines.filter((l) => l.at > rows[to]!.cy && l.at < rows[to]!.cy + 6 * em).map((l) => l.at);
  const wide = (r: Row) => r.items.some((i) => i.x1 - i.x0 > 0.8 * (x1 - x0));
  if (top.length) {
    let first = from;
    while (first - 1 > before && rows[first - 1]!.cy > Math.min(...top) && !wide(rows[first - 1]!)) first--;
    // Titles stand over several columns; "Date: …" and "Receipt No: …" above the goods of a receipt do not.
    const titles = rows.slice(first, from).flatMap((r) => r.items);
    const over = new Set(titles.map((i) => t.gutters.filter(([a, b]) => (a + b) / 2 < (i.x0 + i.x1) / 2).length));
    if (over.size > 1 && !titles.some((i) => /[：:]\s*\S/.test(i.text))) from = first;
  }
  if (bottom.length) while (to + 1 < after && rows[to + 1]!.cy < Math.max(...bottom) && !wide(rows[to + 1]!)) to++;
  return { from, to, gutters: t.gutters };
}

/** Blanks of a row that lie on a gutter. */
function gutterGaps(row: readonly { a: number; b: number; w: number }[], gutters: readonly Gutter[]): number {
  let n = 0;
  for (const r of row) {
    for (const g of gutters) {
      if (Math.min(r.b, g.b) - Math.max(r.a, g.a) >= 0.5 * (g.b - g.a)) {
        n += r.w;
        break;
      }
    }
  }
  return n;
}

interface Gutter {
  a: number;
  b: number;
}

function guttersOf(cover: Uint16Array, support: Float32Array, rows: number, n: number): Gutter[] {
  const tolerance = rows >= 6 ? Math.ceil(rows * 0.1) : rows >= 4 ? 1 : 0;
  const least = Math.max(1.5, 0.3 * rows);
  const wide = Math.ceil(MIN_GUTTER / 0.2);
  const out: Gutter[] = [];
  const take = (a: number, b: number) => {
    let s = 0;
    for (let x = a; x < b; x++) if (support[x]! > s) s = support[x]!;
    if (s < least) return;
    // Only where the blank is supported: next to the edge of a ragged column it is wider for some rows.
    while (a < b - wide && support[a]! < 0.5 * s) a++;
    while (b > a + wide && support[b - 1]! < 0.5 * s) b--;
    out.push({ a, b });
  };
  for (let x = 0; x < n; ) {
    if (cover[x]! > tolerance || !support[x]) {
      x++;
      continue;
    }
    let e = x;
    while (e < n && cover[e]! <= tolerance && support[e]) e++;
    if (e - x >= wide) {
      // Blank in every row? Several such stretches: a column that is rarely filled lies between them.
      const free: [number, number][] = [];
      for (let k = x; k < e; ) {
        if (cover[k]) {
          k++;
          continue;
        }
        let m = k;
        while (m < e && !cover[m]) m++;
        if (m - k >= wide) free.push([k, m]);
        k = m;
      }
      let most = 0;
      if (free.length > 1) for (let k = free[0]![1]; k < free[free.length - 1]![0]; k++) most = Math.max(most, cover[k]!);
      if (free.length > 1 && (most >= 2 || rows <= 4)) for (const [a, b] of free) take(a, b);
      else if (free.length) {
        const f = free.reduce((p, r) => (r[1] - r[0] > p[1] - p[0] ? r : p));
        take(f[0], f[1]);
      } else {
        let low = Infinity;
        for (let k = x; k < e; k++) low = Math.min(low, cover[k]!);
        let a = x;
        while (cover[a]! > low) a++;
        let b = e;
        while (cover[b - 1]! > low) b--;
        if (b - a >= wide) take(a, b);
      }
    }
    x = e;
  }
  return out;
}

/** A text of the table with the columns it stands in. */
interface Part {
  item: Item;
  c0: number;
  c1: number;
}

/** Turns aligned rows into a grid. `rules`: printed lines inside or around the table. */
export function buildAligned(all: readonly Row[], t: AlignedTable, em: number, rules: readonly Line[]): Grid {
  const rows = all.slice(t.from, t.to + 1);
  const { gutters } = t;
  const middles = gutters.map(([a, b]) => (a + b) / 2);
  const columns = gutters.length + 1;
  const parts = rows.map((r) => {
    const list = r.items.flatMap((item) => cutAtGutters(item, gutters));
    const homes = list.map((p) => middles.filter((m) => m < (p.x0 + p.x1) / 2).length);
    return list.map((p, i): Part => {
      const home = homes[i]!;
      let [c0, c1] = [home, home];
      gutters.forEach(([a, b], k) => {
        const w = 0.3 * (b - a);
        if (p.x0 < a + w && p.x1 > b - w) {
          c0 = Math.min(c0, k);
          c1 = Math.max(c1, k + 1);
        }
      });
      // Two texts of one row do not share a cell: a box that only just reaches over the edge stays in its column.
      for (const h of homes) {
        if (h > home) c1 = Math.min(c1, h - 1);
        else if (h < home) c0 = Math.max(c0, h + 1);
      }
      return { item: p, c0, c1 };
    });
  });
  const x0 = Math.min(...rows.flatMap((r) => r.items.map((i) => i.x0)));
  const x1 = Math.max(...rows.flatMap((r) => r.items.map((i) => i.x1)));
  const inner = rules.filter((l) => l.at > rows[0]!.y0 - 1.6 * em && l.at < rows[rows.length - 1]!.y1 + 1.6 * em && l.to > x0 && l.from < x1);
  const long = inner.filter((l) => coverage([l], x0, x1) > 0.75);

  const groups = logicalRows(rows, parts, columns, em, long);
  const ys: number[] = [];
  const top = Math.min(...rows.slice(...groups[0]!).map((r) => r.y0));
  // A line close to the first or last row is the edge of the table.
  const above = long.filter((l) => l.at <= top + 0.1 * em && l.at > top - 1.25 * em && !all.some((r) => r.cy > l.at && r.cy < top)).map((l) => l.at);
  ys.push(above.length ? Math.max(...above) : top - 0.35 * em);
  for (let k = 1; k < groups.length; k++) {
    const above = Math.max(...rows.slice(...groups[k - 1]!).map((r) => r.y1));
    const below = Math.min(...rows.slice(...groups[k]!).map((r) => r.y0));
    const line = long.find((l) => l.at > above - 0.3 * em && l.at < below + 0.3 * em);
    ys.push(line ? line.at : (above + below) / 2);
  }
  const end = Math.max(...rows.slice(...groups[groups.length - 1]!).map((r) => r.y1));
  const below = long.filter((l) => l.at >= end - 0.1 * em && l.at < end + 1.25 * em && !all.some((r) => r.cy < l.at && r.cy > end)).map((l) => l.at);
  ys.push(below.length ? Math.min(...below) : end + 0.35 * em);
  const outer = long.filter((l) => l.from < x0 + em && l.to > x1 - em);
  // A text that reaches far into the gutter still stands in its own column.
  const own = parts.flat();
  const borders = middles.map((m, k) => {
    const a = Math.max(-Infinity, ...own.filter((p) => p.c1 === k).map((p) => p.item.x1)) + 0.25 * em;
    const b = Math.min(Infinity, ...own.filter((p) => p.c0 === k + 1).map((p) => p.item.x0)) - 0.25 * em;
    return a < b ? Math.min(b, Math.max(a, m)) : m;
  });
  const xs = [Math.min(x0 - 0.3 * em, ...outer.map((l) => l.from)), ...borders, Math.max(x1 + 0.3 * em, ...outer.map((l) => l.to))];

  const cells: GridCell[] = [];
  groups.forEach(([a, b], r) => {
    const list = parts.slice(a, b).flat();
    // Texts that run over several columns first, so that they keep their place.
    for (const p of list.slice().sort((m, n) => n.c1 - n.c0 - (m.c1 - m.c0) || m.c0 - n.c0)) {
      const hit = cells.find((c) => c.r === r && p.c0 < c.c + c.cs && p.c1 >= c.c);
      if (hit) hit.items.push(p.item);
      else cells.push({ r, c: p.c0, rs: 1, cs: p.c1 - p.c0 + 1, items: [p.item] });
    }
  });
  const grid: Grid = { xs, ys, h: ys.map((y) => xs.slice(1).map((x, c) => coverage(inner.filter((l) => Math.abs(l.at - y) < 0.45 * em), xs[c]!, x) > 0.6)), v: groups.map(() => xs.map(() => false)), cells, headerRows: 0, aligned: true };
  const rule = long.map((l) => l.at).find((y) => y > ys[0]! + 0.5 * em && y < ys[ys.length - 1]! - 0.5 * em);
  if (rule !== undefined) {
    const r = ys.findIndex((y) => Math.abs(y - rule) < 0.45 * em);
    if (r > 0 && r <= 3 && r < groups.length) grid.headerRows = r;
  }
  spanHeaders(grid, inner.filter((l) => !long.includes(l)), em);
  dropEmptyTitleRow(grid);
  for (let r = 0; r < grid.ys.length - 1; r++) for (let c = 0; c < columns; c++) {
    if (!grid.cells.some((k) => r >= k.r && r < k.r + k.rs && c >= k.c && c < k.c + k.cs)) grid.cells.push({ r, c, rs: 1, cs: 1, items: [] });
  }
  grid.cells.sort((a, b) => a.r - b.r || a.c - b.c);
  return grid;
}

function cutAtGutters(item: Item, gutters: readonly [number, number][]): Item[] {
  const at: number[] = [];
  for (const [a, b] of gutters) {
    let best = 0;
    let x = 0;
    for (const g of item.gaps) {
      const o = Math.min(b, g.x1) - Math.max(a, g.x0);
      if (o > best) {
        best = o;
        x = (Math.max(a, g.x0) + Math.min(b, g.x1)) / 2;
      }
    }
    if (best > 0) at.push(x);
  }
  return at.length ? cutAt(item, at) : [item];
}

/** Which lines of print make up one row of the table: [from, to) of `rows`. */
function logicalRows(rows: readonly Row[], parts: readonly Part[][], columns: number, em: number, rules: readonly Line[]): [number, number][] {
  const R = rows.length;
  const gap = (r: number) => rows[r]!.cy - rows[r - 1]!.cy;
  const ruleBefore = (r: number) => rules.some((l) => l.at > rows[r - 1]!.cy + 0.3 * em && l.at < rows[r]!.cy - 0.3 * em);
  const texts = Array.from({ length: columns }, (_, c) => parts.flatMap((p) => p.filter((x) => x.c0 === c && x.c1 === c).map((x) => x.item.text)));
  const number = texts.map((t) => t.length >= 2 && t.filter((s) => isNumeric(s) || isBlankMark(s)).length >= 0.55 * t.length);
  const filled = parts.map((p) => p.reduce((s, x) => s + x.c1 - x.c0 + 1, 0));
  const usual = filled.slice().sort((a, b) => b - a)[Math.floor(R * 0.3)]!;
  const separators = Array.from({ length: R - 1 }, (_, i) => ruleBefore(i + 1)).filter(Boolean).length;
  const anchor = parts.map((p, r) => filled[r]! >= Math.max(2, 0.55 * usual) || p.some((x) => x.c0 === x.c1 && number[x.c0] && isNumeric(x.item.text)));
  // Lines between most rows: they decide.
  if (separators >= 2 && separators >= 0.7 * (anchor.filter(Boolean).length - 1)) {
    const out: [number, number][] = [];
    let from = 0;
    for (let r = 1; r <= R; r++) if (r === R || ruleBefore(r)) {
      out.push([from, r]);
      from = r;
    }
    return out;
  }
  const steps: number[] = [];
  let last = -1;
  anchor.forEach((a, r) => {
    if (!a) return;
    if (last >= 0) steps.push(rows[r]!.cy - rows[last]!.cy);
    last = r;
  });
  const step = median(steps) || 2 * em;
  const columnsOf = (r: number) => new Set(parts[r]!.flatMap((x) => Array.from({ length: x.c1 - x.c0 + 1 }, (_, k) => x.c0 + k)));
  const disjoint = (a: number, b: number) => {
    const s = columnsOf(a);
    return ![...columnsOf(b)].some((c) => s.has(c));
  };
  const tight = (d: number, size: number) => d <= Math.max(1.05 * size, Math.min(1.75 * size, 0.88 * step));
  const out: [number, number][] = [];
  for (let r = 0; r < R; r++) {
    const prev = out[out.length - 1];
    const size = rows[r]!.size;
    if (prev && r < R && !ruleBefore(r)) {
      const d = gap(r);
      // Cells centred next to a cell with two lines: their text stands between those lines.
      if (d < 0.95 * size && disjoint(r - 1, r)) {
        prev[1] = r + 1;
        continue;
      }
      const crossing = parts[r]!.some((x) => x.c1 > x.c0);
      const below = r + 1 < R && !ruleBefore(r + 1) ? gap(r + 1) : Infinity;
      const own = columnsOf(r);
      const wraps = parts.slice(prev[0], prev[1]).some((p) => p.some((x) => own.has(x.c0)));
      if (!anchor[r] && !crossing && wraps && tight(d, size) && d <= below * 1.15) {
        prev[1] = r + 1;
        continue;
      }
      // The first line of a cell whose neighbours are centred: it belongs to the row that follows.
      const before = r - 1 >= prev[0] && !anchor[r - 1] && prev[1] - prev[0] === 1 && r >= 1 && anchor[r] && d < 0.95 * size * 1.05;
      if (before) {
        prev[1] = r + 1;
        continue;
      }
    }
    out.push([r, r + 1]);
  }
  return out;
}

/** Titles over several columns are shown by a line under them, single titles stand at half height. */
function spanHeaders(g: Grid, segments: readonly Line[], em: number): void {
  if (g.headerRows < 2) return;
  for (const c of g.cells) {
    if (c.r >= g.headerRows - 1 || !c.items.length) continue;
    const bottom = g.ys[c.r + 1]!;
    const x = (c.items[0]!.x0 + c.items[0]!.x1) / 2;
    const under = segments.find((l) => Math.abs(l.at - bottom) < 0.8 * em && l.from < x && l.to > x);
    if (!under) continue;
    const covered = g.xs.slice(1).flatMap((e, k) => (coverage([under], g.xs[k]! + 0.4 * em, e - 0.4 * em) > 0.5 ? [k] : []));
    if (!covered.length) continue;
    const from = Math.min(c.c, covered[0]!);
    const to = Math.max(c.c + c.cs - 1, covered[covered.length - 1]!);
    if (g.cells.some((o) => o !== c && o.r === c.r && o.c <= to && o.c + o.cs - 1 >= from)) continue;
    c.c = from;
    c.cs = to - from + 1;
  }
  // A title alone in its column fills all title rows.
  for (let c = 0; c < g.xs.length - 1; c++) {
    const own = g.cells.filter((k) => k.r < g.headerRows && c >= k.c && c < k.c + k.cs);
    if (own.length === 1 && own[0]!.cs === 1) {
      own[0]!.r = 0;
      own[0]!.rs = g.headerRows;
    }
  }
}

/** Titles centred between the two lines of their neighbours stood in a row of their own; now that they span both, it is empty. */
function dropEmptyTitleRow(g: Grid): void {
  for (let r = 0; g.headerRows > 1 && r < g.headerRows; r++) {
    if (g.cells.some((c) => c.r === r && c.rs === 1 && c.items.length) || !g.cells.some((c) => c.r <= r && c.r + c.rs > r && c.items.length)) continue;
    g.cells = g.cells.filter((c) => !(c.r === r && c.rs === 1));
    for (const c of g.cells) {
      if (c.r <= r && c.r + c.rs > r) c.rs--;
      else if (c.r > r) c.r--;
    }
    g.ys.splice(r === 0 ? 1 : r, 1);
    g.h.splice(r === 0 ? 1 : r, 1);
    g.v.splice(r, 1);
    g.headerRows--;
    r--;
  }
}

export const pieceText = (p: Piece): string => Array.from(p.item.text).slice(p.from, p.to).join("").trim();
