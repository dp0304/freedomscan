import { describe, expect, it } from "vitest";
import { RAW_COPY, getCopy, missingKeys } from "../src/i18n/index.ts";
import { SITE_LOCALES, brandName, pickLocale } from "../src/i18n/locales.ts";
import { rootRedirectScript } from "../src/lib/page-model.ts";
import { TOOL_IDS } from "../src/lib/tools.ts";

type Leaf = [path: string, value: string];
function leaves(obj: unknown, prefix = ""): Leaf[] {
  if (typeof obj === "string") return [[prefix, obj]];
  if (Array.isArray(obj) || obj === null || typeof obj !== "object") return [];
  return Object.entries(obj).flatMap(([k, v]) => leaves(v, prefix ? `${prefix}.${k}` : k));
}
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("i18n completeness (10 locales)", () => {
  it("every locale has every key, non-empty", () => {
    for (const locale of SITE_LOCALES) expect(missingKeys(RAW_COPY[locale]), locale).toEqual([]);
  });

  it("templates keep the same {placeholders} as English", () => {
    const en = new Map(leaves(RAW_COPY.en));
    for (const locale of SITE_LOCALES) {
      for (const [path, value] of leaves(RAW_COPY[locale])) {
        const base = en.get(path);
        if (base === undefined) continue;
        expect(placeholders(value), `${locale}: ${path}`).toEqual(placeholders(base));
      }
    }
  });

  it("SEO text is translated: titles, descriptions, 3 steps and FAQs per tool", () => {
    for (const locale of SITE_LOCALES) {
      const c = getCopy(locale);
      for (const id of TOOL_IDS) {
        const t = c.tools[id];
        expect(t.steps, `${locale} ${id}`).toHaveLength(3);
        expect(t.faq.length, `${locale} ${id}`).toBeGreaterThan(0);
        if (locale !== "en") {
          expect(t.title, `${locale} ${id} title`).not.toBe(getCopy("en").tools[id].title);
          expect(t.description, `${locale} ${id} description`).not.toBe(getCopy("en").tools[id].description);
        }
      }
    }
  });

  it("copy has no exclamation marks (§12.10 tone)", () => {
    for (const locale of SITE_LOCALES) {
      for (const [path, value] of leaves(RAW_COPY[locale])) expect(value, `${locale}: ${path}`).not.toMatch(/[!！]/);
    }
  });

  it("brand names", () => {
    expect(brandName("zh-Hant")).toBe("自由掃描");
    expect(brandName("zh-Hans")).toBe("自由扫描");
    expect(brandName("fr")).toBe("Freedomscan");
  });
});

describe("locale negotiation", () => {
  const cases: [string[], string][] = [
    [["zh-TW"], "zh-Hant"],
    [["zh-HK", "en"], "zh-Hant"],
    [["zh-Hant-TW"], "zh-Hant"],
    [["zh-CN"], "zh-Hans"],
    [["zh"], "zh-Hans"],
    [["pt-PT"], "pt"],
    [["es-MX"], "es"],
    [["nl-NL", "de-DE"], "de"],
    [["ru"], "en"],
    [[], "en"],
  ];
  it("pickLocale", () => {
    for (const [req, want] of cases) expect(pickLocale(req), req.join(",")).toBe(want);
  });

  it("the root redirect script agrees with pickLocale", () => {
    for (const [req, want] of cases) {
      let target = "";
      const run = new Function("navigator", "location", "document", "URL", rootRedirectScript(SITE_LOCALES));
      run({ languages: req, language: req[0] ?? "" }, { origin: "https://x.test", replace: (u: string) => (target = u) }, { referrer: "" }, URL);
      expect(target, req.join(",")).toBe(`/${want}/`);
    }
    let moved = false;
    const run = new Function("navigator", "location", "document", "URL", rootRedirectScript(SITE_LOCALES));
    run({ languages: ["ja"] }, { origin: "https://x.test", replace: () => (moved = true) }, { referrer: "https://x.test/en/" }, URL);
    expect(moved).toBe(false);
  });
});
