/** The languages the browser translates by itself, and what they are called. */
import type { Locale } from "@freedomscan/schema";
import { route } from "./packs.ts";

/** Between any two of them (@freedomscan/translate/models), as far as the site has the packs. */
export const TONGUES = ["zh-Hant", "zh-Hans", "en", "ja", "ko", "fr", "de", "es", "pt", "it"] as const;
export type Tongue = (typeof TONGUES)[number];

export const isTongue = (code: unknown): code is Tongue => (TONGUES as readonly unknown[]).includes(code);
/** Those one can choose on this site. */
export const OFFERED: readonly Tongue[] = TONGUES.filter((a) => TONGUES.some((b) => a !== b && route(a, b) !== null));

const names = new Map<string, Intl.DisplayNames>();
/** "英文", in the language of the app. */
export function tongueName(code: string, locale: Locale): string {
  let own = names.get(locale);
  if (!own) names.set(locale, (own = new Intl.DisplayNames([locale], { type: "language" })));
  return own.of(code) ?? code;
}

/** Another language than the one on the page: the one from last time, the app's own, or English for people who read that already. */
export function targetFor(from: string | null, last: string | null, locale: Locale): Tongue {
  if (isTongue(last) && last !== from && OFFERED.includes(last)) return last;
  const own = isTongue(locale) ? locale : "en";
  if (from !== own && !(from?.startsWith("zh") && own.startsWith("zh"))) return own;
  return own === "en" ? "zh-Hant" : "en";
}
