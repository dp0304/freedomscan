import { editionOf, RegionCode, type Edition } from "@freedomscan/schema";

export interface AppConfig {
  /** Default server (Freedomscan Cloud for this region). null = local mode only. */
  apiBaseUrl: string | null;
  region: RegionCode;
  edition: Edition;
}

const SERVER_KEY = "fs.server";

function env(name: string): string | undefined {
  const value = (import.meta.env as Record<string, string | undefined>)[name];
  return value && value.trim() ? value.trim() : undefined;
}

/** Build-time config (VITE_API_BASE_URL, VITE_REGION) + a server the user picked (self-hosting). */
export function readConfig(): AppConfig {
  const parsed = RegionCode.safeParse(env("VITE_REGION") ?? "intl-us");
  const region = parsed.success ? parsed.data : "intl-us";
  let apiBaseUrl = env("VITE_API_BASE_URL") ?? null;
  try {
    const custom = localStorage.getItem(SERVER_KEY);
    if (custom) apiBaseUrl = custom;
  } catch {
    // Storage blocked (private mode) — use the default.
  }
  return { apiBaseUrl, region, edition: editionOf(region) };
}

/** Remembers a self-hosted / custom server URL (Sign in › "Use my own server"). */
export function saveServerUrl(url: string | null): void {
  try {
    if (url) localStorage.setItem(SERVER_KEY, url.replace(/\/+$/, ""));
    else localStorage.removeItem(SERVER_KEY);
  } catch {
    // ignore
  }
}

export function normalizeServerUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}
