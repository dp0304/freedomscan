/** Printed shapes to write in: boxes to tick, rows of small cells, cells of a table. All in analysis px. */
import { type Box, fatter, type Ink, inkIn, type Patch, patchesOf } from "./ink.ts";

export interface Tick extends Box {
  round: boolean;
}

/** Small cells side by side, one character each. The box is that of all of them. */
export interface Comb extends Box {
  cells: Box[];
}

export interface Shapes {
  ticks: Tick[];
  combs: Comb[];
  /** Everything else with a printed line on all four sides, from the smallest to the largest. */
  cells: Box[];
}

const share = (n: number, on: (i: number) => boolean): number => {
  const step = Math.max(1, Math.floor(n / 64));
  let hit = 0;
  let all = 0;
  for (let i = 0; i < n; i += step) {
    all++;
    if (on(i)) hit++;
  }
  return all ? hit / all : 0;
};

/** The weakest of the four sides: how much of it has print right outside the patch. Long lines sag a little in a photo. */
function outline(ink: Ink, b: Box): number {
  const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
  const reach = (n: number) => 3 + Math.min(8, 0.008 * n);
  const [rw, rh] = [reach(w), reach(h)];
  return Math.min(
    share(w, (i) => inkIn(ink, b.x0 + i, b.y0 - 3, b.x0 + i + 1, b.y0 + rw) > 0),
    share(w, (i) => inkIn(ink, b.x0 + i, b.y1 - rw, b.x0 + i + 1, b.y1 + 3) > 0),
    share(h, (i) => inkIn(ink, b.x0 - 3, b.y0 + i, b.x0 + rh, b.y0 + i + 1) > 0),
    share(h, (i) => inkIn(ink, b.x1 - rh, b.y0 + i, b.x1 + 3, b.y0 + i + 1) > 0),
  );
}

const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

/** `em`: size of the page's type. */
export function shapesOf(ink: Ink, em: number): Shapes {
  const paper = patchesOf(fatter(ink), ink.w, ink.h, 0);
  const print = patchesOf(ink.on, ink.w, ink.h, 1);
  const ticks: Tick[] = [];
  const small: Box[] = [];
  const cells: Box[] = [];
  for (const p of paper.list) {
    if (p.area < 9 || p.x0 <= 1 || p.y0 <= 1 || p.x1 >= ink.w - 1 || p.y1 >= ink.h - 1) continue;
    // Undo the fattening.
    const b: Box = { x0: p.x0 - 1, y0: p.y0 - 1, x1: p.x1 + 1, y1: p.y1 + 1 };
    const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
    if (w < 0.2 * em || h < 0.2 * em) continue;
    const filled = p.area / ((p.x1 - p.x0) * (p.y1 - p.y0));
    const tick = tickAt(ink, print.at, b, filled, em);
    if (tick) ticks.push(tick);
    else if (w > 0.6 * em && h > 0.9 * em && filled > 0.3 && outline(ink, b) > 0.86) {
      if (w < 2.1 * em && h < 2.8 * em && filled > 0.8 && w < 1.6 * h && inkIn(ink, b.x0 + 3, b.y0 + 3, b.x1 - 3, b.y1 - 3) < 6) small.push(b);
      else cells.push(b);
    }
  }
  const combs = combsOf(small, em);
  const used = new Set(combs.flatMap((c) => c.cells));
  // Rows of more than one line of small cells are a grid (a calendar, squared paper), no rows of characters: they stay cells. A narrow one alone is the inside of a letter.
  return { ticks, combs, cells: [...cells, ...small.filter((s) => !used.has(s) && s.x1 - s.x0 > 1.1 * em)].sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0)) };
}

/**
 * A box to tick is an outline that stands for itself, square or round. The mouth in 「台」 or 「吃」 is one
 * as well, but smaller and flat; a cell of a table hangs on its neighbours.
 */
function tickAt(ink: Ink, printAt: (x: number, y: number) => Patch | undefined, b: Box, filled: number, em: number): Tick | null {
  const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
  if (w > 1.9 * em || h > 1.9 * em || w < 0.78 * h || w > 1.28 * h || filled < 0.6) return null;
  // Its print: straight left from the middle.
  const y = Math.round((b.y0 + b.y1) / 2);
  let line: Patch | undefined;
  for (let x = Math.floor(b.x0) + 1; x >= b.x0 - 6 && !line; x--) line = printAt(x, y);
  if (!line) return null;
  const most = Math.max(5, 0.28 * em);
  if (b.x0 - line.x0 > most || b.y0 - line.y0 > most || line.x1 - b.x1 > most || line.y1 - b.y1 > most) return null;
  if (line.x1 < b.x1 || line.y1 < b.y1 || line.x0 > b.x0 || line.y0 > b.y0) return null;
  const size = Math.max(line.x1 - line.x0, line.y1 - line.y0);
  if (size < 0.4 * em) return null;
  // Something is written in it already.
  if (inkIn(ink, b.x0 + 0.3 * w, b.y0 + 0.3 * h, b.x1 - 0.3 * w, b.y1 - 0.3 * h) > 0.04 * w * h) return null;
  // The corners of the outline's box: print in a square, paper in a circle.
  const c = Math.max(2, 0.14 * size);
  const corner = (x: number, z: number) => inkIn(ink, x, z, x + c, z + c) / (c * c);
  const corners = (corner(line.x0, line.y0) + corner(line.x1 - c, line.y0) + corner(line.x0, line.y1 - c) + corner(line.x1 - c, line.y1 - c)) / 4;
  const round = corners < 0.3 && filled < 0.92;
  if (!round && corners < 0.3) return null;
  return { x0: line.x0, y0: line.y0, x1: line.x1, y1: line.y1, round };
}

function combsOf(small: readonly Box[], em: number): Comb[] {
  const left = small.slice().sort((a, b) => a.x0 - b.x0);
  const rows: Box[][] = [];
  while (left.length) {
    const row = [left.shift()!];
    for (let i = 0; i < left.length; i++) {
      const [a, b] = [row[row.length - 1]!, left[i]!];
      const width = row[0]!.x1 - row[0]!.x0;
      if (b.x0 - a.x1 > 0.42 * em || b.x0 < a.x1 - 2) continue;
      if (!near(a.y0, b.y0, 5) || !near(a.y1, b.y1, 5) || !near(width, b.x1 - b.x0, Math.max(4, 0.22 * width))) continue;
      row.push(b);
      left.splice(i--, 1);
    }
    if (row.length > 1) rows.push(row);
  }
  const boxes = rows.map((cells): Comb => ({ x0: cells[0]!.x0, y0: Math.min(...cells.map((c) => c.y0)), x1: cells[cells.length - 1]!.x1, y1: Math.max(...cells.map((c) => c.y1)), cells }));
  return boxes.filter((b) => boxes.filter((o) => near(o.x0, b.x0, 6) && near(o.x1, b.x1, 6)).length < 4);
}
