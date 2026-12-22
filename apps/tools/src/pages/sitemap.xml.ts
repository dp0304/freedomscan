import { getBuildData } from "../lib/build-data.ts";
import { buildSitemapXml } from "../lib/sitemap.ts";

export function GET(): Response {
  const { site, table } = getBuildData();
  return new Response(buildSitemapXml(site, table), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
