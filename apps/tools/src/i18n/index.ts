import type { Locale } from "@freedomscan/schema";
import de from "./de.ts";
import en from "./en.ts";
import es from "./es.ts";
import fr from "./fr.ts";
import it from "./it.ts";
import ja from "./ja.ts";
import ko from "./ko.ts";
import pt from "./pt.ts";
import type { DeepPartial, SiteCopy } from "./types.ts";
import zhHans from "./zh-Hans.ts";
import zhHant from "./zh-Hant.ts";

export type { SiteCopy } from "./types.ts";

/** Raw per-locale copy as authored (complete for en/zh-Hant/zh-Hans, partial elsewhere). */
export const RAW_COPY: Record<Locale, DeepPartial<SiteCopy>> = {
  en,
  "zh-Hant": zhHant,
  "zh-Hans": zhHans,
  ja,
  ko,
  es,
  pt,
  fr,
  de,
  it,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep merge; arrays and strings in `over` replace those in `base`. */
export function deepMerge<T>(base: T, over: DeepPartial<T> | undefined): T {
  if (over === undefined) return base;
  if (!isPlainObject(base) || !isPlainObject(over)) return over as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v as never) : v;
  }
  return out as T;
}

const cache = new Map<Locale, SiteCopy>();

/** Copy for a locale; any key a partial locale lacks falls back to English. */
export function getCopy(locale: Locale): SiteCopy {
  let copy = cache.get(locale);
  if (!copy) {
    copy = locale === "en" ? en : deepMerge<SiteCopy>(en, RAW_COPY[locale]);
    cache.set(locale, copy);
  }
  return copy;
}

/** Dotted paths present in `base` but missing (or empty) in `partial`. */
export function missingKeys(partial: unknown, base: unknown = en, prefix = ""): string[] {
  const out: string[] = [];
  if (Array.isArray(base)) {
    if (!Array.isArray(partial) || partial.length === 0) out.push(prefix);
    return out;
  }
  if (isPlainObject(base)) {
    for (const [k, v] of Object.entries(base)) {
      const path = prefix ? `${prefix}.${k}` : k;
      const p = isPlainObject(partial) ? partial[k] : undefined;
      out.push(...missingKeys(p, v, path));
    }
    return out;
  }
  if (typeof partial !== "string" || partial.trim() === "") out.push(prefix);
  return out;
}

export { fmt, formatAndList, formatDate, formatNumber, formatOrList, formatSize, plural } from "./format.ts";
