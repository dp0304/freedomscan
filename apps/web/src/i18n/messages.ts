import type { Locale } from "@freedomscan/schema";
import enCore, { type CoreKey } from "./locales/en/core.ts";
import enTools, { type ToolsKey } from "./locales/en/tools.ts";
import enSettings, { type SettingsKey } from "./locales/en/settings.ts";
import { loadCatalog } from "@freedomscan/i18n/core";
import type { Messages } from "./translator.ts";

type DomainNamespace = "docType" | "field" | "folder" | "use" | "shortcut" | "sync" | "permission" | "plan" | "storage" | "mode" | "reminder";
/** Shared-catalog keys (from @freedomscan/i18n, with local fallbacks in domain.ts). */
export type DomainKey = `${DomainNamespace}.${string}`;
export type AppKey = CoreKey | ToolsKey | SettingsKey;
export type MessageKey = AppKey | DomainKey;

export const enMessages: Messages = { ...enCore, ...enTools, ...enSettings };

/**
 * App strings for `locale`, plus the shared @freedomscan/i18n catalog (document types, fields,
 * folders…) for it and for the English fallback. Each catalog is its own chunk; English app
 * strings are bundled, zh-Hant / zh-Hans load on demand. Call before rendering in a locale.
 */
export async function loadAppMessages(locale: Locale): Promise<Messages> {
  const shared = Promise.all([loadCatalog("en"), loadCatalog(locale)]).catch(() => undefined); // labels fall back locally
  const [app] = await Promise.all([appMessages(locale), shared]);
  return app;
}

async function appMessages(locale: Locale): Promise<Messages> {
  switch (locale) {
    case "en":
      return enMessages;
    case "zh-Hant":
      return (await import("./locales/zh-Hant/index.ts")).default;
    case "zh-Hans":
      return (await import("./locales/zh-Hans/index.ts")).default;
    default:
      // ja, ko, es, pt, fr, de, it: app strings fall back to English in this first pass.
      return {};
  }
}
