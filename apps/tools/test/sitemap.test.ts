import { describe, expect, it } from "vitest";
import { createBuildData } from "../src/lib/build-data.ts";
import { buildRobotsTxt, buildSitemapXml, escapeXml } from "../src/lib/sitemap.ts";
import { mockRegions } from "./fixtures.ts";

describe("sitemap.xml and robots.txt", () => {
  const data = createBuildData({}, mockRegions());
  const xml = buildSitemapXml(data.site, data.table);

  it("lists every route once with its translations", () => {
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toHaveLength(data.table.length);
    expect(new Set(locs).size).toBe(locs.length);
    expect(locs).toContain("https://freedomscan.app/zh-Hant/id-photo/us-passport/");
    const links = xml.match(/<xhtml:link /g) ?? [];
    expect(links.length).toBe(data.table.length * 11);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it("CN sitemap has no alternates", () => {
    const cn = createBuildData({ EDITION: "cn" }, mockRegions());
    const cnXml = buildSitemapXml(cn.site, cn.table);
    expect(cnXml).not.toContain("xhtml:link rel");
    expect(cnXml).toContain("https://tools.cn-domain-pending.example/zh-Hans/");
  });

  it("escapes XML and points robots at the sitemap", () => {
    expect(escapeXml(`a&b<"'>`)).toBe("a&amp;b&lt;&quot;&apos;&gt;");
    expect(buildRobotsTxt(data.site)).toContain("Sitemap: https://freedomscan.app/sitemap.xml");
  });
});
