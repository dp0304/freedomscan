import { LOCALES, type Locale } from "@freedomscan/schema";

export { localeName as localeEndonym, negotiateLocale } from "@freedomscan/i18n/core";

/** Locales with complete app catalogs in this first pass; the rest fall back to English. */
export const COMPLETE_LOCALES: readonly Locale[] = ["en", "zh-Hant", "zh-Hans"];

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && (LOCALES as readonly string[]).includes(v);
}
