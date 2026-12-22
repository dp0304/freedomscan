import type { Edition } from "@freedomscan/schema";
import type { MessageKey } from "./messages/en.ts";
import type { Params } from "./format.ts";

/** Locales with a complete portal catalog. Others negotiate to English (no mixed-language pages). */
export const PORTAL_LOCALES = ["en", "zh-Hant", "zh-Hans"] as const;
export type PortalLocale = (typeof PORTAL_LOCALES)[number];

/** CN edition: Simplified Chinese, with English available (§4.1). */
export function localesFor(edition: Edition): readonly PortalLocale[] {
  return edition === "cn" ? ["zh-Hans", "en"] : PORTAL_LOCALES;
}

export function isPortalLocale(v: unknown): v is PortalLocale {
  return typeof v === "string" && (PORTAL_LOCALES as readonly string[]).includes(v);
}

export interface PortalI18n {
  readonly locale: PortalLocale;
  readonly available: readonly PortalLocale[];
  /** "library" = @freedomscan/i18n renders our catalog; "fallback" = built-in ICU-lite formatter. */
  readonly engine: "library" | "fallback";
  t(key: MessageKey, params?: Params): string;
  formatDate(date: string | Date, style?: "short" | "medium" | "long"): string;
  formatBytes(bytes: number): string;
}

export type { MessageKey, Params };
