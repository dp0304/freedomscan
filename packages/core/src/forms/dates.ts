/** A date the way a form wants it: in its order, its separators, its era, or in parts. */
import type { Locale } from "@freedomscan/schema";
import { parseIso, type Ymd } from "../util/dates.ts";
import { foldAccents, toHalfWidth } from "../util/text.ts";
import type { DateUnit, FormBlank } from "./types.ts";

const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The first letters of the months in the languages that write them out. */
const MONTH_WORDS = ["jan ene gen", "feb fev", "mar mrz mars", "apr avr abr", "may mai mag maio", "jun juin giu", "jul juil lug", "aug aout ago", "sep set", "oct okt ott out", "nov", "dec dez dic"].map((s) => s.split(" "));

interface Pattern {
  units: DateUnit[];
  /** What stands between the parts, and behind the last one (「日」). */
  gaps: string[];
  short: boolean;
}

/** "MM/DD/YYYY", "TT.MM.JJJJ", "JJ/MM/AAAA", 「YYYY年MM月DD日」, "month / day / year". */
function patternIn(text: string): Pattern | null {
  const t = foldAccents(toHalfWidth(text));
  const token = /(yyyy|jjjj|aaaa|yy|jj|aa|mm|m|dd|tt|gg|d)([\s./年-]*)(yyyy|jjjj|aaaa|yy|jj|aa|mm|m|dd|tt|gg|d)([\s./月-]*)(yyyy|jjjj|aaaa|yy|jj|aa|mm|m|dd|tt|gg|d)(\s*日)?/.exec(t.replace(/([ymdjtag])\s(?=\1)/g, "$1"));
  if (token) {
    const words = [token[1]!, token[3]!, token[5]!];
    // "JJ" is the day in French (with AAAA) and the short year in German.
    const french = words.some((w) => w.startsWith("a"));
    const unit = (w: string): DateUnit => (w.startsWith("m") ? "month" : /^(?:y|a|jjjj)/.test(w) || (w === "jj" && !french) ? "year" : "day");
    const units = words.map(unit);
    if (new Set(units).size === 3) return { units, gaps: [token[2]!.trim() || (token[2] ? " " : ""), token[4]!.trim() || (token[4] ? " " : ""), token[6]?.trim() ?? ""], short: /^(?:yy|aa|jj)$/.test(words[units.indexOf("year")]!) };
  }
  const words = /\b(year|month|day|jahr|monat|tag|annee|mois|jour|ano|mes|dia|anno|mese|giorno)\b[\s,/.-]+\b(year|month|day|jahr|monat|tag|annee|mois|jour|ano|mes|dia|anno|mese|giorno)\b[\s,/.-]+\b(year|month|day|jahr|monat|tag|annee|mois|jour|ano|mes|dia|anno|mese|giorno)\b/.exec(t);
  if (words) {
    const unit = (w: string): DateUnit => (/^(?:month|mo|me)/.test(w) ? "month" : /^(?:year|jahr|ann|ano)/.test(w) ? "year" : "day");
    const units = [unit(words[1]!), unit(words[2]!), unit(words[3]!)];
    if (new Set(units).size === 3) return { units, gaps: ["/", "/", ""], short: false };
  }
  return null;
}

export interface DateLook {
  pattern: Pattern | null;
  /** Taiwanese years, 1912 = 1. */
  roc: boolean;
  /** Taiwanese years of which only the rest of the form tells: they are written with their name. */
  named?: boolean;
  /** An era has to be chosen or circled (昭和・平成・令和). */
  era: boolean;
}

export function dateLook(f: Pick<FormBlank, "label" | "hint" | "units" | "maxLength">): DateLook {
  const text = `${f.label ?? ""} ${f.hint ?? ""}`;
  return {
    pattern: patternIn(f.hint ?? "") ?? patternIn(f.label ?? ""),
    // 「民國」 beside 「西元」 leaves the choice: the western year is right as well.
    roc: (/民國|民国/.test(text) && !/西元/.test(text)) || f.maxLength === 7,
    era: Boolean(f.units?.includes("era")) || /昭和|平成|令和|昭・平|昭\s*平/.test(text),
  };
}

const ERAS = [["令和", 2019, 5, 1], ["平成", 1989, 1, 8], ["昭和", 1926, 12, 25], ["大正", 1912, 7, 30]] as const;
function eraYear(d: Ymd): { era: string; year: number } | null {
  const e = ERAS.find(([, y, m, day]) => d.y > y || (d.y === y && (d.m > m || (d.m === m && d.d >= day))));
  return e ? { era: e[0], year: d.y - e[1] + 1 } : null;
}

const rocYear = (y: number): number => y - 1911;

/** The order of the day in a country; undefined where both are read ("05/01/1990" on an English form in Taiwan). */
function orderOf(locale: Locale, region: string | undefined): "MDY" | "DMY" | "YMD" | undefined {
  if (locale !== "en") return /^(?:zh|ja|ko)/.test(locale) ? "YMD" : "DMY";
  return region === "US" ? "MDY" : region === "CA" ? "YMD" : region && ["GB", "AU", "IE", "NZ", "IN", "SG", "ZA", "HK"].includes(region) ? "DMY" : undefined;
}

/** One text for a whole date. */
export function dateText(iso: string, look: DateLook, f: Pick<FormBlank, "maxLength" | "cells">, locale: Locale, region?: string): string | null {
  const d = parseIso(iso);
  if (!d) return null;
  const year = look.roc ? rocYear(d.y) : d.y;
  if (year < 1) return null;
  const max = f.maxLength;
  const order = orderOf(locale, region);
  if (f.cells || (max !== undefined && max < 10)) {
    const units = look.pattern?.units ?? (order === "MDY" ? ["month", "day", "year"] : order === "DMY" ? ["day", "month", "year"] : order === "YMD" ? ["year", "month", "day"] : null);
    if (!units) return null;
    const wide = look.roc ? (max === 6 ? 2 : 3) : max === 6 || look.pattern?.short ? 2 : 4;
    const one = (u: DateUnit) => (u === "month" ? pad(d.m) : u === "day" ? pad(d.d) : pad(year % (wide === 2 ? 100 : 10_000), wide));
    const text = units.map(one).join("");
    // Eight cells are the digits, ten the digits with their separators.
    if (max === undefined || max === text.length) return text;
    if (max === text.length + 2) return units.map(one).join(look.pattern?.gaps[0] || (locale === "de" ? "." : "/"));
    return max > text.length ? text : null;
  }
  const p = look.pattern;
  if (p) return p.units.map((u, i) => `${u === "month" ? pad(d.m) : u === "day" ? pad(d.d) : p.short ? pad(year % 100) : year}${p.gaps[i] || (i < 2 && !p.gaps.some(Boolean) ? "" : p.gaps[i]!)}`).join("");
  if (look.roc) return `${look.named ? "民國" : ""}${year}年${d.m}月${d.d}日`;
  switch (locale) {
    case "zh-Hant":
    case "zh-Hans":
    case "ja":
      return `${d.y}年${d.m}月${d.d}日`;
    case "ko":
      return `${d.y}.${pad(d.m)}.${pad(d.d)}`;
    case "de":
      return `${pad(d.d)}.${pad(d.m)}.${d.y}`;
    case "en":
      return order === "MDY" ? `${pad(d.m)}/${pad(d.d)}/${d.y}` : order === "DMY" ? `${pad(d.d)}/${pad(d.m)}/${d.y}` : order === "YMD" ? iso.slice(0, 10) : `${d.d} ${MONTHS[d.m - 1]} ${d.y}`;
    default:
      return `${pad(d.d)}/${pad(d.m)}/${d.y}`;
  }
}

/** Year, month and day for places of their own. `f` is the place, for its length or its list of months. */
export function datePart(iso: string, unit: DateUnit, look: DateLook, f?: Pick<FormBlank, "maxLength" | "options">): string | null {
  const d = parseIso(iso);
  if (!d) return null;
  if (unit === "era") return eraYear(d)?.era ?? null;
  const year = look.era ? (eraYear(d)?.year ?? d.y) : look.roc || f?.maxLength === 3 ? rocYear(d.y) : d.y;
  if (year < 1) return null;
  const n = unit === "year" ? year : unit === "month" ? d.m : d.d;
  if (f?.options?.length) {
    const own = f.options.find((o) => Number(toHalfWidth(o).replace(/[年月日년월일\s.]/g, "") || NaN) === n);
    if (own !== undefined) return own;
    if (unit !== "month") return null;
    return f.options.find((o) => MONTH_WORDS[n - 1]!.some((w) => foldAccents(o).startsWith(w))) ?? null;
  }
  if (unit === "year") return f?.maxLength === 2 ? pad(n % 100) : String(n);
  return f?.maxLength === 2 ? pad(n) : String(n);
}

/** Years someone has lived, counted on `today`. */
export function ageOn(birth: string, today: string): number | null {
  const [b, t] = [parseIso(birth), parseIso(today)];
  if (!b || !t) return null;
  const n = t.y - b.y - (t.m < b.m || (t.m === b.m && t.d < b.d) ? 1 : 0);
  return n >= 0 && n < 130 ? n : null;
}
