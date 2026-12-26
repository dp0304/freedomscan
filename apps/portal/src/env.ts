import type { Edition, RegionCode } from "@freedomscan/schema";

/** Runtime configuration of the portal. One build serves one region (architecture §4). */
export interface PortalEnv {
  /** API origin without trailing slash; `null` when no server is configured. */
  apiBaseUrl: string | null;
  region: RegionCode;
  edition: Edition;
  /** Fixture data, nothing is sent anywhere (`?demo=1`, or no API configured). */
  demo: boolean;
  /** Website the footer leads to; `null` → plain text. */
  siteUrl: string | null;
  privacyUrl: string | null;
  /** CN edition footer, required for mainland-China websites (§9.4). */
  icpNumber: string | null;
}

export interface RawEnv {
  VITE_API_BASE_URL?: string;
  VITE_REGION?: string;
  VITE_SITE_URL?: string;
  VITE_ICP_NUMBER?: string;
  VITE_PRIVACY_URL?: string;
  VITE_DISABLE_DEMO?: string;
}

const REGIONS: readonly RegionCode[] = ["intl-us", "intl-eu", "cn"];

function clean(v: string | undefined): string | null {
  const s = (v ?? "").trim();
  return s ? s.replace(/\/+$/, "") : null;
}

function asRegion(v: string | null | undefined): RegionCode | null {
  return v && (REGIONS as readonly string[]).includes(v) ? (v as RegionCode) : null;
}

/** What the server that sends the page has written into it (`services/server`, routes/site.ts): the build doesn't know whose server it is. */
export function served(page: Document): { privacyUrl: string | null } {
  const address = clean(page.querySelector<HTMLMetaElement>('meta[name="freedomscan:privacy"]')?.content);
  return { privacyUrl: address && /^https?:\/\//i.test(address) ? address : null };
}

/**
 * Reads build-time env + URL query. In demo mode `?region=cn` previews the CN edition
 * (extraction codes, phone verification, consent, zh-Hans) without a rebuild.
 */
export function readEnv(raw: RawEnv, search: string, origin = "", page: Pick<PortalEnv, "privacyUrl"> = { privacyUrl: null }): PortalEnv {
  const q = new URLSearchParams(search);
  // "/": the server that this page itself comes from (services/server, SITE_DIR).
  const own = raw.VITE_API_BASE_URL?.trim() === "/";
  const apiBaseUrl = own ? origin : clean(raw.VITE_API_BASE_URL);
  const demoAllowed = raw.VITE_DISABLE_DEMO !== "true";
  const demo = apiBaseUrl === null || (demoAllowed && q.get("demo") === "1");
  const builtRegion = asRegion(clean(raw.VITE_REGION)) ?? "intl-us";
  const region = demo ? (asRegion(q.get("region")) ?? builtRegion) : builtRegion;
  const edition: Edition = region === "cn" ? "cn" : "intl";
  const siteUrl = clean(raw.VITE_SITE_URL);
  return {
    apiBaseUrl,
    region,
    edition,
    demo,
    siteUrl,
    // What we promise is not what the people behind another server promise.
    privacyUrl: page.privacyUrl ?? clean(raw.VITE_PRIVACY_URL) ?? (siteUrl && !own ? `${siteUrl}/privacy` : null),
    icpNumber: edition === "cn" ? clean(raw.VITE_ICP_NUMBER) : null,
  };
}
