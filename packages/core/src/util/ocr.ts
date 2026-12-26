/**
 * A uniform line view over OCR pages with geometry helpers: union boxes for a character range,
 * "same row" (label on the left, amount on the right) and "below" (label above value) neighbours.
 * Works with text-only input too (no boxes): then neighbours fall back to the next line.
 */
import type { Box } from "@freedomscan/schema";
import type { OcrPage, OcrWord } from "../types.ts";
import { closeUp, wideWords } from "./hangul.ts";
import { fold1to1 } from "./text.ts";
import { isPaperTitle } from "./title.ts";
import { bareText, hasOwnSigns, ownLetters, westernDigits, writingOf, type BareText, type ScriptId } from "../scripts/letters.ts";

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
  /** The line in Cyrillic, Greek, Arabic, Devanagari or Thai as words are looked for in it. */
  other?: BareText;
}

/** "000оо04170": the noughts of a long number, read as letters. A word does not have three digits in it. */
const NOUGHTS = /(?<![\p{L}\d])(?=(?:[оОoOοΟ]*\d){3})[\dоОoOοΟ]{5,}(?![\p{L}\d])/gu;
const withNoughts = (s: string): string => s.replace(NOUGHTS, (n) => (n.replace(/\d/g, "").length < n.length / 2 ? n.replace(/\D/g, "0") : n));

/** "ВGН", "ЕUР": the code of a currency, half in the letters of the paper. The length stays the same. */
const CODES = new Set(["EUR", "USD", "RUB", "BGN", "BYN", "RSD", "MKD", "UAH", "KZT", "KGS", "MNT", "UZS"]);
const LATIN_TWINS = new Map([..."АВЕКМНОРСТХУЗΑΒΕΚΜΝΟΡΤΧΥΖΗ"].map((c, i) => [c, "ABEKMHOPCTXY3ABEKMNOPTXYZH"[i]!]));
const withCodes = (s: string): string =>
  s.replace(/(?<![\p{L}\d])(?=[А-ЯΑ-Ω]{0,2}[A-Z])(?=[A-Z]{0,2}[А-ЯΑ-Ω])[A-ZА-ЯΑ-Ω]{3}(?![\p{L}\d])/gu, (word) => {
    const latin = [...word].map((c) => LATIN_TWINS.get(c) ?? c).join("");
    // The Cyrillic Р is the P of the alphabet, and here a badly printed R; Н may be an N.
    return [...CODES].find((code) => [...code].every((c, i) => c === latin[i] || (c === "R" && latin[i] === "P") || (c === "N" && latin[i] === "H"))) ?? word;
  });

/**
 * What is read out of a line: digits that a script has of its own become 0–9 (٢٠٢٦ → 2026), so that days, amounts and
 * numbers are found in every script alike. The places of the characters stay. `script`: the one the paper is in.
 */
function reading(raw: string, script: ScriptId | undefined): Pick<DocLine, "text" | "folded" | "other"> {
  if (!script && !hasOwnSigns(raw)) return { text: raw, folded: fold1to1(raw) };
  const digits = westernDigits(raw);
  const text = script === "cyrl" || script === "grek" ? withCodes(withNoughts(digits)) : digits;
  const folded = fold1to1(text);
  const other = bareText(ownLetters(folded, script));
  return { text, folded, ...(other ? { other } : {}) };
}

/** The page text, falling back to the lines joined with newlines. */
export function pageText(page: OcrPage): string {
  if (page.text && page.text.length > 0) return page.text;
  return (page.lines ?? []).map((l) => l.text).join("\n");
}

function validBox(b: unknown): b is Box {
  return Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number" && Number.isFinite(n));
}

/**
 * 「獎　　狀」, 「收　據」: a title set so wide that every character came out as a line of its own. Only what
 * is a title when it is put together is put together.
 */
function joinWideTitles(lines: OcrPage["lines"]): OcrPage["lines"] {
  const single = (l: OcrPage["lines"][number]): boolean => validBox(l.box) && /^[\u4e00-\u9fff]{1,2}$/.test(l.text.trim());
  const singles = lines.filter(single);
  if (singles.length < 2) return lines;
  const gone = new Set<OcrPage["lines"][number]>();
  const joined = new Map<OcrPage["lines"][number], OcrPage["lines"][number]>();
  for (const first of singles) {
    if (gone.has(first)) continue;
    const h = first.box![3] - first.box![1];
    const row = singles.filter((l) => !gone.has(l) && Math.abs(l.box![1] - first.box![1]) < 0.5 * h && Math.abs(l.box![3] - l.box![1] - h) < 0.4 * h).sort((a, b) => a.box![0] - b.box![0]);
    const text = row.map((l) => l.text.trim()).join("");
    if (row.length < 2 || text.length > 5 || !isPaperTitle(text)) continue;
    joined.set(row.reduce((a, b) => (lines.indexOf(a) < lines.indexOf(b) ? a : b)), { text, box: unionBoxes(row.map((l) => l.box))!, words: row.flatMap((l) => l.words ?? []) });
    for (const l of row) gone.add(l);
  }
  return joined.size ? lines.flatMap((l) => joined.get(l) ?? (gone.has(l) ? [] : [l])) : lines;
}

/** Lines put together, and the text of their first piece: by it they are found in the text of the page, so that what is hidden on them keeps its box. */
const FIRST_PIECE = new WeakMap<OcrPage["lines"][number], string>();
const JOINS = /[A-Za-z\u00c0-\u024f가-힣]/;
/** "NACIMIEN" and "TO", "Kowlo" and "on", but not "Valor líquido" and "R$ 2.837,64". */
const sameCase = (a: string, b: string): boolean => (a === a.toLowerCase()) === (b === b.toLowerCase());
/**
 * "FECHA DE NACIMIEN | TO", 「전자세금계 | 산서」: a title that runs over the edge of two columns below it was cut there, in the middle
 * of a word. The halves touch each other, which two cells of a table never do.
 */
function joinHalves(lines: OcrPage["lines"]): OcrPage["lines"] {
  const starts = new Map<number, OcrPage["lines"][number][]>();
  const slot = (x: number): number => Math.round(x * 50);
  const word = (l: OcrPage["lines"][number]): boolean => validBox(l.box) && /[\p{L}\d]/u.test(l.text);
  for (const l of lines) if (word(l) && /^[\p{L}\d]/u.test(l.text)) starts.set(slot(l.box![0]), [...(starts.get(slot(l.box![0])) ?? []), l]);
  const gone = new Set<OcrPage["lines"][number]>();
  const joined = new Map<OcrPage["lines"][number], OcrPage["lines"][number]>();
  for (const a of lines) {
    // (Han, kana and Arabic letters stand as close in two words as in one.)
    if (!word(a) || gone.has(a) || !JOINS.test(a.text.at(-1)!)) continue;
    const [, top, right, bottom] = a.box!;
    const h = bottom - top;
    const near = [-1, 0, 1].flatMap((k) => starts.get(slot(right) + k) ?? []);
    const b = near.find((l) => l !== a && !gone.has(l) && Math.abs(l.box![1] - top) < 0.25 * h && Math.abs(l.box![3] - bottom) < 0.25 * h && Math.abs(l.box![0] - right) < 0.09 * h && JOINS.test(l.text[0]!) && sameCase(a.text.at(-1)!, l.text[0]!));
    if (!b) continue;
    const whole = { text: a.text + b.text, box: unionBoxes([a.box, b.box])!, words: [...(a.words ?? []), ...(b.words ?? [])] };
    FIRST_PIECE.set(whole, a.text);
    joined.set(a, whole);
    gone.add(b);
  }
  return joined.size ? lines.flatMap((l) => joined.get(l) ?? (gone.has(l) ? [] : [l])) : lines;
}

/** The same for the boxes of Korean papers: "성", "명" in one row, a hand apart, and beside them the name. */
function joinWideHangul(lines: OcrPage["lines"]): OcrPage["lines"] {
  const loose = (l: OcrPage["lines"][number]): boolean => validBox(l.box) && /^[가-힣](?:\s+[가-힣]){0,5}\s*[:：]?$/.test(l.text.trim());
  const pieces = lines.filter(loose);
  if (pieces.length < 2) return lines;
  const gone = new Set<OcrPage["lines"][number]>();
  const joined = new Map<OcrPage["lines"][number], OcrPage["lines"][number]>();
  // 「견 본 | 구 청」: a name set wide over the whole page, in two pieces.
  for (const first of pieces.filter((l) => /\s/.test(l.text.trim()))) {
    if (gone.has(first)) continue;
    const h = first.box![3] - first.box![1];
    const next = pieces.find((l) => l !== first && !gone.has(l) && /\s/.test(l.text.trim()) && Math.abs(l.box![1] - first.box![1]) < 0.3 * h && l.box![0] > first.box![2] && l.box![0] - first.box![2] < 2 * h);
    if (!next) continue;
    const whole = { text: `${first.text}${next.text}`.replace(/\s+/g, ""), box: unionBoxes([first.box, next.box])!, words: [...(first.words ?? []), ...(next.words ?? [])] };
    FIRST_PIECE.set(whole, first.text);
    joined.set(first, whole);
    gone.add(next);
  }
  for (const first of pieces) {
    if (gone.has(first) || joined.has(first)) continue;
    const h = first.box![3] - first.box![1];
    const row = pieces.filter((l) => !gone.has(l) && !joined.has(l) && Math.abs(l.box![1] - first.box![1]) < 0.4 * h && Math.abs(l.box![3] - first.box![3]) < 0.4 * h).sort((a, b) => a.box![0] - b.box![0]);
    for (const [from, to] of wideWords(row.map((l) => l.text))) {
      const own = row.slice(from, to + 1);
      const whole = { text: own.map((l) => l.text.replace(/\s+/g, "")).join(""), box: unionBoxes(own.map((l) => l.box))!, words: own.flatMap((l) => l.words ?? []) };
      FIRST_PIECE.set(whole, own[0]!.text);
      joined.set(own[0]!, whole);
      for (const l of own.slice(1)) gone.add(l);
    }
  }
  return joined.size ? lines.flatMap((l) => joined.get(l) ?? (gone.has(l) ? [] : [l])) : lines;
}

/**
 * "Видаткова | накладна | № 417 | від | 03 | грудня | 2026 р.": the words of a large title came out as lines of their own,
 * a blank apart. The cells of a table may stand as near, so here, too, only what makes a title is put together.
 */
function joinTitleWords(lines: OcrPage["lines"], leftward: boolean): OcrPage["lines"] {
  const gone = new Set<OcrPage["lines"][number]>();
  const joined = new Map<OcrPage["lines"][number], OcrPage["lines"][number]>();
  const short = lines.filter((l) => validBox(l.box) && l.text.trim().length <= 24);
  for (const first of short) {
    if (gone.has(first)) continue;
    const [, top, , bottom] = first.box!;
    const h = bottom - top;
    const level = short.filter((l) => !gone.has(l) && Math.abs(l.box![1] - top) < 0.2 * h && Math.abs(l.box![3] - bottom) < 0.2 * h).sort((a, b) => a.box![0] - b.box![0]);
    const from = level.indexOf(first);
    let to = from;
    // (Widths count in widths of the page: on most papers a blank is less than one of these.)
    while (level[to + 1] && level[to + 1]!.box![0] - level[to]!.box![2] < 0.8 * h && level[to + 1]!.box![0] - level[to]!.box![2] > 0) to++;
    const row = level.slice(from, to + 1);
    if (row.length < 3 || row.length > 12) continue;
    const text = (leftward ? [...row].reverse() : row).map((l) => l.text.trim()).join(" ");
    if (!isPaperTitle(text)) continue;
    joined.set(first, { text, box: unionBoxes(row.map((l) => l.box))!, words: (leftward ? [...row].reverse() : row).flatMap((l) => l.words ?? []) });
    for (const l of row) gone.add(l);
  }
  return joined.size ? lines.flatMap((l) => joined.get(l) ?? (gone.has(l) ? [] : [l])) : lines;
}

/**
 * "Сума за получаване: 1 | 257,08 EUR": the blank behind the thousands is wide in large print, and the reader began a new
 * line there. The columns of a table stand farther apart.
 */
function joinThousands(lines: OcrPage["lines"]): OcrPage["lines"] {
  const rest = lines.filter((l) => validBox(l.box) && /^\s*\d{3}(?:[ \u00a0]\d{3})*[.,]\d{2}(?!\d)/.test(l.text));
  if (!rest.length) return lines;
  const joined = new Map<OcrPage["lines"][number], OcrPage["lines"][number]>();
  const gone = new Set<OcrPage["lines"][number]>();
  for (const a of lines) {
    if (!validBox(a.box) || !/(?:^|[^\d.,])\d{1,3}\s*$/.test(a.text)) continue;
    const [, top, right, bottom] = a.box;
    const h = bottom - top;
    const b = rest.find((l) => l !== a && !gone.has(l) && Math.abs(l.box![1] - top) < 0.25 * h && Math.abs(l.box![3] - bottom) < 0.25 * h && l.box![0] > right - 0.2 * h && l.box![0] - right < 0.6 * h);
    if (!b) continue;
    joined.set(a, { text: `${a.text.trimEnd()} ${b.text.trimStart()}`, box: unionBoxes([a.box, b.box])!, words: [...(a.words ?? []), ...(b.words ?? [])] });
    gone.add(b);
  }
  return joined.size ? lines.flatMap((l) => joined.get(l) ?? (gone.has(l) ? [] : [l])) : lines;
}

const HANGUL = /[가-힣]/;

export function toDocLines(pages: OcrPage[]): DocLine[] {
  const out: DocLine[] = [];
  let seq = 0;
  const texts = pages.map(pageText);
  const { main } = writingOf(texts.length === 1 ? texts[0]! : texts.join("\n"));
  for (const [i, page] of pages.entries()) {
    const pt = texts[i]!;
    const korean = HANGUL.test(pt);
    const read = joinHalves(page.lines ?? []);
    const wide = korean ? joinWideHangul(joinWideTitles(read)) : joinWideTitles(read);
    const titled = main ? joinTitleWords(wide, main === "arab") : wide;
    const lines = main === "cyrl" ? joinThousands(titled) : titled;
    if (lines.length > 0) {
      let cursor = 0;
      lines.forEach((l, index) => {
        const raw = l.text ?? "";
        const text = korean ? closeUp(raw) : raw;
        const printed = FIRST_PIECE.get(l) ?? raw;
        let pageOffset = pt.indexOf(printed, cursor);
        if (pageOffset < 0) pageOffset = pt.indexOf(printed);
        if (pageOffset >= 0) cursor = pageOffset + printed.length;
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
          ...reading(text, main),
          ...(validBox(l.box) ? { box: l.box } : {}),
          ...(words.length ? { words, wordOffsets } : {}),
          pageOffset,
        });
      });
    } else {
      let offset = 0;
      pt.split("\n").forEach((text, index) => {
        out.push({ page: page.page, index, seq: seq++, ...reading(korean ? closeUp(text) : text, main), pageOffset: offset });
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

/** The score of the worst character in a range (undefined when the engine gave none). */
export function worstCharacter(line: DocLine, start: number, end: number): number | undefined {
  let worst: number | undefined;
  line.words?.forEach((w, i) => {
    const ws = line.wordOffsets?.[i] ?? -1;
    if (ws >= 0 && w.low !== undefined && ws < end && start < ws + w.text.length) worst = Math.min(worst ?? 1, w.low);
  });
  return worst;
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

/** Lines on the same row to the left of `line`, nearest first: where Arabic has the value. */
export function leftNeighbors(lines: DocLine[], line: DocLine): DocLine[] {
  if (!line.box) return [];
  return lines
    .filter((l) => l !== line && sameRow(line, l) && l.box![2] <= line.box![0] + 0.5 * (line.box![2] - line.box![0]))
    .sort((p, q) => q.box![2] - p.box![2]);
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
