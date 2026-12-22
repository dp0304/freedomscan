/**
 * A uniform line view over OCR pages with geometry helpers: union boxes for a character range,
 * "same row" (label on the left, amount on the right) and "below" (label above value) neighbours.
 * Works with text-only input too (no boxes): then neighbours fall back to the next line.
 */
import type { Box } from "@freedomscan/schema";
import type { OcrPage, OcrWord } from "../types.ts";
import { fold1to1 } from "./text.ts";

export interface DocLine {
  /** 1-based page number. */
  page: number;
  /** Index of the line within its page. */
  index: number;
  /** Index within the whole document. */
  seq: number;
  text: string;
  /** Lowercased, accent-folded, full-width-normalized text — same length as `text`. */
  folded: string;
  box?: Box;
  words?: OcrWord[];
  /** Start offset of each word inside `text` (−1 when not found). */
  wordOffsets?: number[];
  /** Offset of this line inside its page's text (−1 when unknown). */
  pageOffset: number;
}

/** The page text, falling back to the lines joined with newlines. */
export function pageText(page: OcrPage): string {
  if (page.text && page.text.length > 0) return page.text;
  return (page.lines ?? []).map((l) => l.text).join("\n");
}

function validBox(b: unknown): b is Box {
  return Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number" && Number.isFinite(n));
}

export function toDocLines(pages: OcrPage[]): DocLine[] {
  const out: DocLine[] = [];
  let seq = 0;
  for (const page of pages) {
    const pt = pageText(page);
    const lines = page.lines ?? [];
    if (lines.length > 0) {
      let cursor = 0;
      lines.forEach((l, index) => {
        const text = l.text ?? "";
        let pageOffset = pt.indexOf(text, cursor);
        if (pageOffset < 0) pageOffset = pt.indexOf(text);
        if (pageOffset >= 0) cursor = pageOffset + text.length;
        const words = (l.words ?? []).filter((w) => typeof w.text === "string");
        let wc = 0;
        const wordOffsets = words.map((w) => {
          const i = text.indexOf(w.text, wc);
          if (i >= 0) wc = i + w.text.length;
          return i;
        });
        out.push({
          page: page.page,
          index,
          seq: seq++,
          text,
          folded: fold1to1(text),
          ...(validBox(l.box) ? { box: l.box } : {}),
          ...(words.length ? { words, wordOffsets } : {}),
          pageOffset,
        });
      });
    } else {
      let offset = 0;
      pt.split("\n").forEach((text, index) => {
        out.push({ page: page.page, index, seq: seq++, text, folded: fold1to1(text), pageOffset: offset });
        offset += text.length + 1;
      });
    }
  }
  return out;
}

export function unionBoxes(boxes: (Box | undefined)[]): Box | undefined {
  let r: Box | undefined;
  for (const b of boxes) {
    if (!b) continue;
    if (!r) r = [b[0], b[1], b[2], b[3]];
    else r = [Math.min(r[0], b[0]), Math.min(r[1], b[1]), Math.max(r[2], b[2]), Math.max(r[3], b[3])];
  }
  return r ? (r.map((n) => Math.round(n * 10000) / 10000) as Box) : undefined;
}

/** Box of the words overlapping [start, end) of the line text; the line box when words are unknown. */
export function boxForRange(line: DocLine, start: number, end: number): Box | undefined {
  if (line.words && line.wordOffsets) {
    const hits: Box[] = [];
    line.words.forEach((w, i) => {
      const ws = line.wordOffsets![i]!;
      if (ws < 0) return;
      const we = ws + w.text.length;
      if (ws < end && start < we && validBox(w.box)) hits.push(w.box);
    });
    if (hits.length) return unionBoxes(hits);
  }
  return line.box ? unionBoxes([line.box]) : undefined;
}

/** Mean OCR word confidence over a range (undefined when the engine gave none). */
export function wordConfidence(line: DocLine, start: number, end: number): number | undefined {
  if (!line.words || !line.wordOffsets) return undefined;
  let sum = 0;
  let n = 0;
  line.words.forEach((w, i) => {
    const ws = line.wordOffsets![i]!;
    if (ws < 0 || typeof w.confidence !== "number") return;
    if (ws < end && start < ws + w.text.length) {
      sum += w.confidence > 1 ? w.confidence / 100 : w.confidence;
      n++;
    }
  });
  return n ? sum / n : undefined;
}

function height(b: Box): number {
  return Math.max(1e-6, b[3] - b[1]);
}

/** Vertical overlap ≥ 50 % of the smaller line height, same page. */
export function sameRow(a: DocLine, b: DocLine): boolean {
  if (a.page !== b.page || !a.box || !b.box || a === b) return false;
  const overlap = Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]);
  return overlap >= 0.5 * Math.min(height(a.box), height(b.box));
}

/** Lines on the same row to the right of `line`, nearest first. */
export function rightNeighbors(lines: DocLine[], line: DocLine): DocLine[] {
  if (!line.box) return [];
  return lines
    .filter((l) => l !== line && sameRow(line, l) && l.box![0] >= line.box![0] + 0.5 * (line.box![2] - line.box![0]))
    .sort((p, q) => p.box![0] - q.box![0]);
}

/**
 * Lines below `line` that start within `maxLines` line heights and overlap it horizontally, nearest
 * first. Without geometry: the next `maxLines` lines on the same page.
 */
export function linesBelow(lines: DocLine[], line: DocLine, maxLines = 2): DocLine[] {
  if (!line.box) {
    return lines.filter((l) => l.page === line.page && l.index > line.index && l.index <= line.index + maxLines);
  }
  const h = height(line.box);
  return lines
    .filter((l) => {
      if (l === line || l.page !== line.page || !l.box) return false;
      if (l.box[1] < line.box![3] - 0.25 * h) return false;
      if (l.box[1] - line.box![3] > maxLines * h * 1.6) return false;
      return Math.min(l.box[2], line.box![2]) - Math.max(l.box[0], line.box![0]) > 0;
    })
    .sort((p, q) => p.box![1] - q.box![1] || p.box![0] - q.box![0]);
}

/** Horizontal distance between the centres of two boxes (0..1). */
export function centerDistanceX(a: Box | undefined, b: Box | undefined): number {
  if (!a || !b) return 0;
  return Math.abs((a[0] + a[2]) / 2 - (b[0] + b[2]) / 2);
}

/** Map an offset range of a page's text onto the lines it covers → union box. */
export function boxForPageRange(lines: DocLine[], page: number, start: number, end: number): Box | undefined {
  const boxes: (Box | undefined)[] = [];
  for (const l of lines) {
    if (l.page !== page || l.pageOffset < 0) continue;
    const ls = l.pageOffset;
    const le = ls + l.text.length;
    if (ls < end && start < le) boxes.push(boxForRange(l, Math.max(0, start - ls), Math.min(l.text.length, end - ls)));
  }
  return unionBoxes(boxes);
}
