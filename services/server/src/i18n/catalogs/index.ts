import type { Locale } from "@freedomscan/schema";
import { de } from "./de.ts";
import { en, type MessageKey } from "./en.ts";
import { es } from "./es.ts";
import { fr } from "./fr.ts";
import { it } from "./it.ts";
import { ja } from "./ja.ts";
import { ko } from "./ko.ts";
import { pt } from "./pt.ts";
import { zhHans } from "./zh-Hans.ts";
import { zhHant } from "./zh-Hant.ts";

/** One for each language of the product: a new one, or a key without a translation, doesn't compile. */
export const CATALOGS: Record<Locale, Record<MessageKey, string>> = { en, "zh-Hant": zhHant, "zh-Hans": zhHans, ja, ko, es, pt, fr, de, it };
