/** Tables with printed borders: lines that meet form a grid, and the grid says which cells are merged. */
import type { Bounds } from "../types.ts";
import { type AlignedTable, alignRows, buildAligned } from "./align.ts";
import { cellsOf, coverage, fillCells, type Grid } from "./grid.ts";
import { type Item, splitDown } from "./items.ts";
import { isAcross, type Row, visualRows } from "./rows.ts";
import type { Line, Rules } from "./rules.ts";
import { isNumeric, median } from "./text.ts";

export interface RuledResult {
  tables: Grid[];
  /** Text that is not in a table. */
  rest: Item[];
  /** Boxes with nothing but text inside: a frame around a paragraph. */
  frames: Bounds[];
  /** Lines that belong to a table or frame. */
  used: Set<Line>;
}

type Shade = (x0: number, x1: number, y: number) => readonly [number, number];

interface Edge {
  at: number;
  lines: Line[];
}

/** Lines at (nearly) the same position. */
function edgesOf(lines: readonly Line[], tolerance: number): Edge[] {
  const out: Edge[] = [];
  for (const l of lines.slice().sort((a, b) => a.at - b.at)) {
    const last = out[out.length - 1];
    if (last && l.at - last.at <= tolerance) {
      const w = last.lines.reduce((s, x) => s + x.to - x.from, 0);
      const n = l.to - l.from;
      last.at = (last.at * w + l.at * n) / (w + n);
      last.lines.push(l);
    } else out.push({ at: l.at, lines: [l] });
  }
  return out;
}

/** `shade`: how dark and how bright the page is at height y between x0 and x1 (without the extremes). */
export function ruledTables(items: readonly Item[], rules: Rules, em: number, shade?: Shade): RuledResult {
  const tol = 0.4 * em;
  const flat = items.filter(isAcross);
  const lines = [
    ...rules.h.filter((l) => l.to - l.from >= 1.4 * em && !throughLine(l, flat)).map((l) => ({ l, h: true })),
    ...rules.v.filter((l) => l.to - l.from >= 1.1 * em && !throughWords(l, flat)).map((l) => ({ l, h: false })),
  ];
  const parent = lines.map((_, i) => i);
  const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a]!)));
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const a = lines[i]!;
    const b = lines[j]!;
    if (a.h === b.h) continue;
    const [h, v] = a.h ? [a.l, b.l] : [b.l, a.l];
    if (h.at >= v.from - tol && h.at <= v.to + tol && v.at >= h.from - tol && v.at <= h.to + tol) parent[find(j)] = find(i);
  }
  const groups = new Map<number, typeof lines>();
  lines.forEach((l, i) => {
    const root = find(i);
    const g = groups.get(root);
    if (g) g.push(l);
    else groups.set(root, [l]);
  });

  const out: RuledResult = { tables: [], rest: items.slice(), frames: [], used: new Set() };
  const sorted = [...groups.values()].filter((g) => g.length >= 3 && g.some((l) => l.h) && g.some((l) => !l.h)).sort((a, b) => b.length - a.length);
  for (const g of sorted) {
    let grid = gridOf(g.filter((l) => l.h).map((l) => l.l), g.filter((l) => !l.h).map((l) => l.l), em);
    if (!grid) continue;
    const box: Bounds = [grid.xs[0]!, grid.ys[0]!, grid.xs[grid.xs.length - 1]!, grid.ys[grid.ys.length - 1]!];
    const inside = out.rest.filter((i) => {
      const x = (i.x0 + i.x1) / 2;
      return x > box[0] - tol && x < box[2] + tol && i.cy > box[1] - 0.2 * em && i.cy < box[3] + 0.2 * em;
    });
    if (inside.length < 2 && grid.cells.length > 1) continue;
    openAtNumbers(grid, inside);
    fillCells(grid, inside);
    if (!isUsed(grid)) continue;
    if (shade && grid.cells.length > 1) grid = splitAtShade(grid, em, shade);
    const tables = sections(grid).flatMap((s) => subdivide(s, em, rules.h));
    if (!tables.length) {
      out.frames.push(box);
      for (const l of g) out.used.add(l.l);
      continue;
    }
    const taken = new Set<Item["line"]>();
    // Items cut at a gutter stand for the one they come from.
    for (const t of tables) for (const c of t.cells) for (const own of c.items) for (let i: Item | undefined = own; i; i = i.whole) taken.add(i.line);
    // Sections that are plain text go back to the page.
    const loose = grid.cells.flatMap((c) => c.items).filter((i) => !taken.has(i.line));
    const own = new Set(inside);
    out.rest = [...out.rest.filter((i) => !own.has(i)), ...loose];
    out.tables.push(...tables);
    for (const l of g) out.used.add(l.l);
  }
  return out;
}

/** Digits stacked in tight rows line up to a stroke. A border may touch a word now and then, but it does not run through them. */
function throughWords(l: Line, items: readonly Item[]): boolean {
  let cut = 0;
  for (const i of items) {
    const over = Math.min(i.y1, l.to) - Math.max(i.y0, l.from);
    // The ink next to a line was cut away with it, so a stroke at the edge of a word lies just outside of it.
    const e = 0.13 * i.size;
    if (over <= 0 || l.at < i.x0 - e || l.at > i.x1 + e) continue;
    if (i.gaps.some((g) => l.at > g.x0 + e && l.at < g.x1 - e)) continue;
    cut += over;
  }
  return cut > 0.28 * (l.to - l.from);
}

/**
 * The rim of a stamp in line with a border further up looks like more of that border. A real one has
 * the text on its two sides apart; none runs through the middle of a number or a word.
 */
function openAtNumbers(g: Grid, items: readonly Item[]): void {
  let open = false;
  g.v.forEach((row, r) => {
    for (let c = 1; c < row.length - 1; c++) {
      if (!row[c]) continue;
      const x = g.xs[c]!;
      row[c] = !items.some((i) => isAcross(i) && i.cy > g.ys[r]! && i.cy < g.ys[r + 1]! && x > i.x0 + 0.35 * i.size && x < i.x1 - 0.35 * i.size && inWord(i, x));
      open ||= !row[c];
    }
  });
  if (open) g.cells = cellsOf(g.ys.length - 1, g.xs.length - 1, g.h, g.v);
}

/** Whether `x` lies between two digits or two letters that stand as close as they do in one word. */
function inWord(i: Item, x: number): boolean {
  if (i.gaps.some((g) => x > g.x0 - 0.35 * i.size && x < g.x1 + 0.35 * i.size)) return false;
  const { spans } = i.line;
  const chars = Array.from(i.text);
  const at = (k: number): number => i.left + ((spans[2 * k]! + spans[2 * k + 1]!) / 2) * (i.right - i.left);
  const next = chars.findIndex((_, k) => k > 0 && at(k) > x);
  if (next < 1 || (i.blanks?.[next] ?? 0) > 0.4 * i.size) return false;
  const [a, b] = [chars[next - 1]!, chars[next]!];
  return (/[\d.,]/.test(a) && /[\d.,]/.test(b)) || (/[a-z]/i.test(a) && /[a-z]/.test(b));
}

/** A stroke through the middle of a line of text: struck out, or the bars of its letters. */
function throughLine(l: Line, items: readonly Item[]): boolean {
  let cut = 0;
  for (const i of items) {
    const h = i.y1 - i.y0;
    if (l.at < i.y0 + 0.25 * h || l.at > i.y1 - 0.25 * h) continue;
    cut += Math.max(0, Math.min(i.x1, l.to) - Math.max(i.x0, l.from));
  }
  return cut > 0.4 * (l.to - l.from);
}

/** Codes, charts and patterns have boxes too, but hardly anything is written in them. An empty form has at least its titles. */
function isUsed(g: Grid): boolean {
  if (g.cells.length === 1) return true;
  const filled = g.cells.filter((c) => c.items.length);
  if (filled.length < 2) return false;
  if (filled.length >= 0.25 * g.cells.length) return true;
  const share = (key: "r" | "c", k: number) => {
    const all = g.cells.filter((c) => c[key] === k);
    return all.length > 1 && all.filter((c) => c.items.length).length >= 0.6 * all.length;
  };
  return g.ys.some((_, r) => share("r", r)) || g.xs.some((_, c) => share("c", c));
}

function gridOf(hs: Line[], vs: Line[], em: number): Grid | null {
  const tol = 0.35 * em;
  let ye = edgesOf(hs, tol);
  let xe = edgesOf(vs, tol);
  // Tables open at the sides or cut off at the edge of the page: the lines across tell how far they reach.
  const reach = (list: readonly Line[], side: "from" | "to", at: number, sign: 1 | -1) => {
    const over = list.filter((l) => sign * (l[side] - at) > 1.1 * em);
    if (over.length < 2 && over.length < list.length) return null;
    return over.length ? over.map((l) => l[side]).sort((a, b) => a - b)[over.length >> 1]! : null;
  };
  const left = reach(hs, "from", xe[0]!.at, -1);
  const right = reach(hs, "to", xe[xe.length - 1]!.at, 1);
  const top = reach(vs, "from", ye[0]!.at, -1);
  const bottom = reach(vs, "to", ye[ye.length - 1]!.at, 1);
  if (left !== null) xe = [{ at: left, lines: [] }, ...xe];
  if (right !== null) xe = [...xe, { at: right, lines: [] }];
  if (top !== null) ye = [{ at: top, lines: [] }, ...ye];
  if (bottom !== null) ye = [...ye, { at: bottom, lines: [] }];
  if (xe.length < 2 || ye.length < 2) return null;

  // Edges that never separate two cells are strokes of something else.
  for (let again = true; again; ) {
    again = false;
    for (const [mine, other] of [[xe, ye], [ye, xe]] as const) {
      for (let k = 1; k < mine.length - 1; k++) {
        const e = mine[k]!;
        const real = other.slice(1).some((o, i) => coverage(e.lines, other[i]!.at, o.at) >= 0.55);
        if (real) continue;
        mine.splice(k--, 1);
        again = true;
      }
    }
  }
  const rows = ye.length - 1;
  const columns = xe.length - 1;
  const h = ye.map((e) => xe.slice(1).map((x, c) => coverage(e.lines, xe[c]!.at, x.at) >= 0.55));
  const v = ye.slice(1).map((y, r) => xe.map((e) => coverage(e.lines, ye[r]!.at, y.at) >= 0.55));
  return { xs: xe.map((e) => e.at), ys: ye.map((e) => e.at), h, v, cells: cellsOf(rows, columns, h, v), headerRows: 0, aligned: false };
}

/** A part of the grid: rows [r0, r1), without column edges that no longer separate anything. */
function sliceRows(g: Grid, r0: number, r1: number): Grid {
  const inside = g.cells.filter((c) => c.r >= r0 && c.r < r1);
  const last = g.xs.length - 1;
  const keep = g.xs.map((_, c) => c === 0 || c === last || inside.some((x) => x.c === c || x.c + x.cs === c));
  const at = (c: number) => keep.slice(0, c).filter(Boolean).length;
  const columns = g.xs.map((_, c) => c).filter((c) => keep[c]);
  return {
    ...g,
    xs: columns.map((c) => g.xs[c]!),
    ys: g.ys.slice(r0, r1 + 1),
    h: g.h.slice(r0, r1 + 1).map((row) => columns.slice(0, -1).map((c, i) => row.slice(c, columns[i + 1]).every(Boolean))),
    v: g.v.slice(r0, r1).map((row) => columns.map((c) => row[c]!)),
    cells: inside.map((c) => ({ ...c, r: c.r - r0, c: at(c.c), cs: at(c.c + c.cs) - at(c.c) })),
  };
}

/**
 * Forms and invoices stack boxes with different columns inside one frame. A line across the whole
 * width divides them when no column goes on below it.
 */
function sections(g: Grid): Grid[] {
  const rows = g.ys.length - 1;
  const inner = (r: number): Set<number> => {
    const s = new Set<number>();
    for (const c of g.cells) if (c.r <= r && r < c.r + c.rs && c.c > 0) s.add(c.c);
    return s;
  };
  const across = (r: number) => g.cells.every((c) => c.r + c.rs <= r || c.r >= r);
  const cuts: number[] = [];
  let above = new Set<number>();
  for (let r = 0; r < rows; r++) {
    const own = inner(r);
    if (r > 0 && across(r) && own.size && above.size && ![...own].some((c) => above.has(c))) {
      // Rows without columns stay with what stands above them.
      cuts.push(r);
      above = own;
    } else if (own.size) above = r > 0 && !across(r) ? new Set([...above, ...own]) : own;
  }
  return [0, ...cuts].map((r, i, all) => sliceRows(g, r, all[i + 1] ?? rows));
}

/** Rows and columns inside the boxes that no line shows. */
function subdivide(g: Grid, em: number, rules: readonly Line[]): Grid[] {
  const rows = g.ys.length - 1;
  const columns = g.xs.length - 1;
  // Boxes over the whole width with aligned text inside: a table of their own.
  const parts: Grid[] = [];
  let from = 0;
  const flush = (to: number) => {
    if (to > from) parts.push(sliceRows(g, from, to));
    from = to;
  };
  for (let r = 0; r < rows; r++) {
    const wide = g.cells.find((c) => c.r === r && c.rs === 1 && c.cs === columns);
    if (!wide || wide.items.reduce((n, i) => n + i.gaps.length + 1, 0) < 4) continue;
    const nested = nestedTable(wide.items, [g.xs[0]!, g.ys[r]!, g.xs[columns]!, g.ys[r + 1]!], em, rules);
    if (!nested) continue;
    flush(r);
    parts.push(nested);
    from = r + 1;
  }
  flush(rows);
  return parts.map((p) => splitItemRows(p, em)).filter((p) => p.cells.length > 1);
}

function nestedTable(items: readonly Item[], box: Bounds, em: number, rules: readonly Line[]): Grid | null {
  const rows = visualRows(items.filter(isAcross));
  const found = alignRows(rows, em, [], box[0], box[2]).filter((t) => t.gutters.length >= 2);
  if (!found.length) return null;
  const best = found.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
  const covered = rows.slice(best.from, best.to + 1).reduce((s, r) => s + r.items.length, 0);
  if (covered < 0.6 * items.length) return null;
  // The whole box is the table: lines above and below it are title rows and remarks.
  const whole: AlignedTable = { ...best, from: 0, to: rows.length - 1 };
  const grid = buildAligned(rows, whole, em, rules.filter((l) => l.at > box[1] + 0.5 * em && l.at < box[3] - 0.5 * em));
  const last = { r: grid.ys.length - 1, c: grid.xs.length - 1 };
  grid.xs[0] = box[0];
  grid.ys[0] = box[1];
  grid.xs[last.c] = box[2];
  grid.ys[last.r] = box[3];
  grid.h[0]!.fill(true);
  grid.h[last.r]!.fill(true);
  for (const r of grid.v) r[0] = r[last.c] = true;
  return grid;
}

/**
 * Invoices list their items in one tall row: the lines of the number columns stand at the same
 * heights. Each of these heights becomes a row; wrapped names stay with the row they began in.
 */
function splitItemRows(g: Grid, em: number): Grid {
  let out = g;
  for (let r = 0; r < out.ys.length - 1; r++) {
    const cells = out.cells.filter((c) => c.r === r && c.rs === 1 && c.cs === 1);
    if (cells.length < 3 || out.ys[r + 1]! - out.ys[r]! < 2.6 * em) continue;
    const rows = visualRows(cells.flatMap((c) => c.items.filter(isAcross)));
    if (rows.length < 2) continue;
    const anchors = anchorRows(rows, cells.map((c) => new Set(c.items)));
    if (anchors.length < 2) continue;
    out = divideRow(out, r, bordersBetween(rows, anchors));
    r += anchors.length - 1;
  }
  return out;
}

/** Rows that most of the number columns share. */
function anchorRows(rows: readonly Row[], columns: readonly ReadonlySet<Item>[]): number[] {
  const at = columns.map((c) => rows.flatMap((r, i) => (r.items.some((x) => c.has(x)) ? [i] : [])));
  const numeric = columns.filter((c, k) => {
    const texts = [...c].map((i) => i.text);
    return at[k]!.length >= 2 && texts.filter(isNumeric).length >= 0.6 * texts.length;
  });
  if (numeric.length < 2) return [];
  return rows.flatMap((r, i) => (numeric.filter((c) => r.items.some((x) => c.has(x))).length >= 2 ? [i] : []));
}

function bordersBetween(rows: readonly Row[], anchors: readonly number[]): number[] {
  const out: number[] = [];
  for (let k = 1; k < anchors.length; k++) {
    // Lines between two number rows go with the one above.
    const next = rows[anchors[k]!]!;
    const last = rows[anchors[k]! - 1]!;
    out.push((last.y1 + next.y0) / 2);
  }
  return out;
}

/**
 * A dark title row over white ones needs no line between them: where the ground changes across the
 * whole table, a new row begins. Text makes a row of pixels darker or brighter, the ground both.
 */
function splitAtShade(g: Grid, em: number, shade: Shade): Grid {
  let out = g;
  const [x0, x1] = [g.xs[0]! + 0.2 * em, g.xs[g.xs.length - 1]! - 0.2 * em];
  for (let r = 0; r < out.ys.length - 1; r++) {
    const [top, bottom] = [out.ys[r]!, out.ys[r + 1]!];
    if (bottom - top < 2.2 * em) continue;
    // Close to the borders their own ink is seen.
    const ys: number[] = [];
    for (let y = top + 0.25 * em; y < bottom - 0.25 * em; y += Math.max(1, 0.06 * em)) ys.push(y);
    const v = ys.map((y) => shade(x0, x1, y));
    const change = (i: number, k: 0 | 1) => median(v.slice(i, i + near).map((s) => s[k])) - median(v.slice(i - near, i).map((s) => s[k]));
    const near = Math.max(2, Math.round((0.7 * em) / (ys[1]! - ys[0]!)));
    const at: number[] = [];
    for (let i = near; i < v.length - near; i++) {
      const [dark, bright] = [change(i, 0), change(i, 1)];
      if (dark * bright <= 0 || Math.min(Math.abs(dark), Math.abs(bright)) < 24) continue;
      // The step that fits best; light text on a dark row is bright for a moment, too.
      const before = median(v.slice(i - near, i).map((s) => s[1]));
      const to = Math.min(v.length, i + 2 * near);
      let k = i;
      let least = Infinity;
      for (let e = i - near; e <= to; e++) {
        let off = 0;
        for (let j = i - near; j < to; j++) off += Math.abs(v[j]![1] - (j < e ? before : before + bright));
        if (off < least) [least, k] = [off, e];
      }
      at.push(ys[Math.min(k, ys.length - 1)]!);
      i = Math.max(i, k + near - 1);
    }
    if (!at.length) continue;
    out = divideRow(out, r, at, true);
    r += at.length;
  }
  return out;
}

/** `all`: cells over several columns are divided too, not only stretched. */
function divideRow(g: Grid, r: number, at: readonly number[], all = false): Grid {
  const n = at.length;
  const ys = [...g.ys.slice(0, r + 1), ...at, ...g.ys.slice(r + 1)];
  const edges = [g.ys[r]!, ...at, g.ys[r + 1]!];
  const blank = g.h[0]!.map(() => false);
  const cells = g.cells.flatMap((c) => {
    if (c.r > r) return [{ ...c, r: c.r + n }];
    if (c.r !== r || c.rs > 1) return [c.r + c.rs > r ? { ...c, rs: c.rs + n } : c];
    const items = c.items.flatMap((i) => (i.line.vertical ? splitDown(i, at) : [i]));
    const parts = edges.slice(1).map((y, k) => ({ ...c, r: r + k, items: items.filter((i) => (k === 0 || i.cy >= edges[k]!) && (k === n || i.cy < y)) }));
    // A cell over several columns may only be as wide as that because of rows above or below. With a line in
    // nearly every row it is a column like the others.
    if (c.cs > 1 && !all && parts.filter((p) => p.items.length).length < Math.max(2, 0.75 * parts.length)) return [{ ...c, rs: n + 1 }];
    return parts;
  });
  return {
    ...g,
    ys,
    h: [...g.h.slice(0, r + 1), ...at.map(() => blank.slice()), ...g.h.slice(r + 1)],
    v: [...g.v.slice(0, r), ...edges.slice(1).map(() => g.v[r]!.slice()), ...g.v.slice(r + 1)],
    cells: cells.sort((a, b) => a.r - b.r || a.c - b.c),
  };
}
