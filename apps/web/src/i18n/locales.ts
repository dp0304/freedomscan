import { LOCALES, type Locale } from "@freedomscan/schema";
import { localeName as libLocaleName, negotiateLocale as libNegotiate } from "@freedomscan/i18n/core";
import { tryLibSync } from "../lib/errors.ts";

/** Endonyms for the picker (fallback while @freedomscan/i18n is not implemented). */
const ENDONYMS: Record<Locale, string> = {
  en: "English",
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
  pt: "Português",
  fr: "Français",
  de: "Deutsch",
  it: "Italiano",
};

/** Locales with complete app catalogs in this first pass; the rest fall back to English. */
export const COMPLETE_LOCALES: readonly Locale[] = ["en", "zh-Hant", "zh-Hans"];

export function localeEndonym(locale: Locale): string {
  return tryLibSync(
    () => libLocaleName(locale),
    () => ENDONYMS[locale],
  );
}

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && (LOCALES as readonly string[]).includes(v);
}

/** zh-TW/HK/MO → zh-Hant; zh/zh-CN/SG → zh-Hans; base language when supported; else en. */
export function negotiateLocaleFallback(requested: readonly string[]): Locale {
  for (const raw of requested) {
    const tag = raw.toLowerCase();
    if (tag.startsWith("zh")) {
      if (/hant|tw|hk|mo/.test(tag)) return "zh-Hant";
      return "zh-Hans";
    }
    const base = tag.split("-")[0];
    const hit = LOCALES.find((l) => l.toLowerCase() === base);
    if (hit) return hit;
  }
  return "en";
}

export function negotiateLocale(requested: readonly string[]): Locale {
  return tryLibSync(
    () => libNegotiate(requested),
    () => negotiateLocaleFallback(requested),
  );
}
