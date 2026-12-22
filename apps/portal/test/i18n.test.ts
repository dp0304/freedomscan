import { describe, expect, it } from "vitest";
import { formatMessage } from "../src/i18n/format.ts";
import { CATALOGS, chooseLocale, createPortalI18n, fallbackNegotiate, loadSharedI18n, type SharedI18n } from "../src/i18n/load.ts";
import { en } from "../src/i18n/messages/en.ts";
import { PORTAL_LOCALES } from "../src/i18n/types.ts";

/** Argument names used by a message (`{name}`, `{count, plural, …}`), ignoring plural branch keywords. */
function args(template: string): string[] {
  const re = /\{\s*([A-Za-z_]\w*)\s*(?:\}|,\s*(?:plural|select|selectordinal)\s*,)/g;
  return [...new Set([...template.matchAll(re)].map((m) => m[1]!))].sort();
}

describe("portal catalogs", () => {
  it("are complete for en, zh-Hant and zh-Hans", () => {
    const keys = Object.keys(en).sort();
    for (const locale of PORTAL_LOCALES) {
      const cat = CATALOGS[locale];
      expect(Object.keys(cat).sort(), locale).toEqual(keys);
      for (const k of keys) expect(cat[k as keyof typeof cat].trim(), `${locale} ${k}`).not.toBe("");
    }
  });

  it("use the same placeholders in every language", () => {
    for (const locale of ["zh-Hant", "zh-Hans"] as const) {
      for (const [k, v] of Object.entries(en)) {
        expect(args(CATALOGS[locale][k as keyof typeof en]), `${locale} ${k}`).toEqual(args(v));
      }
    }
  });
});

describe("formatMessage", () => {
  it("substitutes params and picks plural forms", () => {
    expect(formatMessage("Hi {name}", { name: "Ann" })).toBe("Hi Ann");
    const t = "{count, plural, =0 {none} one {{count} page} other {{count} pages}}";
    expect(formatMessage(t, { count: 0 })).toBe("none");
    expect(formatMessage(t, { count: 1 })).toBe("1 page");
    expect(formatMessage(t, { count: 5 })).toBe("5 pages");
    expect(formatMessage("{n, plural, other {# left}}", { n: 3 })).toBe("3 left");
  });
});

describe("locale choice", () => {
  it("negotiates among the three complete locales, with or without the shared library", async () => {
    const lib = await loadSharedI18n();
    for (const l of [lib, null]) {
      expect(chooseLocale("intl", ["zh-TW"], null, l)).toBe("zh-Hant");
      expect(chooseLocale("intl", ["zh-CN"], null, l)).toBe("zh-Hans");
      expect(chooseLocale("intl", ["ja-JP", "en-GB"], null, l)).toBe("en");
    }
    expect(chooseLocale("intl", ["zh-TW"], null)).toBe("zh-Hant");
    expect(chooseLocale("intl", ["zh-HK", "en"], null)).toBe("zh-Hant");
    expect(chooseLocale("intl", ["zh-CN"], null)).toBe("zh-Hans");
    expect(chooseLocale("intl", ["fr-FR", "de"], null)).toBe("en");
    expect(chooseLocale("intl", ["en-US"], "zh-Hant")).toBe("zh-Hant");
  });

  it("defaults the CN edition to Simplified Chinese, with English on request", () => {
    expect(chooseLocale("cn", ["en-US"], null)).toBe("zh-Hans");
    expect(chooseLocale("cn", ["zh-TW"], null)).toBe("zh-Hans");
    expect(chooseLocale("cn", ["zh-CN"], "en")).toBe("en");
    expect(chooseLocale("cn", ["zh-CN"], "zh-Hant")).toBe("zh-Hans");
  });

  it("falls back to built-in negotiation when the library fails", () => {
    const broken = { negotiateLocale: () => { throw new Error("not implemented"); } } as unknown as SharedI18n;
    expect(chooseLocale("intl", ["zh-Hant-TW"], null, broken)).toBe("zh-Hant");
    expect(fallbackNegotiate(["pt-BR"], PORTAL_LOCALES)).toBe("en");
  });
});

describe("createPortalI18n", () => {
  it("renders every message identically through @freedomscan/i18n and the built-in formatter", async () => {
    const lib = await loadSharedI18n();
    expect(lib).not.toBeNull();
    for (const locale of PORTAL_LOCALES) {
      const i18n = createPortalI18n(locale, "intl", lib);
      expect(i18n.engine).toBe("library");
      for (const k of Object.keys(en) as (keyof typeof en)[]) {
        const params = { owner: "Ann", count: 2, n: 1, total: 3, name: "x", item: "ID", date: "today", max: 4, pages: 5 };
        expect(i18n.t(k, params)).toBe(formatMessage(CATALOGS[locale][k], params, locale));
      }
    }
    expect(createPortalI18n("en", "intl").engine).toBe("fallback");
    expect(createPortalI18n("en", "intl").t("inbox.title", { owner: "Ann" })).toBe("Ann is requesting documents");
    expect(createPortalI18n("zh-Hant", "intl").t("item.pages", { count: 3 })).toContain("3");
  });

  it("uses the built-in formatter when the library is missing or renders differently", () => {
    const missing = { createTranslator: () => { throw new Error("not implemented"); } } as unknown as SharedI18n;
    const i18n = createPortalI18n("en", "intl", missing);
    expect(i18n.engine).toBe("fallback");
    expect(i18n.t("item.pages", { count: 1 })).toBe("1 page");
    expect(i18n.formatDate("2026-12-31T12:00:00Z")).toMatch(/2026|Dec/);
    expect(i18n.formatBytes(25 * 1024 * 1024)).toMatch(/25/);

    const wrong = { createTranslator: () => ({ t: () => "??" }) } as unknown as SharedI18n;
    expect(createPortalI18n("en", "intl", wrong).engine).toBe("fallback");
  });
});
