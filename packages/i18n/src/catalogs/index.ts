import type { Locale } from "@freedomscan/schema";
import { en, type MessageKey } from "./en.ts";
import { zhHans } from "./zh-Hans.ts";
import { zhHant } from "./zh-Hant.ts";
import { ja } from "./ja.ts";
import { ko } from "./ko.ts";
import { es } from "./es.ts";
import { pt } from "./pt.ts";
import { fr } from "./fr.ts";
import { de } from "./de.ts";
import { it } from "./it.ts";

export { en, type MessageKey };

/** A complete shared catalog: every English key, one string each. */
export type Catalog = Readonly<Record<MessageKey, string>>;

/**
 * Shared catalogs by locale. Every catalog has exactly the English key set (enforced by the
 * `Record<MessageKey, string>` type and by test/catalogs.test.ts).
 */
export const CATALOGS: Readonly<Record<Locale, Catalog>> = Object.freeze({
  en,
  "zh-Hans": zhHans,
  "zh-Hant": zhHant,
  ja,
  ko,
  es,
  pt,
  fr,
  de,
  it,
});
