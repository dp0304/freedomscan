/**
 * What was read on a paper, and what somebody writes instead: how a value is asked for, the text it
 * starts with, and what the text means. Nothing of the screen in here.
 */
import { DOCUMENT_FIELDS, LOCALES, type DocumentType, type Field, type Locale, type RegionCode } from "@freedomscan/schema";
import { fieldValueCodes, fieldValueLabel } from "@freedomscan/i18n/core";
import * as core from "@freedomscan/core";

export type FieldValue = Field["value"];
/** How a value is asked for: "choice" has words to choose from, "country" is written as a name and kept as three letters. */
export type AskKind = "text" | "date" | "period" | "number" | "money" | "choice" | "list" | "country";
export interface PageText {
  page: number;
  text: string;
}

const COUNTRIES: ReadonlySet<string> = new Set(["nationality", "issuingCountry", "country"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const definitionOf = (type: DocumentType, key: string) => DOCUMENT_FIELDS[type]?.find((f) => f.key === key);

export function isEmptyValue(value: FieldValue | undefined): boolean {
  return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
}

export function askKind(type: DocumentType, key: string, value?: FieldValue): AskKind {
  if (fieldValueCodes(type, key).length) return "choice";
  const kind = definitionOf(type, key)?.kind;
  if (kind === "text" && COUNTRIES.has(key)) return "country";
  if (kind === "date" || kind === "period" || kind === "number" || kind === "money" || kind === "list") return kind;
  // Something this kind of paper doesn't have by itself (an AI wrote it, or the kind was changed since): as it looks.
  if (kind === undefined) return Array.isArray(value) ? "list" : typeof value === "number" ? "number" : typeof value === "string" && DAY.test(value) ? "date" : "text";
  return "text";
}

/** A number as one types it here: no thousands, and the mark for decimals that is usual here. */
export function numberText(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 10 }).format(value);
}

/** The text an editor starts with. */
export function editText(type: DocumentType, key: string, value: FieldValue | undefined, locale: Locale): string {
  if (value === null || value === undefined || typeof value === "boolean") return "";
  if (Array.isArray(value)) return value.join("\n");
  if (typeof value === "number") return numberText(value, locale);
  return fieldValueLabel(type, key, value, locale, core.countryOf) ?? value;
}

/** "Acme, Inc." is one of them, not two. */
const PART_OF_NAME = /^(?:inc|llc|l\.l\.c|ltd|limited|co|corp|gmbh|plc|s\.?a|n\.?a|jr|sr|m\.?d|ph\.?d|esq)\b\.?/i;

/** One entry a line; on a single line commas part them, unless the one there was has a comma of its own. */
export function listEntries(text: string, before: readonly string[] = []): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length !== 1 || (before.length === 1 && /[,，、;；]/.test(before[0]!))) return lines;
  const out: string[] = [];
  for (const part of lines[0]!.split(/[,，、;；]/).map((p) => p.trim())) {
    if (!part) continue;
    if (out.length && PART_OF_NAME.test(part)) out[out.length - 1] += `, ${part}`;
    else out.push(part);
  }
  return out;
}

const MARKS: readonly (readonly [RegExp, string])[] = [
  [/NT\s?\$|新?[臺台]幣/i, "TWD"],
  [/US\s?\$|美元|美金/i, "USD"],
  [/HK\s?\$|港[幣币元]/i, "HKD"],
  [/€|欧元|歐元/, "EUR"],
  [/£|英[鎊镑]/, "GBP"],
  [/₩/, "KRW"],
  [/日[圓元]|円/, "JPY"],
  [/人民[幣币]/, "CNY"],
];

/** The currency a text names for sure. "$" alone says nothing: it stands for the money the paper is in anyway. */
export function currencyNamed(text: string): string | null {
  const half = core.toHalfWidth(text);
  for (const [mark, code] of MARKS) if (mark.test(half)) return code;
  const code = /(?:^|[^A-Za-z])([A-Za-z]{3})(?![A-Za-z])/.exec(half)?.[1]?.toUpperCase();
  if (!code) return null;
  if (code === "NTD") return "TWD";
  if (code === "RMB") return "CNY";
  return Intl.supportedValuesOf("currency").includes(code) ? code : null;
}

export type Typed = { value: FieldValue; currency?: string } | { wrong: "number" };

/** What a typed text means. Empty: there is no such value. */
export function typedValue(type: DocumentType, key: string, text: string, locale: Locale, before?: FieldValue): Typed {
  const kind = askKind(type, key, before);
  const s = text.trim();
  if (!s) return { value: null };
  if (kind === "number" || kind === "money") {
    const value = core.typedNumber(s, locale);
    if (value === null) return { wrong: "number" };
    const currency = kind === "money" ? currencyNamed(s) : null;
    return { value, ...(currency ? { currency } : {}) };
  }
  if (kind === "list") {
    const entries = listEntries(s, Array.isArray(before) ? before : []);
    return { value: entries.length ? entries : null };
  }
  const line = s.replace(/\s+/g, " ");
  if (kind === "country") return { value: core.countryOf(line)?.iso3 ?? line };
  if (kind === "choice") return { value: fieldValueCodes(type, key).find((c) => [c, fieldValueLabel(type, key, c, locale)].some((w) => w?.toLowerCase() === line.toLowerCase())) ?? line };
  if (key === "currency") return { value: currencyNamed(line) ?? line };
  // Numbers of papers come from keyboards that write wide digits, too.
  if (definitionOf(type, key)?.kind === "id" || key === "cardLast4" || key === "accountLast4") return { value: core.toHalfWidth(line).trim() };
  return { value: line };
}

/** "2026-11", "2026-01-01/2026-12-31" or one day, as the first and the last day. */
export function periodDays(value: FieldValue | undefined): [from: string, to: string] {
  if (typeof value !== "string") return ["", ""];
  const month = /^(\d{4})-(\d{2})$/.exec(value);
  if (month) return [`${value}-01`, lastOfMonth(Number(month[1]), Number(month[2]))];
  const [from = "", to = from] = value.split("/");
  return [DAY.test(from) ? from : "", DAY.test(to) ? to : ""];
}

const lastOfMonth = (year: number, month: number): string => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

/** The other way round, as it is read from papers: a whole month is just the month. */
export function periodOf(from: string, to: string): string | null {
  if (!from || !to) return from || to || null;
  const [a, b] = from <= to ? [from, to] : [to, from];
  if (a === b) return a;
  if (a.endsWith("-01") && b === lastOfMonth(Number(a.slice(0, 4)), Number(a.slice(5, 7)))) return a.slice(0, 7);
  return `${a}/${b}`;
}

export const sameValue = (a: FieldValue | undefined, b: FieldValue | undefined): boolean => (isEmptyValue(a) && isEmptyValue(b)) || JSON.stringify(a) === JSON.stringify(b);

export interface FoundValue {
  value: string | number;
  currency?: string;
  page: number;
}

/** The last day of something: of several on a paper it is rather the later one. */
const ENDS = /expir|due|until|end|deadline|renewal|returnBy|review/i;

/** Other days that stand on the pages, the likely ones first: one of them is often the one that was meant. */
export function daysOnPages(pages: readonly PageText[], key: string, opts: { locale: Locale; region?: RegionCode; except?: FieldValue; max?: number }): FoundValue[] {
  const days = new Map<string, FoundValue>();
  for (const f of core.findAll(pages, { kind: "date" }, opts)) {
    // (a year with two digits read as another century is no day anybody means)
    if (f.value !== opts.except && f.value >= "1900" && f.value < "2150" && !days.has(f.value)) days.set(f.value, { value: f.value, page: f.page });
  }
  const list = [...days.values()];
  if (ENDS.test(key)) list.sort((a, b) => String(b.value).localeCompare(String(a.value)));
  else if (key === "birthDate") list.sort((a, b) => String(a.value).localeCompare(String(b.value)));
  return list.slice(0, opts.max ?? 4);
}

/** Days on the pages that are still to come, the next one first: what somebody may want to be reminded of. */
export function daysAhead(pages: readonly PageText[], today: string, opts: { locale: Locale; region?: RegionCode; max?: number }): string[] {
  const years = Number(today.slice(0, 4));
  const days = new Set(core.findAll(pages, { kind: "date" }, opts).map((f) => f.value));
  return [...days].filter((d) => d > today && Number(d.slice(0, 4)) <= years + 10).sort().slice(0, opts.max ?? 4);
}

/** Other amounts that stand on the pages, the largest first. */
export function amountsOnPages(pages: readonly PageText[], opts: { locale: Locale; region?: RegionCode; except?: FieldValue; below?: number; max?: number }): FoundValue[] {
  const amounts = new Map<number, FoundValue>();
  for (const f of core.findAll(pages, { kind: "amount" }, opts)) {
    const value = Number(f.value);
    if (!(value > 0) || value === opts.except || (opts.below !== undefined && value >= opts.below) || amounts.has(value)) continue;
    amounts.set(value, { value, page: f.page, ...(f.currency ? { currency: f.currency } : {}) });
  }
  return [...amounts.values()].sort((a, b) => Number(b.value) - Number(a.value)).slice(0, opts.max ?? 4);
}

/** The money a new amount of this document is in. */
export function currencyFor(type: DocumentType, fields: readonly Field[], text: string, opts: { locale: Locale; region?: RegionCode }): string {
  const own = fields.find((f) => f.key === "currency")?.value;
  return (typeof own === "string" ? currencyNamed(own) : null) ?? fields.find((f) => f.currency && definitionOf(type, f.key)?.kind === "money")?.currency ?? core.inferCurrency(text, opts);
}

/** In the order of such papers; what they don't have by themselves comes last. */
export function inOrder(type: DocumentType, fields: readonly Field[]): Field[] {
  const at = new Map((DOCUMENT_FIELDS[type] ?? []).map((d, i) => [d.key, i]));
  return [...fields].sort((a, b) => (at.get(a.key) ?? 99) - (at.get(b.key) ?? 99));
}

export interface Correction {
  key: string;
  value: FieldValue;
  /** Where the value was picked on the pages, when it was: the place that was read before is not its own. */
  page?: number;
  currency?: string;
}

type Facts = { type: DocumentType; title: string; fields: Field[]; documentDate: string | null; capturedAt: string; source?: { mode?: unknown } | undefined };

/**
 * A document with one value corrected. What came from the value follows it: the day of the document, and
 * its name as long as nobody chose another ("Receipt Costco 83.20").
 */
export function corrected(doc: Facts, c: Correction): { fields: Field[]; documentDate?: string | null; title?: string } {
  const before = doc.fields.find((f) => f.key === c.key);
  const { box, ...place } = before ?? { key: c.key, value: null, confidence: 1 };
  const picked = c.page !== undefined;
  const next: Field = { ...place, ...(box && !picked ? { box } : {}), ...(picked ? { page: c.page! } : {}), key: c.key, value: c.value, confidence: 1, confirmed: true, ...(c.currency ? { currency: c.currency } : {}) };
  delete next.needsReview;
  let fields = before ? doc.fields.map((f) => (f.key === c.key ? next : f)) : [...doc.fields, next];
  // The money of a paper is a value of its own and stands with every amount as well.
  if (c.key === "currency" && typeof c.value === "string" && currencyNamed(c.value) === c.value) {
    const old = typeof before?.value === "string" ? before.value : undefined;
    fields = fields.map((f) => (definitionOf(doc.type, f.key)?.kind === "money" && (f.currency === undefined || old === undefined || f.currency === old) ? { ...f, currency: c.value as string } : f));
  }
  const was = core.documentDateFor(doc.type, doc.fields);
  const day = core.documentDateFor(doc.type, fields);
  const moved = day !== was && day !== doc.documentDate && (doc.documentDate === null || doc.documentDate === was) && (day !== null || isEmptyValue(c.value));
  const title = titleAfter(doc, { ...doc, fields, documentDate: moved ? day : doc.documentDate });
  return { fields, ...(moved ? { documentDate: day } : {}), ...(title ? { title } : {}) };
}

/** What a paper is says it on its first pages. */
const TELLING_PAGES = 8;

/**
 * A document as another kind of paper. A receipt has other values than a bill: they are read again for that kind. What
 * somebody has confirmed stays, what others wrote stays, and where there is nothing to read everything stays.
 */
export function asKind(doc: Facts, type: DocumentType, pages: readonly PageText[], opts: { locale: Locale; region?: RegionCode }): { type: DocumentType; fields?: Field[]; documentDate?: string; title?: string } {
  const read = type === doc.type ? [] : core.extractFields({ type, pages: pages.slice(0, TELLING_PAGES).map((p) => ({ ...p, lines: [] })), ...opts });
  if (!read.length) return { type };
  const kept = doc.fields.filter((f) => f.confirmed || !definitionOf(doc.type, f.key));
  const fresh = read.filter((f) => !kept.some((k) => k.key === f.key));
  // (the one from before knows its place on the page)
  const fields = [...fresh.map((f) => doc.fields.find((old) => old.key === f.key && sameValue(old.value, f.value)) ?? f), ...kept];
  const day = core.documentDateFor(type, fields);
  const moved = day !== null && day !== doc.documentDate && (doc.documentDate === null || doc.documentDate === core.documentDateFor(doc.type, doc.fields));
  const title = titleAfter(doc, { ...doc, type, fields, documentDate: moved ? day : doc.documentDate });
  return { type, fields, ...(moved ? { documentDate: day } : {}), ...(title ? { title } : {}) };
}

/** The name the app would give now, if the name there is came from the app. Of any other name only the day in front follows, where it is the paper's. */
export function titleAfter(before: Facts, after: Facts): string | null {
  const naming = (d: Facts) => ({ type: d.type, fields: d.fields, documentDate: d.documentDate, capturedAt: d.capturedAt, ...(d.source?.mode ? { mode: d.source.mode as never } : {}) });
  for (const locale of LOCALES) {
    for (const build of [core.buildDocumentTitle, core.buildDocumentName]) {
      if (build(naming(before), { locale }) !== before.title) continue;
      const title = build(naming(after), { locale });
      return title && title !== before.title ? title : null;
    }
  }
  const [was, day] = [before.documentDate, after.documentDate];
  return was && day && day !== was && before.title.startsWith(`${was} `) ? day + before.title.slice(was.length) : null;
}
