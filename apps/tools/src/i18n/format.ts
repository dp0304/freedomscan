import type { Locale } from "@freedomscan/schema";
import { LOCALE_INFO } from "./locales.ts";
import type { Plural } from "./types.ts";

/**
 * Formatting helpers with no copy attached — safe to import from browser islands
 * (./index.ts pulls in every locale's copy and must stay build-time only).
 */

/** "{name} is ready." + { name: "a.pdf" } → "a.pdf is ready." Unknown placeholders stay as-is. */
export function fmt(template: string, params: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in params ? String(params[key]) : m));
}

export function formatNumber(n: number, locale: Locale, opts?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(LOCALE_INFO[locale].htmlLang, opts).format(n);
}

export function plural(locale: Locale, count: number, forms: Plural): string {
  const rule = new Intl.PluralRules(LOCALE_INFO[locale].htmlLang).select(count);
  return fmt(rule === "one" ? forms.one : forms.other, { count: formatNumber(count, locale) });
}

/**
 * File sizes in decimal units (1 KB = 1,000 bytes), the conservative reading of an upload limit:
 * a file shown as "195 KB" is under "200 KB" whichever way the website counts.
 */
export function formatSize(bytes: number, locale: Locale): string {
  const lang = LOCALE_INFO[locale].htmlLang;
  if (bytes < 1000) return `${new Intl.NumberFormat(lang).format(bytes)} B`;
  if (bytes < 1_000_000) {
    return `${new Intl.NumberFormat(lang, { maximumFractionDigits: bytes < 10_000 ? 1 : 0 }).format(bytes / 1000)} KB`;
  }
  return `${new Intl.NumberFormat(lang, { maximumFractionDigits: bytes < 10_000_000 ? 1 : 0 }).format(bytes / 1_000_000)} MB`;
}

/** "2026-03-14" → "March 14, 2026" / "2026年3月14日". Invalid input is returned unchanged. */
export function formatDate(isoDate: string, locale: Locale): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return new Intl.DateTimeFormat(LOCALE_INFO[locale].htmlLang, { dateStyle: "long", timeZone: "UTC" }).format(d);
}

/** "PDF, JPG or PNG" in the page language. */
export function formatOrList(items: readonly string[], locale: Locale): string {
  return new Intl.ListFormat(LOCALE_INFO[locale].htmlLang, { type: "disjunction" }).format(items);
}

export function formatAndList(items: readonly string[], locale: Locale): string {
  return new Intl.ListFormat(LOCALE_INFO[locale].htmlLang, { type: "conjunction" }).format(items);
}
