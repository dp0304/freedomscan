/** Everyday operations on an `OcrDocument`: text, words, tables, edits by id, joining pages. */
import type { OcrLine, OcrPage, OcrWord } from "@freedomscan/core";
import { boundsOf, sliceQuad, unionBounds } from "./geometry.ts";
import { detectLanguages } from "./lang.ts";
import { linkPages } from "./layout/pages.ts";
import type { Bounds, DocBlock, DocPage, OcrDocument, TableBlock, TableCell, TextChar, TextLine, TextRole, TextWord } from "./types.ts";

/**
 * What was read, in any of the shapes it is kept in: a document, several of them, or the `DocPage`s
 * an app stored one by one. Every function that reads a document takes all of these.
 */
export type DocInput = OcrDocument | readonly OcrDocument[] | readonly DocPage[];

const isList = (d: DocInput): d is readonly OcrDocument[] | readonly DocPage[] => Array.isArray(d);
const pagesOf = (d: OcrDocument | DocPage): readonly DocPage[] => ("pages" in d ? d.pages : [d]);

// ---------------------------------------------------------------------------
// Lines → characters and words
// ---------------------------------------------------------------------------

const CJK_WORD = /[\u2e80-\u9fff\uf900-\ufaff\u3000-\u30ff\uff00-\uffef]/;

/** Characters with their boxes. */
export function lineChars(line: TextLine): TextChar[] {
  return Array.from(line.text, (text, i) => ({
    text,
    quad: sliceQuad(line.quad, line.spans[2 * i] ?? 0, line.spans[2 * i + 1] ?? 1, line.vertical),
    confidence: line.scores[i] ?? line.confidence,
  }));
}

/**
 * Words of a line: runs between spaces; CJK characters are single words, because their boxes then
 * select and highlight exactly in the PDF text layer (viewers join adjacent CJK words again).
 */
export function lineWords(line: TextLine): TextWord[] {
  const out: TextWord[] = [];
  const chars = Array.from(line.text);
  let from = 0;
  const flush = (to: number) => {
    if (to > from) {
      let conf = 0;
      let low = 1;
      // (A Latin word in an Arabic line runs against the line.)
      let [start, end] = [1, 0];
      for (let i = from; i < to; i++) {
        const score = line.scores[i] ?? line.confidence;
        conf += score;
        low = Math.min(low, score);
        start = Math.min(start, line.spans[2 * i] ?? 0);
        end = Math.max(end, line.spans[2 * i + 1] ?? 1);
      }
      out.push({
        text: chars.slice(from, to).join(""),
        bounds: boundsOf(sliceQuad(line.quad, start, end, line.vertical)),
        confidence: conf / (to - from),
        low,
      });
    }
    from = to;
  };
  chars.forEach((c, i) => {
    if (/\s/.test(c)) {
      flush(i);
      from = i + 1;
    } else if (CJK_WORD.test(c)) {
      flush(i);
      flush(i + 1);
    }
  });
  flush(chars.length);
  return out;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/** Rows of a table as strings; merged cells keep their text at the top-left position. */
export function tableGrid(table: Pick<TableBlock, "rows" | "columns" | "cells">): string[][] {
  const grid = Array.from({ length: table.rows }, () => new Array<string>(table.columns).fill(""));
  for (const c of table.cells) grid[c.row]![c.column] = c.text;
  return grid;
}

/** Running headers, footers and page numbers: repeated furniture, not content. */
export const isFurniture = (b: DocBlock): boolean => b.type === "text" && (b.role === "header" || b.role === "footer" || b.role === "pageNumber");

/** With fewer letters a page that a picture covers counts as that picture: a line of the fax machine or the number of a signing service is no text. */
export const FEW_LETTERS = 200;

/** Is the page a picture that somebody still has to read, perhaps with such a line on it? */
export function isPicture(p: DocPage): boolean {
  const letters = p.lines.reduce((n, l) => n + l.text.length, 0);
  if (letters === 0) return p.blocks.length > 0;
  return letters < FEW_LETTERS && p.blocks.some((b) => b.type === "figure" && (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) > 0.6 * p.width * p.height);
}

export function blockText(b: DocBlock): string {
  if (b.type !== "table") return b.text;
  return tableGrid(b)
    .map((r) => r.map((c) => c.replace(/\s*\n\s*/g, " ")).join("\t").replace(/\t+$/, ""))
    .join("\n");
}

/** Plain text in reading order. Paragraphs and rows on their own lines, table cells separated by tabs. */
export function documentText(doc: DocInput, opts: { headersAndFooters?: boolean; stamps?: boolean } = {}): string {
  const keep = (b: DocBlock): boolean => (opts.headersAndFooters !== false || !isFurniture(b)) && (opts.stamps !== false || b.type !== "stamp");
  return asDocument(doc)
    .pages.map((p) => p.blocks.filter(keep).map(blockText).filter(Boolean).join("\n"))
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// Editing by id
// ---------------------------------------------------------------------------

export interface TextUnit {
  /** Block id, or `<block>r<row>c<column>` for a table cell. */
  id: string;
  text: string;
  page: number;
  box: Bounds;
  role: TextRole | "cell" | "figure" | "stamp";
}

/**
 * Where the lines between the columns of a table stand on the page, px: column c lies between the values c and c + 1.
 * They fall on a page that is read from right to left, whose first column is the rightmost one.
 */
export const columnsAcross = (page: Pick<DocPage, "width" | "rtl">, table: Pick<TableBlock, "columnEdges">): number[] => (page.rtl ? table.columnEdges.map((x) => page.width - x) : table.columnEdges);

export const cellId = (table: Pick<TableBlock, "id">, cell: Pick<TableCell, "row" | "column">): string => `${table.id}r${cell.row}c${cell.column}`;

/** Every piece of text with an id: what to translate, proofread or let the user edit. */
export function textUnits(doc: DocInput): TextUnit[] {
  const out: TextUnit[] = [];
  for (const p of asDocument(doc).pages) {
    for (const b of p.blocks) {
      if (b.type === "table") {
        for (const c of b.cells) if (c.text) out.push({ id: cellId(b, c), text: c.text, page: p.page, box: c.box, role: "cell" });
      } else if (b.text) out.push({ id: b.id, text: b.text, page: p.page, box: b.box, role: b.type === "text" ? b.role : b.type });
    }
  }
  return out;
}

/**
 * A copy of the document with new texts, by id. Boxes, styles and `lines` stay, so the recognized
 * original can still be shown next to it.
 */
export function withTexts(doc: OcrDocument, texts: Readonly<Record<string, string>>): OcrDocument {
  return {
    ...doc,
    pages: doc.pages.map((p) => ({
      ...p,
      blocks: p.blocks.map((b): DocBlock => {
        if (b.type === "table") {
          return { ...b, cells: b.cells.map((c) => (texts[cellId(b, c)] === undefined ? c : { ...c, text: texts[cellId(b, c)]! })) };
        }
        return texts[b.id] === undefined ? b : { ...b, text: texts[b.id]! };
      }),
    })),
  };
}

// ---------------------------------------------------------------------------
// Joining pages
// ---------------------------------------------------------------------------

function renumber(p: DocPage, page: number): DocPage {
  const id = (s: string) => s.replace(/^p\d+/, `p${page}`);
  return {
    ...p,
    page,
    blocks: p.blocks.map((b): DocBlock => (b.type === "table" ? { ...b, id: id(b.id), ...(b.continues ? { continues: undefined } : {}) } : { ...b, id: id(b.id) })),
  };
}

/** Mean over pages weighted by the amount of text. */
function overall(pages: readonly DocPage[]): number {
  let n = 0;
  let s = 0;
  for (const p of pages) for (const l of p.lines) {
    n += l.text.length;
    s += l.confidence * l.text.length;
  }
  return n ? s / n : 0;
}

/**
 * One document from several documents or stored pages: pages are numbered from `first`; tables that
 * run over a page break are linked (`continues`), and lines repeated at the top or bottom of pages
 * become headers and footers.
 */
export function mergeDocuments(docs: readonly (OcrDocument | DocPage)[], first = 1): OcrDocument {
  const pages = docs.flatMap(pagesOf).map((p, i) => renumber(p, first + i));
  return {
    version: 1,
    pages: linkPages(pages),
    languages: detectLanguages(pages.map((p) => p.lines.map((l) => l.text).join("\n")).join("\n")),
    confidence: overall(pages),
  };
}

export function asDocument(doc: DocInput): OcrDocument {
  if (!isList(doc)) return doc;
  const [only] = doc;
  return doc.length === 1 && "pages" in only! ? only : mergeDocuments(doc);
}

/** All tables; a table that carries on over page breaks is joined into one (repeated title rows once). */
export function documentTables(doc: DocInput): (TableBlock & { page: number })[] {
  const out: (TableBlock & { page: number })[] = [];
  const byId = new Map<string, TableBlock & { page: number }>();
  for (const p of asDocument(doc).pages) {
    for (const b of p.blocks) {
      if (b.type !== "table") continue;
      const head = b.continues ? byId.get(b.continues) : undefined;
      if (!head) {
        const t = { ...b, cells: b.cells.slice(), page: p.page };
        byId.set(b.id, t);
        out.push(t);
        continue;
      }
      const skip = sameHeader(head, b) ? b.headerRows : 0;
      const shift = head.rows - skip;
      for (const c of b.cells) if (c.row >= skip) head.cells.push({ ...c, row: c.row + shift });
      head.rows += b.rows - skip;
      // Edges of later pages are appended below the first page's.
      const offset = head.rowEdges[head.rowEdges.length - 1]! - b.rowEdges[skip]!;
      head.rowEdges = [...head.rowEdges, ...b.rowEdges.slice(skip + 1).map((y) => y + offset)];
      byId.set(b.id, head);
    }
  }
  return out;
}

const squeeze = (s: string) => s.replace(/\s+/g, "");

function sameHeader(a: TableBlock, b: TableBlock): boolean {
  if (!b.headerRows || a.columns !== b.columns) return false;
  const row = (t: TableBlock) => t.cells.filter((c) => c.row < b.headerRows).map((c) => squeeze(c.text)).join("|");
  const x = row(a);
  const y = row(b);
  if (x === y) return true;
  // One misread character must not repeat the titles in the middle of the table.
  let same = 0;
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] === y[i]) same++;
  return x.length > 3 && same / Math.max(x.length, y.length) > 0.8;
}

// ---------------------------------------------------------------------------
// Other shapes
// ---------------------------------------------------------------------------

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const normalize = ([x0, y0, x1, y1]: Bounds, p: DocPage): [number, number, number, number] => [clamp01(x0 / p.width), clamp01(y0 / p.height), clamp01(x1 / p.width), clamp01(y1 / p.height)];

/** The shape `@freedomscan/core` works with (classification, fields, search); boxes 0..1. */
export function toOcrPages(doc: DocInput): OcrPage[] {
  return asDocument(doc).pages.map((p) => ocrPage(p, p.lines.map((l) => ocrLine(l.text, lineWords(l), p, l.bounds))));
}

/**
 * The same for reading fields: in the order of the blocks, and what stands in one cell of a table makes
 * one line. A label or a value broken to fit its cell ("申請日" / "期", "115年12月2" / "日") is whole again.
 */
export function toFieldPages(doc: DocInput): OcrPage[] {
  return asDocument(doc).pages.map((p) => {
    const lines: OcrLine[] = [];
    const done = new Set<number>();
    const add = (i: number): void => {
      const l = p.lines[i];
      if (!l || done.has(i)) return;
      done.add(i);
      lines.push(ocrLine(l.text, lineWords(l), p, l.bounds, true));
    };
    for (const b of p.blocks) {
      if (b.type !== "table") b.lines.forEach(add);
      else for (const c of b.cells) {
        // A line that runs through several cells is cut at their edges.
        const words = c.lines.flatMap((i) => (p.lines[i] ? lineWords(p.lines[i]!) : [])).filter((w) => (w.bounds[0] + w.bounds[2]) / 2 > c.box[0] - 2 && (w.bounds[0] + w.bounds[2]) / 2 < c.box[2] + 2);
        for (const i of c.lines) done.add(i);
        let from = 0;
        for (const text of c.text.split("\n").filter((t) => t.trim())) {
          let left = squeeze(text).length;
          const own: TextWord[] = [];
          for (; from < words.length && left > 0; from++) {
            own.push(words[from]!);
            left -= squeeze(words[from]!.text).length;
          }
          lines.push(ocrLine(text, own, p, own.length ? unionBounds(own.map((w) => w.bounds)) : c.box, true));
        }
      }
    }
    p.lines.forEach((_, i) => add(i));
    return ocrPage(p, lines);
  });
}

/**
 * The same for comparing two papers word by word (`@freedomscan/core/compare`): with the worst character of each word, and a
 * seal is one line of its own instead of words in between.
 */
export function toComparePages(doc: DocInput): OcrPage[] {
  return asDocument(doc).pages.map((p) => {
    const seals = p.blocks.filter((b) => b.type === "stamp");
    const cut = new Set(seals.flatMap((b) => b.lines));
    return ocrPage(p, [
      ...p.lines.filter((_, i) => !cut.has(i)).map((l) => ocrLine(l.text, lineWords(l), p, l.bounds, true)),
      ...seals.map((b): OcrLine => ({ text: b.text.replace(/\s*\n\s*/g, " "), box: normalize(b.box, p), words: [], stamp: true })),
    ]);
  });
}

/** `low`: with the worst character of each word, for reading fields; what is kept with a document goes without. */
const ocrLine = (text: string, words: readonly TextWord[], p: DocPage, box: Bounds, low = false): OcrLine => ({
  text,
  box: normalize(box, p),
  words: words.map((w): OcrWord => ({ text: w.text, box: normalize(w.bounds, p), confidence: w.confidence, ...(low ? { low: w.low } : {}) })),
});

const ocrPage = (p: DocPage, lines: OcrLine[]): OcrPage => ({
  page: p.page,
  text: p.blocks.map(blockText).filter(Boolean).join("\n"),
  lines,
  ...(p.languages.length ? { languages: p.languages } : {}),
});

/** Words per page for the invisible text layer of a searchable PDF (`PageSpec.words`), boxes 0..1. */
export function documentWords(doc: DocInput): { text: string; box: [number, number, number, number] }[][] {
  return asDocument(doc).pages.map((p) => p.lines.flatMap((l) => lineWords(l).map((w) => ({ text: w.text, box: normalize(w.bounds, p) }))));
}
