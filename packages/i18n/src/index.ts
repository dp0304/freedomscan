/**
 * @freedomscan/i18n — full entry: the whole core API with all ten shared catalogs registered
 * at import time, so every lookup is synchronous.
 *
 * Bundle-size-sensitive clients (web portal) should import `@freedomscan/i18n/core` instead and
 * call `await loadCatalog(locale)` before rendering; see core.ts.
 */
import type { Locale } from "@freedomscan/schema";
import { CATALOGS, en, type Catalog } from "./catalogs/index.ts";
import { registerCatalog } from "./registry.ts";

export * from "./core.ts";
export { CATALOGS, en, type Catalog };

for (const [locale, messages] of Object.entries(CATALOGS) as [Locale, Catalog][]) registerCatalog(locale, messages);
