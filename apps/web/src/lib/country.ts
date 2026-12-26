/** Where somebody is at home: the paper they print on, whose photo sizes come first. All the web knows of it is the language of the browser. */
import { getCountryDefaults } from "@freedomscan/regions";

/** ISO 3166-1 alpha-2: "zh-TW" and "zh-Hant" are TW, a plain "en" is US. */
export function homeCountry(): string | undefined {
  try {
    return new Intl.Locale(navigator.language).maximize().region;
  } catch {
    return undefined;
  }
}

/** Not a matter of the server: somebody in Taipei uses the same one as somebody in Boston. */
export const homePaper = (): "a4" | "letter" => (getCountryDefaults(homeCountry() ?? "").paper === "Letter" ? "letter" : "a4");
