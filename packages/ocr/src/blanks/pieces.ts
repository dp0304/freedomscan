/** The print of a page as pieces of lines: cut where a line runs from one cell into the next, with the place of every character. */
import type { Frame } from "../layout/frame.ts";
import { frameBox } from "../layout/items.ts";
import type { TextLine } from "../types.ts";
import type { Box } from "./ink.ts";

export interface Glyph {
  c: string;
  x0: number;
  x1: number;
}

export interface Piece extends Box {
  text: string;
  glyphs: Glyph[];
  cy: number;
  /** Type size. */
  em: number;
  /** The smallest cell it stands in. */
  cell: Box | null;
}

export const middle = (b: Box): [number, number] => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
export const holds = (b: Box, x: number, y: number): boolean => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;

/** Text boxes of the recognizer are a third higher than the type in them. */
const LOOSE = 1.35;

export function linesOf(lines: readonly TextLine[], frame: Frame, k: number): Piece[] {
  return lines.map((l) => {
    const [x0, y0, x1, y1] = frameBox(l, frame).map((v) => v * k) as [number, number, number, number];
    const glyphs = Array.from(l.text, (c, i): Glyph => ({ c, x0: x0 + (l.spans[2 * i] ?? 0) * (x1 - x0), x1: x0 + (l.spans[2 * i + 1] ?? 1) * (x1 - x0) }));
    return { text: l.text, glyphs, x0, y0, x1, y1, cy: (y0 + y1) / 2, em: (y1 - y0) / LOOSE, cell: null };
  });
}

/** Type size of most of the text. */
export function pageEm(lines: readonly Piece[]): number {
  const v = lines.filter((l) => l.x1 - l.x0 > l.y1 - l.y0).map((l) => ({ v: l.em, n: l.glyphs.length })).sort((a, b) => a.v - b.v);
  let left = v.reduce((s, l) => s + l.n, 0) / 2;
  for (const l of v) if ((left -= l.n) <= 0) return l.v;
  return 20;
}

/** Cut where a line runs into the next cell, and where the recognizer took two texts side by side for one line. `cells` from the smallest to the largest. */
export function inCells(lines: readonly Piece[], cells: readonly Box[]): Piece[] {
  const out: Piece[] = [];
  for (const l of lines) {
    const home = (g: Glyph): Box | null => cells.find((c) => holds(c, (g.x0 + g.x1) / 2, l.cy)) ?? null;
    let from = 0;
    const flush = (to: number, cell: Box | null) => {
      const glyphs = l.glyphs.slice(from, to);
      while (glyphs.length && !glyphs[0]!.c.trim()) glyphs.shift();
      while (glyphs.length && !glyphs[glyphs.length - 1]!.c.trim()) glyphs.pop();
      if (glyphs.length) out.push({ ...l, glyphs, text: glyphs.map((g) => g.c).join(""), x0: glyphs[0]!.x0, x1: glyphs[glyphs.length - 1]!.x1, cell });
      from = to;
    };
    let cell: Box | null = null;
    let end = l.x0;
    l.glyphs.forEach((g, i) => {
      if (!g.c.trim()) return;
      const c = home(g);
      if (i > from && (c !== cell || g.x0 - end > 1.8 * l.em) && l.glyphs.slice(from, i).some((x) => x.c.trim())) flush(i, cell);
      cell = c;
      end = g.x1;
    });
    flush(l.glyphs.length, cell);
  }
  return out;
}

/** Signs a recognizer writes for what is no text: dots of a leader, underscores, boxes. */
const FILLER = /[_＿.．…‥·・⋯﹍\-–—□☐▢◻○◯〇◦●■☑✓\s]/;
export const isFiller = (c: string): boolean => FILLER.test(c);

/** Boxes around what is really printed: the recognizer's box of a line also covers the blanks in it. */
export function printBoxes(lines: readonly Piece[]): Box[] {
  return lines.flatMap((l) => {
    const out: Box[] = [];
    for (const g of l.glyphs) {
      if (isFiller(g.c)) continue;
      const last = out[out.length - 1];
      if (last && g.x0 - last.x1 < 0.5 * l.em) last.x1 = g.x1;
      else out.push({ x0: g.x0, y0: l.y0, x1: g.x1, y1: l.y1 });
    }
    return out;
  });
}

const IDEOGRAPH = /[\u3400-\u9fff]/;
const CJK = /[\u2e80-\u9fff\uac00-\ud7a3]/;

/** What stands at the left of a point on the same row, up to a gap wider than `gap` or to one of the `stops`. */
export function textBefore(pieces: readonly Piece[], x: number, y: number, cell: Box | null, stops: readonly Box[], em: number, first = 1.8, gap = 1.25): { text: string; x0: number } | null {
  const row = pieces
    .filter((p) => p.cell === cell && Math.abs(p.cy - y) < 0.72 * Math.max(em, p.em) && p.x0 < x)
    .flatMap((p) => p.glyphs.filter((g) => (g.x0 + g.x1) / 2 < x).map((g) => ({ ...g, em: p.em })))
    .sort((a, b) => b.x0 - a.x0);
  const taken: typeof row = [];
  let edge = x;
  const wall = Math.max(-Infinity, ...stops.filter((s) => s.x1 <= x + 2 && y > s.y0 - 0.4 * em && y < s.y1 + 0.4 * em).map((s) => s.x1));
  for (const g of row) {
    if ((g.x0 + g.x1) / 2 < wall) break;
    // Dots and underscores belong to the blank.
    if (!taken.length && isFiller(g.c)) {
      if (g.c.trim()) edge = Math.min(edge, g.x0);
      continue;
    }
    if (!g.c.trim()) {
      taken.push(g);
      continue;
    }
    // 「電　　話」 is one word, set as wide as the labels above it.
    const word = taken.filter((t) => t.c.trim() && !/[:：]/.test(t.c));
    const spread = word.length > 0 && word.length < 3 && word.every((t) => IDEOGRAPH.test(t.c)) && IDEOGRAPH.test(g.c);
    if (edge - g.x1 > (word.length ? (spread ? 3.3 : gap) * Math.max(em, g.em) : first * em)) break;
    taken.push(g);
    edge = g.x0;
  }
  const text = join(taken.reverse(), em);
  return text ? { text, x0: edge } : null;
}

/** What stands at the right of a point on the same row. */
export function textAfter(pieces: readonly Piece[], x: number, y: number, cell: Box | null, stops: readonly Box[], em: number, first = 1.2, gap = 1.1): { text: string; x1: number } | null {
  const row = pieces
    .filter((p) => p.cell === cell && Math.abs(p.cy - y) < 0.72 * Math.max(em, p.em) && p.x1 > x)
    .flatMap((p) => p.glyphs.filter((g) => (g.x0 + g.x1) / 2 > x).map((g) => ({ ...g, em: p.em })))
    .sort((a, b) => a.x0 - b.x0);
  const taken: typeof row = [];
  let edge = x;
  const wall = Math.min(Infinity, ...stops.filter((s) => s.x0 >= x - 2 && y > s.y0 - 0.4 * em && y < s.y1 + 0.4 * em).map((s) => s.x0));
  for (const g of row) {
    if ((g.x0 + g.x1) / 2 > wall) break;
    if (!taken.length && isFiller(g.c)) continue;
    if (!g.c.trim()) {
      taken.push(g);
      continue;
    }
    if (g.x0 - edge > (taken.length ? gap * Math.max(em, g.em) : first * em)) break;
    taken.push(g);
    edge = g.x1;
  }
  while (taken.length && isFiller(taken[taken.length - 1]!.c)) taken.pop();
  return taken.length ? { text: join(taken, em), x1: edge } : null;
}

const LATIN = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\d]/u;

/** Characters → text. Between words the recognizer's own spaces count, and gaps no letter leaves. */
function join(glyphs: readonly Glyph[], em: number): string {
  let out = "";
  let last: Glyph | null = null;
  let space = false;
  for (const g of glyphs) {
    if (!g.c.trim()) {
      space = true;
      continue;
    }
    if (last && (space || g.x0 - last.x1 > 0.5 * em) && (LATIN.test(last.c) || LATIN.test(g.c) || /[.,:;)]/.test(last.c)) && !(IDEOGRAPH.test(last.c) && IDEOGRAPH.test(g.c))) out += " ";
    out += g.c;
    last = g;
    space = false;
  }
  return out.trim();
}

const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);

/** Whether `next` is the line right below `p`, of the same paragraph. The first line may hang out with its number. */
export const nextLine = (p: Piece, next: Piece): boolean => p !== next && p.cell === next.cell && Math.abs(p.em - next.em) < 0.25 * p.em && next.cy - p.cy > 0.8 * p.em && next.cy - p.cy < 1.8 * p.em && next.x0 - p.x0 > -0.6 * p.em && next.x0 - p.x0 < 2.5 * p.em;

/** Lines of a text that goes on below: what stands at their end is no label of a place beside it. */
export const runningOn = (pieces: readonly Piece[]): Set<Piece> => new Set(pieces.filter((p) => p.glyphs.length > 45 && !/[:：.。?？]\s*$/.test(p.text) && pieces.some((q) => nextLine(p, q))));

const opened = (text: string): number => (text.match(/[（(]/g)?.length ?? 0) - (text.match(/[）)]/g)?.length ?? 0);

/** "1 Name. An entry is required (see page 3)." asks with its first sentence. The dots of "No." and those between brackets end none. */
export function firstSentence(text: string): string {
  for (const m of text.matchAll(/(?<=[^\d]{4})\. |。(?=.)/g)) if (opened(text.slice(0, m.index)) <= 0) return text.slice(0, m.index);
  return text;
}

/** The text right above a line or box, not further than `reach` em. */
export function above(pieces: readonly Piece[], b: Box, em: number, reach: number): { text: string } | null {
  const top = b.y0;
  const own = pieces.filter((p) => p.y1 < top + 0.9 * em && top - p.y1 < reach * em && overlap(p.x0, p.x1, b.x0, b.x1) > 0.3 * em && p.x0 < b.x0 + 0.5 * (b.x1 - b.x0)).sort((a, c) => c.cy - a.cy);
  if (!own.length) return null;
  const row = own.filter((p) => Math.abs(p.cy - own[0]!.cy) < 0.5 * em).sort((a, c) => a.x0 - c.x0);
  const lines = [row.map((p) => p.text).join(" ")];
  // The end of a sentence that began in the lines above it, not a label under its heading.
  for (let first = row[0]!; lines.length < 5; ) {
    const up = pieces.find((p) => nextLine(p, first));
    if (!up || !(/^[\p{Ll}(（]/u.test(first.text) || opened(up.text) > 0)) break;
    lines.unshift(up.text);
    first = up;
  }
  return { text: lines.join(CJK.test(lines[0]!) ? "" : " ") };
}

/** A label in small print below its line, starting where the line starts or centred under it. */
export function below(pieces: readonly Piece[], r: Box, em: number): string | null {
  const p = pieces.filter((q) => q.cy > r.y1 && q.cy - r.y1 < 1.7 * em && q.x0 > r.x0 - 0.8 * em && q.x1 < r.x1 + 0.8 * em && q.em < 1.35 * em).sort((a, b) => a.cy - b.cy || a.x0 - b.x0)[0];
  if (!p) return null;
  const [mid, own] = [(r.x0 + r.x1) / 2, (p.x0 + p.x1) / 2];
  if (Math.abs(p.x0 - r.x0) > 0.7 * em && Math.abs(mid - own) > 0.8 * em) return null;
  return /^[\d¹²³*]/.test(p.text) || p.text.replace(/\s*[(（][^(（]*[)）]$/, "").length > 70 ? null : p.text;
}
