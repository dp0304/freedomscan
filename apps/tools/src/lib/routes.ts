import type { Locale } from "@freedomscan/schema";
import {
  COMPRESS_TARGETS,
  ID_PHOTO_SEGMENT,
  PRESET_SEGMENT,
  TOOL_IDS,
  TOOLS,
  compressTargetSlug,
  slugify,
  type CompressTargetId,
  type ToolId,
} from "./tools.ts";

/**
 * The route table: every page × every locale, `/{locale}/{english-slug}/` (§8.19).
 * Pages are generated from it (src/pages/[...path].astro), and so are hreflang links and the sitemap,
 * so a page can't exist without its alternates and vice versa.
 */
export type PageRef =
  | { kind: "home" }
  | { kind: "tool"; tool: ToolId }
  | { kind: "compressTo"; target: CompressTargetId }
  | { kind: "idPhotoIndex" }
  | { kind: "idPhoto"; specId: string; slug: string }
  | { kind: "presetIndex" }
  | { kind: "preset"; presetId: string; slug: string };

export interface RouteEntry {
  /** Locale-independent identity; all translations of one page share it. */
  key: string;
  locale: Locale;
  /** Leading and trailing slash, e.g. "/en/compress-pdf/". */
  path: string;
  page: PageRef;
}

export function pageKey(page: PageRef): string {
  switch (page.kind) {
    case "home":
      return "home";
    case "tool":
      return `tool:${page.tool}`;
    case "compressTo":
      return `compressTo:${page.target}`;
    case "idPhotoIndex":
      return "idPhotoIndex";
    case "idPhoto":
      return `idPhoto:${page.specId}`;
    case "presetIndex":
      return "presetIndex";
    case "preset":
      return `preset:${page.presetId}`;
  }
}

/** Path below the locale, without slashes ("" for the locale home). */
export function pageSubpath(page: PageRef): string {
  switch (page.kind) {
    case "home":
      return "";
    case "tool":
      return TOOLS[page.tool].slug;
    case "compressTo":
      return compressTargetSlug(page.target);
    case "idPhotoIndex":
      return ID_PHOTO_SEGMENT;
    case "idPhoto":
      return `${ID_PHOTO_SEGMENT}/${page.slug}`;
    case "presetIndex":
      return PRESET_SEGMENT;
    case "preset":
      return `${PRESET_SEGMENT}/${page.slug}`;
  }
}

export function pagePath(locale: Locale, page: PageRef): string {
  const sub = pageSubpath(page);
  return sub ? `/${locale}/${sub}/` : `/${locale}/`;
}

/** Stable, unique slugs for data ids ("us_passport" → "us-passport"; clashes get "-2", "-3"). */
export function uniqueSlugs(ids: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const id of ids) {
    if (out.has(id)) continue;
    const base = slugify(id) || "item";
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    out.set(id, slug);
  }
  return out;
}

export interface RouteTableInput {
  locales: readonly Locale[];
  idPhotoSpecIds: readonly string[];
  presetIds: readonly string[];
}

/** Locale-independent list of pages (same for every locale). */
export function buildPageList(input: Omit<RouteTableInput, "locales">): PageRef[] {
  const specSlugs = uniqueSlugs(input.idPhotoSpecIds);
  const presetSlugs = uniqueSlugs(input.presetIds);
  const pages: PageRef[] = [{ kind: "home" }];
  for (const tool of TOOL_IDS) pages.push({ kind: "tool", tool });
  for (const t of COMPRESS_TARGETS) pages.push({ kind: "compressTo", target: t.id });
  if (specSlugs.size > 0) {
    pages.push({ kind: "idPhotoIndex" });
    for (const [specId, slug] of specSlugs) pages.push({ kind: "idPhoto", specId, slug });
  }
  if (presetSlugs.size > 0) {
    pages.push({ kind: "presetIndex" });
    for (const [presetId, slug] of presetSlugs) pages.push({ kind: "preset", presetId, slug });
  }
  return pages;
}

export function buildRouteTable(input: RouteTableInput): RouteEntry[] {
  const pages = buildPageList(input);
  const table: RouteEntry[] = [];
  for (const locale of input.locales) {
    for (const page of pages) table.push({ key: pageKey(page), locale, path: pagePath(locale, page), page });
  }
  return table;
}

/** All translations of a page (including itself), in table order. */
export function alternatesOf(table: readonly RouteEntry[], key: string): RouteEntry[] {
  return table.filter((r) => r.key === key);
}

export function findRoute(table: readonly RouteEntry[], locale: Locale, key: string): RouteEntry | undefined {
  return table.find((r) => r.locale === locale && r.key === key);
}

/** Astro `[...path]` param for a route ("/en/compress-pdf/" → "en/compress-pdf"). */
export function toPathParam(path: string): string {
  return path.replace(/^\/+|\/+$/g, "");
}
