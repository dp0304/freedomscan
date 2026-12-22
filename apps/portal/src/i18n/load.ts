/**
 * Portal catalogs + locale choice. Loaded lazily (its own chunk, fetched in parallel with the page).
 *
 * First paint uses the built-in ICU-lite formatter (tests prove it renders every portal message
 * exactly like @freedomscan/i18n). The shared library itself is fetched after the page is up
 * (`loadSharedI18n`, see App.tsx) via the catalog-free `@freedomscan/i18n/core` entry (~8 KB gzip;
 * the portal passes its own messages, so no shared catalog is fetched). When it arrives and passes
 * the probe below it takes over; any failure or mismatch keeps the built-in one.
 */
import type * as sharedI18n from "@freedomscan/i18n/core";
import type { Edition, Locale } from "@freedomscan/schema";
import { formatMessage, type Params } from "./format.ts";
import { en, type Catalog, type MessageKey } from "./messages/en.ts";
import { zhHans } from "./messages/zh-Hans.ts";
import { zhHant } from "./messages/zh-Hant.ts";
import { isPortalLocale, localesFor, type PortalI18n, type PortalLocale } from "./types.ts";

export const CATALOGS: Record<PortalLocale, Catalog> = { en, "zh-Hant": zhHant, "zh-Hans": zhHans };

/** The subset of @freedomscan/i18n the portal uses (injectable for tests). */
export interface SharedI18n {
  createTranslator: typeof sharedI18n.createTranslator;
  negotiateLocale: typeof sharedI18n.negotiateLocale;
  formatDate: typeof sharedI18n.formatDate;
  formatBytes: typeof sharedI18n.formatBytes;
}

const PREFIX = "portal.";
const PROBE_KEY = `${PREFIX}__probe`;
const PROBE = "{count, plural, one {{count} {name} one} other {{count} {name} other}}";

function warn(msg: string, e?: unknown) {
  if (import.meta.env?.DEV) console.warn(`[portal i18n] ${msg}`, e ?? "");
}

/** Built-in negotiation: zh-TW/HK/MO/Hant → zh-Hant; other zh → zh-Hans; else base language. */
export function fallbackNegotiate(requested: readonly string[], available: readonly PortalLocale[]): PortalLocale {
  for (const raw of requested) {
    const tag = raw.toLowerCase();
    if (tag.startsWith("zh")) {
      const hant = /hant|-tw|-hk|-mo/.test(tag);
      const pick: PortalLocale = hant ? "zh-Hant" : "zh-Hans";
      if (available.includes(pick)) return pick;
      continue;
    }
    const base = tag.split(/[-_]/)[0];
    const hit = available.find((l) => l.toLowerCase() === base);
    if (hit) return hit;
  }
  return available[0]!;
}

/**
 * `?lang=` override → CN edition default (zh-Hans) → library negotiation → built-in negotiation.
 * Only locales with a complete portal catalog are offered, so pages are never half-translated.
 */
export function chooseLocale(
  edition: Edition,
  requested: readonly string[],
  override: string | null,
  lib: Pick<SharedI18n, "negotiateLocale"> | null = null,
): PortalLocale {
  const available = localesFor(edition);
  if (isPortalLocale(override) && available.includes(override)) return override;
  if (edition === "cn") return "zh-Hans";
  if (!lib) return fallbackNegotiate(requested, available);
  try {
    const picked = lib.negotiateLocale(requested, available as readonly Locale[]);
    if (isPortalLocale(picked) && available.includes(picked)) return picked;
  } catch (e) {
    warn("negotiateLocale unavailable, using built-in", e);
  }
  return fallbackNegotiate(requested, available);
}

function prefixed(c: Catalog): Record<string, string> {
  const out: Record<string, string> = { [PROBE_KEY]: PROBE };
  for (const [k, v] of Object.entries(c)) out[PREFIX + k] = v;
  return out;
}

/** Library translator only if it renders our catalog exactly like the documented ICU-lite subset. */
function libraryTranslate(locale: PortalLocale, lib: SharedI18n): ((key: MessageKey, params?: Params) => string) | null {
  try {
    const extra: Partial<Record<Locale, Record<string, string>>> = { en: prefixed(en) };
    extra[locale] = prefixed(CATALOGS[locale]);
    const tr = lib.createTranslator(locale, extra);
    const sample: MessageKey = "inbox.title";
    for (const n of [1, 2]) {
      const want = formatMessage(PROBE, { count: n, name: "x" }, locale);
      if (tr.t(PROBE_KEY, { count: n, name: "x" }) !== want) {
        warn(`library plural output differs from the catalog syntax; using built-in formatter`);
        return null;
      }
    }
    if (tr.t(PREFIX + sample, { owner: "x" }) !== formatMessage(CATALOGS[locale][sample], { owner: "x" }, locale)) {
      warn("library interpolation differs; using built-in formatter");
      return null;
    }
    return (key, params) => tr.t(PREFIX + key, params);
  } catch (e) {
    warn("createTranslator unavailable, using built-in formatter", e);
    return null;
  }
}

/** The shared library, as its own lazy chunk (null when it can't be loaded). */
export function loadSharedI18n(): Promise<SharedI18n | null> {
  return import("@freedomscan/i18n/core").then(
    (m) => m,
    (e: unknown) => {
      warn("could not load @freedomscan/i18n", e);
      return null;
    },
  );
}

export function createPortalI18n(locale: PortalLocale, edition: Edition, lib: SharedI18n | null = null): PortalI18n {
  const catalog = CATALOGS[locale];
  const viaLib = lib ? libraryTranslate(locale, lib) : null;
  const t = viaLib ?? ((key: MessageKey, params?: Params) => formatMessage(catalog[key] ?? en[key] ?? key, params, locale));
  return {
    locale,
    available: localesFor(edition),
    engine: viaLib ? "library" : "fallback",
    t,
    formatDate(date, style = "medium") {
      try {
        const s = lib?.formatDate(date, locale as Locale, { style });
        if (typeof s === "string" && s) return s;
      } catch {
        /* fall through */
      }
      const d = typeof date === "string" ? new Date(date) : date;
      return new Intl.DateTimeFormat(locale, { dateStyle: style }).format(d);
    },
    formatBytes(bytes) {
      try {
        const s = lib?.formatBytes(bytes, locale as Locale);
        if (typeof s === "string" && s) return s;
      } catch {
        /* fall through */
      }
      const mb = bytes / (1024 * 1024);
      return `${new Intl.NumberFormat(locale, { maximumFractionDigits: mb < 10 ? 1 : 0 }).format(mb)} MB`;
    },
  };
}

export interface I18nModule {
  chooseLocale: typeof chooseLocale;
  createPortalI18n: typeof createPortalI18n;
  loadSharedI18n: typeof loadSharedI18n;
}
