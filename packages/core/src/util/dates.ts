/**
 * Calendar-date helpers. All arithmetic is done on `YYYY-MM-DD` strings through UTC so results do
 * not depend on the runtime's time zone. Parsing understands the date styles found on documents in
 * our 10 locales (§4.3): ISO, US M/D/Y, D/M/Y, 2026年3月14日, 2026년 3월 14일, Japanese eras (令和),
 * ROC years (民國115年 / 115/03/14), and month names in en/es/pt/fr/de/it.
 */
import type { Locale, RegionCode } from "@freedomscan/schema";
import { fold1to1, toHalfWidth } from "./text.ts";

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
  /** Day and month could be swapped (e.g. 03/04/2026); the region's order decided. */
  ambiguous?: boolean;
}

export interface FindDatesOptions {
  order?: DateOrder;
  /** Interpret 3-digit years (115/03/14, 115年) as Taiwan ROC years. */
  roc?: boolean;
  now?: Date;
  /** Also return month-precision matches ("November 2026", "2026年11月", "11/2026"). */
  monthPrecision?: boolean;
}

/** Numeric date order typical for documents in this region / language. */
export function dateOrderFor(region?: RegionCode, locale?: Locale): DateOrder {
  if (region === "intl-us") return "MDY";
  if (region === "intl-eu") return "DMY";
  if (region === "cn") return "YMD";
  if (locale === "en") return "MDY";
  if (locale === "zh-Hans" || locale === "zh-Hant" || locale === "ja" || locale === "ko") return "YMD";
  return "DMY";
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
    12: ["december", "dec", "diciembre", "dic", "dezembro", "dez", "decembre", "dezember"],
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
  ambiguous?: boolean;
  /** Lower = preferred when two matches overlap with equal length. */
  rank: number;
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
  const h = toHalfWidth(text);
  const f = fold1to1(h);
  const order = opts.order ?? "DMY";
  const now = opts.now ?? new Date();
  const raws: RawMatch[] = [];
  const push = (y: number, m: number, d: number | null, start: number, end: number, rank: number, ambiguous?: boolean): void => {
    if (y < 1900 || y > 2199) return;
    if (d === null ? m < 1 || m > 12 : !isValidYmd(y, m, d)) return;
    raws.push({ y, m, d, start, end, rank, ambiguous });
  };

  // 1) Y-M-D with one consistent separator: 2026-03-14, 2026/3/14, 2026.03.14, 2026. 3. 14.
  eachMatch(/(\d{4})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/g, h, (m) => {
    if (isDigitAt(h, m.index - 1)) return;
    push(+m[1]!, +m[3]!, +m[4]!, m.index, m.index + m[0].length, 1);
  });
  // 2) CJK / Korean: 2026年3月14日, 2026년 3월 14일 (+ month-only forms)
  eachMatch(/(\d{4})\s*[年년]\s*(\d{1,2})\s*[月월]\s*(?:(\d{1,2})\s*[日号號일]?)?/g, h, (m) => {
    if (isDigitAt(h, m.index - 1)) return;
    if (m[3] !== undefined) push(+m[1]!, +m[2]!, +m[3]!, m.index, m.index + m[0].length, 0);
    else if (opts.monthPrecision) push(+m[1]!, +m[2]!, null, m.index, m.index + m[0].length, 0);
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
  eachMatch(/(?:民國|民国)\s*(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(?:(\d{1,2})\s*日?)?/g, h, (m) => {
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
  // 5) Numeric D/M/Y or M/D/Y with 4- or 2-digit year: 03/14/2026, 14.03.2026, 14-03-26
  eachMatch(/(\d{1,2})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{4}|\d{2})(?!\d)/g, h, (m) => {
    if (isDigitAt(h, m.index - 1)) return;
    if (m.index > 0 && /[-/.]/.test(h[m.index - 1]!) && isDigitAt(h, m.index - 2)) return; // tail of a longer number
    const a = +m[1]!;
    const b = +m[3]!;
    const y = m[4]!.length === 2 ? expandTwoDigitYear(+m[4]!, now) : +m[4]!;
    let mm: number;
    let dd: number;
    let ambiguous = false;
    if (a > 12 && b <= 12) [dd, mm] = [a, b];
    else if (b > 12 && a <= 12) [mm, dd] = [a, b];
    else if (a > 12 && b > 12) return;
    else {
      ambiguous = a !== b;
      if (order === "MDY") [mm, dd] = [a, b];
      else [dd, mm] = [a, b];
    }
    push(y, mm, dd, m.index, m.index + m[0].length, m[4]!.length === 2 ? 4 : 2, ambiguous);
  });
  // 6) Month names: "14 March 2026", "14 de marzo de 2026", "14. März 2026", "16 APR 2007", "14-Mar-26"
  const dmy = new RegExp(
    `(\\d{1,2})(?:st|nd|rd|th|er|o|º|°)?\\.?\\s*(?:de\\s+|-|/)?\\s*(${MONTH_ALT})\\.?(?![a-z])\\s*,?\\s*(?:de\\s+|del\\s+|-|/)?\\s*(\\d{4}|\\d{2})(?!\\d)`,
    "g",
  );
  eachMatch(dmy, f, (m) => {
    if (isDigitAt(f, m.index - 1)) return;
    const mo = MONTH_LOOKUP.get(m[2]!)!;
    const y = m[3]!.length === 2 ? expandTwoDigitYear(+m[3]!, now) : +m[3]!;
    push(y, mo, +m[1]!, m.index, m.index + m[0].length, 0);
  });
  // "March 14, 2026", "Dec. 1 2025"
  const mdy = new RegExp(`(${MONTH_ALT})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s+(\\d{4})(?!\\d)`, "g");
  eachMatch(mdy, f, (m) => {
    if (isLetterAt(f, m.index - 1)) return;
    push(+m[3]!, MONTH_LOOKUP.get(m[1]!)!, +m[2]!, m.index, m.index + m[0].length, 0);
  });
  if (opts.monthPrecision) {
    const my = new RegExp(`(${MONTH_ALT})\\.?(?![a-z])\\s*(?:de\\s+|del\\s+)?(\\d{4})(?!\\d)`, "g");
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
    if (r.ambiguous) out.ambiguous = true;
    return out;
  });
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
