/** Find every place that says the same thing, however it is written, and write something else there in the same way (協改). */
import type { Locale, RegionCode } from "@freedomscan/schema";
import { findMoney, parseAmount, type MoneyMatch } from "../util/money.ts";
import { fold1to1, isHan, isWordChar } from "../util/text.ts";
import { amountWordsLike, findAmountWords } from "./amount-words.ts";
import { caseLike, findWrittenDates, weekdayNear, weekdayOf, writeDateLike, type WrittenDate } from "./calendar.ts";
import { each, toDoc } from "./pages.ts";
import { withoutBrackets, writeAmountLike } from "./rule-amounts.ts";
import { scriptKey, simplified, traditional } from "./script.ts";
import type { FindQuery, FoundText, TextEdit, TextPage } from "./types.ts";

export interface FindOptions {
  locale?: Locale;
  region?: RegionCode;
  now?: Date;
}

const cents = (n: number): number => Math.round(n * 100);
/** 1.2萬元, 3億5000萬: digits with a Chinese unit. */
const UNIT_AMOUNT = /(?:NT\$|US\$|HK\$|\$|¥|￥)?\s?(\d[\d,]*(?:\.\d+)?)\s?([萬万億亿])(?:\s?(\d[\d,]*)\s?([萬万]?))?\s?(?:元|圓|圆|塊|块|円)?(?![\d萬万億亿])/g;
const unitValue = (u: string): number => (/[萬万]/.test(u) ? 1e4 : /[億亿]/.test(u) ? 1e8 : 1);

/** 03/04/2026 read the other way round. */
function swapped(d: WrittenDate): WrittenDate | null {
  if (!d.ambiguous || d.format.startsWith("ymd")) return null;
  const iso = `${d.y}-${String(d.d).padStart(2, "0")}-${String(d.m).padStart(2, "0")}`;
  const format = (d.format.startsWith("mdy") ? d.format.replace("mdy", "dmy") : d.format.replace("dmy", "mdy")) as WrittenDate["format"];
  return { ...d, m: d.d, d: d.m, iso, format, parts: { y: d.parts.y, m: d.parts.d, d: d.parts.m } };
}

/** Text without blanks between Chinese characters, folded in case, width and script, with the way back. */
function normal(text: string): { s: string; at: number[] } {
  let s = "";
  const at: number[] = [];
  const folded = scriptKey(fold1to1(text)).toLowerCase();
  const same = folded.length === text.length ? folded : text;
  for (let i = 0; i < text.length; i++) {
    const c = same[i]!;
    if (/\s/.test(c)) {
      let e = i;
      while (e < text.length && /\s/.test(text[e]!)) e++;
      const joins = isHan(text.charCodeAt(i - 1)) && isHan(text.charCodeAt(e));
      if (!joins && s && e < text.length) {
        s += " ";
        at.push(i);
      }
      i = e - 1;
      continue;
    }
    s += c;
    at.push(i);
  }
  return { s, at };
}

/** Every place in `pages` that matches, in reading order. */
export function findAll(pages: string | readonly TextPage[], query: FindQuery, opts: FindOptions = {}): FoundText[] {
  const doc = toDoc(pages);
  const out: FoundText[] = [];
  const add = (page: number, start: number, end: number, rest: Omit<FoundText, "page" | "start" | "end" | "text" | "box">): void => {
    out.push({ ...doc.span(page, start, end), ...rest });
  };
  for (const { page, text } of doc.pages) {
    if (query.kind === "date") {
      for (const d of findWrittenDates(text, opts)) {
        if (!d.iso) continue;
        // 03/04/2026 may also be the third of April: count it when that is the day asked for.
        const use = query.value === undefined || d.iso === query.value ? d : swapped(d);
        if (!use || (query.value !== undefined && use.iso !== query.value)) continue;
        add(page, d.start, d.end, { kind: "date", value: use.iso!, format: use.format });
      }
    } else if (query.kind === "amount") {
      const words = findAmountWords(text).filter((w) => w.value > 0);
      for (const w of words) {
        if (query.value !== undefined && cents(w.value) !== cents(query.value)) continue;
        add(page, w.start, w.end, { kind: "amount", value: String(w.value), ...(w.currency ? { currency: w.currency } : {}), format: w.style === "en" ? "en_words" : w.style === "capital" ? "zh_capital" : "zh_small" });
      }
      const taken = (s: number, e: number): boolean => out.some((o) => o.page === page && s < o.end && o.start < e);
      each(UNIT_AMOUNT, text, (m) => {
        const [main, rest] = [parseAmount(m[1]!), m[3] ? parseAmount(m[3]) : null];
        if (!main || /[\d.]/.test(text[m.index - 1] ?? "")) return;
        const value = Math.round((main.value * unitValue(m[2]!) + (rest ? rest.value * unitValue(m[4] ?? "") : 0)) * 100) / 100;
        const raw = m[0].trimEnd();
        const s = m.index + raw.length - raw.trimStart().length;
        // 3萬人 is no money.
        if (query.value === undefined && !/[元圓圆塊块円$¥￥]/.test(raw)) return;
        if ((query.value !== undefined && cents(value) !== cents(query.value)) || taken(s, m.index + raw.length)) return;
        add(page, s, m.index + raw.length, { kind: "amount", value: String(value), format: "digits_unit" });
      });
      for (const m of findMoney(text, { text: text.slice(0, 600), ...(opts.locale ? { locale: opts.locale } : {}), ...(opts.region ? { region: opts.region } : {}) })) {
        const { amount, start: s, end: e } = withoutBrackets(m);
        if (query.value === undefined ? !worth(m) : cents(amount) !== cents(query.value) || (amount < 100 && !m.explicit && m.decimals === 0)) continue;
        if (query.currency && m.explicit && m.currency && m.currency !== query.currency) continue;
        if (taken(s, e)) continue;
        add(page, s, e, { kind: "amount", value: String(amount), ...(m.currency ? { currency: m.currency } : {}), format: "digits" });
      }
    } else if (query.kind === "name") {
      const name = normal(query.value.trim()).s;
      if (!name) continue;
      const { s, at } = normal(text);
      const wordy = (c: string | undefined): boolean => c !== undefined && isWordChar(c.charCodeAt(0)) && !isHan(c.charCodeAt(0));
      let i = -1;
      while ((i = s.indexOf(name, i + 1)) >= 0) {
        const e = i + name.length;
        // "Ann" is not in "Annual".
        if ((wordy(name[0]) && wordy(s[i - 1])) || (wordy(name[name.length - 1]) && wordy(s[e]))) continue;
        const [start, end] = [at[i]!, at[e - 1]! + 1];
        add(page, start, end, { kind: "name", value: query.value.trim(), format: nameFormat(text.slice(start, end), query.value.trim()) });
        i = e - 1;
      }
    } else {
      if (!query.value) continue;
      const lower = text.toLowerCase();
      const loose = !query.matchCase && lower.length === text.length;
      const [hay, needle] = loose ? [lower, query.value.toLowerCase()] : [text, query.value];
      let i = -1;
      while ((i = hay.indexOf(needle, i + 1)) >= 0) {
        add(page, i, i + needle.length, { kind: "text", value: query.value });
        i += needle.length - 1;
      }
    }
  }
  const order = new Map(doc.pages.map((p, i) => [p.page, i]));
  return out.sort((a, b) => order.get(a.page)! - order.get(b.page)! || a.start - b.start);
}

/** Without a value to look for: what is money by itself, not every number. */
const worth = (m: MoneyMatch): boolean => m.explicit || m.decimals === 2 || /\d,\d{3}/.test(m.raw);

function nameFormat(text: string, name: string): string {
  if (text === name) return "same";
  if (/\s/.test(text) && isHan(text.charCodeAt(0))) return "spaced";
  if (text === text.toUpperCase() && text !== text.toLowerCase()) return "upper";
  if (scriptKey(text) === scriptKey(name)) return text === simplified(text) ? "simplified" : "traditional";
  return "other";
}

/** The date notation of a found place again, from its text and format. */
function dateIn(f: FoundText): WrittenDate | null {
  const tries: FindOptions[] = [{ locale: "zh-Hant" }, { locale: "en", region: "intl-us" }, { locale: "en", region: "intl-eu" }, { locale: "de" }, { locale: "fr" }, { locale: "es" }, { locale: "it" }, { locale: "pt" }];
  let any: WrittenDate | null = null;
  for (const o of tries) {
    const [d] = findWrittenDates(f.text, { ...o, roc: true });
    if (!d) continue;
    for (const x of [d, swapped(d)]) {
      if (x?.iso === f.value && x.format === f.format) return x;
      if (x?.iso === f.value) any ??= x;
    }
  }
  return any;
}

const widen = (s: string): string => s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));

function write(f: FoundText, to: string): string {
  if (f.kind === "date") {
    const d = dateIn(f);
    return d ? writeDateLike(to, d) : to;
  }
  if (f.kind === "amount") {
    const value = Number(to);
    if (f.format === "zh_capital" || f.format === "zh_small" || f.format === "en_words") {
      const [w] = findAmountWords(f.text);
      return w ? amountWordsLike(value, w) : to;
    }
    if (f.format === "digits_unit") {
      const m = new RegExp(UNIT_AMOUNT.source).exec(f.text);
      const unit = m ? unitValue(m[2]!) : 1;
      const short = value / unit;
      // 1.25萬 reads well, 1.23456萬 does not.
      if (m && value >= unit && Number.isInteger(Math.round(short * 1e6) / 1e2)) {
        const at = f.text.indexOf(m[1]!);
        const behind = f.text.slice(at).replace(/^[\d,.\s]+[萬万億亿](?:\s?\d[\d,]*\s?[萬万]?)?/, "");
        return `${f.text.slice(0, at)}${String(Math.round(short * 1e4) / 1e4)}${m[2]}${behind}`;
      }
      return f.text.replace(/\d[\d,]*(?:\.\d+)?\s?[萬万億亿](?:\s?\d[\d,]*\s?[萬万]?)?/, String(value));
    }
    const decimals = findMoney(f.text, { text: "" })[0]?.decimals ?? 0;
    // 900 → 1,500: grouped when the document would do it, which one number cannot tell; keep it plain.
    return writeAmountLike(value, { text: f.text, decimals });
  }
  if (f.text === f.value) return to;
  if (f.kind === "text") return f.text.toLowerCase() === f.value.toLowerCase() && f.value === f.value.toLowerCase() ? caseLike(to, f.text) : to;
  let out = to;
  if (f.format === "upper" && f.value !== f.value.toUpperCase()) out = out.toUpperCase();
  const plain = f.text.replace(/\s+/g, "");
  if (isHan(plain.charCodeAt(0)) && plain !== f.value.replace(/\s+/g, "")) out = plain === simplified(f.value.replace(/\s+/g, "")) ? simplified(out) : plain === traditional(f.value.replace(/\s+/g, "")) ? traditional(out) : out;
  if (f.format === "spaced") {
    // 王　小　明 → 陳　大　文; with only one gap it is the one after the surname.
    const gaps = f.text.match(/\s+/g) ?? [];
    const chars = [...out.replace(/\s+/g, "")];
    out = gaps.length >= plain.length - 1 ? chars.join(gaps[0]) : chars[0]! + (gaps[0] ?? "") + chars.slice(1).join("");
  }
  return /[Ａ-Ｚａ-ｚ０-９]/.test(f.text) && !/[A-Za-z0-9]/.test(f.text) ? widen(out) : out;
}

/** "2027-01-15", "2027/1/15", 「民國116年1月15日」 → "2027-01-15"; null when it is no date. */
export function readDate(s: string, opts: FindOptions = {}): string | null {
  const t = s.trim();
  const d = findWrittenDates(t, opts).find((x) => x.iso && x.end - x.start >= t.length - 6);
  return d?.iso ?? null;
}

/** "15,000", "NT$15,000", 「壹萬伍仟元」, 「1.5萬」 → 15000; null when it is no amount. */
export function readAmount(s: string): number | null {
  const t = s.trim();
  const plain = parseAmount(t);
  if (plain) return plain.value;
  const [f] = findAll(t, { kind: "amount" });
  if (f && f.end - f.start >= t.length - 4) return Number(f.value);
  const m = new RegExp(`^${UNIT_AMOUNT.source}$`).exec(t);
  if (m) return Math.round(((parseAmount(m[1]!)?.value ?? 0) * unitValue(m[2]!) + (m[3] ? (parseAmount(m[3])?.value ?? 0) * unitValue(m[4] ?? "") : 0)) * 100) / 100;
  const [n] = findMoney(t, { text: "" });
  return n && n.end - n.start >= t.length - 4 ? Math.abs(n.amount) : null;
}

/**
 * Edits that put `replacement` into every found place, each in the notation of that place.
 * Dates: any date; amounts: any number; else text. With `pages`, a weekday next to a changed date
 * is corrected too.
 */
export function planReplace(found: readonly FoundText[], replacement: string, pages?: string | readonly TextPage[]): TextEdit[] {
  const doc = pages === undefined ? null : toDoc(pages);
  const out: TextEdit[] = [];
  const add = (page: number, start: number, end: number, before: string, after: string, box: TextEdit["box"], confidence: number): void => {
    if (before !== after) out.push({ id: `e${out.length + 1}`, page, start, end, before, after, ...(box ? { box } : {}), source: "rules", confidence });
  };
  for (const f of found) {
    const to = f.kind === "date" ? readDate(replacement) : f.kind === "amount" ? readAmount(replacement) : replacement.trim();
    // Not a date or an amount: the user wants these exact words there.
    add(f.page, f.start, f.end, f.text, to === null ? replacement.trim() : write(f, String(to)), f.box, f.format?.startsWith("mdy_") || f.format?.startsWith("dmy_") ? 0.9 : 0.98);
    if (f.kind !== "date" || !doc || typeof to !== "string") continue;
    const text = doc.pages.find((p) => p.page === f.page)?.text ?? "";
    const w = weekdayNear(text, f.start, f.end);
    if (w && w.day === weekdayOf(f.value)) add(f.page, w.start, w.end, w.text, w.write(weekdayOf(to)), doc.box(f.page, w.start, w.end), 0.95);
  }
  return out;
}
