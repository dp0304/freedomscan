import type { Locale } from "@freedomscan/schema";
import { de } from "./de.ts";
import { en, type Words } from "./en.ts";
import { es } from "./es.ts";
import { fr } from "./fr.ts";
import { it } from "./it.ts";
import { ja } from "./ja.ts";
import { ko } from "./ko.ts";
import { pt } from "./pt.ts";
import { zhHans } from "./zh-Hans.ts";
import { zhHant } from "./zh-Hant.ts";

export type { Said } from "./en.ts";
export const WORDS: Record<Locale, Words> = { en, "zh-Hant": zhHant, "zh-Hans": zhHans, ja, ko, de, fr, es, it, pt };
