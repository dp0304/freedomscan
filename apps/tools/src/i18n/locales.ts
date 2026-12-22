import type { Locale } from "@freedomscan/schema";

/** The 10 site languages (§4.3, decision #21). Order = order in the language picker. */
export const SITE_LOCALES = ["en", "zh-Hant", "zh-Hans", "ja", "ko", "es", "pt", "fr", "de", "it"] as const satisfies readonly Locale[];

export interface LocaleInfo {
  /** Endonym for the language picker. */
  name: string;
  /** `<html lang>` and JSON-LD `inLanguage` (BCP 47). */
  htmlLang: string;
  /** `hreflang` value (Google accepts script subtags for Chinese). */
  hreflang: string;
  /** Open Graph `og:locale` (language_TERRITORY). */
  ogLocale: string;
  /** Uses the CJK line-height rule (§12.3). */
  cjk: boolean;
}

export const LOCALE_INFO: Record<Locale, LocaleInfo> = {
  en: { name: "English", htmlLang: "en", hreflang: "en", ogLocale: "en_US", cjk: false },
  "zh-Hant": { name: "繁體中文", htmlLang: "zh-Hant", hreflang: "zh-Hant", ogLocale: "zh_TW", cjk: true },
  "zh-Hans": { name: "简体中文", htmlLang: "zh-Hans", hreflang: "zh-Hans", ogLocale: "zh_CN", cjk: true },
  ja: { name: "日本語", htmlLang: "ja", hreflang: "ja", ogLocale: "ja_JP", cjk: true },
  ko: { name: "한국어", htmlLang: "ko", hreflang: "ko", ogLocale: "ko_KR", cjk: true },
  es: { name: "Español", htmlLang: "es", hreflang: "es", ogLocale: "es_ES", cjk: false },
  pt: { name: "Português", htmlLang: "pt", hreflang: "pt", ogLocale: "pt_BR", cjk: false },
  fr: { name: "Français", htmlLang: "fr", hreflang: "fr", ogLocale: "fr_FR", cjk: false },
  de: { name: "Deutsch", htmlLang: "de", hreflang: "de", ogLocale: "de_DE", cjk: false },
  it: { name: "Italiano", htmlLang: "it", hreflang: "it", ogLocale: "it_IT", cjk: false },
};

/**
 * Product name per language (§4.1, §12.9): "Freedomscan"; "自由掃描" when the UI is Chinese;
 * the mainland edition renders it in simplified characters, "自由扫描".
 */
export function brandName(locale: Locale): string {
  if (locale === "zh-Hant") return "自由掃描";
  if (locale === "zh-Hans") return "自由扫描";
  return "Freedomscan";
}

/**
 * Best site locale for a browser's language list (used by the root page's tiny redirect script
 * and by tests). zh-TW/zh-HK/zh-MO → zh-Hant; other zh → zh-Hans; pt-PT/pt-BR → pt; else en.
 */
export function pickLocale(requested: readonly string[], available: readonly Locale[] = SITE_LOCALES): Locale {
  const fallback: Locale = available.includes("en") ? "en" : (available[0] ?? "en");
  for (const raw of requested) {
    const tag = raw.trim();
    if (!tag) continue;
    const lower = tag.toLowerCase();
    let candidate: Locale | null = null;
    if (lower.startsWith("zh")) {
      const traditional = /hant|-tw|-hk|-mo/.test(lower);
      candidate = traditional ? "zh-Hant" : "zh-Hans";
    } else {
      const base = lower.split(/[-_]/)[0] ?? "";
      const match = available.find((l) => l.toLowerCase() === base);
      candidate = match ?? null;
    }
    if (candidate && available.includes(candidate)) return candidate;
  }
  return fallback;
}
