/**
 * Building blocks for field extraction: an extraction context, multilingual label matching on
 * folded text, value parsers (money, dates, ids, text) and "where is the value" search on the same
 * line, the same row to the right, or the line below (aligned with the label).
 */
import type { Box, Field, FieldValue, Locale, RegionCode } from "@freedomscan/schema";
import type { OcrPage } from "../types.ts";
import {
  boxForRange,
  centerDistanceX,
  linesBelow,
  rightNeighbors,
  toDocLines,
  unionBoxes,
  wordConfidence,
  type DocLine,
} from "../util/ocr.ts";
import { dateOrderFor, findDates, type DateMatch, type DateOrder } from "../util/dates.ts";
import { findMoney, inferCurrency, isZeroDecimalCurrency, type MoneyMatch } from "../util/money.ts";
import { escapeRegExp, fold1to1, hasCjk, scriptCounts, squash } from "../util/text.ts";
import { isTraditionalOnly } from "../util/hanfold.ts";

export interface Ctx {
  pages: OcrPage[];
  lines: DocLine[];
  /** Non-empty lines in reading order. */
  body: DocLine[];
  text: string;
  folded: string;
  locale?: Locale;
  region?: RegionCode;
  now: Date;
  order: DateOrder;
  roc: boolean;
  currency: string;
  moneyCache: Map<DocLine, MoneyMatch[]>;
  dateCache: Map<string, DateMatch[]>;
}

export function makeCtx(input: { pages: OcrPage[]; locale?: Locale; region?: RegionCode; now?: Date }): Ctx {
  const lines = toDocLines(input.pages ?? []);
  const body = lines.filter((l) => l.text.trim().length > 0);
  const text = body.map((l) => l.text).join("\n");
  let trad = 0;
  for (const ch of text) if (isTraditionalOnly(ch.codePointAt(0)!)) trad++;
  const sc = scriptCounts(text);
  const roc = input.locale === "zh-Hant" || /民國|民国|中華民國/.test(text) || (trad >= 3 && sc.kana === 0);
  return {
    pages: input.pages ?? [],
    lines,
    body,
    text,
    folded: body.map((l) => l.folded).join("\n"),
    locale: input.locale,
    region: input.region,
    now: input.now ?? new Date(),
    order: dateOrderFor(input.region, input.locale),
    roc,
    currency: inferCurrency(text, { region: input.region, locale: input.locale }),
    moneyCache: new Map(),
    dateCache: new Map(),
  };
}

// ---------------------------------------------------------------------------
// Values in a line
// ---------------------------------------------------------------------------

export function moneyIn(ctx: Ctx, line: DocLine): MoneyMatch[] {
  let m = ctx.moneyCache.get(line);
  if (!m) {
    m = findMoney(line.text, { region: ctx.region, locale: ctx.locale, text: ctx.text });
    ctx.moneyCache.set(line, m);
  }
  return m;
}

/** A money match that is plausibly an amount (not a box number, quantity or year). */
export function isPlausibleAmount(ctx: Ctx, line: DocLine, m: MoneyMatch): boolean {
  if (m.explicit || m.decimals === 2) return true;
  if (m.decimals === 1) return false;
  const cur = m.currency ?? ctx.currency;
  if (!isZeroDecimalCurrency(cur)) return false;
  // Integers in JPY/KRW/TWD documents: must not be followed by words on the line ("2 Federal …").
  const after = line.text.slice(m.end);
  if (/[A-Za-z\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]{2,}/.test(after) && !/^[\s]*(?:元|円|圓|원|-)/.test(after)) return false;
  if (Math.abs(m.amount) >= 1900 && Math.abs(m.amount) <= 2100 && !/[,.]/.test(m.raw) && !m.explicit) return false; // a year
  return Math.abs(m.amount) >= 1;
}

export function datesIn(ctx: Ctx, text: string, monthPrecision = false): DateMatch[] {
  const key = (monthPrecision ? "m:" : "d:") + text;
  let d = ctx.dateCache.get(key);
  if (!d) {
    d = findDates(text, { order: ctx.order, roc: ctx.roc, now: ctx.now, monthPrecision });
    ctx.dateCache.set(key, d);
  }
  return d;
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export type Label = string | RegExp;

/** Compile labels into one regex on folded text. Group 1 = Latin label, group 2 = CJK/regex label. */
export function labelRe(labels: Label[]): RegExp {
  const latin: string[] = [];
  const other: string[] = [];
  for (const l of labels) {
    if (l instanceof RegExp) other.push(l.source);
    else {
      const f = fold1to1(l);
      (hasCjk(f) ? other : latin).push(escapeRegExp(f).replace(/ /g, "\\s*"));
    }
  }
  latin.sort((a, b) => b.length - a.length);
  other.sort((a, b) => b.length - a.length);
  const parts: string[] = [];
  parts.push(latin.length ? `(?:^|[^a-z0-9])(${latin.join("|")})(?![a-z0-9])` : "(?!)");
  parts.push(other.length ? `(${other.join("|")})` : "(?!)");
  return new RegExp(parts.join("|"), "g");
}

export interface LabelHit {
  start: number;
  end: number;
}

/** All label occurrences in a line (offsets in line text). */
export function labelHits(line: DocLine, re: RegExp): LabelHit[] {
  const out: LabelHit[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line.folded))) {
    const g = m[1] ?? m[2] ?? m[0];
    const end = m.index + m[0].length;
    out.push({ start: end - g.length, end });
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

export function hasLabel(line: DocLine, re: RegExp): boolean {
  re.lastIndex = 0;
  return re.test(line.folded);
}

// ---------------------------------------------------------------------------
// Results → Field
// ---------------------------------------------------------------------------

export interface Span {
  line: DocLine;
  start: number;
  end: number;
}

export interface Found<T extends FieldValue = FieldValue> {
  value: T;
  conf: number;
  spans: Span[];
  currency?: string;
}

export function spanBox(spans: Span[]): Box | undefined {
  return unionBoxes(spans.map((s) => boxForRange(s.line, s.start, s.end)));
}

export function makeField(key: string, found: Found, extra: Partial<Field> = {}): Field {
  let conf = found.conf;
  const wcs = found.spans.map((s) => wordConfidence(s.line, s.start, s.end)).filter((n): n is number => n !== undefined);
  if (wcs.length) conf *= 0.7 + 0.3 * (wcs.reduce((a, b) => a + b, 0) / wcs.length);
  conf = Math.round(Math.max(0, Math.min(0.99, conf)) * 100) / 100;
  const field: Field = { key, value: found.value, confidence: conf };
  if (found.currency) field.currency = found.currency;
  const first = found.spans[0];
  if (first) {
    field.page = first.line.page;
    const box = spanBox(found.spans.filter((s) => s.line.page === first.line.page));
    if (box) field.box = box;
  }
  return { ...field, ...extra };
}

// ---------------------------------------------------------------------------
// Labeled value search
// ---------------------------------------------------------------------------

export type Parser<T extends FieldValue> = (text: string, line: DocLine, from: number) => { value: T; start: number; end: number; currency?: string } | null;

export interface LabeledOptions {
  /** Skip lines whose folded text matches. */
  exclude?: RegExp;
  /** Search the same row to the right (default true). */
  right?: boolean;
  /** How many lines below to search (default 1; 0 = none). */
  below?: number;
  /** Confidence for a same-line hit (default 0.92). */
  conf?: number;
}

/**
 * Every place where one of `labels` is followed by a value: same line after the label, then the same
 * row to the right, then the line(s) below — choosing the value horizontally aligned with the label.
 */
export function labeled<T extends FieldValue>(ctx: Ctx, re: RegExp, parse: Parser<T>, opts: LabeledOptions = {}): Found<T>[] {
  const out: Found<T>[] = [];
  const base = opts.conf ?? 0.92;
  for (const line of ctx.body) {
    if (opts.exclude) {
      opts.exclude.lastIndex = 0;
      if (opts.exclude.test(line.folded)) continue;
    }
    const hits = labelHits(line, re);
    if (!hits.length) continue;
    const hit = hits[0]!;
    // Value after the label, up to the next label on the same line.
    const next = hits.find((h) => h.start >= hit.end);
    const segEnd = next ? next.start : line.text.length;
    const seg = line.text.slice(0, segEnd);
    const same = parse(seg, line, hit.end);
    if (same) {
      out.push({ value: same.value, conf: base, spans: [{ line, start: hit.start, end: hit.end }, { line, start: same.start, end: same.end }], currency: same.currency });
      continue;
    }
    if (opts.right !== false) {
      let got = false;
      for (const r of rightNeighbors(ctx.body, line)) {
        const v = parse(r.text, r, 0);
        if (v) {
          out.push({ value: v.value, conf: base - 0.04, spans: [{ line, start: hit.start, end: hit.end }, { line: r, start: v.start, end: v.end }], currency: v.currency });
          got = true;
          break;
        }
      }
      if (got) continue;
    }
    const below = opts.below ?? 1;
    if (below > 0) {
      const labelBox = boxForRange(line, hit.start, hit.end);
      for (const b of linesBelow(ctx.body, line, below)) {
        const cands: { value: T; start: number; end: number; currency?: string; dist: number }[] = [];
        let from = 0;
        for (let guard = 0; guard < 8; guard++) {
          const v = parse(b.text, b, from);
          if (!v) break;
          const vb = boxForRange(b, v.start, v.end);
          const dist = labelBox && vb && b.words ? centerDistanceX(labelBox, vb) : Math.abs(v.start - hit.start) / 100;
          cands.push({ ...v, dist });
          if (v.end <= from) break;
          from = v.end;
        }
        if (cands.length) {
          cands.sort((p, q) => p.dist - q.dist);
          const v = cands[0]!;
          out.push({ value: v.value, conf: base - 0.1, spans: [{ line, start: hit.start, end: hit.end }, { line: b, start: v.start, end: v.end }], currency: v.currency });
          break;
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

export function moneyParser(ctx: Ctx, opts: { allowNegative?: boolean } = {}): Parser<number> {
  return (text, line, from) => {
    for (const m of moneyIn(ctx, line)) {
      if (m.start < from || m.end > text.length) continue;
      if (!isPlausibleAmount(ctx, line, m)) continue;
      if (m.amount < 0 && !opts.allowNegative) continue;
      return { value: m.amount, start: m.start, end: m.end, currency: m.currency ?? ctx.currency };
    }
    return null;
  };
}

export function dateParser(ctx: Ctx): Parser<string> {
  return (text, _line, from) => {
    for (const d of datesIn(ctx, text)) {
      if (d.start < from || d.precision !== "day") continue;
      return { value: d.iso, start: d.start, end: d.end };
    }
    return null;
  };
}

/** Rest of the segment after the label as text (separators trimmed); `null` when empty or numeric-only. */
export function textParser(opts: { max?: number; allowDigitsOnly?: boolean } = {}): Parser<string> {
  return (text, _line, from) => {
    let s = from;
    while (s < text.length && /[\s:：#.\-–—=|]/.test(text[s]!)) s++;
    let e = text.length;
    while (e > s && /[\s:：.,;|]/.test(text[e - 1]!)) e--;
    if (e <= s) return null;
    const value = squash(text.slice(s, e));
    if (!value || (!opts.allowDigitsOnly && !/[A-Za-z\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(value))) return null;
    if (value.length > (opts.max ?? 120)) return null;
    return { value, start: s, end: e };
  };
}

/** First match of `re` (on the raw text) after the label. */
export function idParser(re: RegExp, opts: { group?: number; normalize?: (s: string) => string } = {}): Parser<string> {
  return (text, _line, from) => {
    const g = new RegExp(re.source, re.flags.replace("g", "") + "g");
    g.lastIndex = from;
    const m = g.exec(text);
    if (!m) return null;
    const raw = m[opts.group ?? 0] ?? m[0];
    const start = m.index + m[0].indexOf(raw);
    return { value: opts.normalize ? opts.normalize(raw) : raw, start, end: start + raw.length };
  };
}

// ---------------------------------------------------------------------------
// Picking & helpers
// ---------------------------------------------------------------------------

export function best<T extends FieldValue>(list: Found<T>[]): Found<T> | undefined {
  let b: Found<T> | undefined;
  for (const f of list) if (!b || f.conf > b.conf) b = f;
  return b;
}

export function firstFound<T extends FieldValue>(list: Found<T>[]): Found<T> | undefined {
  return list[0];
}

export function spanOfLine(line: DocLine): Span {
  return { line, start: 0, end: line.text.length };
}

/** First date anywhere in the document within a plausible window around `now`. */
export function firstDate(ctx: Ctx, opts: { notFuture?: boolean; minYear?: number; skip?: RegExp } = {}): Found<string> | undefined {
  const all: { d: DateMatch; line: DocLine }[] = [];
  for (const line of ctx.body) {
    if (opts.skip) {
      opts.skip.lastIndex = 0;
      if (opts.skip.test(line.folded)) continue;
    }
    for (const d of datesIn(ctx, line.text)) if (d.precision === "day") all.push({ d, line });
  }
  const nowIso = ctx.now.toISOString().slice(0, 10);
  const plausible = all.filter(({ d }) => {
    if (opts.notFuture && d.iso > addDaysIso(nowIso, 2)) return false;
    if (opts.minYear && +d.iso.slice(0, 4) < opts.minYear) return false;
    return true;
  });
  const first = plausible[0];
  if (!first) return undefined;
  const distinct = new Set(plausible.map((p) => p.d.iso)).size;
  const conf = (distinct === 1 ? 0.88 : 0.76) - (first.d.ambiguous ? 0.12 : 0);
  return { value: first.d.iso, conf, spans: [{ line: first.line, start: first.d.start, end: first.d.end }] };
}

function addDaysIso(iso: string, n: number): string {
  const t = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Lines that look like a heading/title (not dates, not amounts, not mostly digits). */
export function isTextual(s: string): boolean {
  const t = s.trim();
  if (t.length < 2) return false;
  const letters = (t.match(/[A-Za-z\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
  const digits = (t.match(/\d/g) ?? []).length;
  return letters >= 2 && letters >= digits;
}

/** Strip label-like prefixes and trailing punctuation from a captured name. */
export function cleanName(s: string): string {
  return squash(s.replace(/^[\s:：\-–—=|,.]+/, "").replace(/[\s:：\-–—=|,;.]+$/, "").replace(/^["“'‘(]+|["”'’)]+$/g, ""));
}

export const COMPANY_SUFFIX =
  /\b(inc|llc|ltd|limited|corp|corporation|co\.?|company|gmbh|ag|kg|s\.?a\.?|s\.?l\.?|s\.?r\.?l\.?|s\.?p\.?a\.?|sarl|sas|bv|nv|plc|pty)\b\.?|株式会社|有限会社|合同会社|\(株\)|㈱|有限公司|股份有限公司|公司|集团|集團|商店|商行|주식회사|\(주\)|㈜/;
