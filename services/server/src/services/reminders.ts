import type { Reminder, ReminderKind, ReminderSpec, LeadTime } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type ReminderRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { newId } from "../util/ids.ts";
import { addDays, iso, isoDate } from "../util/time.ts";

/** Reminders (§8.15): materialized from document.json reminder specs (or core.generateReminders). */

export function toReminder(r: ReminderRow): Reminder {
  return {
    id: r.id,
    documentId: r.document_id,
    ...(r.mistake_id ? { mistakeId: r.mistake_id } : {}),
    kind: r.kind as ReminderKind,
    title: r.title,
    ...(r.field_key ? { fieldKey: r.field_key } : {}),
    dueDate: r.due_date,
    leadTimes: parseJson<LeadTime[]>(r.lead_times, []),
    nextFireAt: r.next_fire_at,
    enabled: !!r.enabled,
    ...(r.assignees ? { assigneeAccountIds: parseJson<string[]>(r.assignees, []) } : {}),
  };
}

export function fireAt(deps: AppDeps, spec: ReminderSpec, enabled: boolean): string | null {
  if (!enabled) return null;
  const d = deps.libs.core.nextFireDate(spec, deps.clock.now());
  return d ? iso(d) : null;
}

/** Replaces a document's reminders with `specs`, keeping user edits (enabled / lead times). Call inside a tx. */
export function syncDocumentReminders(deps: AppDeps, documentId: string, accountId: string, title: string, specs: ReminderSpec[]): void {
  const now = iso(deps.clock.now());
  const existing = deps.db.all<ReminderRow>("SELECT * FROM reminders WHERE document_id = ?", documentId);
  const key = (kind: string, field: string | null | undefined) => `${kind}|${field ?? ""}`;
  const byKey = new Map(existing.map((r) => [key(r.kind, r.field_key), r]));
  const keep = new Set<string>();
  for (const spec of specs) {
    const k = key(spec.kind, spec.fieldKey);
    keep.add(k);
    const prev = byKey.get(k);
    const enabled = prev?.user_modified ? !!prev.enabled : spec.enabled !== false;
    const leadTimes = prev?.user_modified ? parseJson<LeadTime[]>(prev.lead_times, spec.leadTimes) : spec.leadTimes;
    const next = fireAt(deps, { ...spec, leadTimes }, enabled);
    if (prev) {
      deps.db.run(
        "UPDATE reminders SET title = ?, due_date = ?, lead_times = ?, enabled = ?, next_fire_at = ?, assignees = ?, updated_at = ? WHERE id = ?",
        title,
        spec.dueDate,
        JSON.stringify(leadTimes),
        enabled,
        next,
        spec.assignees ? JSON.stringify(spec.assignees) : prev.assignees,
        now,
        prev.id,
      );
    } else {
      deps.db.run(
        `INSERT INTO reminders (id, account_id, document_id, kind, title, field_key, due_date, lead_times, next_fire_at, enabled, assignees, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        newId(),
        accountId,
        documentId,
        spec.kind,
        title,
        spec.fieldKey ?? null,
        spec.dueDate,
        JSON.stringify(leadTimes),
        next,
        enabled,
        spec.assignees ? JSON.stringify(spec.assignees) : null,
        now,
        now,
      );
    }
  }
  for (const r of existing) if (!keep.has(key(r.kind, r.field_key))) deps.db.run("DELETE FROM reminders WHERE id = ?", r.id);
}

/** Reminders the user owns or is assigned to, for documents they can still reach and that aren't trashed. */
export function listReminders(deps: AppDeps, accountId: string, readableFolderIds: Set<string>, withinDays?: number): Reminder[] {
  const rows = deps.db.all<ReminderRow & { folder_id: string | null; trashed_at: string | null }>(
    `SELECT r.*, d.folder_id, d.trashed_at FROM reminders r LEFT JOIN documents d ON d.id = r.document_id
     WHERE (r.account_id = ? OR r.assignees LIKE ?) ${withinDays !== undefined ? "AND r.due_date <= ?" : ""}
     ORDER BY r.due_date`,
    accountId,
    `%"${accountId}"%`,
    ...(withinDays !== undefined ? [isoDate(addDays(deps.clock.now(), withinDays))] : []),
  );
  return rows
    .filter((r) => r.document_id === null || (r.trashed_at === null && r.folder_id !== null && readableFolderIds.has(r.folder_id)))
    .filter((r) => r.account_id === accountId || parseJson<string[]>(r.assignees, []).includes(accountId))
    .map(toReminder);
}

export function patchReminder(
  deps: AppDeps,
  accountId: string,
  id: string,
  patch: { enabled?: boolean; leadTimes?: LeadTime[]; assigneeAccountIds?: string[]; dueDate?: string },
  allowedAssignees: Set<string>,
): Reminder {
  const r = deps.db.get<ReminderRow>("SELECT * FROM reminders WHERE id = ? AND account_id = ?", id, accountId);
  if (!r) throw fail.notFound("Reminder");
  if (patch.assigneeAccountIds?.some((a) => !allowedAssignees.has(a))) throw fail.validation("Reminders can only be assigned to family members.");
  const enabled = patch.enabled ?? !!r.enabled;
  const leadTimes = patch.leadTimes ?? parseJson<LeadTime[]>(r.lead_times, []);
  const dueDate = patch.dueDate ?? r.due_date;
  const next = fireAt(deps, { kind: r.kind as ReminderKind, dueDate, leadTimes, enabled }, enabled);
  deps.db.run(
    "UPDATE reminders SET enabled = ?, lead_times = ?, due_date = ?, assignees = ?, next_fire_at = ?, user_modified = 1, updated_at = ? WHERE id = ?",
    enabled,
    JSON.stringify(leadTimes),
    dueDate,
    patch.assigneeAccountIds ? JSON.stringify(patch.assigneeAccountIds) : r.assignees,
    next,
    iso(deps.clock.now()),
    r.id,
  );
  return toReminder(deps.db.get<ReminderRow>("SELECT * FROM reminders WHERE id = ?", r.id)!);
}

const icsEscape = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** iCalendar feed (RFC 5545): one all-day event per reminder, with VALARMs for the lead times. */
export function remindersIcs(reminders: Reminder[], opts: { now: Date; calendarName: string; host: string }): string {
  const stamp = opts.now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Freedomscan//Reminders//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(opts.calendarName)}`,
  ];
  for (const r of reminders) {
    if (!r.enabled) continue;
    const day = r.dueDate.replace(/-/g, "");
    const next = new Date(Date.parse(`${r.dueDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10).replace(/-/g, "");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${r.id}@${opts.host}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${icsEscape(r.title)}`,
      "TRANSP:TRANSPARENT",
    );
    for (const lt of r.leadTimes) {
      const days = (lt.days ?? 0) + (lt.months ?? 0) * 30;
      lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEscape(r.title)}`, `TRIGGER:-P${days}D`, "END:VALARM");
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  // RFC 5545 line folding at 75 octets.
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

function foldLine(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let cur = "";
  let curLen = 0;
  for (const ch of line) {
    const len = Buffer.byteLength(ch);
    if (curLen + len > (parts.length ? 74 : 75)) {
      parts.push(cur);
      cur = "";
      curLen = 0;
    }
    cur += ch;
    curLen += len;
  }
  parts.push(cur);
  return parts.join("\r\n ");
}
