/**
 * Runtime registry of shared catalogs. `@freedomscan/i18n` registers all ten at import time;
 * `@freedomscan/i18n/core` starts empty and fills it through `loadCatalog(locale)`.
 */
import type { Locale } from "@freedomscan/schema";

export type CatalogMessages = Readonly<Record<string, string>>;

const loaded = new Map<Locale, CatalogMessages>();

export function registerCatalog(locale: Locale, messages: CatalogMessages): void {
  loaded.set(locale, messages);
}

export function loadedCatalog(locale: Locale): CatalogMessages | undefined {
  return loaded.get(locale);
}

export function isCatalogLoaded(locale: Locale): boolean {
  return loaded.has(locale);
}
