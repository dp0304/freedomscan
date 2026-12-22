/**
 * Locale negotiation: Accept-Language headers, `navigator.languages`, device locale lists
 * → one of the 10 UI locales (§4.3).
 */
import { LOCALES, type Locale } from "@freedomscan/schema";

const SIMPLE: Partial<Record<string, Locale>> = {
  en: "en",
  ja: "ja",
  ko: "ko",
  es: "es",
  pt: "pt",
  fr: "fr",
  de: "de",
  it: "it",
};

const HANT_REGIONS = new Set(["tw", "hk", "mo"]);
const HANS_REGIONS = new Set(["cn", "sg", "my"]);
/** Chinese languages whose speakers mostly read Traditional characters (Cantonese, Hokkien, Hakka). */
const HANT_LANGS = new Set(["yue", "nan", "hak"]);
/** Other Chinese language subtags → Simplified unless a script/region says otherwise. */
const HANS_LANGS = new Set(["zh", "cmn", "wuu", "gan", "hsn"]);

/**
 * Parses an Accept-Language value into tags ordered by preference (q-value, then position).
 * `q=0` entries and `*` are dropped.
 */
export function parseAcceptLanguage(header: string): string[] {
  return header
    .split(",")
    .map((part, index) => {
      const [rawTag = "", ...params] = part.split(";");
      let q = 1;
      for (const p of params) {
        const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(p);
        if (m) q = Number(m[1]);
      }
      return { tag: rawTag.trim(), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((x) => x.tag && x.tag !== "*" && x.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map((x) => x.tag);
}

/**
 * Maps one BCP-47 tag to a UI locale, ignoring availability:
 * zh-TW / zh-HK / zh-MO / zh-Hant(-*) / yue → zh-Hant; zh / zh-CN / zh-SG / zh-Hans(-*) → zh-Hans;
 * pt-BR / pt-PT → pt; en-GB → en; unsupported languages → undefined.
 */
export function matchLocale(tag: string): Locale | undefined {
  const parts = tag.trim().replace(/_/g, "-").toLowerCase().split("-").filter(Boolean);
  const lang = parts[0];
  if (!lang) return undefined;
  const rest = parts.slice(1);
  if (HANT_LANGS.has(lang) || HANS_LANGS.has(lang)) {
    // Explicit script wins; legacy Windows tags zh-CHT / zh-CHS too.
    if (rest.includes("hant") || rest.includes("cht")) return "zh-Hant";
    if (rest.includes("hans") || rest.includes("chs")) return "zh-Hans";
    const region = rest.find((p) => p.length === 2);
    if (region && HANT_REGIONS.has(region)) return "zh-Hant";
    if (region && HANS_REGIONS.has(region)) return "zh-Hans";
    return HANT_LANGS.has(lang) ? "zh-Hant" : "zh-Hans";
  }
  return SIMPLE[lang];
}

function toTagList(requested: readonly string[] | string | undefined): string[] {
  if (requested === undefined) return [];
  if (typeof requested === "string") return parseAcceptLanguage(requested);
  return requested.flatMap((r) => (r.includes(",") || r.includes(";") ? parseAcceptLanguage(r) : [r]));
}

/**
 * Best supported locale for the user's preference list.
 *
 * 1. The first requested tag whose locale is available wins (q-values respected).
 * 2. If only the other Chinese script is available (e.g. zh-TW user on the CN edition, which ships
 *    zh-Hans + en), that script is used — but only after all explicit preferences were tried.
 * 3. Otherwise "en" when available, else the first available locale.
 */
export function negotiateLocale(requested: readonly string[] | string | undefined, available: readonly Locale[] = LOCALES): Locale {
  const pool = available.length ? available : LOCALES;
  let sibling: Locale | undefined;
  for (const tag of toTagList(requested)) {
    const match = matchLocale(tag);
    if (!match) continue;
    if (pool.includes(match)) return match;
    const other: Locale | undefined = match === "zh-Hant" ? "zh-Hans" : match === "zh-Hans" ? "zh-Hant" : undefined;
    if (!sibling && other && pool.includes(other)) sibling = other;
  }
  if (sibling) return sibling;
  return pool.includes("en") ? "en" : (pool[0] as Locale);
}

/** Endonyms for the language picker. */
export const LOCALE_NAMES: Record<Locale, string> = {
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
