import { describe, expect, it } from "vitest";
import { negotiateLocale, parseAcceptLanguage, pluralCategory } from "../src/index.ts";

describe("negotiateLocale", () => {
  it.each([
    ["zh-TW", "zh-Hant"],
    ["zh-HK", "zh-Hant"],
    ["zh-MO", "zh-Hant"],
    ["zh-Hant", "zh-Hant"],
    ["zh-Hant-HK", "zh-Hant"],
    ["zh-CN", "zh-Hans"],
    ["zh-SG", "zh-Hans"],
    ["zh", "zh-Hans"],
    ["zh-Hans", "zh-Hans"],
    ["zh_TW", "zh-Hant"],
    ["yue", "zh-Hant"],
    ["pt-BR", "pt"],
    ["pt-PT", "pt"],
    ["en-GB", "en"],
    ["es-419", "es"],
    ["fr-CA", "fr"],
    ["de-CH", "de"],
    ["it-IT", "it"],
    ["ja-JP", "ja"],
    ["ko-KR", "ko"],
    ["ru-RU", "en"],
  ] as const)("%s → %s", (tag, want) => {
    expect(negotiateLocale(tag)).toBe(want);
  });

  it("handles empty input and arrays in preference order", () => {
    expect(negotiateLocale(undefined)).toBe("en");
    expect(negotiateLocale("")).toBe("en");
    expect(negotiateLocale([])).toBe("en");
    expect(negotiateLocale(["ru", "de-AT", "en"])).toBe("de");
  });

  it("honours Accept-Language q-values", () => {
    expect(negotiateLocale("fr-CH, fr;q=0.9, en;q=0.8, de;q=0.7, *;q=0.5")).toBe("fr");
    expect(negotiateLocale("en;q=0.5, ja;q=0.9")).toBe("ja");
    expect(negotiateLocale("ja;q=0, ko")).toBe("ko");
    expect(parseAcceptLanguage("da, en-GB;q=0.8, en;q=0.7")).toEqual(["da", "en-GB", "en"]);
  });

  it("respects the available set (CN edition: zh-Hans + en)", () => {
    const cn = ["zh-Hans", "en"] as const;
    expect(negotiateLocale("zh-TW", cn)).toBe("zh-Hans");
    expect(negotiateLocale(["zh-TW", "en"], cn)).toBe("en");
    expect(negotiateLocale("ja", cn)).toBe("en");
    expect(negotiateLocale("ja", ["zh-Hant", "ko"])).toBe("zh-Hant");
  });
});

describe("pluralCategory (own CLDR rules; Hermes has no Intl.PluralRules)", () => {
  it.each([
    ["en", 1, "one"],
    ["en", 0, "other"],
    ["en", 1.5, "other"],
    ["de", 1, "one"],
    ["de", 2, "other"],
    ["fr", 0, "one"],
    ["fr", 1.5, "one"],
    ["fr", 2, "other"],
    ["fr", 1000000, "many"],
    ["pt", 0, "one"],
    ["pt", 1, "one"],
    ["pt", 2, "other"],
    ["es", 1, "one"],
    ["es", 0, "other"],
    ["es", 2000000, "many"],
    ["it", 1, "one"],
    ["it", 1000000, "many"],
    ["ja", 1, "other"],
    ["ko", 1, "other"],
    ["zh-Hans", 1, "other"],
    ["zh-Hant", 2, "other"],
    ["en", Number.NaN, "other"],
  ] as const)("%s %d → %s", (locale, n, want) => {
    expect(pluralCategory(locale, n)).toBe(want);
  });
});
