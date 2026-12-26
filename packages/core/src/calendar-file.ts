/** Days for the calendars of other apps (RFC 5545): a file to add, or a feed they fetch themselves. */
import type { LeadTime } from "@freedomscan/schema";
import { leadTimeDate } from "./reminders.ts";
import { addDays, isoToUtcMs } from "./util/dates.ts";

export interface CalendarDay {
  /** Stays the same for the same reminder: a calendar replaces what it has under this id. */
  id: string;
  day: string;
  title: string;
  note?: string;
  url?: string;
  /** When the calendar is to say so, besides showing the day. */
  leadTimes?: readonly LeadTime[];
}

/** At nine in the morning, as the app itself: counted from the midnight a whole day begins with. */
const HOUR = 9;

const plain = (s: string): string => s.replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
const compact = (iso: string): string => iso.replace(/-/g, "");

function trigger(day: string, lead: LeadTime): string {
  const before = Math.round((isoToUtcMs(day) - isoToUtcMs(leadTimeDate(day, lead))) / 86_400_000);
  if (before <= 0) return `PT${HOUR}H`;
  return before === 1 ? `-PT${24 - HOUR}H` : `-P${before - 1}DT${24 - HOUR}H`;
}

export function calendarFile(days: readonly CalendarDay[], opts: { now: Date; host: string; /** Of the calendar, when it is one to subscribe to. */ name?: string }): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Freedomscan//Reminders//EN", "CALSCALE:GREGORIAN"];
  if (opts.name) lines.push("METHOD:PUBLISH", `X-WR-CALNAME:${plain(opts.name)}`);
  const stamp = opts.now.toISOString().replace(/[-:]|\.\d+/g, "");
  for (const d of days) {
    lines.push("BEGIN:VEVENT", `UID:${d.id}@${opts.host}`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${compact(d.day)}`, `DTEND;VALUE=DATE:${compact(addDays(d.day, 1))}`, `SUMMARY:${plain(d.title)}`);
    if (d.note) lines.push(`DESCRIPTION:${plain(d.note)}`);
    if (d.url) lines.push(`URL:${d.url}`);
    lines.push("TRANSP:TRANSPARENT");
    for (const at of new Set((d.leadTimes ?? []).map((lead) => trigger(d.day, lead)))) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${plain(d.title)}`, `TRIGGER:${at}`, "END:VALARM");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map((l) => `${folded(l)}\r\n`).join("");
}

/** Lines may have 75 bytes; the rest goes on in the next one, behind a space. */
function folded(line: string): string {
  let out = "";
  let room = 75;
  for (const ch of line) {
    const code = ch.codePointAt(0)!;
    const bytes = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes > room) {
      out += "\r\n ";
      room = 74;
    }
    out += ch;
    room -= bytes;
  }
  return out;
}
