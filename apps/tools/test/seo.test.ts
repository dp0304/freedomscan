import { describe, expect, it } from "vitest";
import { SITE_LOCALES } from "../src/i18n/locales.ts";
import { createBuildData } from "../src/lib/build-data.ts";
import { buildNotFoundView, buildPageView, buildRootView } from "../src/lib/page-model.ts";
import { findRoute, pageKey } from "../src/lib/routes.ts";
import { fullTitle, serializeJsonLd } from "../src/lib/seo.ts";
import { mockRegions } from "./fixtures.ts";

const data = createBuildData({}, mockRegions());
const view = (locale: (typeof SITE_LOCALES)[number], key: string) => {
  const route = findRoute(data.table, locale, key);
  if (!route) throw new Error(`no route ${locale} ${key}`);
  return buildPageView(route, { data });
};
const types = (ld: Record<string, unknown>[]) => ld.map((x) => x["@type"]);

describe("SEO meta", () => {
  it("canonical + hreflang for every locale + x-default", () => {
    const v = view("ja", pageKey({ kind: "tool", tool: "compressPdf" }));
    expect(v.meta.canonical).toBe("https://freedomscan.app/ja/compress-pdf/");
    const langs = v.meta.alternates.map((a) => a.hreflang);
    expect(langs).toEqual([...SITE_LOCALES, "x-default"]);
    expect(v.meta.alternates.at(-1)?.href).toBe("https://freedomscan.app/en/compress-pdf/");
    expect(v.meta.htmlLang).toBe("ja");
    expect(v.meta.og.find((o) => o.property === "og:locale")?.content).toBe("ja_JP");
    expect(v.meta.og.filter((o) => o.property === "og:locale:alternate")).toHaveLength(9);
  });

  it("home x-default is the root language picker", () => {
    const v = view("de", "home");
    expect(v.meta.alternates.find((a) => a.hreflang === "x-default")?.href).toBe("https://freedomscan.app/");
    expect(types(v.meta.jsonLd)).toEqual(["WebSite"]);
  });

  it("tool pages carry WebApplication + HowTo + FAQPage + BreadcrumbList", () => {
    const v = view("en", pageKey({ kind: "tool", tool: "photoToScan" }));
    expect(types(v.meta.jsonLd)).toEqual(["WebApplication", "HowTo", "FAQPage", "BreadcrumbList"]);
    const howTo = v.meta.jsonLd[1] as { step: { url: string }[] };
    expect(howTo.step).toHaveLength(3);
    expect(howTo.step[0]?.url).toMatch(/#step-1$/);
    expect(v.meta.title.endsWith("| Freedomscan")).toBe(true);
    expect(v.island?.name).toBe("PhotoToScan");
  });

  it("titles and descriptions are unique per locale", () => {
    for (const locale of SITE_LOCALES) {
      const views = data.table.filter((r) => r.locale === locale).map((r) => buildPageView(r, { data }));
      const titles = views.map((v) => v.meta.title);
      const descriptions = views.map((v) => v.meta.description);
      expect(new Set(titles).size, `${locale} titles`).toBe(titles.length);
      expect(new Set(descriptions).size, `${locale} descriptions`).toBe(descriptions.length);
      for (const v of views) {
        expect(v.h1.length).toBeGreaterThan(0);
        expect(v.meta.description.length).toBeGreaterThan(20);
      }
    }
  });

  it("CN edition: no hreflang, CNY offer, ICP line, zh-Hans brand", () => {
    const cn = createBuildData({ EDITION: "cn", ICP_NUMBER: "京ICP备00000000号" }, mockRegions());
    const route = findRoute(cn.table, "zh-Hans", pageKey({ kind: "tool", tool: "mergePdf" }));
    const v = buildPageView(route!, { data: cn });
    expect(v.meta.alternates).toEqual([]);
    expect(v.meta.canonical.startsWith("https://tools.cn-domain-pending.example/zh-Hans/")).toBe(true);
    expect(JSON.stringify(v.meta.jsonLd)).toContain('"priceCurrency":"CNY"');
    expect(v.icpLine).toBe("京ICP备00000000号");
    expect(v.brand).toBe("自由扫描");
    expect(v.languages).toHaveLength(1);
  });

  it("root and 404 views", () => {
    const root = buildRootView(data);
    expect(root.meta.canonical).toBe("https://freedomscan.app/");
    expect(root.meta.alternates).toHaveLength(11);
    expect(buildNotFoundView(data).meta.alternates).toEqual([]);
  });

  it("serializes JSON-LD safely inside <script>", () => {
    const s = serializeJsonLd({ name: "</script><script>alert(1)</script>", x: "a\u2028b" });
    expect(s).not.toContain("</script>");
    expect(s).not.toContain("\u2028");
    expect(JSON.parse(s).name).toBe("</script><script>alert(1)</script>");
    expect(fullTitle("Freedomscan tools", "Freedomscan")).toBe("Freedomscan tools");
  });
});

describe("real @freedomscan/regions data", () => {
  it("builds every page with unique titles and no dropped records", () => {
    const real = createBuildData({});
    expect(real.warnings.filter((w) => w.includes("dropped"))).toEqual([]);
    if (real.sources.specs !== "regions") return; // regions still a stub: nothing more to check
    for (const locale of SITE_LOCALES) {
      const views = real.table.filter((r) => r.locale === locale).map((r) => buildPageView(r, { data: real }));
      const titles = views.map((v) => v.meta.title);
      expect(new Set(titles).size, `${locale} titles`).toBe(titles.length);
      const cardNames = views.find((v) => v.kind === "idPhotoIndex")?.sections.flatMap((s) => s.cards.map((c) => c.name)) ?? [];
      expect(new Set(cardNames).size, `${locale} spec names`).toBe(cardNames.length);
    }
  });
});
