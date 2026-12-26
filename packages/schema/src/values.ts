/**
 * Plain, zod-free values. Importing only these (or anything from constants.ts) keeps zod out of a
 * bundle: the package is marked `"sideEffects": false`, so bundlers drop the zod schema modules
 * when none of their exports are used. The zod enums in common.ts are built from these arrays.
 */
export const EDITIONS = ["intl", "cn"] as const;
export const REGION_CODES = ["intl-us", "intl-eu", "cn"] as const;
/** What somebody uses the app for (§3.1). */
export const USE_CASES = ["study", "work", "household", "applications"] as const;
export const LOCALES = ["en", "zh-Hans", "zh-Hant", "ja", "ko", "es", "pt", "fr", "de", "it"] as const;

export function editionOf(region: (typeof REGION_CODES)[number]): (typeof EDITIONS)[number] {
  return region === "cn" ? "cn" : "intl";
}
