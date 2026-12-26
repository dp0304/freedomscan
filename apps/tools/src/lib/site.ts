import type { Edition, Locale } from "@freedomscan/schema";
import { SITE_LOCALES } from "../i18n/locales.ts";

/**
 * Build-time site configuration. Two builds from one codebase (§4.1):
 * - intl (default): 10 languages.
 * - cn (`EDITION=cn`): zh-Hans only, for a mainland domain (ICP filing), no foreign services at all
 *   (there are none in either build: no CDNs, fonts, analytics).
 * Where the site lives and where the web app is, only whoever publishes it knows: `SITE_URL`, `APP_URL`.
 */
export interface SiteConfig {
  edition: Edition;
  /** Absolute origin without trailing slash, e.g. "https://tools.example.org". */
  origin: string;
  locales: readonly Locale[];
  defaultLocale: Locale;
  /** Where "Save it to your free library" / "Get the app" lead (the web app). null = nowhere: then no page offers it. */
  appUrl: string | null;
  /** Public repository (AGPL §13 source offer). null = not configured yet. */
  sourceUrl: string | null;
  /** Mainland sites must show their ICP filing number in the footer (§9.4). */
  showIcp: boolean;
  /** ICP filing number once issued, e.g. "京ICP备00000000号"; null = pending. */
  icpNumber: string | null;
}

export type Env = Record<string, string | undefined>;

export interface ProfileDomains {
  app?: string;
  tools?: string;
}

/** Without an address of its own a site says it lives where `astro preview` shows it: never where somebody else could be. */
export const LOCAL_ORIGIN = "http://localhost:4321";

export function normalizeOrigin(value: string): string {
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  const url = new URL(withScheme);
  return `${url.protocol}//${url.host}`;
}

export function resolveSiteConfig(env: Env, domains: ProfileDomains | null = null): SiteConfig {
  const edition: Edition = (env.EDITION ?? "").toLowerCase() === "cn" ? "cn" : "intl";
  const origin = normalizeOrigin(env.SITE_URL || domains?.tools || LOCAL_ORIGIN);
  const app = env.APP_URL || domains?.app;
  const locales: readonly Locale[] = edition === "cn" ? ["zh-Hans"] : SITE_LOCALES;
  return {
    edition,
    origin,
    locales,
    defaultLocale: edition === "cn" ? "zh-Hans" : "en",
    appUrl: app ? normalizeOrigin(app) : null,
    sourceUrl: (env.SOURCE_URL ?? "https://github.com/dp0304/freedomscan") || null,
    showIcp: edition === "cn",
    icpNumber: env.ICP_NUMBER ? env.ICP_NUMBER : null,
  };
}

/** process.env without depending on Node typings (this module is shared with browser code). */
export function readEnv(): Env {
  const proc = (globalThis as { process?: { env?: Env } }).process;
  return proc?.env ?? {};
}
