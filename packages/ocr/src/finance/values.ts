/** Amounts, rates, dates and times as they are printed, with the slips recognition makes in them. */
import { type Calendar, type DateMatch, type DateOrder, findDates, findYearlessDates, fold1to1, paperDateOrder } from "@freedomscan/core";
import type { View } from "./view.ts";

/** Digits that were read as letters, between digits only. Length stays the same. */
export function mendDigits(s: string): string {
  return s
    .replace(/(?<=\d[.,]?)[oO](?=[\d.,\s]|$)|(?<![A-Za-z])[oO](?=[.,]?\d)/g, "0")
    .replace(/(?<=\d[.,]?)[lI|](?=[\d.,\s]|$)|(?<![A-Za-z])[lI|](?=[.,]?\d{2}|\d[.,]\d)/g, "1");
}

const CURRENCY: Record<string, string> = {
  us$: "USD", usd: "USD", nt$: "TWD", ntd: "TWD", twd: "TWD", hk$: "HKD", hkd: "HKD", rmb: "CNY", cny: "CNY", jpy: "JPY", eur: "EUR", "€": "EUR", gbp: "GBP", "£": "GBP",
  krw: "KRW", "₩": "KRW", chf: "CHF", sgd: "SGD", s$: "SGD", aud: "AUD", a$: "AUD", cad: "CAD", c$: "CAD", mop: "MOP", mop$: "MOP", inr: "INR", "₹": "INR", brl: "BRL", r$: "BRL", thb: "THB", "฿": "THB", rp: "IDR", "rp.": "IDR", idr: "IDR", rm: "MYR", myr: "MYR", vnd: "VND", "₫": "VND", php: "PHP", "₱": "PHP",
  $: "$", "¥": "¥", "元": "元", "圆": "元", "円": "JPY", "원": "KRW", mxn: "MXN", cop: "COP", bgn: "BGN", pln: "PLN", czk: "CZK", huf: "HUF", rub: "RUB", uah: "UAH", kzt: "KZT", aed: "AED", sar: "SAR", egp: "EGP", kwd: "KWD",
};
const SIGN = "us\\$|nt\\$|hk\\$|mop\\$|[acsr]\\$|usd|ntd|twd|hkd|rmb|cny|jpy|eur|gbp|krw|chf|sgd|aud|cad|mop|inr|brl|thb|idr|vnd|myr|php|mxn|bgn|pln|czk|huf|rub|uah|kzt|aed|sar|egp|kwd|(?<![a-z])(?:cop|rp\\.?|rm)|[$€£¥₩₹฿₫₱]";
// "$74 99", "220,483.6 6": the point was not read, or the last digit stands apart; one number where nothing else follows.
// "1,20,000.00" is how India parts a lakh.
const NUMBER = "\\d{1,2}(?:,\\d{2})+,\\d{3}(?:\\.\\d{1,2})?(?![\\d,])|(?<=[$€£]\\s?)\\d{1,3}(?:,\\d{3})* \\d{2}(?=\\s*$)|\\d{1,3}(?:[,.']\\d{3})+[.,]\\d \\d(?=\\s*$)|\\d{1,3}(?:[,.']\\s?\\d{3})+(?:[.,]\\s?\\d{1,2})?(?!\\d)|\\d{1,3}(?: \\d{3})+[.,]\\d{2}(?!\\d)|\\d+[.,]\\s\\d{2}(?!\\d)|\\d+(?:[.,]\\d+)?";
const AMOUNT = new RegExp(`([-+(▲△])?\\s*(${SIGN})?\\s*([-+])?\\s*(${NUMBER})\\s*(?:(${SIGN}|[元圆円원])(?![a-z]))?\\s*(\\)|-(?!\\d)|(?:cr|dr|[cd])(?![a-z])|[借贷貸])?`, "g");

export interface Amount {
  /** Signed: "-5.00", "(5.00)", "5.00-", "▲5" are negative. */
  value: number;
  /** ISO 4217; "$", "¥" and "元" are left for the document to decide. */
  currency?: string;
  /** Printed with a plus or minus. */
  signed: boolean;
  /** Behind the number: CR / 贷 = in, DR / 借 = out. */
  mark?: "in" | "out";
  decimals: number;
  start: number;
  end: number;
}

/** "1,234.56", "1.234,56", "1 234,56", "4245.283019" → number. `decimal` settles "1.250" for quantities. */
export function toNumber(raw: string, decimal?: "." | ","): { value: number; decimals: number } | null {
  const s = raw.replace(/[\s']/g, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  let cut = -1; // where the decimals start
  if (last >= 0) {
    const tail = s.length - last - 1;
    const both = s.includes(".") && s.includes(",");
    const single = s.indexOf(s[last]!) === last;
    if (both && single) cut = last;
    else if (tail !== 3 && (single || tail < 3)) cut = last;
    else if (tail === 3 && single && (s[last] === decimal || /^0\D/.test(s))) cut = last;
  }
  const value = Number(cut < 0 ? s.replace(/[.,]/g, "") : `${s.slice(0, cut).replace(/[.,]/g, "")}.${s.slice(cut + 1)}`);
  return Number.isFinite(value) ? { value, decimals: cut < 0 ? 0 : s.length - cut - 1 } : null;
}

/** All amounts in a text. Parts of dates, times, percentages and codes are left out. */
export function readAmounts(text: string, decimal?: "." | ","): Amount[] {
  // "Y877.36": the recognizer takes a narrow ￥ for a Y.
  const s = fold1to1(mendDigits(text)).replace(/(^|[^a-z])y(?=\s?\d[\d,.]*)/g, "$1¥");
  const out: Amount[] = [];
  AMOUNT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = AMOUNT.exec(s))) {
    const [all, lead, cur1, inner, digits, cur2, trail] = m;
    let start = m.index + all.length - all.trimStart().length;
    const at = m.index + all.indexOf(digits!);
    let end = at + digits!.length;
    const before = s[at - 1] ?? "";
    const next = s.slice(end).trimStart()[0] ?? "";
    const n = toNumber(digits!.replace(/^([\d,]+) (?=\d{2}$)/, "$1."), decimal);
    const glued = !cur1 && /[a-z\d.,:/#№_*]/.test(before);
    // "31.10.2026", "02.11. Miete": the beginning of a date.
    const day = /^[.,]\d/.test(s.slice(end)) || (!cur1 && /^(?:[0-2]?\d|3[01])\.(?:0?\d|1[0-2])$/.test(digits!) && /^\.\s+\S/.test(s.slice(end)));
    // "0000417" is the number of something, "8,500/-" an amount and nothing more, "#1,200.00#" one that nobody can add to.
    const code = /^0\d{3}/.test(digits!);
    if (!n || (glued && !(before === "#" && next === "#")) || day || code || (/^[%:/年月日号°_*]/.test(next) && !/^\s*\/[-=]/.test(s.slice(end))) || /^-\s?\d/.test(s.slice(end)) || (!cur2 && !trail && /[a-z]/.test(s[end] ?? "")) || (lead === "-" && /[a-z\d]/.test(s[start - 1] ?? ""))) {
      AMOUNT.lastIndex = Math.max(end, m.index + 1);
      continue;
    }
    if (lead === "(" && trail !== ")") start = m.index + all.indexOf(cur1 ?? digits!);
    if (cur2 || (trail && !(trail === ")" && lead !== "("))) end = m.index + all.trimEnd().length;
    const negative = lead === "-" || lead === "▲" || lead === "△" || inner === "-" || (lead === "(" && trail === ")") || (trail === "-" && cur1 !== "¥");
    const mark = trail && /^(?:cr|c|贷|貸)$/.test(trail) ? "in" : trail && /^(?:dr|d|借)$/.test(trail) ? "out" : undefined;
    const currency = CURRENCY[cur1 ?? cur2 ?? ""];
    out.push({ value: negative ? -n.value : n.value, ...(currency ? { currency } : {}), signed: negative || lead === "+" || inner === "+", ...(mark ? { mark } : {}), decimals: n.decimals, start, end });
    AMOUNT.lastIndex = Math.max(end, m.index + 1);
  }
  return out;
}

/** The amount of a cell that holds one: nothing else but a currency, a sign or a unit may stand with it. */
export function readCellAmount(text: string, decimal?: "." | ","): Amount | null {
  const all = readAmounts(text, decimal);
  if (all.length === 1) return all[0]!;
  // Spaces inside a number that was read in pieces: "1,2 34.56"
  const joined = text.replace(/(?<=[\d.,])\s+(?=[\d.,])/g, "");
  if (all.length > 1 && joined !== text && /^\D*\d{1,3}(?:[,.]\d{3})+[.,]\d{2}\D*$/.test(joined)) {
    const one = readAmounts(joined, decimal);
    if (one.length === 1) return { ...one[0]!, start: all[0]!.start, end: all[all.length - 1]!.end };
  }
  return null;
}

/** How this document writes decimals, from its unambiguous amounts. */
export function decimalMark(text: string): "." | "," {
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  return count(/\d,\d{2}(?![\d.,])/g) > count(/\d\.\d{2}(?![\d.,])/g) ? "," : ".";
}

/** "13%", "19 %", "8.25%", 免税 → rate. */
export function readRate(text: string): { rate: number; note?: string } | null {
  const s = fold1to1(text);
  const m = /(\d{1,2}(?:[.,]\s?\d{1,3})?)\s*%/.exec(s);
  if (m) return { rate: Math.round(Number(m[1]!.replace(/\s/g, "").replace(",", ".")) * 1e4) / 1e6 };
  const note = /免[税稅]|不征[税稅]|零[税稅]率|非課税|不課税|tax[- ]?exempt|exempt|steuerfrei|exonere|exento|esente|isento/.exec(s);
  return note ? { rate: 0, note: text.trim() } : null;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export interface DateStyle {
  order: DateOrder;
  /** 115/10/08 is a year of the Republic. */
  roc: boolean;
  /** 05/12/2569 in Bangkok, 1405/09/14 in Tehran: the date alone doesn't say so, the paper around it does. */
  calendar?: Calendar | undefined;
  now: Date;
}

export interface ReadDate {
  /** YYYY-MM-DD, or "--MM-DD" when no year is printed. */
  iso: string;
  start: number;
  end: number;
}

/** 04/02/2026 is April in the US and February elsewhere: the paper says where it is from, else its language and money do. */
export function dateOrder(view: View, currency: string, now: Date): DateOrder {
  // As printed, not folded: "GmbH" and "Hong Kong" give a paper away.
  const { order, sure } = paperDateOrder(view.pieces.map((p) => p.text).join("\n"), { now });
  return sure ? order : /^(?:zh|ja|ko)/.test(view.doc.languages[0] ?? "") ? "YMD" : currency === "USD" ? "MDY" : "DMY";
}

const options = (style: DateStyle) => ({ order: style.order, roc: style.roc, now: style.now, ...(style.calendar ? { calendar: style.calendar } : {}) });

/** Every day a text names, also those without a year ("October 31", "03 NOV"); these fall into the year after `from`. */
export function datesIn(text: string, style: DateStyle, from = new Date(style.now.getTime() - 400 * 86_400_000).toISOString().slice(0, 10)): DateMatch[] {
  const full = findDates(text, { ...options(style), monthPrecision: true });
  const short = findYearlessDates(text, { from, order: style.order }).filter((d) => !full.some((o) => o.start < d.end && d.start < o.end));
  return [...full, ...short].sort((a, b) => a.start - b.start);
}

/** The text with its dates blanked out, same length: "Balance on October 31 $12,508.25" holds one number. */
export const withoutDates = (text: string, style: DateStyle): string => datesIn(text, style).reduce((s, d) => s.slice(0, d.start) + " ".repeat(d.end - d.start) + s.slice(d.end), text);

const HAN_DIGIT: Record<string, number> = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 一一五 → 115, 二十五 → 25, 十二 → 12 */
export function hanNumber(s: string): number | null {
  if (/^\d+$/.test(s)) return Number(s);
  if (!/^[〇零一二三四五六七八九十]+$/.test(s)) return null;
  const ten = s.indexOf("十");
  if (ten < 0) return Number(Array.from(s, (c) => HAN_DIGIT[c]).join(""));
  const [a, b] = [s.slice(0, ten), s.slice(ten + 1)];
  return (a ? HAN_DIGIT[a]! : 1) * 10 + (b ? HAN_DIGIT[b]! : 0);
}

const pad = (n: number): string => String(n).padStart(2, "0");
const valid = (y: number, m: number, d: number): boolean => y > 1900 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The first date in a text. `loose` also takes "20260528", "1151008", "3 Feb", "05-28" (a date column). */
export function readDate(text: string, style: DateStyle, loose = false): ReadDate | null {
  const s = mendDigits(text);
  const found = findDates(s, options(style)).find((d) => d.precision === "day");
  if (found) return { iso: found.iso, start: found.start, end: found.end };
  const h = fold1to1(s);
  // 中華民國一一五年十月八日, 二〇二六年五月八日
  const n = "[〇零一二三四五六七八九十\\d]";
  const han = new RegExp(`(${n}{2,4})\\s*年\\s*(${n}{1,3})\\s*月\\s*(${n}{1,3})\\s*日`).exec(h);
  if (han) {
    const [y, m, d] = [hanNumber(han[1]!), hanNumber(han[2]!), hanNumber(han[3]!)];
    if (y !== null && m !== null && d !== null) {
      const year = y < 1000 ? y + 1911 : y;
      if (valid(year, m, d)) return { iso: `${year}-${pad(m)}-${pad(d)}`, start: han.index, end: han.index + han[0].length };
    }
  }
  // 20260528, 1151008, 20260528093012
  const run = /(?<!\d)(20\d{2}|1[0-2]\d)(0[1-9]|1[0-2])([0-2]\d|3[01])(?=(?:[01]\d|2[0-3])(?:[0-5]\d){2}(?!\d)|(?!\d))/.exec(h);
  if (run) {
    const year = run[1]!.length === 3 ? Number(run[1]) + 1911 : Number(run[1]);
    if ((run[1]!.length === 4 || style.roc) && valid(year, Number(run[2]), Number(run[3]))) return { iso: `${year}-${run[2]}-${run[3]}`, start: run.index, end: run.index + run[0].length };
  }
  if (!loose) return null;
  const short = /(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*日?/.exec(h) ?? /^\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})(?![\d.,-/])/.exec(h);
  if (short) {
    const month = short[0].includes("月");
    let [m, d] = [Number(short[1]), Number(short[2])];
    if (!month && (style.order === "DMY" || m > 12) && d <= 12) [m, d] = [d, m];
    if (valid(2024, m, d)) return { iso: `--${pad(m)}-${pad(d)}`, start: short.index + short[0].length - short[0].trimStart().length, end: short.index + short[0].trimEnd().length };
  }
  // "3 Feb", "Feb 3", "3. März": with a year behind it the shared reader knows the month names.
  const name = /^\s*(?:\d{1,2}\.?\s*[^\W\d_.]{3,9}|[^\W\d_.]{3,9}\.?\s*\d{1,2})(?!\d)\.?/.exec(h);
  if (name) {
    const full = findDates(`${name[0].replace(/\.$/, "")}${/^\s*\d/.test(name[0]) ? " " : ", "}2024`, { order: style.order, now: style.now }).find((d) => d.precision === "day");
    if (full) return { iso: `-${full.iso.slice(4)}`, start: 0, end: name[0].length };
  }
  return null;
}

/** Gives a "--MM-DD" the year in which it falls into the period, or the last such day before `now`. */
export function withYear(iso: string, from: string | undefined, to: string | undefined, now: Date): string {
  if (!iso.startsWith("-")) return iso;
  const rest = iso.replace(/^-+/, "");
  const make = (y: number) => `${y}-${rest}`;
  const years = [...new Set([from, to].filter((v): v is string => !!v).map((v) => Number(v.slice(0, 4))))];
  const inside = years.map(make).find((d) => (!from || d >= from) && (!to || d <= to));
  if (inside) return inside;
  if (years.length) return make(years[years.length - 1]!);
  const today = now.toISOString().slice(0, 10);
  const y = Number(today.slice(0, 4));
  return make(y) <= today ? make(y) : make(y - 1);
}

/** "12:36:05", "123605" (`compact`) → HH:MM:SS or HH:MM */
export function readTime(text: string, compact = false): string | undefined {
  const s = fold1to1(mendDigits(text));
  const m = /(?<!\d)([01]?\d|2[0-3])\s?:\s?([0-5]\d)(?:\s?:\s?([0-5]\d))?(?!\d)/.exec(s) ?? /(?<!\d)20\d{6}([01]\d|2[0-3])([0-5]\d)([0-5]\d)(?!\d)/.exec(s) ?? (compact ? /^\s*([01]\d|2[0-3])([0-5]\d)([0-5]\d)?\s*$/.exec(s) : null);
  if (!m) return undefined;
  const pm = /p\.?m/.test(s) && Number(m[1]) < 12 ? 12 : 0;
  return `${pad(Number(m[1]) + pm)}:${m[2]}${m[3] ? `:${m[3]}` : ""}`;
}

const NAMED: [RegExp, string][] = [
  [/人民币|人民幣|\b(?:rmb|cny)\b/, "CNY"],
  [/新[台臺]币|新[台臺]幣|台币|台幣|\b(?:ntd|twd)\b|nt\$/, "TWD"],
  [/港币|港幣|港元|\bhkd\b|hk\$/, "HKD"],
  [/澳门币|澳門幣|\bmop\b/, "MOP"],
  [/美元|美金|\busd\b|us\$/, "USD"],
  [/欧元|歐元|\beur(?:os?)?\b|€/, "EUR"],
  [/英镑|英鎊|\bgbp\b|£/, "GBP"],
  [/日元|日圆|日圓|日本円|\bjpy\b/, "JPY"],
  [/\bchf\b/, "CHF"],
  [/\bsgd\b|s\$/, "SGD"],
  [/\bkrw\b|₩|원화|\d\s?원(?![가-힣])/, "KRW"],
  [/\bmxn\b|pesos? mexicanos?/, "MXN"],
  [/\bbrl\b|r\$/, "BRL"],
];

/** A currency that the text names. */
export const namedCurrency = (text: string): string | undefined => {
  const s = fold1to1(text);
  return NAMED.find(([re]) => re.test(s))?.[1];
};

export const cents = (v: number): number => Math.round(v * 100) / 100;
export const near = (a: number, b: number, by = 0.005): boolean => Math.abs(a - b) <= by + 1e-9;
