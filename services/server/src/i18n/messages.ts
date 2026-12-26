import { formatMessage, type Params } from "@freedomscan/i18n";
import type { Locale } from "@freedomscan/schema";
import { CATALOGS } from "./catalogs/index.ts";
import type { MessageKey } from "./catalogs/en.ts";

export type { MessageKey };

/** One of the server's own texts. The format is that of @freedomscan/i18n: `{name}`, `{count, plural, one {…} other {…}}`. */
export function t(locale: Locale | undefined, key: MessageKey, params: Params = {}): string {
  const known = locale && CATALOGS[locale] ? locale : "en";
  return formatMessage(CATALOGS[known][key], known, params);
}
