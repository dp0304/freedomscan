/** Dates and times the way each language writes them. */
import type { Lang } from "../types.ts";
import { lunarOf, lunarText } from "./lunar.ts";

export type When = Date | number | string;

export interface Moment {
  year: number;
  /** 1–12 */
  month: number;
  day: number;
  /** 0 = Sunday */
  weekday: number;
  hour: number;
  minute: number;
  second: number;
  /** Instant, for lunar dates. */
  at: Date;
}

const ISO_DAY = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const ISO_LOCAL = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/** Parts of a date as a clock on the wall shows them. Text without a zone means local time. */
export function moment(when: When, timeZone?: string): Moment | null {
  if (typeof when === "string") {
    const m = ISO_DAY.exec(when.trim()) ?? ISO_LOCAL.exec(when.trim());
    if (m) {
      const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? 0)) as [number, number, number, number, number, number];
      const at = new Date(Date.UTC(y, mo - 1, d, 12));
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || Number.isNaN(at.getTime())) return null;
      return { year: y, month: mo, day: d, weekday: at.getUTCDay(), hour: h, minute: mi, second: s, at };
    }
  }
  const at = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(at.getTime())) return null;
  if (!timeZone) {
    return { year: at.getFullYear(), month: at.getMonth() + 1, day: at.getDate(), weekday: at.getDay(), hour: at.getHours(), minute: at.getMinutes(), second: at.getSeconds(), at };
  }
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at);
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const [year, month, day] = [get("year"), get("month"), get("day")];
  return { year, month, day, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(), hour: get("hour"), minute: get("minute"), second: get("second"), at };
}

export const two = (n: number): string => String(n).padStart(2, "0");

const WEEK: Record<Lang, readonly string[]> = {
  "zh-Hant": ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"],
  "zh-Hans": ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
};
export const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

export type WeekStyle = "long" | "short" | "tight";
/** 星期二 / 週二 (周二) / 二; Tuesday / Tue / T */
export function weekday(m: Moment, lang: Lang, style: WeekStyle = "long"): string {
  const long = (WEEK[lang] as readonly string[])[m.weekday] as string;
  if (lang === "en") return style === "long" ? long : style === "short" ? long.slice(0, 3) : long.slice(0, 1);
  const d = long.slice(2);
  return style === "long" ? long : style === "short" ? `${lang === "zh-Hans" ? "周" : "週"}${d}` : d;
}

const DIGITS = "〇一二三四五六七八九";
/** 27 → 二十七 */
export function hanNumber(n: number): string {
  if (n < 10) return DIGITS[n] as string;
  if (n === 10) return "十";
  if (n < 20) return `十${DIGITS[n - 10]}`;
  if (n < 100) return `${DIGITS[Math.floor(n / 10)]}十${n % 10 ? DIGITS[n % 10] : ""}`;
  return String(n)
    .split("")
    .map((d) => DIGITS[Number(d)])
    .join("");
}
/** 2027 → 二〇二七 */
export const hanDigits = (n: number): string =>
  String(n)
    .split("")
    .map((d) => DIGITS[Number(d)] ?? d)
    .join("");

export type DateStyle =
  /** 2027 年 9 月 15 日 / 15 September 2027 */
  | "plain"
  /** 二〇二七年九月十五日 / 15 September 2027 */
  | "formal"
  /** 2027.09.15 */
  | "dots"
  /** 2027-09-15 */
  | "iso"
  /** 9 月 15 日 / 15 September */
  | "short";

/** Text that isn't a date is given back as it is. */
export function formatDate(value: When | undefined | null, style: DateStyle, lang: Lang, timeZone?: string): string {
  if (value === undefined || value === null || value === "") return "";
  const isDate = value instanceof Date || typeof value === "number" || ISO_DAY.test(value.trim()) || /^\d{4}-\d{2}-\d{2}T/.test(value.trim());
  const m = isDate ? moment(value, timeZone) : null;
  if (!m) return String(value).trim();
  if (style === "dots") return `${m.year}.${two(m.month)}.${two(m.day)}`;
  if (style === "iso") return `${m.year}-${two(m.month)}-${two(m.day)}`;
  const month = MONTHS_EN[m.month - 1] as string;
  if (style === "short") return lang === "en" ? `${m.day} ${month}` : `${m.month} 月 ${m.day} 日`;
  if (lang === "en") return `${m.day} ${month} ${m.year}`;
  if (style === "formal") return `${hanDigits(m.year)}年${hanNumber(m.month)}月${hanNumber(m.day)}日`;
  return `${m.year} 年 ${m.month} 月 ${m.day} 日`;
}

/** 丙午年 / 十一月十四; null outside 2020–2050. */
export function lunarDate(m: Moment, lang: Lang): { year: string; day: string; animal: string } | null {
  const d = lunarOf(m.year, m.month, m.day);
  return d ? lunarText(d, lang === "zh-Hans") : null;
}
