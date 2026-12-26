import { describe, expect, it } from "vitest";
import { createI18nValue } from "../src/i18n/index.tsx";
import enMessages from "../src/i18n/locales/en/index.ts";
import { loadAppMessages } from "../src/i18n/messages.ts";

const args = (s: string) => new Set([...s.replace(/(=\d+|zero|one|two|few|many|other)\s*\{/g, "<").matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]));

describe("app catalogs", () => {
  for (const locale of ["zh-Hant", "zh-Hans"] as const) {
    it(`${locale} has every English key with the same placeholders`, async () => {
      const messages = await loadAppMessages(locale);
      for (const [key, en] of Object.entries(enMessages)) {
        const value = messages[key];
        expect(value, key).toBeTruthy();
        for (const a of args(en)) expect(value, `${key} keeps {${a}}`).toContain(`{${a}`);
      }
    });
  }

  it("shows English where a language has no strings of its own yet, in the English plural", async () => {
    const { t, labels } = createI18nValue("ja", await loadAppMessages("ja"));
    expect([t("docs.pages", { count: 1 }), t("docs.pages", { count: 2 })]).toEqual(["1 page", "2 pages"]);
    expect(labels.docType("receipt")).not.toBe("Receipt");
  });

  it("doesn't round what stands on a paper", async () => {
    const { fmt } = createI18nValue("zh-Hant", await loadAppMessages("zh-Hant"));
    expect([fmt.money(60.5, "TWD"), fmt.money(1268, "TWD"), fmt.money(1200, "JPY"), fmt.money(83.2, "USD")]).toEqual(["NT$60.5", "NT$1,268", "JP¥1,200", "US$83.20"]);
  });

  it("separates a list the way the language does", async () => {
    const two = { key: "names", value: ["A", "B"], confidence: 1 } as never;
    expect(createI18nValue("zh-Hant", await loadAppMessages("zh-Hant")).fmt.fieldValue(two)).toBe("A、B");
    expect(createI18nValue("en", enMessages).fmt.fieldValue(two)).toBe("A, B");
  });

  it("writes money and days as such on a kind of paper that doesn't have them by itself", async () => {
    const { fmt } = createI18nValue("zh-Hant", await loadAppMessages("zh-Hant"));
    const on = (field: object) => fmt.fieldValue({ confidence: 1, ...field } as never, "bill");
    expect([on({ key: "total", value: 1286, currency: "TWD" }), on({ key: "date", value: "2026-12-13" }), on({ key: "guests", value: 12 }), on({ key: "meter", value: "A-77" })]).toEqual(["NT$1,286", "2026年12月13日", "12", "A-77"]);
  });
});
