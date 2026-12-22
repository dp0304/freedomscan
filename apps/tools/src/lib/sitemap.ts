import type { RouteEntry } from "./routes.ts";
import { absoluteUrl, hreflangLinks } from "./seo.ts";
import type { SiteConfig } from "./site.ts";

/**
 * sitemap.xml with hreflang alternates per URL (Google's `xhtml:link` extension), and robots.txt.
 * No `lastmod`: a build date on every URL would be noise; content dates are not tracked yet.
 */

export function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function buildSitemapXml(site: SiteConfig, table: readonly RouteEntry[]): string {
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">`,
  ];
  for (const route of table) {
    if (!site.locales.includes(route.locale)) continue;
    lines.push("  <url>");
    lines.push(`    <loc>${escapeXml(absoluteUrl(site, route.path))}</loc>`);
    for (const alt of hreflangLinks(site, table, route)) {
      lines.push(`    <xhtml:link rel="alternate" hreflang="${escapeXml(alt.hreflang)}" href="${escapeXml(alt.href)}"/>`);
    }
    lines.push("  </url>");
  }
  lines.push("</urlset>");
  return `${lines.join("\n")}\n`;
}

export function buildRobotsTxt(site: SiteConfig): string {
  return ["User-agent: *", "Allow: /", "", `Sitemap: ${absoluteUrl(site, "/sitemap.xml")}`, ""].join("\n");
}
