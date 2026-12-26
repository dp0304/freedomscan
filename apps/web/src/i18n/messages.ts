import type { Locale } from "@freedomscan/schema";
import type { CoreKey } from "./locales/en/core.ts";
import type { ToolsKey } from "./locales/en/tools.ts";
import type { PapersKey } from "./locales/en/papers.ts";
import type { PicturesKey } from "./locales/en/pictures.ts";
import type { SettingsKey } from "./locales/en/settings.ts";
import type { FormsKey } from "./locales/en/forms.ts";
import type { CompareKey } from "./locales/en/compare.ts";
import type { AloudKey } from "./locales/en/aloud.ts";
import type { RulesKey } from "./locales/en/rules.ts";
import { loadCatalog } from "@freedomscan/i18n/core";

export type Messages = Record<string, string>;

type DomainNamespace = "docType" | "field" | "folder" | "use" | "shortcut" | "sync" | "permission" | "plan" | "storage" | "mode" | "reminder";
/** Keys of the shared catalog in @freedomscan/i18n. */
export type DomainKey = `${DomainNamespace}.${string}`;
export type AppKey = CoreKey | ToolsKey | PapersKey | PicturesKey | SettingsKey | FormsKey | CompareKey | AloudKey | RulesKey;
export type MessageKey = AppKey | DomainKey;

/** App strings by language, each a chunk of its own. Every one has all keys, so nobody loads two. */
const OWN: Partial<Record<Locale, () => Promise<{ default: Messages }>>> = {
  en: () => import("./locales/en/index.ts"),
  "zh-Hant": () => import("./locales/zh-Hant/index.ts"),
  "zh-Hans": () => import("./locales/zh-Hans/index.ts"),
};

/** The language the app's own strings are in: ja, ko, es, pt, fr, de and it show the English ones for now. */
export const appLanguage = (locale: Locale): Locale => (OWN[locale] ? locale : "en");

/**
 * App strings for `locale`, plus the shared @freedomscan/i18n catalog (document types, fields,
 * folders…) for it. That one has all keys in every language, so the English one is only asked for in the
 * place of one that did not come. Call before rendering in a locale.
 */
export async function loadAppMessages(locale: Locale): Promise<Messages> {
  const shared = loadCatalog(locale).catch(() => loadCatalog("en")).catch(() => undefined); // offline before the first load: labels show their English names
  const [app] = await Promise.all([OWN[appLanguage(locale)]!(), shared]);
  return app.default;
}
