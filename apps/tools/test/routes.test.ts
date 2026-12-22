import { describe, expect, it } from "vitest";
import { SITE_LOCALES } from "../src/i18n/locales.ts";
import { createBuildData } from "../src/lib/build-data.ts";
import { alternatesOf, buildRouteTable, findRoute, pageKey, toPathParam, uniqueSlugs } from "../src/lib/routes.ts";
import { COMPRESS_TARGETS, TOOLS, TOOL_IDS, allTopLevelSlugs } from "../src/lib/tools.ts";
import { SPECS, mockRegions, stubRegions } from "./fixtures.ts";

describe("route table", () => {
  const table = buildRouteTable({ locales: SITE_LOCALES, idPhotoSpecIds: [], presetIds: [] });

  it("has every tool in every locale at /{locale}/{slug}/", () => {
    for (const locale of SITE_LOCALES) {
      for (const id of TOOL_IDS) {
        const route = findRoute(table, locale, pageKey({ kind: "tool", tool: id }));
        expect(route?.path).toBe(`/${locale}/${TOOLS[id].slug}/`);
      }
      expect(findRoute(table, locale, "home")?.path).toBe(`/${locale}/`);
      for (const t of COMPRESS_TARGETS) {
        expect(findRoute(table, locale, pageKey({ kind: "compressTo", target: t.id }))?.path).toBe(`/${locale}/compress-pdf-to-${t.id}/`);
      }
    }
    expect(table).toHaveLength(SITE_LOCALES.length * (1 + TOOL_IDS.length + COMPRESS_TARGETS.length));
  });

  it("has unique, English-stable, lowercase paths", () => {
    const paths = table.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of paths) expect(p).toMatch(/^\/(en|zh-Hant|zh-Hans|ja|ko|es|pt|fr|de|it)\/([a-z0-9-]+\/)*$/);
    expect(new Set(allTopLevelSlugs()).size).toBe(allTopLevelSlugs().length);
  });

  it("groups translations by key", () => {
    const alts = alternatesOf(table, pageKey({ kind: "tool", tool: "mergePdf" }));
    expect(alts.map((r) => r.locale)).toEqual([...SITE_LOCALES]);
    expect(toPathParam("/en/merge-pdf/")).toBe("en/merge-pdf");
  });

  it("adds ID photo and preset families only when there is data", () => {
    const withData = createBuildData({}, mockRegions());
    const en = withData.table.filter((r) => r.locale === "en").map((r) => r.path);
    expect(en).toContain("/en/id-photo/");
    expect(en).toContain("/en/id-photo/us-passport/");
    expect(en).toContain("/en/upload-requirements/");
    expect(en).toContain("/en/upload-requirements/us-uscis-online/");
    const stubbed = createBuildData({}, stubRegions);
    expect(stubbed.table.some((r) => r.path.includes("/id-photo/"))).toBe(false);
    expect(stubbed.warnings.join("\n")).toMatch(/not implemented/);
  });

  it("drops records that fail the schema and keeps slugs unique", () => {
    const bad = { ...SPECS[0], id: "broken", widthMm: -1 };
    const data = createBuildData({}, mockRegions({ specs: [...SPECS, bad] }));
    expect(data.specs.map((s) => s.id)).not.toContain("broken");
    expect(data.warnings.some((w) => w.includes("broken"))).toBe(true);
    const slugs = uniqueSlugs(["us-passport", "US Passport", "us_passport"]);
    expect(new Set(slugs.values()).size).toBe(3);
  });

  it("CN edition builds zh-Hans only", () => {
    const data = createBuildData({ EDITION: "cn" }, mockRegions());
    expect(new Set(data.table.map((r) => r.locale))).toEqual(new Set(["zh-Hans"]));
    expect(data.site.origin).toMatch(/\.example$/);
  });
});
