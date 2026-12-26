import { describe, expect, it } from "vitest";
import { SITE_LOCALES } from "../src/i18n/locales.ts";
import { getCopy } from "../src/i18n/index.ts";
import { recordNote } from "../src/i18n/spec-notes.ts";
import { createBuildData } from "../src/lib/build-data.ts";
import { buildNotFoundView, buildPageView, buildRootView } from "../src/lib/page-model.ts";
import { findRoute, pageKey } from "../src/lib/routes.ts";
import { fullTitle, serializeJsonLd } from "../src/lib/seo.ts";
import { PLACED, mockRegions } from "./fixtures.ts";

const data = createBuildData(PLACED, mockRegions());
const view = (locale: (typeof SITE_LOCALES)[number], key: string) => {
  const route = findRoute(data.table, locale, key);
  if (!route) throw new Error(`no route ${locale} ${key}`);
  return buildPageView(route, { data });
};
const types = (ld: Record<string, unknown>[]) => ld.map((x) => x["@type"]);

describe("SEO meta", () => {
  it("canonical + hreflang for every locale + x-default", () => {
    const v = view("ja", pageKey({ kind: "tool", tool: "compressPdf" }));
    expect(v.meta.canonical).toBe("https://tools.example.org/ja/compress-pdf/");
    const langs = v.meta.alternates.map((a) => a.hreflang);
    expect(langs).toEqual([...SITE_LOCALES, "x-default"]);
    expect(v.meta.alternates.at(-1)?.href).toBe("https://tools.example.org/en/compress-pdf/");
    expect(v.meta.htmlLang).toBe("ja");
    expect(v.meta.og.find((o) => o.property === "og:locale")?.content).toBe("ja_JP");
    expect(v.meta.og.filter((o) => o.property === "og:locale:alternate")).toHaveLength(9);
    expect(v.meta.og.find((o) => o.property === "og:image")?.content).toBe("https://tools.example.org/share.jpg");
  });

  it("home x-default is the root language picker", () => {
    const v = view("de", "home");
    expect(v.meta.alternates.find((a) => a.hreflang === "x-default")?.href).toBe("https://tools.example.org/");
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
    const cn = createBuildData({ ...PLACED, EDITION: "cn", ICP_NUMBER: "京ICP备00000000号" }, mockRegions());
    const route = findRoute(cn.table, "zh-Hans", pageKey({ kind: "tool", tool: "mergePdf" }));
    const v = buildPageView(route!, { data: cn });
    expect(v.meta.alternates).toEqual([]);
    expect(v.meta.canonical.startsWith("https://tools.example.org/zh-Hans/")).toBe(true);
    expect(JSON.stringify(v.meta.jsonLd)).toContain('"priceCurrency":"CNY"');
    expect(v.icpLine).toBe("京ICP备00000000号");
    expect(v.brand).toBe("自由扫描");
    expect(v.languages).toHaveLength(1);
  });

  it("root and 404 views", () => {
    const root = buildRootView(data);
    expect(root.meta.canonical).toBe("https://tools.example.org/");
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

describe("where the site and the web app are", () => {
  /** Everything that every page of a site says. */
  const said = (d: ReturnType<typeof createBuildData>) => JSON.stringify([buildRootView(d), buildNotFoundView(d), ...d.table.map((r) => buildPageView(r, { data: d }))]);
  const offers = (d: ReturnType<typeof createBuildData>) => buildPageView(d.table[0]!, { data: d }).offers;

  it("offers the web app at the address the build was given", () => {
    expect(data.warnings).toEqual([]);
    expect(offers(data)).toEqual([
      { label: "Save it to your free library", href: "https://scan.example.org" },
      { label: "Get the app", href: "https://scan.example.org" },
    ]);
    expect(view("en", pageKey({ kind: "tool", tool: "mergePdf" })).island?.props).toMatchObject({ appUrl: "https://scan.example.org" });
  });

  it("takes the addresses of the edition once it has some", () => {
    const d = createBuildData({}, mockRegions({ domain: "tools.example.net" }));
    expect([d.site.origin, d.site.appUrl, d.warnings]).toEqual(["https://tools.example.net", "https://app.tools.example.net", []]);
  });

  it("leads nobody to an address that isn't ours", () => {
    for (const env of [{}, { EDITION: "cn" }]) {
      const real = createBuildData(env);
      expect(said(real)).not.toMatch(/freedomscan\.app|\.invalid|\.example/);
      expect(real.site).toMatchObject({ origin: "http://localhost:4321", appUrl: null });
      expect(real.warnings.map((w) => w.split(" ")[0])).toEqual(["SITE_URL", "APP_URL"]);
      expect(offers(real)).toEqual([{ label: getCopy(real.site.defaultLocale).site.cta.app, href: "https://github.com/dp0304/freedomscan" }]);
      expect(offers(createBuildData({ ...env, SOURCE_URL: "" }))).toEqual([]);
    }
  });
});

describe("real @freedomscan/regions data", () => {
  it("has the note of every record in every page language", () => {
    for (const edition of ["intl", "cn"]) {
      const real = createBuildData(edition === "cn" ? { EDITION: "cn" } : {});
      for (const record of [...real.specs, ...real.presets]) {
        if (!record.notes) continue;
        for (const locale of SITE_LOCALES) {
          const note = recordNote(record, locale);
          expect(note, `${record.id} ${locale}`).toBeTruthy();
          if (locale !== "en") expect(note, `${record.id} ${locale}`).not.toBe(record.notes);
        }
      }
    }
  });
  it("builds every page with unique titles and no dropped records", () => {
    const real = createBuildData({});
    expect(real.warnings.filter((w) => w.includes("dropped"))).toEqual([]);
    for (const locale of SITE_LOCALES) {
      const views = real.table.filter((r) => r.locale === locale).map((r) => buildPageView(r, { data: real }));
      const titles = views.map((v) => v.meta.title);
      expect(new Set(titles).size, `${locale} titles`).toBe(titles.length);
      const cardNames = views.find((v) => v.kind === "idPhotoIndex")?.sections.flatMap((s) => s.cards.map((c) => c.name)) ?? [];
      expect(new Set(cardNames).size, `${locale} spec names`).toBe(cardNames.length);
    }
  });
});
