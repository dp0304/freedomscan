import type { Locale } from "@freedomscan/schema";

/** Time zones as people call them. The server keeps the name the browser gives ("Asia/Taipei"). */

const part = (locale: string, zone: string, timeZoneName: Intl.DateTimeFormatOptions["timeZoneName"], at = new Date()): string =>
  new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? zone;

/** Where this device is; undefined when the browser can't say (or says "Etc/Unknown"). */
export function deviceZone(): string | undefined {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone === "Etc/Unknown" ? undefined : zone;
}

/** Whether clocks show the same there, now and in half a year: "Asia/Calcutta" and "Asia/Kolkata" are one place. */
export function sameClock(a: string, b: string): boolean {
  const now = Date.now();
  return a === b || [now, now + 183 * 86_400_000].every((at) => part("en", a, "longOffset", new Date(at)) === part("en", b, "longOffset", new Date(at)));
}

/** "Taiwan Time", "多伦多时间": by the place, since "Eastern Time" is at home in fifty. */
export function zoneName(zone: string, locale: Locale): string {
  // Some are only letters: in America for Americans ("ET"), in Europe for the British ("CET"), and never both.
  const name = (locale === "en" ? ["en", "en-GB"] : [locale]).map((l) => part(l, zone, "shortGeneric")).find((n) => !/^[A-Z]{2,5}$/.test(n));
  if (name) return name;
  const place = zone.split("/").pop()!.replaceAll("_", " ");
  return part(locale, zone, "longGeneric") + (/^(zh|ja)/.test(locale) ? `（${place}）` : ` (${place})`);
}

/** What the clock on the wall shows there. */
export const timeThere = (zone: string, locale: Locale, at = new Date()): string => new Intl.DateTimeFormat(locale, { timeZone: zone, timeStyle: "short" }).format(at);

/** All of them from west to east, as choices of a list; `has` is among them, even when this browser calls it otherwise. */
export function zoneChoices(locale: Locale, has: string): { value: string; label: string }[] {
  const all = Intl.supportedValuesOf("timeZone");
  const minutes = (offset: string): number => {
    const m = /([+-])(\d+):(\d+)/.exec(offset);
    return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  };
  return [...new Set([has, ...all])]
    .map((value) => ({ value, east: minutes(part("en", value, "longOffset")), name: zoneName(value, locale) }))
    .sort((a, b) => a.east - b.east || a.name.localeCompare(b.name, locale))
    .map(({ value, name }) => ({ value, label: `${part("en", value, "shortOffset").replace("-", "−")} · ${name}` }));
}
