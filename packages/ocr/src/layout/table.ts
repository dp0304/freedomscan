/** Grid → table block: text, alignment, style and borders of every cell. */
import { findLast } from "../compat.ts";
import { unionBounds } from "../geometry.ts";
import { textWidth } from "../metrics.ts";
import type { Bounds, Rgb, TableBlock, TableCell, TextStyle } from "../types.ts";
import type { Frame } from "./frame.ts";
import { cellRows, type Grid, type GridCell } from "./grid.ts";
import type { Item } from "./items.ts";
import { markOf } from "./marks.ts";
import { mendMarks } from "./numbers.ts";
import { CJK_CHAR, isBlankMark, isNumeric, joinText, median, wordAtStart } from "./text.ts";
import { visible } from "./visible.ts";

export type Draft<T> = Omit<T, "id" | "place">;

/** Style of several lines: the usual size, bold only when all of it is. */
export function commonStyle(items: readonly Item[], fallback = 12): TextStyle {
  if (!items.length) return { size: fallback, bold: false, family: "sans" };
  const longest = items.reduce((a, b) => (b.text.length > a.text.length ? b : a));
  const size = median(items.flatMap((i) => new Array<number>(Math.min(20, i.text.length) + 1).fill(i.size)));
  return { ...longest.style, size, bold: items.every((i) => i.style.bold) };
}

/** Pieces on one line: set apart by a blank, except inside CJK text. */
export function joinPieces(items: readonly Item[]): string {
  let out = "";
  items.forEach((i, k) => {
    const prev = items[k - 1];
    const close = prev && i.x0 - prev.x1 < 0.7 * i.size && CJK_CHAR.test(out[out.length - 1] ?? "") && CJK_CHAR.test(i.text[0] ?? "");
    out += (prev && !close ? " " : "") + i.text;
  });
  return out;
}

const firstWord = (s: string): string => (CJK_CHAR.test(s[0] ?? "") ? s[0]! : wordAtStart(s));

/** Text of a cell. Wrapped lines are joined, lines that end early or stand well apart keep their break. */
function cellText(rows: readonly Item[][], edge: number): string {
  let out = "";
  // What reaches past the column shows that there was room: a letterhead above a table without lines.
  const right = Math.max(edge, ...rows.flat().map((i) => i.x1));
  rows.forEach((r, k) => {
    const text = joinPieces(r);
    const prev = rows[k - 1];
    if (!prev) {
      out = text;
      return;
    }
    const end = prev[prev.length - 1]!;
    const room = right - end.x1;
    const word = firstWord(text);
    const need = CJK_CHAR.test(word) ? 1.9 * end.size : (textWidth(word, end.style) + 0.4) * end.size;
    // An account number or a date under a name is a line of its own.
    const code = /^[\d*xX][\d\s*xX./:()-]{5,}$/.test(text) && !/\d$/.test(out);
    const apart = Math.min(...r.map((i) => i.y0)) - Math.max(...prev.map((i) => i.y1)) > 1.1 * end.size;
    const wrapped = room < need && !apart && !markOf(text) && !/[：:。]$/.test(out) && !code;
    out = wrapped ? joinText(out, text) : `${out}\n${text}`;
  });
  return out;
}

type Align = TableCell["align"];

interface Offset {
  left: number;
  right: number;
  em: number;
  number: boolean;
}

/**
 * How texts stand in their cells: the side on which their edges line up. Texts of one length line up
 * on both; then the title of the column tells (`head`), and numbers are taken for right-aligned.
 */
function alignOf(list: readonly Offset[], head?: Offset): Align | null {
  if (!list.length) return null;
  const em = median(list.map((l) => l.em));
  const spread = (v: number[]) => {
    const m = median(v);
    return v.reduce((s, x) => s + Math.min(Math.abs(x - m), 3 * em), 0) / v.length;
  };
  const l = list.map((x) => x.left);
  const r = list.map((x) => x.right);
  const c = list.map((x) => (x.left - x.right) / 2);
  const [ml, mr] = [median(l), median(r)];
  const number = list.filter((x) => x.number).length > 0.6 * list.length;
  const middle = Math.abs(ml - mr) <= Math.max(0.55 * em, 0.12 * (ml + mr)) && ml > 0.75 * em;
  const [sl, sr, sc] = [spread(l), spread(r), spread(c)];
  if (list.length >= 3 && Math.max(sl, sr) > Math.min(sl, sr, sc) + 0.12 * em) {
    if (sc < 0.7 * Math.min(sl, sr) && Math.abs(median(c)) < 0.9 * em) return "center";
    return sr < sl - 0.02 * em || (number && sr <= sl) ? "right" : "left";
  }
  // Two numbers of different length that end at the same place.
  if (list.length === 2 && number && sl > 0.12 * em && sr < 0.06 * em) return "right";
  const side = head && sharedSide(head, ml, mr, em);
  if (side) return side;
  if (list.length >= 3 && number && !middle) return "right";
  if (middle) return "center";
  return mr < ml - 0.6 * em && mr < 1.6 * em ? "right" : "left";
}

/** The side on which a title and the texts below it meet; null when they do not, or meet on both sides. */
function sharedSide(h: Offset, left: number, right: number, em: number): Align | null {
  const side = meets(h, left, right, em);
  return side === "both" ? null : side;
}

function meets(h: Offset, left: number, right: number, em: number): Align | "both" | null {
  const l = Math.abs(h.left - left);
  const r = Math.abs(h.right - right);
  const c = Math.abs(h.left - h.right - (left - right)) / 2;
  const best = Math.min(l, r, c);
  if (best > 0.4 * em) return null;
  if (Math.max(l, r) < 0.45 * em) return "both";
  return best === c ? "center" : best === r ? "right" : "left";
}

/** Single cells that measure bold among plain ones (or the reverse) are misreadings; whole rows and columns are meant. */
function evenWeight(cells: readonly TableCell[], g: Grid, headerRows: number): void {
  const vote = (list: readonly TableCell[], share: number, bold: boolean): boolean => {
    const weight = (b: boolean) => list.filter((c) => c.style.bold === b).reduce((s, c) => s + Math.min(12, c.text.length), 0);
    return weight(bold) >= share * (weight(true) + weight(false));
  };
  const text = cells.filter((c) => c.text);
  const rows = new Map<number, TableCell[]>();
  const columns = new Map<number, TableCell[]>();
  for (const c of text) {
    rows.set(c.row, [...(rows.get(c.row) ?? []), c]);
    if (c.row >= headerRows) columns.set(c.column, [...(columns.get(c.column) ?? []), c]);
  }
  const strong = (list: readonly TableCell[] | undefined, share: number) => !!list && list.length > 1 && vote(list, share, true);
  const boldRow = new Set([...rows].filter(([r, list]) => strong(list, r < headerRows ? 0.35 : 0.75)).map(([r]) => r));
  const boldColumn = new Set([...columns].filter(([, list]) => strong(list, 0.7)).map(([c]) => c));
  const small = g.cells.length < 6;
  for (const c of text) {
    const bold = boldRow.has(c.row) || (c.row >= headerRows && boldColumn.has(c.column)) || (small && c.style.bold) || (rows.get(c.row)!.length === 1 && c.style.bold);
    if (bold !== c.style.bold) c.style = { ...c.style, bold };
  }
}

/**
 * A table is set in one face, and its cells mostly in one size. A few digits do not show either
 * exactly, so short texts take over what most of the table has. Titles can differ from the body.
 */
function evenType(cells: readonly TableCell[], headerRows: number): void {
  const letters = (c: TableCell) => Math.min(20, c.text.replace(/\s/g, "").length);
  for (const cjk of [true, false]) {
    const group = cells.filter((c) => c.text && CJK_CHAR.test(c.text) === cjk);
    const share = (family: TextStyle["family"]) => group.reduce((s, c) => s + (c.style.family === family ? letters(c) : 0), 0);
    const family = share("serif") > share("sans") ? "serif" : "sans";
    for (const c of group) if (c.style.family !== family && c.style.family !== "mono" && letters(c) < 20) c.style = { ...c.style, family };
  }
  for (const part of [cells.filter((c) => c.text && c.row < headerRows), cells.filter((c) => c.text && c.row >= headerRows)]) {
    const long = part.filter((c) => letters(c) >= 4);
    const size = median((long.length ? long : part).flatMap((c) => new Array<number>(letters(c)).fill(c.style.size)));
    const off = (c: TableCell) => (letters(c) < 3 ? 0.4 : letters(c) < 8 ? 0.25 : letters(c) < 20 ? 0.18 : 0.1);
    for (const c of part) if (Math.abs(c.style.size / size - 1) < off(c)) c.style = { ...c.style, size };
  }
}

export function tableBlock(g: Grid, frame: Frame, take: (items: readonly Item[]) => number[], em: number, fillOf?: (box: Bounds, text?: boolean) => Rgb | undefined): Draft<TableBlock> {
  const rows = g.ys.length - 1;
  const columns = g.xs.length - 1;
  const texts = new Map<GridCell, Item[][]>(g.cells.map((c) => [c, cellRows(c.items)]));
  // In columns without lines the longest text shows how wide the column is.
  const extent = Array.from({ length: columns }, (_, c) => {
    const own = g.cells.filter((k) => k.c === c && k.cs === 1).flatMap((k) => k.items);
    return g.aligned && own.length ? [Math.min(...own.map((i) => i.x0)), Math.max(...own.map((i) => i.x1))] : [g.xs[c]!, g.xs[c + 1]!];
  });
  const headerRows = g.headerRows || headerRowsOf(g, texts);
  const offsets = (c: GridCell) => {
    const left = extent[c.c]![0]!;
    const right = extent[c.c + c.cs - 1]![1]!;
    return texts.get(c)!.map((r) => ({ left: r[0]!.x0 - left, right: right - r[r.length - 1]!.x1, em: r[0]!.size, number: isNumeric(joinPieces(r)) }));
  };
  const body = Array.from({ length: columns }, (_, c) => g.cells.filter((k) => k.c === c && k.cs === 1 && k.r >= headerRows && k.items.length).flatMap(offsets));
  const titles = Array.from({ length: columns }, (_, c) => findLast(g.cells, (k) => k.c === c && k.cs === 1 && k.r < headerRows && k.items.length));
  const byColumn = body.map((list, c) => alignOf(list, titles[c] && offsets(titles[c])[0]));
  const cells = g.cells.map((c): TableCell => {
    const own = texts.get(c)!;
    const box: Bounds = [g.xs[c.c]!, g.ys[c.r]!, g.xs[c.c + c.cs]!, g.ys[c.r + c.rs]!];
    const off = offsets(c);
    const list = body[c.c]!;
    // A title stands like the column under it, if one of their edges meets.
    const side = c.cs === 1 && c.r < headerRows && off.length === 1 && list.length ? meets(off[0]!, median(list.map((o) => o.left)), median(list.map((o) => o.right)), off[0]!.em) : null;
    const titled = side === "both" ? byColumn[c.c] : side;
    let align: Align = (c.cs === 1 && c.r >= headerRows ? byColumn[c.c] : titled) ?? alignOf(off) ?? "left";
    if (off.length && !titled) {
      // A cell that clearly stands elsewhere is not bent to its column.
      const [l, r] = [Math.min(...off.map((o) => o.left)), Math.min(...off.map((o) => o.right))];
      const size = off[0]!.em;
      if (align === "left" && l > 2 * size + r) align = r < 1.6 * size ? "right" : "center";
      else if (align === "right" && r > 2 * size + l) align = "left";
      else if (align === "center" && Math.abs(l - r) > 2.5 * size && !g.aligned) align = l < r ? "left" : "right";
    }
    const pad = Math.max(0.2 * em, Math.min(0.8 * em, ...off.map((o) => Math.max(o.left, 0))));
    const top = own.length ? Math.min(...own[0]!.map((i) => i.y0)) - box[1] : 0;
    const bottom = own.length ? box[3] - Math.max(...own[own.length - 1]!.map((i) => i.y1)) : 0;
    const items = own.flat();
    const bounds = frame.bounds(box);
    let fill = fillOf?.(box);
    const style = commonStyle(items, em);
    // Heavy dark type can fill most of a small cell; then what surrounds the text is the colour.
    if (fill && items.length && Math.max(...fill) < 130 && !(style.color && Math.min(...style.color) > 150)) fill = fillOf?.([Math.min(...items.map((i) => i.x0)), Math.min(...items.map((i) => i.y0)), Math.max(...items.map((i) => i.x1)), Math.max(...items.map((i) => i.y1))], true);
    return {
      row: c.r,
      column: c.c,
      rowSpan: c.rs,
      columnSpan: c.cs,
      text: cellText(own, (g.aligned ? extent[c.c + c.cs - 1]![1]! : box[2]) - (g.aligned ? 0 : pad)),
      lines: take(items),
      box: bounds,
      align,
      valign: Math.abs(top - bottom) < 0.7 * em || !own.length ? "middle" : top < bottom ? "top" : "bottom",
      style: visible(style, fill),
      borders: {
        top: every(c.cs, (k) => g.h[c.r]![c.c + k]!),
        right: every(c.rs, (k) => g.v[c.r + k]![c.c + c.cs]!),
        bottom: every(c.cs, (k) => g.h[c.r + c.rs]![c.c + k]!),
        left: every(c.rs, (k) => g.v[c.r + k]![c.c]!),
      },
      confidence: items.length ? items.reduce((s, i) => s + i.line.confidence, 0) / items.length : 1,
      ...(fill ? { fill } : {}),
      ...(items.length && items.every((i) => i.turned) && !frame.vertical ? { vertical: true as const } : {}),
    };
  });
  evenWeight(cells, g, headerRows);
  evenType(cells, headerRows);
  const printedText = new Set(g.cells.flatMap((c, k) => (c.items.some((i) => i.line.style) ? [cells[k]!] : [])));
  mendMarks(cells, headerRows, (c) => printedText.has(c));
  const filled = cells.filter((c) => c.text);
  const sides = cells.flatMap((c) => Object.values(c.borders));
  const printed = sides.filter(Boolean).length / Math.max(1, sides.length);
  const edge = (v: number, along: "x" | "y") => {
    const b = frame.bounds(along === "x" ? [v, g.ys[0]!, v, g.ys[rows]!] : [g.xs[0]!, v, g.xs[columns]!, v]);
    return frame.vertical === (along === "y") ? (b[0] + b[2]) / 2 : (b[1] + b[3]) / 2;
  };
  return {
    type: "table",
    box: unionBounds(cells.map((c) => c.box)),
    confidence: filled.length ? filled.reduce((s, c) => s + c.confidence, 0) / filled.length : 1,
    rows,
    columns,
    cells,
    rowEdges: g.ys.map((y) => edge(y, "y")),
    columnEdges: g.xs.map((x) => edge(x, "x")),
    headerRows,
    ruling: printed > 0.85 ? "full" : printed > 0.05 ? "partial" : "none",
  };
}

const every = (n: number, f: (k: number) => boolean): boolean => {
  for (let k = 0; k < n; k++) if (!f(k)) return false;
  return true;
};

/** Title rows: words above columns of numbers, or a bold row above plain ones. */
function headerRowsOf(g: Grid, texts: ReadonlyMap<GridCell, Item[][]>): number {
  const rows = g.ys.length - 1;
  const columns = g.xs.length - 1;
  if (rows < 2 || columns < 2) return 0;
  const first = g.cells.filter((c) => c.r === 0);
  const height = Math.max(...first.map((c) => c.rs));
  const depth = first.some((c) => c.cs > 1 && c.cs < columns && g.cells.some((k) => k.r === 1 && k.c >= c.c && k.c < c.c + c.cs)) ? Math.max(2, height) : height;
  if (depth >= rows || first.some((c) => c.cs === columns)) return 0;
  const head = g.cells.filter((c) => c.r < depth);
  const text = (c: GridCell) => (texts.get(c) ?? []).map((r) => r.map((i) => i.text).join("")).join("");
  const isValue = (s: string) => (isNumeric(s) && s.length > 2 && !/^(19|20)\d\d年?度?$/.test(s)) || /^[A-Z]{1,5}[-/]?\d{3,}[-/\dA-Z]*$/.test(s);
  if (head.filter((c) => text(c)).length < 0.6 * head.length || head.some((c) => isValue(text(c)))) return 0;
  const bold = (list: GridCell[]) => {
    const items = list.flatMap((c) => c.items);
    return items.length ? items.filter((i) => i.style.bold).length / items.length : 0;
  };
  const body = g.cells.filter((c) => c.r >= depth);
  if (bold(head) > 0.75 && bold(body) < 0.45) return depth;
  // Forms alternate labels and values: their labels are not titles of columns.
  let numbers = 0;
  let labels = 0;
  for (let c = 0; c < columns; c++) {
    const own = body.filter((k) => k.c === c && k.cs === 1).map(text).filter((s) => s && !isBlankMark(s));
    if (own.length >= 1 && own.filter(isNumeric).length >= 0.6 * own.length) numbers++;
    if (own.some((s) => /[：:]$/.test(s))) labels++;
  }
  const merged = body.filter((c) => c.cs > 1).length;
  return numbers >= Math.max(1, 0.2 * columns) && !labels && merged <= 0.3 * (rows - depth) * columns ? depth : 0;
}
