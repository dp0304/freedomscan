/**
 * A document as somebody would read it out: sentence by sentence, in the order of the page, tables row by row. What
 * stands on every page (its number, the line at the top) is not read, and neither are pictures.
 */
import type { DocPage, OcrDocument, TableBlock, TextBlock, TextLine } from "@freedomscan/ocr";
import { detectLanguages } from "@freedomscan/ocr/documents";
import type { Box } from "@freedomscan/schema";

export interface Sentence {
  text: string;
  /** Of these words, not of the document: "zh-Hant", "en". */
  lang: string;
  page: number;
  /** Where it stands on the page as it is shown, one box a line, shares of the page. */
  boxes: Box[];
  /** Where it stands in the text: letters `start` to `end` of a block, or one `row` of a table. */
  part: { block: string; start: number; end: number } | { block: string; row: number };
}

/** Read by no one: they stand on every page. */
const FURNITURE: ReadonlySet<TextBlock["role"]> = new Set(["header", "footer", "pageNumber"]);

/** Voices from the web fall silent after a quarter of a minute. So many letters take ten seconds, and at the slowest speed less than fourteen. */
const LONGEST = { wide: 48, latin: 150 };
const WIDE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/g;
const isWide = (text: string): boolean => (text.match(WIDE)?.length ?? 0) > text.length / 3;

/** "No. 5", "Dr. Lee", "e.g. this": the dot is not the end. */
const SHORT = /(?:^|[\s(])(?:[A-Z]|Mr|Mrs|Ms|Dr|Prof|St|[Nn]os?|Nr|[Aa]rt|[Aa]bs|Inc|Ltd|Co|vs|approx|[Ff]ig|[Pp]p?|[Vv]ol|[Tt]el|[Rr]ef|[Aa]cct?|e\.g|i\.e|z\.B|d\.h|p\.ex|M|Mme|Sra?)\.$/;

/** Where sentences begin and end in a text. */
export function cuts(text: string): [from: number, to: number][] {
  const out: [number, number][] = [];
  let from = 0;
  const put = (to: number): void => {
    if (/[\p{L}\p{N}]/u.test(text.slice(from, to))) out.push([from, to]);
    // Marks without a word belong to the sentence before.
    else if (out.length) out.at(-1)![1] = to;
    from = to;
  };
  for (const m of text.matchAll(/[。！？!?；;…]+["'”’」』）)\]]*\s*|\.["'”’)\]]*(?:\s+|$)|\n+/g)) {
    const end = m.index + m[0].length;
    if (m[0].startsWith(".")) {
      const said = text.slice(from, m.index + 1);
      // "3." at the beginning of a point, and a word that is only cut short.
      if (SHORT.test(said) || !/\p{L}/u.test(said) || /^\p{Ll}/u.test(text.slice(end))) continue;
    }
    put(end);
  }
  if (from < text.length) put(text.length);
  return out.flatMap(([a, b]) => shorter(text, a, b));
}

/** A long sentence in breaths: cut at a comma, or else between two words. */
function shorter(text: string, from: number, to: number): [number, number][] {
  const most = isWide(text.slice(from, to)) ? LONGEST.wide : LONGEST.latin;
  const out: [number, number][] = [];
  while (to - from > most) {
    const piece = text.slice(from, from + most);
    const comma = Math.max(...[...piece.matchAll(/[，、：,:）)]\s*/g)].map((m) => m.index + m[0].length), 0);
    const space = piece.lastIndexOf(" ") + 1;
    const cut = comma > most * 0.35 ? comma : space > most * 0.35 ? space : most;
    out.push([from, from + cut]);
    from += cut;
  }
  out.push([from, to]);
  return out;
}

/** Which letters of the lines belong to letters `from` to `to` of the text they were put together to. */
function boxesOf(text: string, from: number, to: number, lines: readonly TextLine[], page: DocPage): Box[] {
  const solid = (s: string): string[] => Array.from(s).filter((c) => /\S/.test(c));
  const before = solid(text.slice(0, from)).length;
  const last = before + solid(text.slice(from, to)).length;
  const boxes: Box[] = [];
  let at = 0;
  for (const line of lines) {
    let [first, end] = [-1, -1];
    Array.from(line.text).forEach((c, k) => {
      if (!/\S/.test(c)) return;
      if (at >= before && at < last) {
        if (first < 0) first = k;
        end = k;
      }
      at++;
    });
    if (first < 0) continue;
    const [x0, y0, x1, y1] = line.bounds;
    const [s, e] = [line.spans[2 * first] ?? 0, line.spans[2 * end + 1] ?? 1];
    const [a, b, c, d] = line.vertical ? [x0, y0 + s * (y1 - y0), x1, y0 + e * (y1 - y0)] : [x0 + s * (x1 - x0), y0, x0 + e * (x1 - x0), y1];
    boxes.push([a / page.width, b / page.height, c / page.width, d / page.height]);
  }
  return boxes;
}

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

function ofText(block: Pick<TextBlock, "id" | "text" | "lines">, page: DocPage, lang: (text: string) => string): Sentence[] {
  const lines = block.lines.flatMap((i) => page.lines[i] ?? []);
  return cuts(block.text).map(([from, to]) => {
    const own = block.text.slice(from, to);
    const text = oneLine(own);
    const [start, end] = [from + own.length - own.trimStart().length, from + own.trimEnd().length];
    return { text, lang: lang(text), page: page.page, boxes: boxesOf(block.text, from, to, lines, page), part: { block: block.id, start, end } };
  });
}

/** Row by row, with a short stop between the cells. */
function ofTable(table: TableBlock, page: DocPage, lang: (text: string) => string): Sentence[] {
  const out: Sentence[] = [];
  for (let row = 0; row < table.rows; row++) {
    const cells = table.cells.filter((c) => c.row === row && /[\p{L}\p{N}]/u.test(c.text)).sort((a, b) => a.column - b.column);
    if (!cells.length) continue;
    const said = cells.map((c) => oneLine(c.text));
    // (one word is enough: "管理費，12,000")
    const text = said.join(said.join("").match(WIDE) ? "，" : ", ");
    const boxes = cells.map(({ box: [x0, y0, x1, y1] }): Box => [x0 / page.width, y0 / page.height, x1 / page.width, y1 / page.height]);
    const parts = shorter(text, 0, text.length);
    for (const [from, to] of parts) out.push({ text: text.slice(from, to), lang: lang(text), page: page.page, boxes, part: { block: table.id, row } });
  }
  return out;
}

export function sentencesOf(doc: OcrDocument): Sentence[] {
  const most = read(doc, FURNITURE);
  // Three copies of one page: everything on it "stands on every page".
  return most.length ? most : read(doc, new Set());
}

function read(doc: OcrDocument, without: ReadonlySet<TextBlock["role"]>): Sentence[] {
  const out: Sentence[] = [];
  for (const page of doc.pages) {
    // A line with figures only is read in the language around it.
    const around = detectLanguages(page.lines.map((l) => l.text).join("\n"))[0];
    const lang = (text: string): string => {
      const [own] = detectLanguages(text);
      // 台 or 日 alone don't tell the two ways of writing Chinese apart: the page does.
      if (own?.startsWith("zh") && around?.startsWith("zh")) return around;
      return own ?? out.at(-1)?.lang ?? around ?? "";
    };
    for (const b of page.blocks) {
      if (b.type === "text" && !without.has(b.role)) out.push(...ofText(b, page, lang));
      else if (b.type === "table") out.push(...ofTable(b, page, lang));
    }
  }
  return out;
}
