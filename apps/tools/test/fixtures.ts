import type { DestinationPreset, IdPhotoSpec } from "@freedomscan/schema";
import type { RegionsApi } from "../src/lib/build-data.ts";

/**
 * Test-only fixtures shaped like @freedomscan/regions data. The numbers are illustrative, not
 * official values; real pages are generated only from the regions package (never from these).
 */
export const SPECS: IdPhotoSpec[] = [
  {
    id: "us-passport",
    country: "US",
    purpose: "passport",
    name: "US passport",
    widthMm: 51,
    heightMm: 51,
    pixels: { width: 600, height: 600 },
    headHeightMm: { min: 25, max: 35 },
    eyeLineFromBottomMm: { min: 28, max: 35 },
    backgrounds: ["white", "off_white"],
    glassesAllowed: false,
    maxFileBytes: 240_000,
    source: { url: "https://example.gov/photos", checkedAt: "2026-03-14" },
  },
  {
    id: "cn-id-card",
    country: "CN",
    purpose: "id_card",
    name: "China ID card",
    widthMm: 26,
    heightMm: 32,
    dpi: 350,
    backgrounds: ["white"],
    glassesAllowed: false,
    minFileBytes: 14_000,
    maxFileBytes: 40_000,
    source: { url: null, checkedAt: null },
  },
  {
    id: "schengen-visa",
    country: "EU",
    purpose: "visa",
    name: "Schengen visa",
    widthMm: 35,
    heightMm: 45,
    headHeightMm: { min: 32, max: 36 },
    backgrounds: ["light_gray", "white"],
    glassesAllowed: true,
    source: { url: "https://example.eu/visa", checkedAt: null },
  },
];

export const PRESETS: DestinationPreset[] = [
  {
    id: "us-uscis-online",
    edition: "intl",
    country: "US",
    name: "USCIS online filing",
    formats: ["pdf", "jpg"],
    maxFileBytes: 6_000_000,
    maxPagesPerFile: 10,
    color: "any",
    paper: "any",
    combine: "file_per_item",
    source: { url: "https://example.gov/uscis", checkedAt: "2026-01-02" },
  },
  {
    id: "tw-gov-upload",
    edition: "intl",
    country: "TW",
    name: "Government portal & co",
    formats: ["pdf"],
    maxFileBytes: 2_000_000,
    maxTotalBytes: 5_000_000,
    color: "grayscale",
    dpi: { min: 200, max: 300 },
    paper: "A4",
    combine: "single_file",
    source: { url: null, checkedAt: null },
  },
];

/** Where the pages of a test live. */
export const PLACED = { SITE_URL: "https://tools.example.org", APP_URL: "https://scan.example.org/" };

/** As in the regions package: no edition has an address yet, and what stands there must reach no page. */
const profile = (domain: string | undefined) =>
  ({ domains: { app: `app.${domain ?? "pending.invalid"}`, tools: domain ?? "pending.invalid" }, domainsArePlaceholders: !domain }) as unknown as ReturnType<RegionsApi["getRegionProfile"]>;

export function mockRegions(overrides: Partial<{ specs: unknown[]; presets: unknown[]; domain: string }> = {}): RegionsApi {
  return {
    getRegionProfile: () => profile(overrides.domain),
    listIdPhotoSpecs: () => (overrides.specs ?? SPECS) as IdPhotoSpec[],
    listDestinationPresets: () => (overrides.presets ?? PRESETS) as DestinationPreset[],
  };
}
