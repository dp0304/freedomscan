import { isDeepStrictEqual } from "node:util";
import { appLink, ownWords, type DocumentMeta, type DocumentType, type LeadTime, type ListedReminder, type Locale, type Reminder, type ReminderKind, type ReminderSpec } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type ReminderRow } from "../db/rows.ts";
import { t } from "../i18n/messages.ts";
import { newId } from "../util/ids.ts";
import { addDays, addMs, atHour, iso, isoDate, parseIsoDate } from "../util/time.ts";
import { dayFor, zoneOf } from "./days.ts";
import { familyMemberIds, familyMembership } from "./plans.ts";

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

/** Who can be reminded for somebody: they themselves and their family. */
export function allowedAssignees(deps: AppDeps, accountId: string): Set<string> {
  const family = familyMembership(deps, accountId);
  return new Set(family ? familyMemberIds(deps, family.familyId) : [accountId]);
}

/** Whom a reminder is for. Somebody who has left the family since is not among them any more. */
export function peopleOf(deps: AppDeps, r: Pick<ReminderRow, "account_id" | "assignees">): string[] {
  const others = parseJson<string[]>(r.assignees, []);
  const family = others.length ? allowedAssignees(deps, r.account_id) : new Set<string>();
  return [...new Set([r.account_id, ...others.filter((a) => family.has(a))])];
}

type Days = Pick<ReminderSpec, "dueDate" | "leadTimes">;
export const daysOf = (r: Pick<ReminderRow, "due_date" | "lead_times">): Days => ({ dueDate: r.due_date, leadTimes: parseJson<LeadTime[]>(r.lead_times, []) });

/** The days somebody hears of it, each with the moment: at nine in the morning where they are. */
const mornings = (deps: AppDeps, days: Days, accountId: string): { day: string; at: Date }[] => {
  const zone = zoneOf(deps, accountId);
  return deps.libs.core.reminderDays(days).map((day) => ({ day, at: atHour(day, 9, zone) }));
};

function firstOf(deps: AppDeps, days: Days, people: readonly string[], counts: (m: { day: string; at: Date }) => boolean): string | null {
  const at = people.flatMap((p) => mornings(deps, days, p).filter(counts)).map((m) => iso(m.at));
  return at.sort()[0] ?? null;
}

/** When the next of these people hears of it; null when all of them have. */
export const fireAt = (deps: AppDeps, days: Days, people: readonly string[], now = deps.clock.now()): string | null => firstOf(deps, days, people, (m) => m.at > now);

/**
 * The day a reminder waits for, from the moment it is planned for. That is nine o'clock somewhere on earth, up to twelve
 * hours behind Greenwich; for places far ahead it is a day too early, which does no harm (nobody hears of a day twice).
 */
const waitsFor = (nextFireAt: string): string => isoDate(addMs(new Date(nextFireAt), 2 * 3_600_000));

/** Which day of a reminder that is due somebody hears of now: null when it isn't nine yet where they are. */
export function dayToTell(deps: AppDeps, days: Days, accountId: string, nextFireAt: string): string | null {
  const now = deps.clock.now();
  return mornings(deps, days, accountId).findLast((m) => m.at <= now && m.day >= waitsFor(nextFireAt))?.day ?? null;
}

/** Somebody's clock shows another time now: what they still wait for comes at nine there, and at once where that has passed. */
export function planAgain(deps: AppDeps, accountId: string): void {
  const rows = deps.db.all<ReminderRow>("SELECT * FROM reminders WHERE next_fire_at IS NOT NULL AND (account_id = ? OR assignees LIKE ?)", accountId, `%"${accountId}"%`);
  for (const r of rows) {
    const next = firstOf(deps, daysOf(r), peopleOf(deps, r), (m) => m.day >= waitsFor(r.next_fire_at!));
    deps.db.run("UPDATE reminders SET next_fire_at = ? WHERE id = ?", next, r.id);
  }
}

/**
 * Makes a document's reminders what its document.json says now. Each stays the same one from version to version: people
 * have its id in their calendars. `before`: what the version before said, null for a new document. Call inside a tx.
 */
export function syncDocumentReminders(
  deps: AppDeps,
  doc: { id: string; title: string; /** Who is reminded. */ accountId: string },
  specs: readonly ReminderSpec[],
  before: Pick<DocumentMeta, "title" | "reminders"> | null,
): void {
  const { matchReminders } = deps.libs.core;
  const now = iso(deps.clock.now());
  const rows = deps.db.all<ReminderRow>("SELECT * FROM reminders WHERE document_id = ? ORDER BY due_date, id", doc.id);
  const had = rows.map(toReminder);
  const oldTitle = before?.title ?? doc.title;
  const was = matchReminders(specs, had, oldTitle);
  const told = new Map<string, ReminderSpec>();
  matchReminders(before?.reminders ?? [], had, oldTitle).forEach((r, i) => r && told.set(r.id, before!.reminders[i]!));
  const settings = (s: ReminderSpec) => [s.enabled !== false, s.leadTimes];
  const family = allowedAssignees(deps, doc.accountId);
  specs.forEach((spec, i) => {
    const row = rows.find((r) => r.id === was[i]?.id);
    // Set only here, by somebody who can't write into the document: that stays until the document itself says something else.
    const old = row && told.get(row.id);
    const mine = !!row?.user_modified && (!old || isDeepStrictEqual(settings(old), settings(spec)));
    const enabled = mine ? !!row.enabled : spec.enabled !== false;
    const leadTimes = mine ? parseJson<LeadTime[]>(row.lead_times, spec.leadTimes) : spec.leadTimes;
    // (the file may come from anywhere, and name anybody)
    const assignees = (spec.assignees ?? parseJson<string[]>(row?.assignees, [])).filter((a) => family.has(a));
    const people = [...new Set([doc.accountId, ...assignees])];
    const values = [
      (spec.kind === "custom" && spec.title?.trim()) || doc.title,
      spec.dueDate,
      JSON.stringify(leadTimes),
      enabled,
      enabled ? fireAt(deps, { dueDate: spec.dueDate, leadTimes }, people) : null,
      assignees.length ? JSON.stringify(assignees) : null,
      mine,
      now,
    ];
    if (row) {
      deps.db.run("UPDATE reminders SET title = ?, due_date = ?, lead_times = ?, enabled = ?, next_fire_at = ?, assignees = ?, user_modified = ?, updated_at = ? WHERE id = ?", ...values, row.id);
    } else {
      deps.db.run(
        `INSERT INTO reminders (title, due_date, lead_times, enabled, next_fire_at, assignees, user_modified, updated_at, id, account_id, document_id, kind, field_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...values,
        newId(),
        doc.accountId,
        doc.id,
        spec.kind,
        spec.fieldKey ?? null,
        now,
      );
    }
  });
  const kept = new Set(was.map((r) => r?.id));
  for (const r of rows) if (!kept.has(r.id)) deps.db.run("DELETE FROM reminders WHERE id = ?", r.id);
}

/**
 * Reminders the user owns or is assigned to, for documents they can still reach and that aren't trashed. `withinDays`:
 * those from today until then, and the questions that were missed (they wait still); without it also the ones whose day
 * has passed.
 */
export function listReminders(deps: AppDeps, accountId: string, readableFolderIds: Set<string>, withinDays?: number): ListedReminder[] {
  // The browser may be somewhere else than the account: where it is still yesterday, yesterday's are today's.
  const today = parseIsoDate(dayFor(deps, accountId));
  const range = withinDays === undefined ? [] : [isoDate(addDays(today, -1)), isoDate(addDays(today, withinDays))];
  const rows = deps.db.all<ReminderRow & { folder_id: string | null; trashed_at: string | null; document_title: string | null; document_type: string | null }>(
    `SELECT r.*, d.folder_id, d.trashed_at, d.title AS document_title, d.type AS document_type FROM reminders r LEFT JOIN documents d ON d.id = r.document_id
     WHERE (r.account_id = ? OR r.assignees LIKE ?) ${range.length ? "AND (r.due_date >= ? OR r.kind = 'mistake_review') AND r.due_date <= ?" : ""}
     ORDER BY r.due_date, r.id`,
    accountId,
    `%"${accountId}"%`,
    ...range,
  );
  return rows
    .filter((r) => r.document_id === null || (r.trashed_at === null && r.folder_id !== null && readableFolderIds.has(r.folder_id)))
    .filter((r) => r.account_id === accountId || parseJson<string[]>(r.assignees, []).includes(accountId))
    .map((r) => ({
      ...toReminder(r),
      ...(r.document_title !== null ? { documentTitle: r.document_title } : {}),
      ...(r.document_type !== null ? { documentType: r.document_type as DocumentType } : {}),
    }));
}

/** What a reminder is about, in two lines: somebody's own words and the document, or what ends and on which paper. */
export function reminderText(deps: AppDeps, r: Pick<ListedReminder, "kind" | "title" | "documentTitle">, locale: Locale): { title: string; about: string } {
  const own = ownWords(r, r.documentTitle);
  const what = deps.libs.i18n.reminderLabel(r.kind, locale);
  return own ? { title: own, about: r.documentTitle ?? "" } : { title: r.documentTitle ?? r.title, about: what };
}

/**
 * How many questions of a mistake book wait for somebody, by day: the documents among them (`reminders`, those that are
 * on) and the notes on a page. One that was missed waits today.
 */
export function reviewDays(deps: AppDeps, accountId: string, reminders: readonly ListedReminder[]): Map<string, number> {
  const today = dayFor(deps, accountId);
  const notes = deps.db.all<{ day: string }>("SELECT next_review_date AS day FROM mistakes WHERE account_id = ? AND next_review_date IS NOT NULL", accountId);
  const all = [...reminders.filter((r) => r.kind === "mistake_review" && r.enabled).map((r) => r.dueDate), ...notes.map((n) => n.day)];
  const days = new Map<string, number>();
  for (const day of all.map((d) => (d < today ? today : d)).sort()) days.set(day, (days.get(day) ?? 0) + 1);
  return days;
}

/** iCalendar feed: a whole day for each reminder that is on, and the calendar says so when the app would. The questions of a day are one entry. */
export function remindersIcs(deps: AppDeps, account: { id: string; locale: Locale }, reminders: readonly ListedReminder[]): string {
  const { locale } = account;
  return deps.libs.core.calendarFile(
    [
      ...reminders
        .filter((r) => r.enabled && r.kind !== "mistake_review")
        .map((r) => {
          const own = ownWords(r, r.documentTitle);
          const { title, about } = reminderText(deps, r, locale);
          return {
            id: r.id,
            day: r.dueDate,
            title: own ?? t(locale, "reminder.line", { what: about, title }),
            ...(own && about ? { note: t(locale, "reminder.document", { title: about }) } : {}),
            ...(r.documentId ? { url: deps.config.appBaseUrl + appLink.document(r.documentId) } : {}),
            leadTimes: r.leadTimes,
          };
        }),
      ...[...reviewDays(deps, account.id, reminders)].map(([day, count]) => ({
        // (whose they are, too: the calendars of two children may meet in one phone)
        id: `mistakes-${day}-${account.id}`,
        day,
        title: t(locale, "mistake.review.day", { count }),
        url: deps.config.appBaseUrl + appLink.mistakes,
        leadTimes: [{ days: 0 }],
      })),
    ],
    { now: deps.clock.now(), host: new URL(deps.config.publicBaseUrl).hostname, name: t(locale, "brand") },
  );
}
