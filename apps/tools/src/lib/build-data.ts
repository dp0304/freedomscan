import { DestinationPreset, IdPhotoSpec } from "@freedomscan/schema";
import * as regions from "@freedomscan/regions";
import type { RouteEntry } from "./routes.ts";
import { buildRouteTable, uniqueSlugs } from "./routes.ts";
import type { SiteConfig } from "./site.ts";
import { LOCAL_ORIGIN, readEnv, resolveSiteConfig } from "./site.ts";

/**
 * Build-time data for every page: site config, spec records from @freedomscan/regions, and the
 * route table. Runs in Node during `astro build` only (never shipped to the browser).
 */

export interface BuildData {
  site: SiteConfig;
  specs: IdPhotoSpec[];
  presets: DestinationPreset[];
  specSlugs: Map<string, string>;
  presetSlugs: Map<string, string>;
  table: RouteEntry[];
  warnings: string[];
}

export interface RegionsApi {
  getRegionProfile: typeof regions.getRegionProfile;
  listIdPhotoSpecs: typeof regions.listIdPhotoSpecs;
  listDestinationPresets: typeof regions.listDestinationPresets;
}

/** Keep only records that match the schema contract; report the rest. */
function validated<T>(label: string, items: unknown[], schema: { safeParse(x: unknown): { success: boolean; data?: T } }, warnings: string[]): T[] {
  const out: T[] = [];
  for (const item of items) {
    const r = schema.safeParse(item);
    if (r.success && r.data !== undefined) out.push(r.data);
    else warnings.push(`${label}: dropped an invalid record (${String((item as { id?: unknown })?.id ?? "?")})`);
  }
  return out;
}

export function createBuildData(env: Record<string, string | undefined>, api: RegionsApi = regions): BuildData {
  const warnings: string[] = [];
  const edition = (env.EDITION ?? "").toLowerCase() === "cn" ? "cn" : "intl";

  const profile = api.getRegionProfile(edition === "cn" ? "cn" : "intl-us");
  const site = resolveSiteConfig(env, profile.domainsArePlaceholders ? null : profile.domains);
  if (site.origin === LOCAL_ORIGIN) warnings.push(`SITE_URL is not set: these pages tell search engines that they live at ${LOCAL_ORIGIN}. Set it before you publish them.`);
  if (!site.appUrl) warnings.push("APP_URL is not set: no page offers to keep a file in the web app.");

  // intl lists every spec (people abroad need e.g. China passport photos at consulates, §8.19 example);
  // the CN build lists the CN edition's specs.
  const specs = validated<IdPhotoSpec>("ID photo spec", api.listIdPhotoSpecs(edition === "cn" ? { edition: "cn" } : undefined), IdPhotoSpec, warnings);
  const presets = validated<DestinationPreset>("destination preset", api.listDestinationPresets({ edition }), DestinationPreset, warnings);

  const specSlugs = uniqueSlugs(specs.map((s) => s.id));
  const presetSlugs = uniqueSlugs(presets.map((p) => p.id));
  const table = buildRouteTable({
    locales: site.locales,
    idPhotoSpecIds: specs.map((s) => s.id),
    presetIds: presets.map((p) => p.id),
  });

  return {
    site,
    specs,
    presets,
    specSlugs,
    presetSlugs,
    table,
    warnings,
  };
}

let memo: BuildData | null = null;

/** Memoized for the whole build (getStaticPaths, pages, sitemap and robots share one snapshot). */
export function getBuildData(): BuildData {
  if (!memo) {
    memo = createBuildData(readEnv());
    for (const w of memo.warnings) console.warn(`[tools] ${w}`);
  }
  return memo;
}
