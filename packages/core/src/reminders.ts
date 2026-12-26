/** Reminders from extracted fields (§8.15). Months are calendar months ("9 and 6 months before expiry"). */
import {
  DEFAULT_REMINDER_LEAD_TIMES,
  DOCUMENT_FIELDS,
  REMINDERS_OFF_BY_DEFAULT,
  type DocumentMeta,
  type LeadTime,
  type ReminderSpec,
} from "@freedomscan/schema";
import { addDays, addMonths, isIsoDate, localIsoDate, parseIso } from "./util/dates.ts";

function dueOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.includes("/") ? value.split("/")[1]! : value;
  return isIsoDate(v) ? v : null;
}

/**
 * One reminder per reminder-capable field (App. A) with a date that is today or later. Lead times
 * come from DEFAULT_REMINDER_LEAD_TIMES; kinds in REMINDERS_OFF_BY_DEFAULT start disabled. `before`:
 * the reminders the document has; what the user turned off, or wants to know earlier, stays that way.
 */
export function generateReminders(
  doc: Pick<DocumentMeta, "type" | "fields" | "documentDate">,
  opts: { now?: Date; utcOffsetMinutes?: number; before?: readonly Pick<ReminderSpec, "kind" | "fieldKey" | "leadTimes" | "enabled">[] } = {},
): ReminderSpec[] {
  const today = localIsoDate(opts.now ?? new Date(), opts.utcOffsetMinutes);
  const out: ReminderSpec[] = [];
  const seen = new Set<string>();
  for (const def of DOCUMENT_FIELDS[doc.type] ?? []) {
    if (!def.reminder) continue;
    const field = (doc.fields ?? []).find((f) => f.key === def.key);
    const due = dueOf(field?.value);
    if (!due || due < today) continue;
    const k = `${def.reminder}|${due}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const own = opts.before?.find((r) => r.kind === def.reminder && r.fieldKey === def.key);
    out.push({
      kind: def.reminder,
      fieldKey: def.key,
      dueDate: due,
      leadTimes: (own?.leadTimes.length ? own.leadTimes : (DEFAULT_REMINDER_LEAD_TIMES[def.reminder] ?? [])).map((l) => ({ ...l })),
      enabled: own ? own.enabled !== false : !REMINDERS_OFF_BY_DEFAULT.has(def.reminder),
    });
  }
  return out;
}

type WithReminders = Pick<DocumentMeta, "type" | "fields" | "documentDate" | "reminders">;

/** The user's own: no date on the paper calls for it. */
const isOwn = (r: Pick<ReminderSpec, "kind" | "fieldKey">): boolean => r.kind === "custom" || !r.fieldKey;

/**
 * The reminders of a document after a change. Those from its dates follow the dates, and what was set on them (off, how
 * early) stays; the user's own stay as they are. `wanted`: the list as somebody has just made it, instead of the one before.
 */
export function remindersAfter(prev: WithReminders, next: Pick<DocumentMeta, "type" | "fields" | "documentDate">, opts: { now?: Date; utcOffsetMinutes?: number; wanted?: readonly ReminderSpec[] } = {}): ReminderSpec[] {
  const wanted = opts.wanted ?? prev.reminders;
  const value = (d: Pick<DocumentMeta, "fields">, key: string): string => JSON.stringify((d.fields ?? []).find((f) => f.key === key)?.value ?? null);
  const same = (list: readonly ReminderSpec[], r: ReminderSpec): ReminderSpec | undefined => list.find((x) => x.kind === r.kind && x.fieldKey === r.fieldKey);
  // A date that is as it was keeps its reminder, also when the day has passed: it is part of what the document tells.
  const kept = prev.reminders
    .filter((r) => !isOwn(r) && next.type === prev.type && value(next, r.fieldKey!) === value(prev, r.fieldKey!))
    .map((r) => ({ ...r, ...same(wanted, r), dueDate: r.dueDate }));
  const due = generateReminders(next, { ...opts, before: wanted }).filter((r) => !same(kept, r));
  return [...kept, ...due, ...wanted.filter(isOwn)];
}

/**
 * Which reminder of a list became which of another: they have no ids in document.json, and an entry in somebody's
 * calendar knows its reminder by one. For every spec the one of `had` it was before, or undefined for a new one.
 */
export function matchReminders<T extends { kind: string; fieldKey?: string; title: string; dueDate: string }>(specs: readonly ReminderSpec[], had: readonly T[], documentTitle: string): (T | undefined)[] {
  const left = [...had];
  const out: (T | undefined)[] = specs.map(() => undefined);
  const words = (s: ReminderSpec): string => s.title ?? documentTitle;
  const pair = (same: (s: ReminderSpec, r: T) => boolean): void =>
    specs.forEach((s, i) => {
      if (out[i]) return;
      const at = left.findIndex((r) => same(s, r));
      if (at >= 0) out[i] = left.splice(at, 1)[0];
    });
  const both = (s: ReminderSpec, r: T): boolean => s.kind === r.kind && isOwn(s) && !r.fieldKey;
  pair((s, r) => !isOwn(s) && s.kind === r.kind && s.fieldKey === r.fieldKey);
  // The user's own: neither words nor day changed, then one of them, then whatever is left.
  pair((s, r) => both(s, r) && words(s) === r.title && s.dueDate === r.dueDate);
  pair((s, r) => both(s, r) && words(s) === r.title);
  pair((s, r) => both(s, r) && s.dueDate === r.dueDate);
  pair(both);
  return out;
}

/** The calendar date a lead time fires on. */
export function leadTimeDate(dueDate: string, lead: LeadTime): string {
  let d = dueDate;
  if (lead.months) d = addMonths(d, -lead.months);
  if (lead.days) d = addDays(d, -lead.days);
  return d;
}

function instant(iso: string, hour: number, utcOffsetMinutes?: number): Date {
  const p = parseIso(iso)!;
  if (utcOffsetMinutes === undefined) return new Date(p.y, p.m - 1, p.d, hour, 0, 0, 0);
  return new Date(Date.UTC(p.y, p.m - 1, p.d, hour, 0, 0, 0) - utcOffsetMinutes * 60_000);
}

/**
 * All notification times of a reminder that are still to come, the next one first (none when it is
 * off). It fires at `hour` (default 9:00) local time — the device's zone unless `utcOffsetMinutes` is given.
 */
export function fireDates(spec: Pick<ReminderSpec, "dueDate" | "leadTimes" | "enabled">, now: Date = new Date(), opts: { hour?: number; utcOffsetMinutes?: number } = {}): Date[] {
  if (spec.enabled === false || !isIsoDate(spec.dueDate)) return [];
  const leads = spec.leadTimes?.length ? spec.leadTimes : [{ days: 0 }];
  const at = new Set(leads.map((lead) => instant(leadTimeDate(spec.dueDate, lead), opts.hour ?? 9, opts.utcOffsetMinutes).getTime()));
  return [...at]
    .filter((t) => t > now.getTime())
    .sort((a, b) => a - b)
    .map((t) => new Date(t));
}

/** The next of them, or null. */
export function nextFireDate(spec: Pick<ReminderSpec, "dueDate" | "leadTimes" | "enabled">, now: Date = new Date(), opts: { hour?: number; utcOffsetMinutes?: number } = {}): Date | null {
  return fireDates(spec, now, opts)[0] ?? null;
}
