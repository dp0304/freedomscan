/**
 * Time helpers. Days and months here are those of UTC: quotas, names of files. Which day it is for a person, and when it
 * is nine in the morning there, depends on where they are (`dayIn`, `atHour`; services/days.ts knows the place).
 */

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export const DAY_MS = 86_400_000;

export function iso(d: Date): string {
  return d.toISOString();
}

export function addMs(d: Date, ms: number): Date {
  return new Date(d.getTime() + ms);
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

export function addMonths(d: Date, months: number): Date {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + months);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

/** `YYYY-MM-DD` (UTC). */
export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** `YYYY-MM` (UTC) — billing/usage period key. */
export function monthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

export function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

export function startOfNextDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
}

/** Parses `YYYY-MM-DD` as UTC midnight. */
export function parseIsoDate(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

export function isPast(isoString: string | null | undefined, now: Date): boolean {
  return !!isoString && Date.parse(isoString) <= now.getTime();
}

const wallClocks = new Map<string, Intl.DateTimeFormat>();

/** Kept: making one takes a hundred times as long as reading it. */
function wallClock(zone: string): Intl.DateTimeFormat {
  let clock = wallClocks.get(zone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", { timeZone: zone, calendar: "gregory", numberingSystem: "latn", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    wallClocks.set(zone, clock);
  }
  return clock;
}

/** Whether it is the name of a time zone ("Asia/Taipei"). */
export function isTimeZone(name: string): boolean {
  try {
    return Boolean(wallClock(name));
  } catch {
    return false;
  }
}

/** That of this machine. Not every system calls it by a name ("CST-8", or nothing at all): then as far as it is from UTC now. */
export function ownTimeZone(): string {
  const name = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (name && isTimeZone(name)) return name;
  const east = -new Date().getTimezoneOffset();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${east < 0 ? "-" : "+"}${two(Math.floor(Math.abs(east) / 60))}:${two(Math.abs(east) % 60)}`;
}

/** What the clock on the wall shows there, written as if it hung in Greenwich. */
function shown(zone: string, at: Date): Date {
  const part = Object.fromEntries(wallClock(zone).formatToParts(at).map((p) => [p.type, Number(p.value)]));
  return new Date(Date.UTC(part["year"]!, part["month"]! - 1, part["day"]!, part["hour"]!, part["minute"]!, part["second"]!));
}

/** `YYYY-MM-DD`: which day it is there. */
export function dayIn(zone: string, at: Date): string {
  return isoDate(shown(zone, at));
}

/** When it is `hour` o'clock there on that day. Clocks are changed at night: the second look finds what counts by then. */
export function atHour(day: string, hour: number, zone: string): Date {
  const wanted = parseIsoDate(day).getTime() + hour * 3_600_000;
  let at = new Date(wanted);
  for (let look = 0; look < 2; look++) at = new Date(at.getTime() + wanted - shown(zone, at).getTime());
  return at;
}
