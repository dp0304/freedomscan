/** Open stretches in the rows of a page: on a ruled or dotted line, or just room between two pieces of print. */
import type { Line } from "../layout/rules.ts";
import { type Box, freeRuns, type Ink, inkIn } from "./ink.ts";
import { holds, type Piece } from "./pieces.ts";
import type { Shapes } from "./shapes.ts";

export interface Run extends Box {
  /** Where the letters stand. */
  base: number;
  ruled: boolean;
  /** The line it is on; one line can hold several. */
  rule?: Line;
  cell: Box | null;
}

const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);

/** The lines to write on: not the borders of cells and boxes. */
export function writingLines(h: readonly Line[], s: Shapes): Line[] {
  const boxes = [...s.cells, ...s.combs, ...s.ticks];
  return h.filter((l) => !boxes.some((c) => (Math.abs(l.at - c.y0) < 6 || Math.abs(l.at - c.y1) < 6) && overlap(l.from, l.to, c.x0, c.x1) > 0.5 * Math.min(l.to - l.from, c.x1 - c.x0)));
}

/** The parts of a line with nothing standing on them. */
export function runsOnLines(lines: readonly Line[], ink: Ink, cells: readonly Box[], em: number): Run[] {
  return lines.flatMap((l) => {
    const cell = cells.find((c) => holds(c, (l.from + l.to) / 2, l.at)) ?? null;
    const bottom = l.at - Math.max(2, l.width / 2 + 1);
    // Room above, but not into the row before.
    let top = l.at - 0.62 * em;
    const runs = freeRuns(ink, l.from, l.to, top, bottom - 1, 0.8 * em);
    return runs.map(([x0, x1]): Run => {
      top = l.at - 0.62 * em;
      while (top > l.at - 1.5 * em && inkIn(ink, x0 + 2, top - 2, x1 - 2, top) < 3) top -= 2;
      return { x0, x1, y0: top, y1: l.at, base: l.at - Math.max(2, l.width), ruled: true, rule: l, cell };
    });
  });
}

const IDEOGRAPH = /[\u3400-\u9fff]/;

/** 「姓　　名」: the room between the letters of a label that is set as wide as the ones above it. `known`: whether forms ask for that. */
function inLabel(p: Piece, a: number, b: number, known: (label: string) => boolean): boolean {
  const row = p.glyphs.filter((g) => g.c.trim());
  const at = row.findIndex((g) => (g.x0 + g.x1) / 2 > (a + b) / 2);
  if (at < 1) return false;
  const gap = (i: number) => row[i]!.x0 - row[i - 1]!.x1;
  const own = gap(at);
  // As far to both sides as the letters stand about equally far apart.
  const even = (i: number) => i > 0 && i < row.length && IDEOGRAPH.test(row[i - 1]!.c) && IDEOGRAPH.test(row[i]!.c) && gap(i) < 3.3 * p.em && gap(i) > 0.5 * own && gap(i) < 2 * own;
  let [from, to] = [at - 1, at];
  if (!even(at)) return false;
  while (even(from)) from--;
  while (even(to + 1)) to++;
  const word = row.slice(from, to + 1).map((g) => g.c).join("");
  return word.length <= 6 && !/^[年月日時时分]+$/.test(word) && known(word);
}

/** Room in and behind the rows of text. `right`: how far the text of the page reaches. */
export function runsInText(pieces: readonly Piece[], ink: Ink, taken: readonly Box[], em: number, right: number, known: (label: string) => boolean): Run[] {
  const out: Run[] = [];
  for (const p of pieces) {
    if (p.x1 - p.x0 < 0.5 * em || p.y1 - p.y0 > 3 * em) continue;
    const [y0, y1] = [p.cy - 0.36 * p.em, p.cy + 0.36 * p.em];
    const limit = p.cell ? p.cell.x1 - 2 : right;
    const start = p.cell ? p.cell.x0 + 2 : Math.max(0, p.x0 - 6 * em);
    for (const [a, b] of freeRuns(ink, start, limit, y0, y1, 0.75 * em)) {
      const run: Run = { x0: a, x1: b, y0: p.cy - 0.62 * p.em, y1: p.cy + 0.5 * p.em, base: p.cy + 0.36 * p.em, ruled: false, cell: p.cell };
      // The room of a row belongs to its pieces once, and nothing else may stand there.
      if (out.some((o) => o.cell === run.cell && Math.abs(o.base - run.base) < 0.5 * em && overlap(o.x0, o.x1, a, b) > 0.5 * Math.min(b - a, o.x1 - o.x0))) continue;
      if (taken.some((t) => overlap(t.x0, t.x1, a, b) > 0.3 * Math.min(b - a, t.x1 - t.x0) && overlap(t.y0, t.y1, run.y0, run.y1) > 0.3 * em)) continue;
      if (inLabel(p, a, b, known)) continue;
      out.push(run);
    }
  }
  return out;
}

interface Near {
  c: string;
  x0: number;
  x1: number;
}

/** The printed characters next to a run: the last one before it and the first one behind it (`tight`: the next one belongs to the same word), and where the print of the row ends. */
export function neighbours(run: Run, pieces: readonly Piece[], em: number): { before: Near | null; after: (Near & { next: string; tight: boolean }) | null; end: number } {
  const y = run.base - 0.36 * em;
  const row = pieces.filter((p) => p.cell === run.cell && Math.abs(p.cy - y) < 0.75 * Math.max(em, p.em)).flatMap((p) => p.glyphs.filter((g) => g.c.trim() && g.c !== "_" && g.c !== "." && g.c !== "…").map((g) => ({ ...g, cy: p.cy }))).sort((a, b) => a.x0 - b.x0);
  const slack = 0.45 * em;
  let before: Near | null = null;
  let after: (Near & { next: string; tight: boolean }) | null = null;
  row.forEach((g, i) => {
    const mid = (g.x0 + g.x1) / 2;
    const next = row[i + 1];
    if (mid < run.x0 + slack && mid < (run.x0 + run.x1) / 2) before = g;
    else if (!after && mid > run.x1 - slack) after = { ...g, next: next?.c ?? "", tight: next !== undefined && next.x0 - g.x1 < 0.4 * em && /[\p{L}\d]/u.test(next.c) };
  });
  return { before, after, end: row[row.length - 1]?.x1 ?? run.x1 };
}
