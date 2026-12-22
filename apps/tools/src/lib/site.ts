import type { Edition, Locale } from "@freedomscan/schema";
import { SITE_LOCALES } from "../i18n/locales.ts";

/**
 * Build-time site configuration. Two builds from one codebase (§4.1):
 * - intl (default): 10 languages on the international domain.
 * - cn (`EDITION=cn`): zh-Hans only, mainland domain (placeholder until chosen + ICP filed),
 *   no foreign services at all (there are none in either build: no CDNs, fonts, analytics).
 */
export interface SiteConfig {
  edition: Edition;
  /** Absolute origin without trailing slash, e.g. "https://freedomscan.app". */
  origin: string;
  locales: readonly Locale[];
  defaultLocale: Locale;
  /** Where "Save it to your free library" / "Get the app" lead (the web app). */
  appUrl: string;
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

/** Placeholders used until the lead / regions profile provides real domains. */
export const DEFAULT_ORIGINS = {
  intl: { tools: "https://freedomscan.app", app: "https://app.freedomscan.app" },
  // RFC 2606 reserved name: obviously a placeholder until the mainland domain is chosen (§4.1).
  cn: { tools: "https://tools.cn-domain-pending.example", app: "https://app.cn-domain-pending.example" },
} as const;

export function normalizeOrigin(value: string): string {
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  const url = new URL(withScheme);
  return `${url.protocol}//${url.host}`;
}

export function resolveSiteConfig(env: Env, domains: ProfileDomains | null = null): SiteConfig {
  const edition: Edition = (env.EDITION ?? "").toLowerCase() === "cn" ? "cn" : "intl";
  const defaults = DEFAULT_ORIGINS[edition];
  const origin = normalizeOrigin(env.SITE_URL || domains?.tools || defaults.tools);
  const appUrl = normalizeOrigin(env.APP_URL || domains?.app || defaults.app);
  const locales: readonly Locale[] = edition === "cn" ? ["zh-Hans"] : SITE_LOCALES;
  return {
    edition,
    origin,
    locales,
    defaultLocale: edition === "cn" ? "zh-Hans" : "en",
    appUrl,
    sourceUrl: env.SOURCE_URL ? env.SOURCE_URL : null,
    showIcp: edition === "cn",
    icpNumber: env.ICP_NUMBER ? env.ICP_NUMBER : null,
  };
}

/** process.env without depending on Node typings (this module is shared with browser code). */
export function readEnv(): Env {
  const proc = (globalThis as { process?: { env?: Env } }).process;
  return proc?.env ?? {};
}
