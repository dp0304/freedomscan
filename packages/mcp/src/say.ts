import type { Locale } from "@freedomscan/schema";
import { type Said, WORDS } from "./words/index.ts";

export type { Said };

/**
 * What the person who decides gets to read: the sentence of a request and the names of its rows, in their
 * language (`words/`). The AI is always answered in English.
 */
export function say(locale: Locale | undefined, key: Said, values: Record<string, string | number> = {}): string {
  return (WORDS[locale ?? "en"] ?? WORDS.en)[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
}

/** Places on the pages without words to name them by: "2 areas on page 1, an area on page 4". */
export function areasOf(locale: Locale | undefined, regions: readonly { page: number }[]): string[] {
  const pages = [...new Set(regions.map((r) => r.page))].sort((a, b) => a - b);
  return pages.map((page) => {
    const n = regions.filter((r) => r.page === page).length;
    return say(locale, n === 1 ? "area" : "areas", { page, n });
  });
}

/** Names one after the other: "a, b" or 「a、b」. */
export const listed = (locale: Locale | undefined, names: readonly (string | number)[]): string => names.join(/^(zh|ja)/.test(locale ?? "") ? "、" : ", ");
