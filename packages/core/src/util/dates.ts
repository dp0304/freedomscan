/**
 * Calendar-date helpers. All arithmetic is done on `YYYY-MM-DD` strings through UTC so results do
 * not depend on the runtime's time zone. Parsing understands the date styles found on documents in
 * our 10 locales (§4.3): ISO, US M/D/Y, D/M/Y, 2026年3月14日, 2026년 3월 14일, Japanese eras (令和),
 * ROC years (民國115年 / 115/03/14), and month names in en/es/pt/fr/de/it. Papers in Cyrillic, Greek, Arabic,
 * Devanagari and Thai bring their own digits, months and years, see `scripts/calendar.ts`.
 */
import type { Locale, RegionCode } from "@freedomscan/schema";
import { fold1to1, toHalfWidth } from "./text.ts";
import { guessLocale, placeOf, type Place } from "./place.ts";
import { bareText, hasOwnSigns, placeIn, westernDigits, writingOf, type BareText } from "../scripts/letters.ts";
import { calendarOf, namedDays, namedDaysOfAnyYear, namedRange, solarMonthDays, solarToGregorian, thaiShortYear, type Calendar } from "../scripts/calendar.ts";

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

const DAY_MS = 86_400_000;

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] ?? 0;
}

export function isValidYmd(y: number, m: number, d: number): boolean {
  return Number.isInteger(y) && Number.isInteger(m) && Number.isInteger(d) && y >= 1000 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

export function toIso(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

export function toIsoMonth(y: number, m: number): string {
  return `${y}-${pad2(m)}`;
}

/** Strict `YYYY-MM-DD` (a time part after `T` is ignored). */
export function parseIso(iso: string | null | undefined): Ymd | null {
  if (typeof iso !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(iso);
  if (!m) return null;
  const y = +m[1]!;
  const mo = +m[2]!;
  const d = +m[3]!;
  return isValidYmd(y, mo, d) ? { y, m: mo, d } : null;
}

export function isIsoDate(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && parseIso(s) !== null;
}

export function isoToUtcMs(iso: string): number {
  const p = parseIso(iso);
  if (!p) throw new RangeError(`invalid ISO date: ${iso}`);
  return Date.UTC(p.y, p.m - 1, p.d);
}

export function utcMsToIso(ms: number): string {
  const dt = new Date(ms);
  return toIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(iso: string, days: number): string {
  return utcMsToIso(isoToUtcMs(iso) + days * DAY_MS);
}

/** Calendar-month arithmetic; the day is clamped to the target month (Aug 31 − 6 months = Feb 28). */
export function addMonths(iso: string, months: number): string {
  const p = parseIso(iso);
  if (!p) throw new RangeError(`invalid ISO date: ${iso}`);
  const total = p.y * 12 + (p.m - 1) + months;
  const y = Math.floor(total / 12);
  const m = total - y * 12 + 1;
  return toIso(y, m, Math.min(p.d, daysInMonth(y, m)));
}

/** Whole days from `b` to `a` (a − b). */
export function diffDays(a: string, b: string): number {
  return Math.round((isoToUtcMs(a) - isoToUtcMs(b)) / DAY_MS);
}

export function compareIso(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Calendar date of `date` in the device's time zone, or at a fixed UTC offset when given. */
export function localIsoDate(date: Date, utcOffsetMinutes?: number): string {
  if (utcOffsetMinutes === undefined) return toIso(date.getFullYear(), date.getMonth() + 1, date.getDate());
  return utcMsToIso(date.getTime() + utcOffsetMinutes * 60_000);
}

/** `2026-03-14T18:22:05-07:00` style timestamp (offset defaults to the device's). */
export function formatIsoDateTime(date: Date, utcOffsetMinutes?: number): string {
  const off = utcOffsetMinutes ?? -date.getTimezoneOffset();
  const t = new Date(date.getTime() + off * 60_000);
  const sign = off < 0 ? "-" : "+";
  const abs = Math.abs(off);
  return (
    `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}` +
    `T${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}:${pad2(t.getUTCSeconds())}` +
    `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
  );
}

/**
 * `2026` → whole year, `2026-03` → whole month, `2026-03-14` → that day. Accepts `/` and `.` too.
 * Used for `date:2026-03`, `expires:2027`, `date>2026` style search conditions.
 */
export function partialDateRange(s: string): { start: string; end: string; precision: "year" | "month" | "day" } | null {
  const t = s.trim();
  let m = /^(\d{4})$/.exec(t);
  if (m) {
    const y = +m[1]!;
    return { start: toIso(y, 1, 1), end: toIso(y, 12, 31), precision: "year" };
  }
  m = /^(\d{4})[-/.](\d{1,2})$/.exec(t);
  if (m) {
    const y = +m[1]!;
    const mo = +m[2]!;
    if (mo < 1 || mo > 12) return null;
    return { start: toIso(y, mo, 1), end: toIso(y, mo, daysInMonth(y, mo)), precision: "month" };
  }
  m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (m) {
    const y = +m[1]!;
    const mo = +m[2]!;
    const d = +m[3]!;
    if (!isValidYmd(y, mo, d)) return null;
    const iso = toIso(y, mo, d);
    return { start: iso, end: iso, precision: "day" };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Parsing dates out of OCR text
// ---------------------------------------------------------------------------

export type DateOrder = "MDY" | "DMY" | "YMD";

export interface DateMatch {
  /** `YYYY-MM-DD`, or `YYYY-MM` when precision is "month". */
  iso: string;
  precision: "day" | "month";
  start: number;
  end: number;
  raw: string;
  /** Day and month could be swapped (e.g. 03/04/2026) and the paper does not say which is which. */
  ambiguous?: boolean;
  /** The same digits read the other way round, when that is a date as well. */
  other?: string;
  /** First and last day of a month of the Persian year, which begins and ends within ours. */
  days?: [string, string];
}

export interface FindDatesOptions {
  order?: DateOrder;
  /** The paper itself settles the order (see {@link paperDateOrder}): 03/04/2026 is not in doubt. */
  sure?: boolean;
  /** Interpret 3-digit years (115/03/14, 115年) as Taiwan ROC years. */
  roc?: boolean;
  now?: Date;
  /** Also return month-precision matches ("November 2026", "2026年11月", "11/2026"). */
  monthPrecision?: boolean;
  /** The paper counts Persian (1405) or Buddhist years (2569). Found out from the text itself when it is not given. */
  calendar?: Calendar;
}

/**
 * Numeric date order a reader is used to. The language says more than the region: outside China the
 * app has one region for everybody, and nobody who reads German or French writes the month first.
 */
export function dateOrderFor(region?: RegionCode, locale?: Locale): DateOrder {
  if (region === "cn" || locale === "zh-Hans" || locale === "zh-Hant" || locale === "ja" || locale === "ko") return "YMD";
  if (locale && locale !== "en") return "DMY";
  if (region === "intl-eu") return "DMY";
  return region === "intl-us" || locale === "en" ? "MDY" : "DMY";
}

export interface PaperDateOrder {
  order: DateOrder;
  /** Something on the paper settles it; otherwise 05/12/2026 is a guess that a person has to see. */
  sure: boolean;
}

/** "3. 14.03.1990" on a licence: the 3 is the number of the box, not a day of the year 2003. */
const NOT_A_BOX = "(?!\\d\\.(?:\\s*\\d{1,2}\\.\\d{1,2}\\.\\d{4}|\\s+\\d{1,2}\\.\\d{1,2}\\.\\d{2})(?!\\d))";
/** 03/14/2026, 14.03.2026, 14-03-26, and "03.12.202608:15", where the blank in front of the time was not read. */
const NUMBERS = new RegExp(`${NOT_A_BOX}(\\d{1,2})\\s*([-/.])\\s*(\\d{1,2})\\s*\\2\\s*(\\d{4}|\\d{2})(?!\\d(?!\\d:[0-5]\\d))`, "g");
const CLOSE_NUMBERS = new RegExp(NUMBERS.source.replaceAll("\\s*", "\\s?"), "g");

const YEAR_FIRST: ReadonlySet<Place | undefined> = new Set<Place>(["CN", "TW", "JP", "KR"]);
const ASKS_MONTH_FIRST = /\bmm\s?[-/.]\s?dd\s?[-/.]\s?yy|\bmonth\s?\/\s?day\s?\/\s?year|月\s?\/\s?日\s?\/\s?年/;
const ASKS_DAY_FIRST = /\bdd\s?[-/.]\s?mm\s?[-/.]\s?(?:yy|aa)|\btt\s?[-/.]\s?mm\s?[-/.]\s?jj|\bjj\s?[-/.]\s?mm\s?[-/.]\s?aa|\bday\s?\/\s?month\s?\/\s?year|日\s?\/\s?月\s?\/\s?年/;

/**
 * 05/12/2026: the 5th of December or the 12th of May? In this order: what the paper asks for or shows
 * (DD/MM/YYYY, another date with a 13 in it), dots between the numbers, the country it comes from, its
 * language, and two dates that lie weeks apart one way and most of a year the other (an invoice and the
 * day it is due). The reader's own habit comes last and settles nothing.
 */
export function paperDateOrder(text: string, reader: { region?: RegionCode; locale?: Locale; now?: Date } = {}): PaperDateOrder {
  const place = placeOf(text);
  const h = toHalfWidth(text);
  const f = h.toLowerCase();
  let [day, month, dots] = [ASKS_DAY_FIRST.test(f) ? 1 : 0, ASKS_MONTH_FIRST.test(f) ? 1 : 0, 0];
  const open: [number, number, number][] = [];
  eachMatch(CLOSE_NUMBERS, h, (m) => {
    if (isDigitAt(h, m.index - 1) || isTailAt(h, m.index, m[2]!)) return;
    const short = m[4]!.length === 2;
    // 26/12/05 on a Japanese receipt starts with the year.
    if (short && YEAR_FIRST.has(place)) return;
    const [a, b] = [+m[1]!, +m[3]!];
    const y = short ? expandTwoDigitYear(+m[4]!, reader.now) : +m[4]!;
    if (a > 12 && isValidYmd(y, b, a)) day++;
    else if (b > 12 && isValidYmd(y, a, b)) month++;
    else if (a !== b && isValidYmd(y, a, b) && isValidYmd(y, b, a)) {
      open.push([y, a, b]);
      if (m[2] === ".") dots++;
    }
  });
  if (day && !month) return { order: "DMY", sure: true };
  if (month && !day) return { order: "MDY", sure: true };
  if (place === "US") return { order: "MDY", sure: true };
  // Nobody who writes Cyrillic, Greek, Arabic, Hindi or Thai puts the month first.
  if (writingOf(text).main) return { order: "DMY", sure: true };
  if (dots && dots === open.length) return { order: "DMY", sure: true };
  // Canada writes it either way.
  if (place && place !== "CA" && !YEAR_FIRST.has(place)) return { order: "DMY", sure: true };
  const language = guessLocale(text);
  if (/^(?:de|fr|es|it|pt)$/.test(language)) return { order: "DMY", sure: true };
  const spread = (monthFirst: boolean): number => {
    const days = open.map(([y, a, b]) => isoToUtcMs(monthFirst ? toIso(y, a, b) : toIso(y, b, a)) / DAY_MS);
    return Math.max(...days) - Math.min(...days);
  };
  if (open.length > 1) {
    const [us, eu] = [spread(true), spread(false)];
    if (us <= 62 && eu >= 150) return { order: "MDY", sure: true };
    if (eu <= 62 && us >= 150) return { order: "DMY", sure: true };
  }
  return { order: YEAR_FIRST.has(place) ? "YMD" : dateOrderFor(reader.region, reader.locale), sure: false };
}

const MONTH_NAMES: [string, number][] = [];
{
  const table: Record<number, string[]> = {
    1: ["january", "jan", "enero", "ene", "janeiro", "janvier", "janv", "januar", "janner", "gennaio", "gen"],
    2: ["february", "feb", "febrero", "fevereiro", "fev", "fevrier", "fevr", "februar", "febbraio"],
    3: ["march", "mar", "marzo", "marco", "mars", "marz", "mrz"],
    4: ["april", "apr", "abril", "abr", "avril", "avr", "aprile"],
    5: ["may", "mayo", "maio", "mai", "maggio", "mag"],
    6: ["june", "jun", "junio", "junho", "juin", "juni", "giugno", "giu"],
    7: ["july", "jul", "julio", "julho", "juillet", "juil", "juli", "luglio", "lug"],
    8: ["august", "aug", "agosto", "ago", "aout", "aou"],
    9: ["september", "sept", "sep", "septiembre", "setiembre", "set", "setembro", "septembre", "settembre", "sett"],
    10: ["october", "oct", "octubre", "outubro", "out", "octobre", "oktober", "okt", "ottobre", "ott"],
    11: ["november", "nov", "noviembre", "novembro", "novembre"],
    12: ["december", "dec", "diciembre", "dicembre", "dic", "dezembro", "dez", "decembre", "dezember"],
  };
  for (const [m, names] of Object.entries(table)) for (const n of names) MONTH_NAMES.push([n, +m]);
  MONTH_NAMES.sort((a, b) => b[0].length - a[0].length);
}
const MONTH_LOOKUP = new Map(MONTH_NAMES);
const MONTH_ALT = MONTH_NAMES.map(([n]) => n).join("|");

/** Two-digit year → four digits, assuming dates within [now−80, now+20] years. */
export function expandTwoDigitYear(yy: number, now: Date = new Date()): number {
  const base = now.getUTCFullYear();
  const y = 2000 + yy;
  return y <= base + 20 ? y : 1900 + yy;
}

interface RawMatch {
  y: number;
  m: number;
  d: number | null;
  start: number;
  end: number;
  other?: string;
  /** Lower = preferred when two matches overlap with equal length. */
  rank: number;
  days?: [string, string];
}

const HAN_DIGITS = "零一二三四五六七八九〇○O";
/** 二十五 → 25, 廿五 → 25, 一百一十五 → 115 */
function hanNumber(s: string): number {
  let [sum, n] = [0, 0];
  for (const c of s) {
    if (c === "百") [sum, n] = [sum + (n || 1) * 100, 0];
    else if (c === "十") [sum, n] = [sum + (n || 1) * 10, 0];
    else if (c === "廿") sum += 20;
    else if (c === "卅") sum += 30;
    else n = Math.max(0, HAN_DIGITS.indexOf(c)) % 10;
  }
  return sum + n;
}

const ERA_BASE: Record<string, number> = { 令和: 2018, R: 2018, 平成: 1988, H: 1988, 昭和: 1925, S: 1925 };

function isDigitAt(s: string, i: number): boolean {
  if (i < 0 || i >= s.length) return false;
  const c = s.charCodeAt(i);
  return c >= 48 && c <= 57;
}

function isLetterAt(s: string, i: number): boolean {
  if (i < 0 || i >= s.length) return false;
  const c = s.charCodeAt(i);
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 0xc0 && c <= 0x24f);
}

/** The digits at `i` go on with a longer number: "20-03-1234-5". The second half of "01.12.2025-30.11.2026" does not. */
function isTailAt(s: string, i: number, sep: string): boolean {
  if (i < 2 || !/[-/.]/.test(s[i - 1]!) || !isDigitAt(s, i - 2)) return false;
  if (sep === "." && s[i - 1] === "." && !isDigitAt(s, i - 3) && /^\d{1,2}\.\d{1,2}\.\d{4}(?!\d)/.test(s.slice(i, i + 11))) return false; // "3.14.03.1990"
  return s[i - 1] === sep || !/(?:^|\D)\d{1,2}([-/.])\d{1,2}\1\d{2,4}$/.test(s.slice(Math.max(0, i - 12), i - 1));
}

function eachMatch(re: RegExp, s: string, fn: (m: RegExpExecArray) => void): void {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    fn(m);
    if (m[0].length === 0) re.lastIndex++;
  }
}

/**
 * Find every date in `text` (offsets refer to `text`). Overlapping candidates are resolved in favour
 * of the longest, most precise one. Results are in text order.
 */
export function findDates(text: string, opts: FindDatesOptions = {}): DateMatch[] {
  const own = hasOwnSigns(text);
  const h = own ? westernDigits(toHalfWidth(text)) : toHalfWidth(text);
  const f = fold1to1(h);
  const order = opts.order ?? "DMY";
  const now = opts.now ?? new Date();
  const calendar = opts.calendar ?? (own ? calendarOf(text) : undefined);
  const raws: RawMatch[] = [];
  const push = (y: number, m: number, d: number | null, start: number, end: number, rank: number, other?: string): void => {
    if (calendar === "solar" && y >= 1200 && y <= 1500) return pushSolar(y, m, d, start, end, rank);
    if (calendar === "buddhist" && y >= 2443 && y <= 2742) y -= 543;
    if (calendar === "sambat" && y >= 2040) return;
    if (y < 1900 || y > 2199) return;
    if (d === null ? m < 1 || m > 12 : !isValidYmd(y, m, d)) return;
    raws.push({ y, m, d, start, end, rank, ...(other ? { other } : {}) });
  };
  const pushSolar = (y: number, m: number, d: number | null, start: number, end: number, rank: number): void => {
    const day = solarToGregorian(y, m, d ?? 15);
    if (!day) return;
    const [a, b] = [solarToGregorian(y, m, 1)!, solarToGregorian(y, m, solarMonthDays(y, m))!];
    raws.push({ y: day[0], m: day[1], d: d === null ? null : day[2], start, end, rank, ...(d === null ? { days: [toIso(...a), toIso(...b)] as [string, string] } : {}) });
  };

  // 1) Y-M-D with one consistent separator: 2026-03-14, 2026/3/14, 2026.03.14, 2026. 3. 14.
  eachMatch(/(\d{4})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/g, h, (m) => {
    if (isDigitAt(h, m.index - 1)) return;
    push(+m[1]!, +m[3]!, +m[4]!, m.index, m.index + m[0].length, 1);
  });
  // "2026.1 1.12" is "2026.11.12", its two ones set wide apart: nobody leaves out the point behind a month.
  eachMatch(/(\d{4})\.(1) ([0-2])\.\s?(\d{1,2})(?!\d)/g, h, (m) => {
    if (isDigitAt(h, m.index - 1)) return;
    push(+m[1]!, 10 + +m[3]!, +m[4]!, m.index, m.index + m[0].length, 1);
  });
  // "19/12/20 26" is no day in 2020 when the year now is close to 2026.
  eachMatch(/(\d{1,2})([-/.])(\d{1,2})\2(20) (\d{2})(?!\s?[\d.,:/-])/g, h, (m) => {
    const y = 2000 + +m[5]!;
    if (isDigitAt(h, m.index - 1) || /[-/.]/.test(h[m.index - 1] ?? "") || Math.abs(y - now.getUTCFullYear()) > 8) return;
    const [d, mo] = (order === "MDY" && +m[1]! <= 12) || +m[3]! > 12 ? [+m[3]!, +m[1]!] : [+m[1]!, +m[3]!];
    push(y, mo, d, m.index, m.index + m[0].length, 1);
  });
  // The time printed right after it, read without the space: 2026-12-0118:30:45
  eachMatch(/(\d{4})([-/.])(\d{2})\2(\d{2})(?=[0-2]\d:[0-5]\d(?!\d))/g, h, (m) => {
    if (isDigitAt(h, m.index - 1)) return;
    push(+m[1]!, +m[3]!, +m[4]!, m.index, m.index + m[0].length, 1);
  });
  // 2) CJK / Korean: 2026年3月14日, 2026년 3월 14일 (+ month-only forms)
  eachMatch(/(\d{4})\s*[年년]\s*(\d{1,2})\s*[月월]\s*(?:(\d{1,2})\s*[日号號일]?)?/g, h, (m) => {
    if (isDigitAt(h, m.index - 1)) return;
    if (m[3] !== undefined) push(+m[1]!, +m[2]!, +m[3]!, m.index, m.index + m[0].length, 0);
    else if (opts.monthPrecision) push(+m[1]!, +m[2]!, null, m.index, m.index + m[0].length, 0);
  });
  // The same year twice: 「2028年（令和10年）09月09日」, 「令和10年（2028年）9月9日」, 「2026年（民國115年）…」.
  eachMatch(/(\d{4})\s*年\s*\([^()]{2,9}\)\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日|年\s*\((\d{4})\s*年?\)\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, h, (m) => {
    if (m[1] && isDigitAt(h, m.index - 1)) return;
    push(+(m[1] ?? m[4])!, +(m[2] ?? m[5])!, +(m[3] ?? m[6])!, m.index, m.index + m[0].length, 0);
  });
  // Two digits: 26年12月5日 leaves out the century, 77年8月9日 is when a Taiwanese was born.
  eachMatch(/(\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]/g, h, (m) => {
    if (isDigitAt(h, m.index - 1) || /[和成民国國]\s*$/.test(h.slice(0, m.index))) return;
    const near = Math.abs(2000 + +m[1]! - now.getUTCFullYear()) <= 8;
    if (near || opts.roc) push(+m[1]! + (near ? 2000 : 1911), +m[2]!, +m[3]!, m.index, m.index + m[0].length, 3);
  });
  // 3) Japanese eras: 令和8年3月14日, R8.3.14, H30/4/1
  eachMatch(/(令和|平成|昭和|R|H|S)\s*(\d{1,2}|元)\s*[年.\/-]\s*(\d{1,2})\s*[月.\/-]?\s*(?:(\d{1,2})\s*日?)?/g, h, (m) => {
    if (/[RHS]/.test(m[1]!) && isLetterAt(h, m.index - 1)) return;
    const base = ERA_BASE[m[1]!]!;
    const n = m[2] === "元" ? 1 : +m[2]!;
    if (m[4] !== undefined) push(base + n, +m[3]!, +m[4]!, m.index, m.index + m[0].length, 0);
    else if (opts.monthPrecision && /[年]/.test(m[0])) push(base + n, +m[3]!, null, m.index, m.index + m[0].length, 0);
  });
  // 4) ROC: 民國115年3月14日 (always), 115年3月14日 / 115/03/14 (when roc)
  // 「中 華 民 國 115 年 12 月 15 日」 is set wide at the foot of a contract.
  eachMatch(/民\s*[國国]\s*(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(?:(\d{1,2})\s*日?)?/g, h, (m) => {
    if (m[3] !== undefined) push(1911 + +m[1]!, +m[2]!, +m[3]!, m.index, m.index + m[0].length, 0);
    else if (opts.monthPrecision) push(1911 + +m[1]!, +m[2]!, null, m.index, m.index + m[0].length, 0);
  });
  eachMatch(/(\d{3})\s*年\s*(\d{1,2})\s*月\s*(?:(\d{1,2})\s*日?)?/g, h, (m) => {
    if (isDigitAt(h, m.index - 1)) return;
    const y = 1911 + +m[1]!;
    if (m[3] !== undefined) push(y, +m[2]!, +m[3]!, m.index, m.index + m[0].length, 2);
    else if (opts.monthPrecision) push(y, +m[2]!, null, m.index, m.index + m[0].length, 2);
  });
  if (opts.roc) {
    eachMatch(/(\d{2,3})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/g, h, (m) => {
      if (isDigitAt(h, m.index - 1)) return;
      const r = +m[1]!;
      if (r < 80 || r > 200) return;
      push(1911 + r, +m[3]!, +m[4]!, m.index, m.index + m[0].length, 3);
    });
  }
  // Diplomas and red stamps write figures as characters: 二〇一二年六月二十五日, 中華民國一一五年十二月一日
  eachMatch(/(民\s*[國国]\s*)?([〇○O零一二三四五六七八九]{4}|[一二]?百?[〇○零]?[一二三四五六七八九十]{1,4})\s*年\s*([一二三四五六七八九十元正]{1,2})\s*月\s*([一二三四五六七八九十廿卅]{1,3})\s*日/g, h, (m) => {
    const digits = [...m[2]!].map((c) => HAN_DIGITS.indexOf(c)).map((n) => (n > 9 ? 0 : n));
    const roc = m[2]!.length !== 4 || /[十百]/.test(m[2]!);
    if (roc && !m[1]) return;
    const y = !roc ? +digits.join("") : 1911 + (/[十百]/.test(m[2]!) ? hanNumber(m[2]!) : +digits.join(""));
    push(y, /[元正]/.test(m[3]!) ? 1 : hanNumber(m[3]!), hanNumber(m[4]!), m.index, m.index + m[0].length, 0);
  });
  // 「09 4月/APR 2021」, 「22 七月/JUL 2020」, 「20 3월/MAR 2024」; "01 JAN/JAN 1990", "20 MAGGIO/MAY 2024": the month in two languages
  eachMatch(/(\d{1,2})\s*(?:(?:\d{1,2}|[一二三四五六七八九十]{1,2})\s*(?:[月월]\s*\/?|\/)|[a-z]{3,9}\.?\s*\/)\s*([a-z]{3})\.?\s*(\d{4})(?!\d)/g, f, (m) => {
    const mo = MONTH_LOOKUP.get(m[2]!);
    if (mo && !isDigitAt(f, m.index - 1)) push(+m[3]!, mo, +m[1]!, m.index, m.index + m[0].length, 0);
  });
  // 5) Numeric D/M/Y or M/D/Y with 4- or 2-digit year: 03/14/2026, 14.03.2026, 14-03-26
  eachMatch(NUMBERS, h, (m) => {
    if (isDigitAt(h, m.index - 1) || isTailAt(h, m.index, m[2]!)) return;
    const a = +m[1]!;
    const b = +m[3]!;
    const short = m[4]!.length === 2;
    const y = short ? (calendar === "buddhist" ? thaiShortYear(+m[4]!, now.getUTCFullYear()) : expandTwoDigitYear(+m[4]!, now)) : +m[4]!;
    const end = m.index + m[0].length;
    // ۰۵/۰۹/۱۴ is the 14th of Azar 1405.
    if (short && calendar === "sambat") return;
    if (short && calendar === "solar") return pushSolar((a < 50 ? 1400 : 1300) + a, b, +m[4]!, m.index, end, 3);
    // Papers that put the year first shorten it as well: 26/12/05.
    if (short && order === "YMD") {
      const [first, last] = [2000 + a, 2000 + +m[4]!].map((v) => Math.abs(v - now.getUTCFullYear()));
      if (first! <= 8 && first! <= last! && isValidYmd(2000 + a, b, +m[4]!)) {
        const swapped = a > 12 && b <= 12 && last! <= 8 && isValidYmd(y, b, a) ? toIso(y, b, a) : undefined;
        push(2000 + a, b, +m[4]!, m.index, end, 3, opts.sure ? undefined : swapped);
        return;
      }
    }
    if (a > 12 && b > 12) return;
    const monthFirst = a > 12 ? false : b > 12 ? true : order === "MDY";
    const open = a <= 12 && b <= 12 && a !== b;
    push(y, monthFirst ? a : b, monthFirst ? b : a, m.index, end, short ? 4 : 2, open && !opts.sure ? toIso(y, monthFirst ? b : a, monthFirst ? a : b) : undefined);
  });
  // 6) Month names: "14 March 2026", "14 de marzo de 2026", "14. März 2026", "16 APR 2007", "14-Mar-26"
  const dmy = new RegExp(
    `(\\d{1,2})(?:st|nd|rd|th|\\.?(?:er|o|º|°))?\\.?\\s*(?:de\\s+|-|/)?\\s*(${MONTH_ALT})\\.?(?![a-z])\\s*,?\\s*(?:de\\s+|del\\s+|-|/)?\\s*(\\d{4}|\\d{2})(?!\\d)`,
    "g",
  );
  eachMatch(dmy, f, (m) => {
    if (isDigitAt(f, m.index - 1)) return;
    const mo = MONTH_LOOKUP.get(m[2]!)!;
    const y = m[3]!.length === 2 ? expandTwoDigitYear(+m[3]!, now) : +m[3]!;
    push(y, mo, +m[1]!, m.index, m.index + m[0].length, 0);
  });
  // "this 22nd day of May, 2026"
  eachMatch(new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+day\\s+of\\s+(${MONTH_ALT})\\.?(?![a-z])\\s*,?\\s*(\\d{4})(?!\\d)`, "g"), f, (m) => {
    if (!isDigitAt(f, m.index - 1)) push(+m[3]!, MONTH_LOOKUP.get(m[2]!)!, +m[1]!, m.index, m.index + m[0].length, 0);
  });
  // "March 14, 2026", "Dec. 1 2025"
  // The space behind the comma or the point is easily lost: "Dec 15,2026".
  const mdy = new RegExp(`(${MONTH_ALT})\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*[,.]\\s*|\\s+)(\\d{4})(?!\\d)`, "g");
  eachMatch(mdy, f, (m) => {
    if (isLetterAt(f, m.index - 1)) return;
    push(+m[3]!, MONTH_LOOKUP.get(m[1]!)!, +m[2]!, m.index, m.index + m[0].length, 0);
  });
  // 7) Month names in Cyrillic, Greek, Arabic, Persian, Hindi and Thai
  const bare = own ? bareText(f) : null;
  if (bare) for (const n of namedDays(bare, now.getUTCFullYear(), opts.monthPrecision === true)) {
    const { start, end } = placeIn(bare, n.start, n.end);
    if (n.solar) pushSolar(n.y, n.m, n.d, start, end, 0);
    else push(n.y, n.m, n.d, start, end, n.d === null ? 1 : 0);
  }
  if (opts.monthPrecision) {
    const my = new RegExp(`(${MONTH_ALT})\\.?(?![a-z])\\s*(?:de\\s+|del\\s+|/\\s?)?(\\d{4})(?!\\d)`, "g");
    eachMatch(my, f, (m) => {
      if (isLetterAt(f, m.index - 1)) return;
      push(+m[2]!, MONTH_LOOKUP.get(m[1]!)!, null, m.index, m.index + m[0].length, 1);
    });
    eachMatch(/(\d{1,2})\s*\/\s*(\d{4})(?!\d)/g, h, (m) => {
      if (isDigitAt(h, m.index - 1) || (m.index > 0 && h[m.index - 1] === "/")) return;
      push(+m[2]!, +m[1]!, null, m.index, m.index + m[0].length, 5);
    });
    eachMatch(/(\d{4})[-/.](\d{1,2})(?![-/.]?\d)/g, h, (m) => {
      if (isDigitAt(h, m.index - 1)) return;
      push(+m[1]!, +m[2]!, null, m.index, m.index + m[0].length, 5);
    });
  }

  // Resolve overlaps: longer first, then day precision, then rank.
  raws.sort((a, b) => b.end - b.start - (a.end - a.start) || (a.d === null ? 1 : 0) - (b.d === null ? 1 : 0) || a.rank - b.rank || a.start - b.start);
  const taken: RawMatch[] = [];
  for (const r of raws) {
    if (taken.some((t) => r.start < t.end && t.start < r.end)) continue;
    taken.push(r);
  }
  taken.sort((a, b) => a.start - b.start);
  return taken.map((r) => {
    const out: DateMatch = {
      iso: r.d === null ? toIsoMonth(r.y, r.m) : toIso(r.y, r.m, r.d),
      precision: r.d === null ? "month" : "day",
      start: r.start,
      end: r.end,
      raw: text.slice(r.start, r.end),
    };
    if (r.other) {
      out.ambiguous = true;
      out.other = r.other;
    }
    if (r.days) out.days = r.days;
    return out;
  });
}

/**
 * Days printed without a year, as a paper says until when to pay: 「12 月 20 日前」, "by December 20",
 * "20.12.". It is the first such day on or after `from`, the day the paper is from.
 */
export function findYearlessDates(text: string, opts: { from: string; order?: DateOrder }): DateMatch[] {
  const h = toHalfWidth(text);
  const f = fold1to1(h);
  const out: DateMatch[] = [];
  const push = (m: number, d: number, start: number, end: number): void => {
    if (out.some((o) => o.start < end && start < o.end)) return;
    const y = +opts.from.slice(0, 4);
    // Leap days exist in one of the next years.
    for (const year of [y - 1, y, y + 1, y + 2, y + 3, y + 4]) {
      if (!isValidYmd(year, m, d) || toIso(year, m, d) < addDays(opts.from, -7)) continue;
      out.push({ iso: toIso(year, m, d), precision: "day", start, end, raw: text.slice(start, end) });
      return;
    }
  };
  eachMatch(/(\d{1,2})\s*[月월]\s*(\d{1,2})\s*[日號号일]/g, h, (m) => {
    if (!isDigitAt(h, m.index - 1) && !/[年년]\s*$/.test(h.slice(0, m.index))) push(+m[1]!, +m[2]!, m.index, m.index + m[0].length);
  });
  eachMatch(new RegExp(`(${MONTH_ALT})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d.,]*\\d|\\s*,?\\s*\\d{4})`, "g"), f, (m) => {
    if (!isLetterAt(f, m.index - 1)) push(MONTH_LOOKUP.get(m[1]!)!, +m[2]!, m.index, m.index + m[0].length);
  });
  eachMatch(new RegExp(`(\\d{1,2})(?:st|nd|rd|th|er|\\.)?\\s*(?:de\\s+)?(${MONTH_ALT})(?![a-z])(?!\\.?\\s*,?\\s*(?:de\\s+)?\\d{2})`, "g"), f, (m) => {
    if (!isDigitAt(f, m.index - 1)) push(MONTH_LOOKUP.get(m[2]!)!, +m[1]!, m.index, m.index + m[0].length);
  });
  const bare = hasOwnSigns(text) ? bareText(fold1to1(westernDigits(h))) : null;
  if (bare) for (const n of namedDaysOfAnyYear(bare)) {
    const { start, end } = placeIn(bare, n.start, n.end);
    push(n.m, n.d, start, end);
  }
  eachMatch(/(\d{1,2})\s?([/.])\s?(\d{1,2})(\.?)(?![\d/%-])/g, h, (m) => {
    if (/[\d/.,-]/.test(h[m.index - 1] ?? "") || (m[2] === "." && m[4] !== ".")) return;
    const dayFirst = m[2] === "." || opts.order === "DMY";
    push(+(dayFirst ? m[3]! : m[1]!), +(dayFirst ? m[1]! : m[3]!), m.index, m.index + m[0].length);
  });
  return out.sort((a, b) => a.start - b.start);
}

/** Two days of one month that is named once: "October 1 – 31, 2026", "1er au 31 octobre 2026", 「2026年10月1日至31日」. */
export function findDaysOfMonth(text: string, now: Date = new Date()): { from: string; to: string; start: number; end: number } | null {
  const f = fold1to1(toHalfWidth(text));
  const joint = "\\s*(?:-|–|—|~|to|through|bis(?:\\s+zum)?|au|al|a|ate|hasta|至|到)\\s*";
  const day = "(\\d{1,2})(?:st|nd|rd|th|er|\\.|º)?";
  const tries: [RegExp, number, number, number, number][] = [
    [new RegExp(`(?<![a-z])(${MONTH_ALT})\\.?\\s+${day}${joint}${day}\\s*,?\\s*(\\d{4})(?!\\d)`), 4, 1, 2, 3],
    [new RegExp(`(?<![\\d/.-])${day}${joint}${day}\\s*(?:de\\s+)?(${MONTH_ALT})\\.?(?![a-z])\\s*,?\\s*(?:de\\s+)?(\\d{4})(?!\\d)`), 4, 3, 1, 2],
    [/(?<!\d)(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?\s*[-–—~至到]\s*(\d{1,2})\s*日/, 1, 2, 3, 4],
  ];
  for (const [re, y, m, a, b] of tries) {
    const hit = re.exec(f);
    if (!hit) continue;
    const month = MONTH_LOOKUP.get(hit[m]!) ?? +hit[m]!;
    const [from, to] = [+hit[a]!, +hit[b]!];
    if (from < to && isValidYmd(+hit[y]!, month, from) && isValidYmd(+hit[y]!, month, to)) return { from: toIso(+hit[y]!, month, from), to: toIso(+hit[y]!, month, to), start: hit.index, end: hit.index + hit[0].length };
  }
  return hasOwnSigns(text) ? daysOfNamedMonth(bareText(fold1to1(westernDigits(toHalfWidth(text)))), now) : null;
}

function daysOfNamedMonth(bare: BareText | null, now: Date): { from: string; to: string; start: number; end: number } | null {
  const r = bare && namedRange(bare, now.getUTCFullYear());
  if (!r || r.from >= r.to) return null;
  const y = r.y >= 2443 && r.y <= 2742 ? r.y - 543 : r.y;
  const days = [r.from, r.to].map((d): [number, number, number] | null => (r.solar ? solarToGregorian(y, r.m, d) : isValidYmd(y, r.m, d) ? [y, r.m, d] : null));
  if (!days[0] || !days[1]) return null;
  return { from: toIso(...days[0]), to: toIso(...days[1]), ...placeIn(bare, r.start, r.end) };
}

/** Four-digit years (1900–2199) not part of a longer number. */
export function findYears(text: string): { year: number; start: number; end: number }[] {
  const h = toHalfWidth(text);
  const out: { year: number; start: number; end: number }[] = [];
  eachMatch(/(19|20|21)\d{2}/g, h, (m) => {
    if (isDigitAt(h, m.index - 1) || isDigitAt(h, m.index + 4)) return;
    out.push({ year: +m[0], start: m.index, end: m.index + 4 });
  });
  return out;
}
