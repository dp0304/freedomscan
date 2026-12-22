import { LOCALES } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
// The catalog-free entry: nothing is registered until loadCatalog() resolves.
import {
  brandName,
  createTranslator,
  docTypeLabel,
  formatRelativeDays,
  getCatalog,
  isCatalogLoaded,
  loadCatalog,
  negotiateLocale,
} from "../src/core.ts";

describe("@freedomscan/i18n/core", () => {
  it("works without catalogs: negotiation, formatting, brand, literal fallbacks", () => {
    expect(isCatalogLoaded("en")).toBe(false);
    expect(negotiateLocale("zh-TW")).toBe("zh-Hant");
    expect(formatRelativeDays("2027-09-02", "zh-Hant", new Date(2026, 11, 21))).toBe("還有 255 天");
    expect(brandName("zh-Hans")).toBe("自由扫描");
    expect(createTranslator("ja").t("common.save")).toBe("common.save");
    expect(createTranslator("ja", { ja: { hello: "こんにちは" } }).t("hello")).toBe("こんにちは");
    expect(docTypeLabel("pay_stub", "ja")).toBe("Pay stub");
    expect(getCatalog("ja")).toEqual({});
  });

  it("loads one locale on demand and existing translators pick it up", async () => {
    const t = createTranslator("ja");
    const ja = await loadCatalog("ja");
    expect(ja["common.save"]).toBe("保存");
    expect(isCatalogLoaded("ja")).toBe(true);
    expect(isCatalogLoaded("zh-Hant")).toBe(false);
    expect(t.t("common.save")).toBe("保存");
    expect(docTypeLabel("pay_stub", "ja")).toBe("給与明細");
    expect(await loadCatalog("ja")).toBe(ja);
    await loadCatalog("en");
    expect(createTranslator("zh-Hant").t("common.save")).toBe("Save");
  });

  it.each(LOCALES)("loadCatalog(%s) resolves that locale's own catalog", async (locale) => {
    const messages = await loadCatalog(locale);
    expect(messages["app.name"]).toBe(brandName(locale));
    if (locale !== "en") expect(messages["common.save"]).not.toBe("Save");
    expect(createTranslator(locale).t("common.save")).toBe(messages["common.save"]);
  });
});
