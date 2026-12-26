/**
 * Locale-aware formatting that gives the SAME output on Node, browsers and Hermes (React Native).
 *
 * Hermes ships only partial `Intl` (no PluralRules, no RelativeTimeFormat, no DisplayNames, and
 * DateTimeFormat/NumberFormat vary by platform), so numbers, money, bytes, dates and relative days
 * are formatted from the small CLDR-derived tables below. `Intl.NumberFormat` is used only for
 * exotic `formatNumber` options we do not implement (compact notation, units, significant digits),
 * and only when it exists — otherwise those options are ignored.
 *
 * Screens use these regional formats; file names always use `YYYY-MM-DD` (App. B).
 */
import type { DateFormat, Locale } from "@freedomscan/schema";
import { pluralCategory, toPlainDecimal, type PluralCategory } from "./plural.ts";

const NBSP = "\u00A0";
const NNBSP = "\u202F";

// ---------------------------------------------------------------------------
// Number symbols (CLDR)
// ---------------------------------------------------------------------------

interface NumberSymbols {
  decimal: string;
  group: string;
  /** CLDR minimumGroupingDigits: es = 2 → "1234" but "12.345". */
  minGrouping: 1 | 2;
  percent: (n: string) => string;
}

const LATIN_DOT: NumberSymbols = { decimal: ".", group: ",", minGrouping: 1, percent: (n) => `${n}%` };

const NUMBER_SYMBOLS: Record<Locale, NumberSymbols> = {
  en: LATIN_DOT,
  "zh-Hans": LATIN_DOT,
  "zh-Hant": LATIN_DOT,
  ja: LATIN_DOT,
  ko: LATIN_DOT,
  es: { decimal: ",", group: ".", minGrouping: 2, percent: (n) => `${n}${NBSP}%` },
  pt: { decimal: ",", group: ".", minGrouping: 1, percent: (n) => `${n}%` },
  fr: { decimal: ",", group: NNBSP, minGrouping: 1, percent: (n) => `${n}${NNBSP}%` },
  de: { decimal: ",", group: ".", minGrouping: 1, percent: (n) => `${n}${NBSP}%` },
  it: { decimal: ",", group: ".", minGrouping: 1, percent: (n) => `${n}%` },
};

/** Spanish-speaking countries that write 1,234.56 (CLDR es-MX, es-US, es-419 subset). */
const ES_DOT_DECIMAL_COUNTRIES = new Set(["MX", "US", "PR", "GT", "HN", "NI", "SV", "DO", "PA", "PE", "CU"]);
/** Portuguese-speaking countries that follow pt-PT (suffix currency, min grouping 2). */
const PT_EUROPEAN_COUNTRIES = new Set(["PT", "AO", "MZ", "CV", "GW", "ST", "TL"]);

function symbolsFor(locale: Locale, country?: string): NumberSymbols {
  const base = NUMBER_SYMBOLS[locale] ?? LATIN_DOT;
  const cc = country?.toUpperCase();
  if (!cc) return base;
  if (locale === "es" && ES_DOT_DECIMAL_COUNTRIES.has(cc)) return { ...LATIN_DOT, percent: (n) => `${n}${NBSP}%` };
  if (locale === "pt" && PT_EUROPEAN_COUNTRIES.has(cc)) return { ...base, minGrouping: 2 };
  return base;
}

/** BCP-47 tags used when we hand off to `Intl` (also useful for `<html lang>`-style needs). */
export const INTL_LOCALE_TAGS: Record<Locale, string> = {
  en: "en-US",
  "zh-Hans": "zh-Hans-CN",
  "zh-Hant": "zh-Hant-TW",
  ja: "ja-JP",
  ko: "ko-KR",
  es: "es-ES",
  pt: "pt-BR",
  fr: "fr-FR",
  de: "de-DE",
  it: "it-IT",
};

// ---------------------------------------------------------------------------
// Decimal core
// ---------------------------------------------------------------------------

/** Round a non-negative plain decimal string to `maxFrac` digits, half away from zero (ICU "halfExpand"). */
function roundPlain(plain: string, maxFrac: number): { int: string; frac: string } {
  const dot = plain.indexOf(".");
  const int = dot === -1 ? plain : plain.slice(0, dot);
  const frac = dot === -1 ? "" : plain.slice(dot + 1);
  if (frac.length <= maxFrac) return { int, frac };
  const roundUp = frac.charCodeAt(maxFrac) >= 53; /* "5" */
  const kept = frac.slice(0, maxFrac);
  if (!roundUp) return { int, frac: kept };
  const digits = (int + kept).split("");
  let k = digits.length - 1;
  for (; k >= 0; k--) {
    if (digits[k] === "9") {
      digits[k] = "0";
    } else {
      digits[k] = String(Number(digits[k]) + 1);
      break;
    }
  }
  const joined = (k < 0 ? "1" : "") + digits.join("");
  const intLen = joined.length - kept.length;
  return { int: joined.slice(0, intLen), frac: joined.slice(intLen) };
}

function groupDigits(int: string, sep: string, minGrouping: number): string {
  if (int.length < 3 + minGrouping) return int;
  let out = "";
  for (let k = int.length - 1, n = 1; k >= 0; k--, n++) {
    out = int[k] + out;
    if (n % 3 === 0 && k > 0) out = sep + out;
  }
  return out;
}

interface DecimalSpec {
  minFrac: number;
  maxFrac: number;
  grouping: boolean;
  minInt?: number;
}

/** Formats |value| and reports whether the rounded value is negative and non-zero. */
function formatAbs(value: number, sym: NumberSymbols, spec: DecimalSpec): { text: string; negative: boolean; zero: boolean } {
  if (Number.isNaN(value)) return { text: "NaN", negative: false, zero: false };
  if (!Number.isFinite(value)) return { text: "∞", negative: value < 0, zero: false };
  const maxFrac = Math.max(spec.minFrac, spec.maxFrac);
  const { int, frac } = roundPlain(toPlainDecimal(Math.abs(value)), maxFrac);
  let f = frac.replace(/0+$/, "");
  if (f.length < spec.minFrac) f = f.padEnd(spec.minFrac, "0");
  let i = int.replace(/^0+(?=\d)/, "");
  if (spec.minInt && i.length < spec.minInt) i = i.padStart(spec.minInt, "0");
  const zero = /^0*$/.test(i) && /^0*$/.test(f);
  const grouped = spec.grouping ? groupDigits(i, sym.group, sym.minGrouping) : i;
  return { text: f ? `${grouped}${sym.decimal}${f}` : grouped, negative: value < 0 && !zero, zero };
}

type SignDisplay = "auto" | "never" | "always" | "exceptZero" | "negative";

function applySign(text: string, negative: boolean, zero: boolean, signDisplay: SignDisplay = "auto"): string {
  switch (signDisplay) {
    case "never":
      return text;
    case "always":
      return (negative ? "-" : "+") + text;
    case "exceptZero":
      return zero ? text : (negative ? "-" : "+") + text;
    default:
      return negative ? `-${text}` : text;
  }
}

function hasIntl(): boolean {
  return typeof Intl !== "undefined" && typeof Intl.NumberFormat === "function";
}

/** Options we cannot honour natively; only these trigger the `Intl` path. */
function needsIntl(opts: Intl.NumberFormatOptions): boolean {
  const o = opts as Record<string, unknown>;
  return (
    (o.notation !== undefined && o.notation !== "standard") ||
    o.style === "unit" ||
    o.minimumSignificantDigits !== undefined ||
    o.maximumSignificantDigits !== undefined ||
    o.currencySign === "accounting" ||
    o.roundingIncrement !== undefined
  );
}

function groupingOf(opts: Intl.NumberFormatOptions): boolean {
  const g = opts.useGrouping as unknown;
  return !(g === false || g === "false");
}

// ---------------------------------------------------------------------------
// formatNumber
// ---------------------------------------------------------------------------

/**
 * Locale number formatting. Supports `style` decimal/percent/currency, fraction digits,
 * `minimumIntegerDigits`, `useGrouping`, `signDisplay` natively; other options go through
 * `Intl.NumberFormat` when available (and are ignored when it is not, e.g. on old Hermes).
 */
export function formatNumber(n: number, locale: Locale, opts: Intl.NumberFormatOptions = {}): string {
  if (needsIntl(opts) && hasIntl()) {
    try {
      return new Intl.NumberFormat(INTL_LOCALE_TAGS[locale] ?? "en-US", opts).format(n);
    } catch {
      // fall through to the native subset
    }
  }
  if (opts.style === "currency" && opts.currency) {
    return formatMoney(n, opts.currency, locale, {
      display: opts.currencyDisplay === "code" ? "code" : "symbol",
      minimumFractionDigits: opts.minimumFractionDigits,
      maximumFractionDigits: opts.maximumFractionDigits,
      signDisplay: opts.signDisplay as SignDisplay | undefined,
    });
  }
  const sym = symbolsFor(locale);
  const percent = opts.style === "percent";
  const minFrac = opts.minimumFractionDigits ?? 0;
  const maxFrac = opts.maximumFractionDigits ?? Math.max(minFrac, percent ? 0 : 3);
  const value = percent ? n * 100 : n;
  const r = formatAbs(value, sym, {
    minFrac,
    maxFrac,
    grouping: groupingOf(opts),
    minInt: opts.minimumIntegerDigits,
  });
  const body = percent ? sym.percent(r.text) : r.text;
  return applySign(body, r.negative, r.zero, opts.signDisplay as SignDisplay | undefined);
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

/** ISO 4217 minor-unit digits (for converting PlanPrice minor units). Default 2. */
const ISO_MINOR_DIGITS: Record<string, number> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0,
  VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
};

/** Digits always shown on screen; differs from ISO only where everyday practice does (NT$ has no cents). */
const DISPLAY_DIGITS_OVERRIDE: Record<string, number> = { TWD: 0 };

export function currencyMinorDigits(currency: string): number {
  return ISO_MINOR_DIGITS[currency.toUpperCase()] ?? 2;
}

function displayDigits(currency: string): number {
  const c = currency.toUpperCase();
  return DISPLAY_DIGITS_OVERRIDE[c] ?? currencyMinorDigits(c);
}

/** Minor units (cents, fen — as in `PlanPrice`) → major units. 2499 USD → 24.99. */
export function minorToMajor(minor: number, currency: string): number {
  return minor / 10 ** currencyMinorDigits(currency);
}

interface SymbolEntry {
  sym: string;
  byLocale?: Partial<Record<Locale, string>>;
}

/** Display symbols (CLDR-inspired, simplified so every symbol is unambiguous). */
const CURRENCY_SYMBOLS: Record<string, SymbolEntry> = {
  USD: { sym: "US$", byLocale: { en: "$", ja: "$", de: "$", fr: "$US", it: "USD" } },
  EUR: { sym: "€" },
  GBP: { sym: "£" },
  CNY: { sym: "CN¥", byLocale: { "zh-Hans": "¥" } },
  JPY: { sym: "JP¥", byLocale: { en: "¥", ja: "￥" } },
  KRW: { sym: "₩" },
  TWD: { sym: "NT$" },
  HKD: { sym: "HK$" },
  MOP: { sym: "MOP$" },
  SGD: { sym: "S$" },
  BRL: { sym: "R$" },
  MXN: { sym: "MX$" },
  CAD: { sym: "CA$" },
  AUD: { sym: "A$" },
  NZD: { sym: "NZ$" },
  INR: { sym: "₹" },
  CHF: { sym: "CHF" },
  THB: { sym: "฿" },
  VND: { sym: "₫" },
  PHP: { sym: "₱" },
  ILS: { sym: "₪" },
  TRY: { sym: "₺" },
  PLN: { sym: "zł" },
  RUB: { sym: "₽" },
  UAH: { sym: "₴" },
  NGN: { sym: "₦" },
};

/** Inside its own country a dollar/peso currency is just "$" (es-MX "$1,234.50", en-CA "$12.00"). */
const LOCAL_DOLLAR: Record<string, string> = {
  CA: "CAD", AU: "AUD", NZ: "NZD", MX: "MXN", SG: "SGD", AR: "ARS", CL: "CLP", CO: "COP", UY: "UYU",
};

export function currencySymbol(currency: string, locale: Locale, country?: string): string {
  const code = currency.toUpperCase();
  const cc = country?.toUpperCase();
  if (cc && LOCAL_DOLLAR[cc] === code) return "$";
  if (cc === "TW" && code === "TWD" && locale === "zh-Hant") return "$";
  const entry = CURRENCY_SYMBOLS[code];
  if (!entry) return code;
  return entry.byLocale?.[locale] ?? entry.sym;
}

export interface MoneyOptions {
  /** ISO 3166 country, refines the pattern (pt + PT → "24,99 €", es + MX → "$1,234.50"). */
  country?: string;
  display?: "symbol" | "code";
  /** Show whole amounts without decimals ("¥88" instead of "¥88.00"). */
  trimZeroFraction?: boolean;
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
  signDisplay?: SignDisplay;
}

type MoneyPattern = "prefix" | "prefixSpace" | "suffix";

function moneyPattern(locale: Locale, country?: string): MoneyPattern {
  const cc = country?.toUpperCase();
  switch (locale) {
    case "pt":
      return cc && PT_EUROPEAN_COUNTRIES.has(cc) ? "suffix" : "prefixSpace";
    case "es":
      return cc && ES_DOT_DECIMAL_COUNTRIES.has(cc) ? "prefix" : "suffix";
    case "fr":
    case "de":
    case "it":
      return "suffix";
    default:
      return "prefix";
  }
}

/**
 * Formats an amount in MAJOR units ("24.99", like `Intl.NumberFormat`). For `PlanPrice` minor
 * units use {@link formatMinorUnits}. Examples: en "$24.99", de "24,99 €", fr "24,99 €",
 * pt "R$ 24,99", zh-Hans CNY "¥88.00", ja JPY "￥1,200", es "24,99 US$". A currency without cents
 * goes without decimals, but an amount that has some keeps them: 60.5 on a bill is NT$60.5, not NT$61.
 */
export function formatMoney(amount: number, currency: string, locale: Locale, opts: MoneyOptions = {}): string {
  const code = currency.trim().toUpperCase();
  const digits = displayDigits(code);
  let minFrac = opts.minimumFractionDigits ?? digits;
  const maxFrac = opts.maximumFractionDigits ?? Math.max(minFrac, digits, 2);
  if (opts.trimZeroFraction && Number.isFinite(amount)) {
    const { frac } = roundPlain(toPlainDecimal(Math.abs(amount)), maxFrac);
    if (/^0*$/.test(frac)) minFrac = 0;
  }
  const sym = symbolsFor(locale, opts.country);
  const r = formatAbs(amount, sym, { minFrac, maxFrac, grouping: true });
  const symbol = opts.display === "code" ? code : currencySymbol(code, locale, opts.country);
  const alphabeticSymbol = /[A-Za-z]$/.test(symbol);
  let body: string;
  switch (moneyPattern(locale, opts.country)) {
    case "prefix":
      body = `${symbol}${alphabeticSymbol ? NBSP : ""}${r.text}`;
      break;
    case "prefixSpace":
      body = `${symbol}${NBSP}${r.text}`;
      break;
    default:
      body = `${r.text}${NBSP}${symbol}`;
  }
  return applySign(body, r.negative, r.zero, opts.signDisplay);
}

/** `PlanPrice`-style minor units: formatMinorUnits(2499, "USD", "en") → "$24.99". */
export function formatMinorUnits(minor: number, currency: string, locale: Locale, opts: MoneyOptions = {}): string {
  return formatMoney(minorToMajor(minor, currency), currency, locale, opts);
}

// ---------------------------------------------------------------------------
// Bytes
// ---------------------------------------------------------------------------

export type ByteUnit = "B" | "KB" | "MB" | "GB" | "TB";
const BYTE_UNIT_ORDER: readonly ByteUnit[] = ["B", "KB", "MB", "GB", "TB"];

/** French writes octets (o, Ko, Mo, Go, To). */
const BYTE_LABELS: Partial<Record<Locale, readonly string[]>> = { fr: ["o", "Ko", "Mo", "Go", "To"] };
/** CJK UIs write "200MB" (design doc wireframes); Latin locales keep a no-break space. */
const BYTE_GAP: Record<Locale, string> = {
  en: NBSP, es: NBSP, pt: NBSP, fr: NBSP, de: NBSP, it: NBSP, ja: "", ko: "", "zh-Hans": "", "zh-Hant": "",
};

export interface ByteOptions {
  /** Force a unit (e.g. "GB" for "0.4GB of 5GB"). */
  unit?: ByteUnit;
  maximumFractionDigits?: number;
}

/** 1024-based (matches `GB` in @freedomscan/schema): 204800 → "200 KB", 1.5 MB → "1.5 MB", de "1,5 MB", fr "1,5 Mo". */
export function formatBytes(bytes: number, locale: Locale, opts: ByteOptions = {}): string {
  const b = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  let k = opts.unit ? BYTE_UNIT_ORDER.indexOf(opts.unit) : 0;
  if (!opts.unit) while (k < 4 && b >= 1024 ** (k + 1)) k++;
  const fracFor = (v: number, unit: number) => opts.maximumFractionDigits ?? (unit === 0 ? 0 : v < 10 ? 1 : 0);
  let value = b / 1024 ** k;
  // 1023.97 KB would round to "1024 KB": move to the next unit instead.
  if (!opts.unit && k < 4 && Number(roundPlain(toPlainDecimal(value), fracFor(value, k)).int) >= 1024) {
    k++;
    value = b / 1024 ** k;
  }
  const num = formatAbs(value, symbolsFor(locale), { minFrac: 0, maxFrac: fracFor(value, k), grouping: true }).text;
  const labels = BYTE_LABELS[locale] ?? BYTE_UNIT_ORDER;
  return `${num}${BYTE_GAP[locale] ?? NBSP}${labels[k]}`;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

interface Ymd {
  y: number;
  m: number;
  d: number;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Calendar date of the input. `YYYY-MM-DD…` strings are read as written (an ISO timestamp keeps the
 * wall date of its own offset, so "2026-03-14T23:30:00-07:00" is March 14 everywhere). `Date`
 * objects and moments in world time ("2026-03-14T18:30:00Z", which name no place) use the device's
 * local calendar date.
 */
export function toCalendarDate(date: string | Date): Ymd | null {
  if (date instanceof Date) {
    if (Number.isNaN(date.getTime())) return null;
    return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
  }
  const s = String(date).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso && !/T\d{2}:.*Z$/i.test(s)) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
    return { y, m, d };
  }
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  const dt = new Date(t);
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() };
}

const MONTHS: Record<"en" | "es" | "pt" | "fr" | "de" | "it", { long: readonly string[]; short: readonly string[] }> = {
  en: {
    long: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    short: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  },
  es: {
    long: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
    short: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"],
  },
  pt: {
    long: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
    short: ["jan.", "fev.", "mar.", "abr.", "mai.", "jun.", "jul.", "ago.", "set.", "out.", "nov.", "dez."],
  },
  fr: {
    long: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
    short: ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."],
  },
  de: {
    long: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
    short: ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."],
  },
  it: {
    long: ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"],
    short: ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"],
  },
};

/** Default numeric order per UI language when no country is known: en → US. */
const DEFAULT_ORDER: Record<Locale, DateFormat> = {
  en: "MDY", es: "DMY", pt: "DMY", fr: "DMY", de: "DMY", it: "DMY", ja: "YMD", ko: "YMD", "zh-Hans": "YMD", "zh-Hant": "YMD",
};

const MDY_COUNTRIES = new Set(["US", "PR", "PH", "AS", "GU", "MP", "VI", "UM", "FM", "MH", "PW"]);
const YMD_COUNTRIES = new Set(["CN", "TW", "JP", "KR", "KP", "MN", "HU", "LT", "SE", "CA", "ZA", "IR"]);

/** Numeric date order used in a country (US → MDY, CN/TW/JP/KR… → YMD, most others → DMY). */
export function dateOrderForCountry(country: string): DateFormat {
  const cc = country.trim().toUpperCase();
  if (MDY_COUNTRIES.has(cc)) return "MDY";
  if (YMD_COUNTRIES.has(cc)) return "YMD";
  return "DMY";
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export type DateStyle = "short" | "medium" | "long";

export interface DateOptions {
  /** short = numeric (default), medium = abbreviated month, long = full month name. */
  style?: DateStyle;
  /** ISO 3166 country to pick the regional order (en + GB → 14/03/2026). */
  country?: string;
  /** Explicit order, e.g. from @freedomscan/regions `getCountryDefaults().dateFormat`. Wins over `country`. */
  dateFormat?: DateFormat;
}

function shortDate({ y, m, d }: Ymd, locale: Locale, order: DateFormat): string {
  if (order === "MDY") return `${m}/${d}/${y}`;
  if (order === "DMY") return locale === "de" ? `${pad2(d)}.${pad2(m)}.${y}` : `${pad2(d)}/${pad2(m)}/${y}`;
  if (locale === "ja") return `${y}/${pad2(m)}/${pad2(d)}`;
  if (locale === "ko") return `${y}. ${m}. ${d}.`;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function textDate({ y, m, d }: Ymd, locale: Locale, order: DateFormat, long: boolean): string {
  switch (locale) {
    case "zh-Hans":
    case "zh-Hant":
      return `${y}年${m}月${d}日`;
    case "ja":
      return long ? `${y}年${m}月${d}日` : `${y}/${pad2(m)}/${pad2(d)}`;
    case "ko":
      return long ? `${y}년 ${m}월 ${d}일` : `${y}. ${m}. ${d}.`;
    case "en": {
      const month = (long ? MONTHS.en.long : MONTHS.en.short)[m - 1];
      return order === "DMY" ? `${d} ${month} ${y}` : `${month} ${d}, ${y}`;
    }
    case "es":
      return long ? `${d} de ${MONTHS.es.long[m - 1]} de ${y}` : `${d} ${MONTHS.es.short[m - 1]} ${y}`;
    case "pt":
      return `${d} de ${(long ? MONTHS.pt.long : MONTHS.pt.short)[m - 1]} de ${y}`;
    case "fr":
      return `${d === 1 ? "1er" : d} ${(long ? MONTHS.fr.long : MONTHS.fr.short)[m - 1]} ${y}`;
    case "de":
      return long ? `${d}. ${MONTHS.de.long[m - 1]} ${y}` : `${pad2(d)}.${pad2(m)}.${y}`;
    case "it":
      return `${d} ${(long ? MONTHS.it.long : MONTHS.it.short)[m - 1]} ${y}`;
    default:
      return `${y}-${pad2(m)}-${pad2(d)}`;
  }
}

/**
 * Regional date for screens. short: en "3/14/2026", en+GB "14/03/2026", de "14.03.2026",
 * fr "14/03/2026", ja "2026/03/14", ko "2026. 3. 14.", zh "2026-03-14" (as in the design wireframes).
 * medium: "Mar 14, 2026", "14 mars 2026", "2026年3月14日". long: "March 14, 2026", "14 de marzo de 2026".
 * Invalid input is returned unchanged (strings) or as "" (invalid Date) — never throws.
 */
export function formatDate(date: string | Date, locale: Locale, opts: DateOptions = {}): string {
  const ymd = toCalendarDate(date);
  if (!ymd) return typeof date === "string" ? date : "";
  const order = opts.dateFormat ?? (opts.country ? dateOrderForCountry(opts.country) : DEFAULT_ORDER[locale] ?? "YMD");
  const style = opts.style ?? "short";
  if (style === "short") return shortDate(ymd, locale, order);
  return textDate(ymd, locale, order, style === "long");
}

// ---------------------------------------------------------------------------
// Relative days ("還有 255 天", "in 255 days", "3 days ago")
// ---------------------------------------------------------------------------

type PluralForms = Partial<Record<PluralCategory, string>> & { other: string };

interface RelativeData {
  today: string;
  tomorrow: string;
  yesterday: string;
  future: PluralForms;
  past: PluralForms;
  /** Two and more years, to come and ago. */
  years: readonly [string, string];
}

const RELATIVE_DAYS: Record<Locale, RelativeData> = {
  en: { today: "today", tomorrow: "tomorrow", yesterday: "yesterday", future: { one: "in {n} day", other: "in {n} days" }, past: { one: "{n} day ago", other: "{n} days ago" }, years: ["in {n} years", "{n} years ago"] },
  "zh-Hant": { today: "今天", tomorrow: "明天", yesterday: "昨天", future: { other: "還有 {n} 天" }, past: { other: "{n} 天前" }, years: ["還有 {n} 年", "{n} 年前"] },
  "zh-Hans": { today: "今天", tomorrow: "明天", yesterday: "昨天", future: { other: "还有 {n} 天" }, past: { other: "{n} 天前" }, years: ["还有 {n} 年", "{n} 年前"] },
  ja: { today: "今日", tomorrow: "明日", yesterday: "昨日", future: { other: "あと{n}日" }, past: { other: "{n}日前" }, years: ["あと{n}年", "{n}年前"] },
  ko: { today: "오늘", tomorrow: "내일", yesterday: "어제", future: { other: "{n}일 남음" }, past: { other: "{n}일 전" }, years: ["{n}년 남음", "{n}년 전"] },
  es: { today: "hoy", tomorrow: "mañana", yesterday: "ayer", future: { one: "dentro de {n} día", other: "dentro de {n} días" }, past: { one: "hace {n} día", other: "hace {n} días" }, years: ["dentro de {n} años", "hace {n} años"] },
  pt: { today: "hoje", tomorrow: "amanhã", yesterday: "ontem", future: { one: "em {n} dia", other: "em {n} dias" }, past: { one: "há {n} dia", other: "há {n} dias" }, years: ["em {n} anos", "há {n} anos"] },
  fr: { today: "aujourd’hui", tomorrow: "demain", yesterday: "hier", future: { one: "dans {n} jour", other: "dans {n} jours" }, past: { one: "il y a {n} jour", other: "il y a {n} jours" }, years: ["dans {n} ans", "il y a {n} ans"] },
  de: { today: "heute", tomorrow: "morgen", yesterday: "gestern", future: { one: "in {n} Tag", other: "in {n} Tagen" }, past: { one: "vor {n} Tag", other: "vor {n} Tagen" }, years: ["in {n} Jahren", "vor {n} Jahren"] },
  it: { today: "oggi", tomorrow: "domani", yesterday: "ieri", future: { one: "tra {n} giorno", other: "tra {n} giorni" }, past: { one: "{n} giorno fa", other: "{n} giorni fa" }, years: ["tra {n} anni", "{n} anni fa"] },
};

const dayIndex = ({ y, m, d }: Ymd) => Math.round(Date.UTC(y, m - 1, d) / 86_400_000);

/** Whole calendar days from `now` to `target` (positive = future). NaN when `target` is invalid. */
export function daysBetween(target: string | Date, now: Date = new Date()): number {
  const t = toCalendarDate(target);
  const n = toCalendarDate(now);
  if (!t || !n) return Number.NaN;
  return dayIndex(t) - dayIndex(n);
}

export interface RelativeDaysOptions {
  /** "auto" (default) says today/tomorrow/yesterday; "always" says "in 1 day". */
  numeric?: "auto" | "always";
}

/**
 * "還有 255 天" / "in 255 days" / "3 days ago" / "tomorrow". Counts calendar days, not 24 h periods. More than two years
 * away it says years ("還有 9 年"): nobody can picture 3,295 days.
 */
export function formatRelativeDays(target: string | Date, locale: Locale, now: Date = new Date(), opts: RelativeDaysOptions = {}): string {
  const diff = daysBetween(target, now);
  if (Number.isNaN(diff)) return typeof target === "string" ? target : "";
  const data = RELATIVE_DAYS[locale] ?? RELATIVE_DAYS.en;
  if ((opts.numeric ?? "auto") === "auto") {
    if (diff === 0) return data.today;
    if (diff === 1) return data.tomorrow;
    if (diff === -1) return data.yesterday;
  }
  const abs = Math.abs(diff);
  if (abs > 730) return data.years[diff > 0 ? 0 : 1].replace("{n}", formatNumber(Math.round(abs / 365.25), locale));
  const forms = diff >= 0 ? data.future : data.past;
  const pattern = forms[pluralCategory(locale, abs)] ?? forms.other;
  return pattern.replace("{n}", formatNumber(abs, locale));
}
