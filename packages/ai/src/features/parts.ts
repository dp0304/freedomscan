import { toDoc, type TextPage } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";

/** Cutting text into parts a model can take, and finding the model's quotes again in the original. */

/** Rough and on the high side: a token per Chinese character, one per 3.5 other characters. */
export function estimateTokens(text: string): number {
  let wide = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x2e7f) wide++;
  return Math.ceil(wide * 1.1 + (text.length - wide) / 3.5);
}

/** Neighbours together until a group is full. An item that is too large alone gets its own group. */
export function group<T>(items: readonly T[], size: (t: T) => number, max: number, most = Infinity): T[][] {
  const out: T[][] = [];
  let current: T[] = [];
  let used = 0;
  for (const item of items) {
    const n = size(item);
    if (current.length > 0 && (used + n > max || current.length >= most)) {
      out.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += n;
  }
  if (current.length > 0) out.push(current);
  return out;
}

/** Pages of which only the recognised lines are known get their text from them, as everywhere in core. */
export function withText<P extends TextPage>(pages: readonly P[]): P[] {
  return pages.map((p) => (p.text || !p.lines?.length ? p : { ...p, text: p.lines.map((l) => l.text).join("\n") }));
}

/** Where a line that is too long can be cut: after a sentence, else anywhere. */
function cutPoint(text: string, max: number): number {
  return Math.max(text.lastIndexOf("。", max), text.lastIndexOf(". ", max), text.lastIndexOf("；", max)) + 1 || max;
}

/** Text in parts of at most `max` tokens; `text + gap` of all parts together is the original. */
export function cut(text: string, max: number): { text: string; gap: string }[] {
  const lines = text.split("\n");
  const pieces: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]! + (i < lines.length - 1 ? "\n" : "");
    while (estimateTokens(line) > max && line.length > 200) {
      const at = cutPoint(line, Math.max(200, Math.floor((line.length * max) / estimateTokens(line))));
      pieces.push(line.slice(0, at));
      line = line.slice(at);
    }
    if (line) pieces.push(line);
  }
  return group(pieces, estimateTokens, max).map((g) => {
    const whole = g.join("");
    const kept = whole.trimEnd();
    return { text: kept, gap: whole.slice(kept.length) };
  });
}

/** One line of a page with a number the model can refer to. */
export interface Row {
  no: number;
  page: number;
  start: number;
  text: string;
}

const LONG_LINE = 600;

export function rowsOf(pages: readonly TextPage[]): Row[] {
  const out: Row[] = [];
  const add = (page: number, start: number, text: string): void => {
    if (text.trim()) out.push({ no: out.length + 1, page, start, text });
  };
  for (const p of pages) {
    let from = 0;
    for (const line of p.text.split("\n")) {
      let start = from;
      let rest = line;
      // A paragraph without line breaks: cut after a sentence.
      while (rest.length > LONG_LINE) {
        const at = cutPoint(rest, LONG_LINE);
        add(p.page, start, rest.slice(0, at));
        start += at;
        rest = rest.slice(at);
      }
      add(p.page, start, rest);
      from += line.length + 1;
    }
  }
  return out;
}

export const numbered = (rows: readonly Row[]): string => rows.map((r) => `${r.no}|${r.text}`).join("\n");

/** Characters that models swap for one another when they quote. One in, one out: offsets stay valid. */
export function fold(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0xff00 && c < 0xff5f) out += String.fromCharCode(c - 0xfee0);
    else if (c === 0x3000 || c === 0xa0 || c === 10 || c === 13 || c === 9) out += " ";
    else if (c === 0x201c || c === 0x201d || c === 0x300c || c === 0x300d) out += '"';
    else if (c === 0x2018 || c === 0x2019) out += "'";
    else if (c === 0x2013 || c === 0x2014 || c === 0x2212) out += "-";
    else out += s[i];
  }
  return out;
}

export interface Place {
  page: number;
  start: number;
  end: number;
  text: string;
  box?: Box;
}

/** Finds the words a model quoted. */
export class Finder {
  private readonly pages: readonly TextPage[];
  private readonly rows: readonly Row[];
  private readonly texts = new Map<number, { raw: string; folded: string }>();
  private readonly doc: ReturnType<typeof toDoc>;

  constructor(pages: readonly TextPage[], rows: readonly Row[]) {
    this.pages = pages;
    this.rows = rows;
    this.doc = toDoc(pages);
    for (const p of pages) this.texts.set(p.page, { raw: p.text, folded: fold(p.text) });
  }

  /** One place per quote; none is given out twice, so repeated edits go to repeated words. */
  locate(quotes: readonly { quote: string; line: number }[]): (Place | null)[] {
    const taken: Place[] = [];
    return quotes.map((q) => {
      const place = this.find(q.quote, q.line, taken);
      if (place) taken.push(place);
      return place;
    });
  }

  private find(quote: string, lineNo: number, taken: readonly Place[]): Place | null {
    // The model may copy the line number along.
    const q = fold(quote.replace(/^\s*\d+\|/, "")).trim();
    if (!q) return null;
    const row = this.rows[lineNo - 1];
    if (row) {
      // In its line, then around it: a quote can run over a line break, a number can be off by one.
      const near = this.within(row.page, q, row.start, row.start + row.text.length, taken) ?? this.within(row.page, q, row.start - 200, row.start + row.text.length + 200, taken);
      if (near) return near;
    }
    // Somewhere else only when there is no doubt which place is meant.
    let only: Place | null = null;
    for (const p of this.pages) {
      const text = this.texts.get(p.page)!.folded;
      const first = text.indexOf(q);
      if (first < 0) continue;
      if (only || text.indexOf(q, first + 1) >= 0) return null;
      only = this.within(p.page, q, first, first + q.length, taken);
    }
    return only;
  }

  private within(page: number, q: string, from: number, to: number, taken: readonly Place[]): Place | null {
    const t = this.texts.get(page);
    if (!t) return null;
    for (let at = t.folded.indexOf(q, Math.max(0, from)); at >= 0 && at < to; at = t.folded.indexOf(q, at + 1)) {
      const end = at + q.length;
      if (taken.some((x) => x.page === page && x.start < end && at < x.end)) continue;
      const box = this.doc.box(page, at, end);
      return { page, start: at, end, text: t.raw.slice(at, end), ...(box ? { box } : {}) };
    }
    return null;
  }
}
