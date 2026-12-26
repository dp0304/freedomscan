/** Input of all functions here (OCR pages or a string) in one form, with boxes for places in it. */
import type { Box } from "@freedomscan/schema";
import { boxForPageRange, pageText, sameRow, toDocLines, type DocLine } from "../util/ocr.ts";
import type { TextPage, TextSpan } from "./types.ts";

/** One piece of a visual row: an OCR line, or a cell of a text line. */
export interface Cell {
  page: number;
  text: string;
  /** Offset in the page text. */
  start: number;
}

export interface Doc {
  pages: { page: number; text: string }[];
  /** What stands side by side on the page, left to right; label and amount are often two OCR lines. */
  rows(): Cell[][];
  /** All pages as one text, separated by a form feed; for whole-document statistics. */
  all: string;
  span(page: number, start: number, end: number): TextSpan;
  box(page: number, start: number, end: number): Box | undefined;
}

export function toDoc(input: string | readonly TextPage[]): Doc {
  const source: readonly TextPage[] = typeof input === "string" ? [{ page: 1, text: input }] : input;
  const pages = source.map((p) => ({ page: p.page, text: pageText({ page: p.page, text: p.text, lines: p.lines ?? [] }) }));
  let known: DocLine[] | undefined;
  const lines = (): DocLine[] => (known ??= toDocLines(source.map((p) => ({ page: p.page, text: p.text, lines: p.lines ?? [] }))));
  const box = (page: number, start: number, end: number): Box | undefined => (source.some((p) => p.lines?.length) ? boxForPageRange(lines(), page, start, end) : undefined);
  const rows = (): Cell[][] => {
    const out: Cell[][] = [];
    const seen = new Set<DocLine>();
    for (const l of lines()) {
      if (seen.has(l) || l.pageOffset < 0) continue;
      const row = l.box ? [l, ...lines().filter((x) => !seen.has(x) && x.pageOffset >= 0 && sameRow(l, x))].sort((a, b) => a.box![0] - b.box![0]) : [l];
      const cells: Cell[] = [];
      for (const x of row) {
        seen.add(x);
        // Tabs and wide gaps separate the cells of a table row.
        each(/[^\t]+?(?=\t|\s{3,}|$)/g, x.text, (m) => {
          const t = m[0].trim();
          if (t) cells.push({ page: x.page, text: t, start: x.pageOffset + m.index + m[0].indexOf(t) });
        });
      }
      if (cells.length) out.push(cells);
    }
    return out;
  };
  return {
    pages,
    rows,
    all: pages.map((p) => p.text).join("\f"),
    box,
    span(page, start, end) {
      const text = pages.find((p) => p.page === page)!.text.slice(start, end);
      const b = box(page, start, end);
      return { page, start, end, text, ...(b ? { box: b } : {}) };
    },
  };
}

/** All matches of a global regular expression. */
export function each(re: RegExp, s: string, fn: (m: RegExpExecArray) => void): void {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  let m: RegExpExecArray | null;
  while ((m = g.exec(s))) {
    fn(m);
    if (m[0].length === 0) g.lastIndex++;
  }
}

/** Start of the line that contains `i`. */
export const lineStart = (s: string, i: number): number => s.lastIndexOf("\n", i - 1) + 1;
/** End of the line that contains `i` (without the newline). */
export function lineEnd(s: string, i: number): number {
  const e = s.indexOf("\n", i);
  return e < 0 ? s.length : e;
}

/** Edit distance with swaps of neighbours counted as one; stops counting above `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  const x = Array.from(a);
  const y = Array.from(b);
  if (Math.abs(x.length - y.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) v = Math.min(v, before[j - 2]! + 1);
      cur.push(v);
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    before = prev;
    prev = cur;
  }
  return prev[y.length]!;
}
