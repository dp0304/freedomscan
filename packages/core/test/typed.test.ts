import { describe, expect, it } from "vitest";
import { typedNumber } from "../src/index.ts";

describe("typedNumber", () => {
  it("reads a decimal comma as one: 12,50 is not 1250", () => {
    for (const locale of ["de", "fr", "es", "it", "pt", "en", "zh-Hant"] as const) {
      expect(typedNumber("12,50", locale), locale).toBe(12.5);
      expect(typedNumber("12.5", locale), locale).toBe(12.5);
      expect(typedNumber("1.234,56", locale), locale).toBe(1234.56);
      expect(typedNumber("1,234.56", locale), locale).toBe(1234.56);
      expect(typedNumber("1 234 567", locale), locale).toBe(1234567);
    }
  });

  it("tells thousands from three decimals by the language", () => {
    expect(typedNumber("1,234", "zh-Hant")).toBe(1234);
    expect(typedNumber("1.234", "zh-Hant")).toBe(1.234);
    expect(typedNumber("1.234", "de")).toBe(1234);
    expect(typedNumber("1,234", "de")).toBe(1.234);
    expect(typedNumber("1,234", "es")).toBe(1234);
    expect(typedNumber("1.234", "es")).toBe(1234);
    expect(typedNumber("0,125", "es")).toBe(0.125);
    expect(typedNumber("12,345,678", "de")).toBe(12345678);
  });

  it("takes signs, currencies and wide digits along", () => {
    expect(typedNumber("NT$1,200", "zh-Hant")).toBe(1200);
    expect(typedNumber("-NT$1,200", "zh-Hant")).toBe(-1200);
    expect(typedNumber("NT$ -1,200", "zh-Hant")).toBe(-1200);
    expect(typedNumber("USD 35.10", "en")).toBe(35.1);
    expect(typedNumber("35,10 €", "de")).toBe(35.1);
    expect(typedNumber("１，２００元", "zh-Hans")).toBe(1200);
    expect(typedNumber("−3", "en")).toBe(-3);
    expect(typedNumber("(80.00)", "en")).toBe(-80);
    expect(typedNumber(".5", "en")).toBe(0.5);
    expect(typedNumber("0", "en")).toBe(0);
  });

  it("asks rather than guesses", () => {
    for (const s of ["", " ", "abc", "12a", "about 500", "1,23,4", "1.2.3", "12-13", "-", "$"]) expect(typedNumber(s, "en"), s).toBeNull();
  });
});
