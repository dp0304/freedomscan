/**
 * A document as one row of words, for comparing it with another one: a Chinese or Japanese character is a word, a
 * number with its separators is one, and signs and blanks are none. Every word knows where it stands on the paper.
 */
import type { Box } from "@freedomscan/schema";
import type { OcrPage, OcrWord } from "../types.ts";
import { withoutSigns } from "../scripts/letters.ts";
import { hanFoldChar } from "../util/hanfold.ts";
import { pageText, unionBoxes } from "../util/ocr.ts";
import { fold1to1, isHan, isHangul, isKana, isWordChar } from "../util/text.ts";

/** A line as printed: nothing is put right here, unlike where fields are read. */
export interface Line {
  /** 1-based. */
  page: number;
  text: string;
  box?: Box;
  words: OcrWord[];
  /** Where each word begins in `text`, -1 where it isn't there. */
  offsets: number[];
  /** Cut into a seal or stamp. */
  stamp: boolean;
}

export interface Place {
  /** 1-based. */
  page: number;
  box: Box;
}

export interface Token {
  /** What two words must share to be the same: without case, width, accents, script (繁／簡) and the notation of a number. */
  key: string;
  kind: "char" | "word" | "number" | "money" | "tick";
  /** Where it stands in {@link Paper.text}. */
  start: number;
  end: number;
  /** Pieces of lines: two for a word that is cut at the end of a line. */
  at: { line: Line; start: number; end: number }[];
}

export interface Paper {
  /** All lines that count, one after the other, as printed. */
  text: string;
  tokens: Token[];
  /** Where each line begins in `text`. */
  lines: { line: Line; start: number }[];
  /** Seals and stamps: none of their words count. What is cut into a round one is read in another order every time. */
  stamps: Line[];
}

const TICKS: Record<string, string> = { "□": "□", "☐": "□", "▢": "□", "〇": "", "■": "■", "☑": "■", "☒": "■", "▣": "■", "✓": "■", "✔": "■" };
const MONEY = /^(?:[A-Z]{1,3}\$|[$€£¥￥₩₹฿₫₽₴]|RMB|NTD|TWD|USD|EUR|GBP|JPY|CNY|HKD)/;
const THAI = (cp: number): boolean => cp >= 0xe00 && cp <= 0xeff;
const MARK = /\p{M}/u;

/** A number without its notation: 1,200.00 → 1200, 2026/01/05 → 2026-1-5, 02-2345-6789 → 0223456789. */
export function numberKey(raw: string): string {
  const s = fold1to1(raw);
  const grouped = /^(\d{1,3})((?:([,.'’ ])\d{3})(?:\3\d{3})*)(?:([.,])(\d{1,2}))?$/.exec(s);
  if (grouped && grouped[3] !== grouped[4]) return decimals(grouped[1]! + grouped[2]!.replace(/\D/g, ""), grouped[5] ?? "");
  const plain = /^(\d+)[.,](\d+)$/.exec(s);
  if (plain) return decimals(plain[1]!, plain[2]!);
  if (DAY.test(s)) return s.split(/[-/.]/).map((p) => p.replace(/^0+(?=\d)/, "")).join("-");
  // 05 of a month is 5; the zeros of a longer number mean something.
  if (/^\d+$/.test(s)) return s.replace(/^0(?=\d$)/, "");
  return s.replace(/[-‐ ]/g, "").replace(/[，]/g, ",");
}
/** 2026/01/05, 5.1.2026, 12-25-2026 */
const DAY = /^\d{1,4}([-/.])\d{1,2}\1\d{1,4}$/;
const decimals = (whole: string, rest: string): string => {
  const cents = rest.replace(/0+$/, "");
  return cents ? `${whole}.${cents}` : whole;
};

const wordKey = (s: string): string => {
  const f = withoutSigns(fold1to1(s));
  return /\d/.test(f) ? f.replace(/[-‐ ]/g, "") : f.replace(/[’‘`]/g, "'");
};

/** What stands at `i`: its end, its kind, its key. Null for signs and blanks. */
function wordAt(s: string, i: number): { end: number; kind: Token["kind"]; key: string } | null {
  const cp = s.codePointAt(i)!;
  const c = String.fromCodePoint(cp);
  const tick = TICKS[c];
  if (tick) return { end: i + c.length, kind: "tick", key: tick };
  if (isHan(cp) || isKana(cp)) return { end: i + c.length, kind: "char", key: hanFoldChar(fold1to1(c)) };
  if (THAI(cp) && /\p{L}/u.test(c)) {
    // Thai has no blanks between its words: a letter with its signs.
    let end = i + 1;
    while (end < s.length && MARK.test(s[end]!)) end++;
    return { end, kind: "char", key: s.slice(i, end) };
  }
  const money = MONEY.exec(fold1to1(s.slice(i, i + 4)).toUpperCase());
  // A code only before a number ("USD 1,200"); "EUR" in a sentence is a word like others.
  if (money && (/[^A-Z]/.test(money[0]) || /^\s?\d/.test(s.slice(i + money[0].length)))) return { end: i + money[0].length, kind: "money", key: money[0] === "￥" ? "¥" : money[0] };
  if (c === "%" || c === "％") return { end: i + 1, kind: "number", key: "%" };
  if (c === "‰") return { end: i + 1, kind: "number", key: "‰" };
  if (c === "№") return { end: i + 1, kind: "word", key: "no" };
  // 12 / 12 / 2026, written into the boxes of a form.
  const day = /\d/.test(c) ? /^(\d{1,4})\s{0,2}([-/.])\s{0,2}(\d{1,2})\s{0,2}\2\s{0,2}(\d{1,4})(?![-/.]?\d)/.exec(s.slice(i, i + 24)) : null;
  if (day && day[1]!.length + day[4]!.length >= 5) return { end: i + day[0].length, kind: "number", key: numberKey(`${day[1]}-${day[3]}-${day[4]}`) };
  // A minus belongs to its number; a dash between two words doesn't.
  const minus = /^[-−–]\d/.test(s.slice(i, i + 2)) && (i === 0 || /[\s(（$€£¥:：]/.test(s[i - 1]!));
  if (!minus && !isLetter(cp)) return null;
  let end = i + (minus ? 1 : 0);
  while (end < s.length) {
    const p = s.codePointAt(end)!;
    const size = p > 0xffff ? 2 : 1;
    if (isLetter(p) || MARK.test(String.fromCodePoint(p))) end += size;
    else if (end > i && end + 1 < s.length && isLetter(s.codePointAt(end + 1)!) && joins(s, i, end)) end += 1;
    else break;
  }
  const raw = s.slice(i, end);
  if (/^[-−–]?[\d.,:/'’-]+$/.test(fold1to1(raw))) return { end, kind: "number", key: minus ? `-${numberKey(raw.slice(1))}` : numberKey(raw) };
  return { end, kind: "word", key: wordKey(raw) };
}
/** Is the sign at `at` inside of a word or number: 1,200.00, 10:30, YB-2026-0001, don't, a@b.tw? */
function joins(s: string, from: number, at: number): boolean {
  const c = s[at]!;
  if (!/[-‐–.,:/'’@_&]/.test(c)) return false;
  const digits = /\d/.test(s[at - 1]!) && /\d/.test(s[at + 1]!);
  if (c === "," || c === ":") return digits;
  const said = s.slice(from, at);
  // "from – to" of two days: two words.
  if (/[-‐–]/.test(c) && DAY.test(said) && /[/.]/.test(said)) return false;
  if (c === "–") return false;
  // 45/50 and 45 / 50 are the same two numbers; 2026/01/05 is one day.
  if (c === "/" && digits && /^\d+$/.test(said)) return DAY.test(/^[\d/]+/.exec(s.slice(from))![0]);
  return true;
}
const isLetter = (cp: number): boolean => (isWordChar(cp) || isHangul(cp) || cp > 0xffff) && !THAI(cp) && !isHan(cp) && !isKana(cp);

/** "第 3 頁 / 共 5 頁", "- 3 -", "3/5", "Page 3 of 5": says nothing about what is agreed on. */
const PAGE_NUMBER = /^[-–—·•|\s]*(?:(?:第|頁次|页次|page|p\.?|seite|página|pagina|стр\.?|страница)\s*)?[:：]?\s*\d{1,4}\s*(?:頁|页|ページ|쪽)?\s*(?:(?:[,，/／|·]|of|von|de|di|sur|из|共|全)\s*)*(?:\d{1,4}\s*(?:頁|页|ページ|쪽)?)?[-–—·•|\s]*$/i;

/** Lines in the margins that say the same on several pages: only the first one counts. */
function running(lines: readonly Line[]): Set<Line> {
  const out = new Set<Line>();
  const pages = new Set(lines.map((l) => l.page));
  const seen = new Map<string, Line[]>();
  for (const l of lines) {
    if (!l.box || (l.box[1] > 0.1 && l.box[3] < 0.9)) continue;
    if (PAGE_NUMBER.test(l.text.trim())) out.add(l);
    else if (pages.size > 1) {
      const said = `${l.box[1] < 0.5 ? "top" : "foot"}|${fold1to1(l.text).replace(/\d+/g, "#").replace(/\s+/g, "")}`;
      seen.set(said, [...(seen.get(said) ?? []), l]);
    }
  }
  for (const same of seen.values()) {
    if (new Set(same.map((l) => l.page)).size < Math.max(2, Math.ceil(pages.size / 2))) continue;
    const first = same[0]!.page;
    for (const l of same) if (l.page !== first) out.add(l);
  }
  return out;
}

function linesOf(pages: readonly OcrPage[]): Line[] {
  return pages.flatMap((p): Line[] => {
    if (!p.lines?.length) return pageText(p).split("\n").map((text) => ({ page: p.page, text, words: [], offsets: [], stamp: false }));
    return p.lines.map((l) => {
      let from = 0;
      const offsets = (l.words ?? []).map((w) => {
        const at = l.text.indexOf(w.text, from);
        if (at >= 0) from = at + w.text.length;
        return at;
      });
      return { page: p.page, text: withGaps(l.text, l.words ?? [], offsets), ...(isBox(l.box) ? { box: l.box } : {}), words: l.words ?? [], offsets, stamp: l.stamp === true };
    });
  });
}
/** "Desk  2  4,500", a row that is one line: a wide blank where a cell ends, or "2 4,500" looks like one number. A blank for a blank: no place moves. */
function withGaps(text: string, words: readonly OcrWord[], offsets: readonly number[]): string {
  let out = text;
  for (let i = 1; i < words.length; i++) {
    const [one, two] = [words[i - 1]!, words[i]!];
    const [end, next] = [offsets[i - 1]! + one.text.length, offsets[i]!];
    if (offsets[i - 1]! < 0 || next <= end || !isBox(one.box) || !isBox(two.box) || text.slice(end, next).trim()) continue;
    if (apart(one.box, two.box) > WIDE * Math.min(one.box[3] - one.box[1], two.box[3] - two.box[1])) out = `${out.slice(0, end)}\u3000${out.slice(end + 1)}`;
  }
  return out;
}
/** More than a blank, as a part of the line's height. */
const WIDE = 0.9;
const apart = (a: Box, b: Box): number => Math.max(b[0] - a[2], a[0] - b[2]);

const isBox = (b: unknown): b is Box => Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number" && Number.isFinite(n));

export function paperOf(pages: readonly OcrPage[]): Paper {
  const read = linesOf(pages);
  const stamps = read.filter((l) => l.stamp);
  const all = stamps.length ? read.filter((l) => !l.stamp) : read;
  const skip = running(all);
  const lines: Paper["lines"] = [];
  const tokens: Token[] = [];
  let text = "";
  for (const line of all) {
    const s = line.text;
    if (skip.has(line) || !s.trim()) continue;
    const last = text.codePointAt(text.length - 1);
    const next = s.codePointAt(0)!;
    // "agree-" and "ment" are one word.
    const cut = /[a-zß-öø-ÿа-я]-$/i.test(text) && /^[a-zß-öø-ÿа-я]/.test(s) && tokens.length > 0 ? tokens[tokens.length - 1] : undefined;
    const above = lines[lines.length - 1]?.line;
    if (above && !cut) text += cells(above, line) || (CLAUSE.test(above.text) && sameRow(above, line)) ? "\u3000" : last !== undefined && isWide(last) && isWide(next) ? "" : " ";
    const start = text.length;
    text += s;
    lines.push({ line, start });
    for (let i = 0; i < s.length; ) {
      const t = wordAt(s, i);
      if (!t) {
        i += s.codePointAt(i)! > 0xffff ? 2 : 1;
        continue;
      }
      if (i === 0 && cut && t.kind === "word" && cut.kind === "word") {
        cut.key = wordKey(text.slice(cut.start, cut.end) + s.slice(0, t.end));
        cut.end = start + t.end;
        cut.at.push({ line, start: 0, end: t.end });
      } else tokens.push({ key: t.key, kind: t.kind, start: start + i, end: start + t.end, at: [{ line, start: i, end: t.end }] });
      i = t.end;
    }
  }
  return { text, tokens, lines, stamps };
}
const isWide = (cp: number): boolean => isHan(cp) || isKana(cp) || (cp >= 0x3000 && cp <= 0x303f) || (cp >= 0xff00 && cp <= 0xff60);

/** 第三條, 1., (二), •: what comes now is something new. */
const NEW_CLAUSE = /^\s*(?:[(（]?[\d一二三四五六七八九十]{1,3}[.)、．）]|第.{1,4}[條条章節节款項项]|(?:article|section|clause|§)\s*\d|[•●○■□☐☑☒✓*–-]\s*\S)/i;

/** Does the sentence go on in the line below? A heading, a row of a table and the end of an address end where they end. `known`: lines of the paragraph. */
export function goesOn(one: Line, two: Line, known: readonly Line[]): boolean {
  if (NEW_CLAUSE.test(two.text)) return false;
  const [a, b] = [one.box, two.box];
  if (!a || !b || one.page !== two.page) return true;
  const [h1, h2] = [a[3] - a[1], b[3] - b[1]];
  // Side by side: cells of one row. Written downwards: nothing is known.
  if (Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.5 * Math.min(h1, h2) || (one.text.length > 1 && a[2] - a[0] < 0.6 * h1)) return true;
  // At the top of the next column.
  if (b[3] <= a[1]) return true;
  const back = RIGHT_TO_LEFT.test(one.text);
  // Some way below, or back at the beginning of the next row.
  if (b[1] - a[3] > 1.6 * Math.max(h1, h2) || (back ? a[2] <= b[0] : a[0] >= b[2])) return false;
  // The first word below would have found room behind the last one here: somebody wanted a new line.
  const letter = (a[2] - a[0]) / Math.max(1, span(one.text.trim()));
  const next = two.text.trim();
  const word = isWide(next.codePointAt(0) ?? 0) ? 1 : span(/^\S+/.exec(next)?.[0] ?? "");
  const edge = [two, ...known].flatMap((l) => (l.box ? [back ? -l.box[0] : l.box[2]] : []));
  const free = Math.max(...edge) - (back ? -a[0] : a[2]);
  return free < (word + 1) * letter;
}

/** For each word, and for the end: 1 where it begins a paragraph, a row or a cell of its own. */
export function openings(p: Paper): Uint8Array {
  const out = new Uint8Array(p.tokens.length + 1);
  const number = new Map(p.lines.map(({ line }, i) => [line, i]));
  const opens = new Uint8Array(p.lines.length);
  let begin = 0;
  for (let i = 1; i < p.lines.length; i++) {
    const [one, two] = [p.lines[i - 1]!.line, p.lines[i]!.line];
    if (goesOn(one, two, p.lines.slice(Math.max(begin, i - 12), i).map((l) => l.line)) && !cells(one, two)) continue;
    opens[i] = 1;
    begin = i;
  }
  out[0] = out[p.tokens.length] = 1;
  for (let i = 1; i < p.tokens.length; i++) {
    const [before, here] = [p.tokens[i - 1]!.at, p.tokens[i]!.at];
    const [from, to] = [number.get(before[before.length - 1]!.line) ?? 0, number.get(here[0]!.line) ?? 0];
    if (opens.subarray(from + 1, to + 1).includes(1)) out[i] = 1;
  }
  return out;
}
/** Nothing but the number of a clause, which often stands apart from it. */
const CLAUSE = /^\s*(?:第\s*[\d〇零一二三四五六七八九十百]{1,5}\s*[條条章节節款項项目編编]|[(（]?(?:\d{1,3}(?:\.\d{1,3})*|[一二三四五六七八九十]{1,3}|[a-z]|[ivx]{1,5})[.)）、．:：]|[•●○■□*–-])\s*$/i;

const sameRow = ({ box: a, page }: Line, { box: b, page: other }: Line): boolean =>
  a !== undefined && b !== undefined && page === other && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.5 * Math.min(a[3] - a[1], b[3] - b[1]);

/** Side by side with more than a blank between them. */
const cells = (one: Line, two: Line): boolean =>
  sameRow(one, two) && !CLAUSE.test(one.text) && apart(one.box!, two.box!) > WIDE * Math.min(one.box![3] - one.box![1], two.box![3] - two.box![1]);

// Places --------------------------------------------------------------------------------------------

const width = (c: string): number => {
  const cp = c.codePointAt(0)!;
  return isWide(cp) || isHangul(cp) ? 1 : /[ilI1.,:;'|!()[\] ]/.test(c) ? 0.32 : /[mwMW@%]/.test(c) ? 0.85 : 0.56;
};
const span = (s: string): number => [...s].reduce((n, c) => n + width(c), 0);
export const RIGHT_TO_LEFT = /[\u0590-\u08ff]/;

/** Part of a word: as wide as its characters are, from the side the script begins on, downwards in vertical writing. */
function partOf(box: Box, text: string, start: number, end: number): Box {
  const all = span(text);
  if (all <= 0 || (start <= 0 && end >= text.length)) return box;
  const [from, to] = [span(text.slice(0, Math.max(0, start))) / all, span(text.slice(0, end)) / all];
  const [w, h] = [box[2] - box[0], box[3] - box[1]];
  if (text.length > 1 && w < 0.6 * h) return [box[0], box[1] + from * h, box[2], box[1] + to * h];
  return RIGHT_TO_LEFT.test(text) ? [box[2] - to * w, box[1], box[2] - from * w, box[3]] : [box[0] + from * w, box[1], box[0] + to * w, box[3]];
}

function pieceBox(line: Line, start: number, end: number): Box | undefined {
  const parts: Box[] = [];
  line.words.forEach((w, i) => {
    const s = line.offsets[i]!;
    if (s < 0 || s >= end || s + w.text.length <= start || !w.box) return;
    parts.push(partOf(w.box, w.text, start - s, end - s));
  });
  if (parts.length > 0) return unionBoxes(parts);
  return line.box ? unionBoxes([partOf(line.box, line.text, start, end)]) : undefined;
}

/** Where the words from `from` to before `to` stand: one box for each line. */
export function placesOf(paper: Paper, from: number, to: number): Place[] {
  const by = new Map<Line, [number, number]>();
  for (let i = from; i < to; i++) {
    for (const p of paper.tokens[i]!.at) {
      const known = by.get(p.line);
      by.set(p.line, known ? [Math.min(known[0], p.start), Math.max(known[1], p.end)] : [p.start, p.end]);
    }
  }
  return [...by].flatMap(([line, [s, e]]) => {
    const box = pieceBox(line, s, e);
    return box ? [{ page: line.page, box }] : [];
  });
}

/** How sure the reader was of these words, 0..1; 1 where it doesn't say (text that came with the file). */
export function sureness(paper: Paper, from: number, to: number): number {
  let least = 1;
  for (let i = from; i < to; i++) {
    for (const { line, start, end } of paper.tokens[i]!.at) {
      line.words.forEach((w, n) => {
        const s = line.offsets[n]!;
        if (s >= 0 && s < end && start < s + w.text.length) least = Math.min(least, w.low ?? w.confidence ?? 1);
      });
    }
  }
  return least;
}
