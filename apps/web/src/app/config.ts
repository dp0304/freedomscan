import { editionOf, REGION_CODES, type Edition, type RegionCode } from "@freedomscan/schema";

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
  const region = REGION_CODES.find((code) => code === env("VITE_REGION")) ?? "intl-us";
  let apiBaseUrl = env("VITE_API_BASE_URL") ?? null;
  // A server that brings this page along (services/server, SITE_DIR), by whatever address somebody opened it.
  if (apiBaseUrl === "/") apiBaseUrl = location.origin;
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

/** A machine at home or in the office: 192.168.1.20, nas, nas.local. Hardly any of those has a certificate. */
function isNearby(host: string): boolean {
  if (host.startsWith("[") || !host.includes(".")) return true;
  if (/\.(localhost|local|lan|home|internal|arpa)$/i.test(host)) return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  // The last range is that of private networks such as Tailscale.
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128);
}

/** What somebody types as the address of their server. Without http:// or https:// it is the one that is likely to answer. */
export function normalizeServerUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const typed = /^https?:\/\//i.test(trimmed);
    const url = new URL(typed ? trimmed : `http://${trimmed}`);
    if (!url.hostname || /[^\w.:[\]-]/.test(url.hostname)) return null;
    const scheme = typed || isNearby(url.hostname) ? url.protocol : "https:";
    return `${scheme}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}
