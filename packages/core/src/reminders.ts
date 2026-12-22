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
 * come from DEFAULT_REMINDER_LEAD_TIMES; kinds in REMINDERS_OFF_BY_DEFAULT start disabled.
 */
export function generateReminders(doc: Pick<DocumentMeta, "type" | "fields" | "documentDate">, opts: { now?: Date; utcOffsetMinutes?: number } = {}): ReminderSpec[] {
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
    out.push({
      kind: def.reminder,
      fieldKey: def.key,
      dueDate: due,
      leadTimes: (DEFAULT_REMINDER_LEAD_TIMES[def.reminder] ?? []).map((l) => ({ ...l })),
      enabled: !REMINDERS_OFF_BY_DEFAULT.has(def.reminder),
    });
  }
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
 * Next notification time for a reminder (earliest lead time still in the future), or null. Fires at
 * `hour` (default 9:00) local time — the device's zone unless `utcOffsetMinutes` is given.
 */
export function nextFireDate(spec: ReminderSpec, now: Date = new Date(), opts: { hour?: number; utcOffsetMinutes?: number } = {}): Date | null {
  if (spec.enabled === false || !isIsoDate(spec.dueDate)) return null;
  const hour = opts.hour ?? 9;
  const leads = spec.leadTimes?.length ? spec.leadTimes : [{ days: 0 }];
  let best: Date | null = null;
  for (const lead of leads) {
    const at = instant(leadTimeDate(spec.dueDate, lead), hour, opts.utcOffsetMinutes);
    if (at.getTime() > now.getTime() && (!best || at.getTime() < best.getTime())) best = at;
  }
  return best;
}
