/**
 * A question instead of search words: "the receipt from the bakery last week", "上個月麵包店的收據在哪裡". The kind of
 * paper and the time it names are understood, what says nothing is left out, and of the rest any word counts.
 */
import type { DocumentType } from "@freedomscan/schema";
import type { ParsedQuery } from "./types.ts";
import { findWord, parseSearchQuery, resolveDocumentType } from "./search.ts";
import { addDays, addMonths, daysInMonth, partialDateRange } from "./util/dates.ts";
import { isCjk } from "./util/text.ts";

export interface Sentence {
  types: DocumentType[];
  /** Folded as by `searchFold`; Chinese, Japanese and Korean in pairs of characters. */
  words: string[];
  /** The time it names, first and last day. */
  dates?: { start: string; end: string };
}

const FILLER = new Set(
  ("a about an and any all are as at be been by can could did do does document documents file files find for from get give had has have how i in is it its last latest list look " +
    "looking me much my need of on one or our out paper papers please search see show tell that the their them there these they this those to was we were what when where which who " +
    "whose will with would you your").split(" "),
);
/** Longest first; single characters only where no word of a paper is made with them. */
const FILLER_HAN =
  /什么时候|有没有|多少钱|请问|帮我|帮忙|我想|想要|我要|给我|找出|找到|寻找|搜寻|搜索|查找|哪里|哪儿|在哪|哪一|哪些|哪个|哪张|哪份|什么|多少|几月|何时|时候|所有|全部|有关|关于|相关|那张|那份|这张|这份|那些|这些|一张|一份|文件|文档|资料|东西|的|了|吗|呢|吧|啊|我|在|是|请|找/g;

type Unit = "week" | "month" | "year";
const RELATIVE: [RegExp, Unit, number][] = [
  [/\bthis week\b|这个?(?:星期|礼拜|周)|本周/, "week", 0],
  [/\blast week\b|上个?(?:星期|礼拜|周)/, "week", 1],
  [/\bthis month\b|这个?月|本月/, "month", 0],
  [/\blast month\b|上个?月/, "month", 1],
  [/\bthis year\b|今年/, "year", 0],
  [/\blast year\b|去年/, "year", 1],
  [/前年/, "year", 2],
];

function span(unit: Unit, back: number, today: string): { start: string; end: string } {
  if (unit === "year") return partialDateRange(String(+today.slice(0, 4) - back))!;
  if (unit === "month") return partialDateRange(addMonths(`${today.slice(0, 7)}-01`, -back).slice(0, 7))!;
  // From Sunday to Sunday: some weeks begin with it, others end with it.
  const sunday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) - 1 - 7 * back);
  return { start: sunday, end: addDays(sunday, 7) };
}

/** `text` without the time it names, and that time. */
function takeTime(text: string, today: string): { rest: string; dates?: { start: string; end: string } } {
  let m = /(?:民国 ?)?(\d{4}|1\d\d) ?年(?: ?(\d{1,2}) ?月)?/.exec(text);
  if (m) {
    const year = m[1]!.length === 4 ? m[1]! : String(+m[1]! + 1911);
    const range = partialDateRange(m[2] ? `${year}-${m[2]}` : year);
    if (range) return { rest: text.replace(m[0], " "), dates: { start: range.start, end: range.end } };
  }
  // "三月" and "3月" are the last ones there were.
  m = /(\d{1,2}|十[一二]|[一二三四五六七八九十]) ?月(?!租|费)/.exec(text);
  const month = m ? (/\d/.test(m[1]!) ? +m[1]! : m[1]!.length === 2 ? 10 + "一二".indexOf(m[1]![1]!) + 1 : "一二三四五六七八九十".indexOf(m[1]!) + 1) : 0;
  if (m && month >= 1 && month <= 12) {
    const of = /去年/.exec(text);
    const year = +today.slice(0, 4) - (of || month > +today.slice(5, 7) ? 1 : 0);
    const mm = String(month).padStart(2, "0");
    return { rest: text.replace(m[0], " ").replace(/去年|今年/, " "), dates: { start: `${year}-${mm}-01`, end: `${year}-${mm}-${daysInMonth(year, month)}` } };
  }
  for (const [re, unit, back] of RELATIVE) {
    const hit = re.exec(text);
    if (hit) {
      const { start, end } = span(unit, back, today);
      return { rest: text.replace(hit[0], " "), dates: { start, end } };
    }
  }
  return { rest: text };
}

/** The kinds of paper a run of Chinese (Japanese, Korean) names, and what is left of it. */
function takeTypes(run: string, types: Set<DocumentType>): string[] {
  const rest: string[] = [];
  let from = 0;
  for (let i = 0; i < run.length; i++) {
    for (let n = Math.min(8, run.length - i); n >= 2; n--) {
      const type = resolveDocumentType(run.slice(i, i + n));
      if (!type || type === "other") continue;
      types.add(type);
      rest.push(run.slice(from, i));
      from = i + n;
      i = from - 1;
      break;
    }
  }
  rest.push(run.slice(from));
  return rest;
}

/** @param today The asker's day, `YYYY-MM-DD`. */
export function readSentence(query: string | ParsedQuery, today: string): Sentence {
  const q = typeof query === "string" ? parseSearchQuery(query) : query;
  const { rest, dates } = takeTime(q.terms.join(" "), today);
  const types = new Set<DocumentType>();
  const words = new Set<string>();
  const single = new Set<string>();

  const latin: string[] = [];
  for (const piece of rest.split(" ")) {
    let word = "";
    let run = "";
    const flush = () => {
      if (word) latin.push(word);
      for (const part of takeTypes(run, types)) {
        for (const bit of part.split(FILLER_HAN)) {
          const chars = [...bit];
          if (chars.length === 1) single.add(bit);
          for (let i = 0; i + 1 < chars.length; i++) words.add(chars[i]! + chars[i + 1]!);
        }
      }
      word = "";
      run = "";
    };
    for (const c of piece) {
      const cjk = isCjk(c.codePointAt(0)!);
      if (cjk ? word : run) flush();
      if (cjk) run += c;
      else word += c;
    }
    flush();
  }
  latin: for (let i = 0; i < latin.length; i++) {
    const w = latin[i]!;
    // "driver's license", "contrat de location"
    for (let n = Math.min(4, latin.length - i); n >= 1; n--) {
      const type = n > 1 || !FILLER.has(w) ? resolveDocumentType(latin.slice(i, i + n).join(" ")) : null;
      if (!type || type === "other") continue;
      types.add(type);
      i += n - 1;
      continue latin;
    }
    if (FILLER.has(w)) continue;
    if (w.length > 1) words.add(w);
    else single.add(w);
  }
  for (const p of q.phrases) words.add(p);
  // One character alone is worth looking for only if there is nothing else to go by.
  return { types: [...types], words: words.size || types.size || dates ? [...words] : [...single], ...(dates ? { dates } : {}) };
}

/** What a sentence is compared with; the texts folded as by `searchFold`. */
export interface SearchedText {
  type: DocumentType;
  /** The date on it and the day it came in: people remember either. */
  dates: readonly (string | null | undefined)[];
  title: string;
  /** Folder, tags and values. */
  about: string;
  pages: readonly string[];
}

/** How well one document answers. */
export interface Answer<T> {
  doc: T;
  score: number;
  /** How many of the words are on it. */
  matched: number;
  /** It is of the kind that was asked for. */
  typed: boolean;
  /** … and from that time. */
  timely: boolean;
}

/** Whether one of the days lies in the time that was named. */
export const isTimely = (s: Sentence, dates: readonly (string | null | undefined)[]): boolean => !!s.dates && dates.some((x) => !!x && x.slice(0, 10) >= s.dates!.start && x.slice(0, 10) <= s.dates!.end);

/** What the words found where are worth, with the kind of paper. */
export const answerScore = (hits: number, matched: number, typed: boolean): number => hits + matched * 2 + (typed ? 4 : 0);

/**
 * Those that answer, best first. A kind of paper or a time in the question is no condition when nothing
 * would be left: a wrong guess must not hide what somebody looks for.
 */
export function bestAnswers<T>(s: Sentence, all: readonly Answer<T>[]): Answer<T>[] {
  let found = s.words.length ? all.filter((x) => x.matched) : s.types.length ? all.filter((x) => x.typed) : s.dates ? all.filter((x) => x.timely) : [];
  if (!found.length && s.types.length) found = all.filter((x) => x.typed);
  const timely = found.filter((x) => x.timely);
  if (timely.length) found = timely;
  // "台灣電力公司" is not answered by every paper with "公司" on it.
  const best = Math.max(0, ...found.map((x) => x.matched));
  return found.filter((x) => x.matched * 3 >= best).sort((a, b) => Number(b.typed) - Number(a.typed) || b.score - a.score);
}

/** The documents that answer, best first. */
export function answerSentence<T>(s: Sentence, docs: Iterable<T>, read: (doc: T) => SearchedText): { doc: T; score: number }[] {
  const all: Answer<T>[] = [];
  for (const doc of docs) {
    const d = read(doc);
    let score = 0;
    let matched = 0;
    for (const w of s.words) {
      const at = (text: string) => findWord(text, w).length;
      let hit = (at(d.title) ? 6 : 0) + (at(d.about) ? 3 : 0);
      let pages = 0;
      for (const p of d.pages) pages += Math.min(4, at(p));
      hit += Math.min(8, pages);
      if (hit) matched++;
      score += hit;
    }
    const typed = s.types.includes(d.type);
    all.push({ doc, score: answerScore(score, matched, typed), matched, typed, timely: isTimely(s, d.dates) });
  }
  return bestAnswers(s, all).map(({ doc, score }) => ({ doc, score }));
}
