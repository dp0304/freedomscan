import { DestinationPreset, IdPhotoSpec } from "@freedomscan/schema";
import * as regions from "@freedomscan/regions";
import { isNotImplemented } from "./errors.ts";
import type { RouteEntry } from "./routes.ts";
import { buildRouteTable, uniqueSlugs } from "./routes.ts";
import type { ProfileDomains, SiteConfig } from "./site.ts";
import { readEnv, resolveSiteConfig } from "./site.ts";

/**
 * Build-time data for every page: site config, spec records from @freedomscan/regions, and the
 * route table. Runs in Node during `astro build` only (never shipped to the browser).
 *
 * The regions package is being implemented in parallel; until it lands, its functions throw
 * "not implemented". Then the spec families are left out (with a warning) instead of failing the
 * build — we never invent spec data here.
 */

export type DataSource = "regions" | "unavailable";

export interface BuildData {
  site: SiteConfig;
  specs: IdPhotoSpec[];
  presets: DestinationPreset[];
  specSlugs: Map<string, string>;
  presetSlugs: Map<string, string>;
  table: RouteEntry[];
  sources: { specs: DataSource; presets: DataSource; profile: DataSource };
  warnings: string[];
}

export interface RegionsApi {
  getRegionProfile: typeof regions.getRegionProfile;
  listIdPhotoSpecs: typeof regions.listIdPhotoSpecs;
  listDestinationPresets: typeof regions.listDestinationPresets;
}

function attempt<T>(label: string, fn: () => T, warnings: string[]): { value: T | null; source: DataSource } {
  try {
    return { value: fn(), source: "regions" };
  } catch (err) {
    warnings.push(
      isNotImplemented(err)
        ? `${label}: @freedomscan/regions is not implemented yet — skipped`
        : `${label}: ${err instanceof Error ? err.message : String(err)} — skipped`,
    );
    return { value: null, source: "unavailable" };
  }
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

  const profile = attempt("region profile", () => api.getRegionProfile(edition === "cn" ? "cn" : "intl-us"), warnings);
  const domains: ProfileDomains | null = profile.value?.domains ?? null;
  const site = resolveSiteConfig(env, domains);

  // intl lists every spec (people abroad need e.g. China passport photos at consulates, §8.19 example);
  // the CN build lists the CN edition's specs.
  const specsRaw = attempt("ID photo specs", () => api.listIdPhotoSpecs(edition === "cn" ? { edition: "cn" } : undefined), warnings);
  const presetsRaw = attempt("destination presets", () => api.listDestinationPresets({ edition }), warnings);

  const specs = validated<IdPhotoSpec>("ID photo spec", specsRaw.value ?? [], IdPhotoSpec, warnings);
  const presets = validated<DestinationPreset>("destination preset", presetsRaw.value ?? [], DestinationPreset, warnings);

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
    sources: { specs: specsRaw.source, presets: presetsRaw.source, profile: profile.source },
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
