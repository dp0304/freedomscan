import { appLink, COLD_STORAGE_INACTIVE_MONTHS, COLD_STORAGE_WARNING_DAYS, INBOX_STAGING_MAX_DAYS, type Locale, type PlanId, type ReminderKind } from "@freedomscan/schema";
import { purgeEndedHandoffs } from "../services/handoff.ts";
import type { AppDeps } from "../context.ts";
import { parseJson, type AccountRow, type ReminderRow } from "../db/rows.ts";
import { t } from "../i18n/messages.ts";
import { purgeDocument, trashCutoff } from "../services/documents.ts";
import { loadScope } from "../services/folders.ts";
import { emptyInboxLinks } from "../services/inbox.ts";
import { flushOutbox, notify, sendLater } from "../services/notifications.ts";
import { dropLostPictures, drawPictures } from "../services/pictures.ts";
import { effectivePlan, loadAccount } from "../services/plans.ts";
import { dayFor, zoneOf } from "../services/days.ts";
import { daysOf, dayToTell, fireAt, listReminders, peopleOf, reminderText, reviewDays } from "../services/reminders.ts";
import { dropLostFiles, packOldVersions } from "../services/stored.ts";
import { errorFields } from "../util/logger.ts";
import { addDays, addMonths, atHour, DAY_MS, iso, isoDate } from "../util/time.ts";

/**
 * Periodic jobs (main.ts runs them every JOBS_INTERVAL_SECONDS; tests call them directly with a fake
 * clock). Every job is idempotent: notifications carry dedupe keys, state changes are guarded.
 */
export async function runJobs(deps: AppDeps): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const step = async (name: string, fn: () => number | Promise<number>) => {
    try {
      out[name] = await fn();
    } catch (err) {
      deps.log.error("job failed", { job: name, ...errorFields(err) });
    }
  };
  await step("trashPurged", () => purgeTrash(deps));
  await step("remindersFired", () => fireReminders(deps));
  await step("mistakeDigests", () => mistakeDigests(deps));
  await step("emergencyGranted", () => activateEmergencyAccess(deps));
  await step("accountsDeleted", () => deleteScheduledAccounts(deps));
  await step("coldStorage", () => coldStorage(deps));
  await step("renewNotices", () => renewNotices(deps));
  await step("emptyInboxLinks", () => emptyInboxLinks(deps));
  await step("handoffsPurged", () => purgeEndedHandoffs(deps));
  await step("cleaned", () => cleanup(deps));
  await step("delivered", () => flushOutbox(deps));
  await step("bytesPacked", () => packOldVersions(deps));
  await step("lostFiles", () => dropLostFiles(deps));
  await step("lostPictures", () => dropLostPictures(deps));
  await step("picturesDrawn", () => drawPictures(deps));
  return out;
}

const localeOf = (deps: AppDeps, accountId: string): Locale =>
  (deps.db.get<{ locale: string }>("SELECT locale FROM accounts WHERE id = ?", accountId)?.locale ?? deps.policy.defaultLocale) as Locale;

/** Trash older than 30 days is deleted for good (§8.9.2). */
export async function purgeTrash(deps: AppDeps): Promise<number> {
  const ids = deps.db.all<{ id: string }>("SELECT id FROM documents WHERE trashed_at IS NOT NULL AND trashed_at <= ? LIMIT 500", trashCutoff(deps.clock.now()));
  for (const { id } of ids) await purgeDocument(deps, id, { onlyIfTrashed: true });
  return ids.length;
}

export function fireReminders(deps: AppDeps): number {
  const now = deps.clock.now();
  const due = deps.db.all<ReminderRow & { trashed_at: string | null; document_title: string | null }>(
    `SELECT r.*, d.trashed_at, d.title AS document_title FROM reminders r LEFT JOIN documents d ON d.id = r.document_id
     WHERE r.enabled = 1 AND r.next_fire_at IS NOT NULL AND r.next_fire_at <= ? LIMIT 1000`,
    iso(now),
  );
  for (const r of due) {
    const days = daysOf(r);
    const people = peopleOf(deps, r);
    // (a question of the mistake book is one of many: mistakeDigests says it once a day for all of them)
    if (!r.trashed_at && r.kind !== "mistake_review") {
      for (const accountId of people) {
        const day = dayToTell(deps, days, accountId, r.next_fire_at!);
        if (!day) continue;
        const locale = localeOf(deps, accountId);
        const { title, about } = reminderText(deps, { kind: r.kind as ReminderKind, title: r.title, ...(r.document_title !== null ? { documentTitle: r.document_title } : {}) }, locale);
        notify(deps, accountId, {
          kind: "reminder_due",
          title,
          body: [about, deps.libs.i18n.formatDay(r.due_date, locale)].filter(Boolean).join(" · "),
          link: r.document_id ? appLink.document(r.document_id) : appLink.reminders,
          dedupeKey: `reminder:${r.id}:${day}`,
        });
      }
    }
    deps.db.run("UPDATE reminders SET next_fire_at = ? WHERE id = ?", fireAt(deps, days, people, now), r.id);
  }
  return due.length;
}

/** From nine in the morning where somebody is: how many mistakes wait for them today, in one line. */
export function mistakeDigests(deps: AppDeps): number {
  const now = deps.clock.now();
  // (nowhere is it later than tomorrow)
  const soon = isoDate(addDays(now, 1));
  const notes = deps.db.all<{ account_id: string; day: string }>("SELECT account_id, MIN(next_review_date) AS day FROM mistakes WHERE next_review_date <= ? GROUP BY account_id", soon);
  const questions = deps.db.all<Pick<ReminderRow, "account_id" | "assignees"> & { day: string }>(
    `SELECT r.account_id, r.assignees, MIN(r.due_date) AS day FROM reminders r JOIN documents d ON d.id = r.document_id
     WHERE r.kind = 'mistake_review' AND r.enabled = 1 AND r.due_date <= ? AND d.trashed_at IS NULL GROUP BY r.account_id, r.assignees`,
    soon,
  );
  /** Since when something waits for somebody. */
  const since = new Map<string, string>();
  const waits = (accountId: string, day: string) => since.set(accountId, [since.get(accountId) ?? day, day].sort()[0]!);
  for (const m of notes) waits(m.account_id, m.day);
  for (const r of questions) for (const accountId of peopleOf(deps, r)) waits(accountId, r.day);
  let sent = 0;
  for (const [accountId, day] of since) {
    const today = dayFor(deps, accountId);
    if (day > today || now < atHour(today, 9, zoneOf(deps, accountId))) continue;
    const dedupeKey = `mistakes:${today}`;
    // This runs every minute, and counting takes longer than asking whether they have heard of it.
    if (deps.db.get("SELECT 1 FROM notifications WHERE account_id = ? AND dedupe_key = ?", accountId, dedupeKey)) continue;
    const account = loadAccount(deps, accountId)!;
    // As many as their book shows: only what they can open.
    const count = reviewDays(deps, accountId, listReminders(deps, accountId, new Set(loadScope(deps, account).folders.keys()))).get(today);
    if (!count) continue;
    const locale = account.locale as Locale;
    const id = notify(deps, accountId, {
      kind: "mistake_review",
      title: t(locale, "mistake.review.title"),
      body: t(locale, "mistake.review.body", { count }),
      link: appLink.mistakes,
      dedupeKey,
    });
    if (!id) continue;
    // It counts all that wait: that of yesterday is about the same ones.
    deps.db.run("DELETE FROM notifications WHERE account_id = ? AND kind = 'mistake_review' AND id != ?", accountId, id);
    sent++;
  }
  return sent;
}

/** Pending requests become active after the waiting period unless the owner denied/revoked (§8.16). */
export function activateEmergencyAccess(deps: AppDeps): number {
  const now = iso(deps.clock.now());
  const rows = deps.db.all<{ owner_account_id: string; trustee_account_id: string }>(
    "SELECT owner_account_id, trustee_account_id FROM emergency_access WHERE status = 'pending' AND grants_at <= ?",
    now,
  );
  for (const r of rows) {
    deps.db.run(
      "UPDATE emergency_access SET status = 'granted', decided_at = ? WHERE owner_account_id = ? AND trustee_account_id = ? AND status = 'pending'",
      now,
      r.owner_account_id,
      r.trustee_account_id,
    );
    const owner = deps.db.get<{ display_name: string }>("SELECT display_name FROM accounts WHERE id = ?", r.owner_account_id);
    const locale = localeOf(deps, r.trustee_account_id);
    notify(deps, r.trustee_account_id, {
      kind: "emergency_access_granted",
      title: t(locale, "emergency.granted.title"),
      body: t(locale, "emergency.granted.body", { owner: owner?.display_name ?? "" }),
      link: appLink.family,
      dedupeKey: `emergency-granted:${r.owner_account_id}:${now.slice(0, 10)}`,
    });
  }
  return rows.length;
}

/** Account deletion after the 30-day grace period (§8.9.7): files on Freedomscan Cloud are removed. */
export async function deleteScheduledAccounts(deps: AppDeps): Promise<number> {
  const due = deps.db.all<AccountRow>("SELECT * FROM accounts WHERE deletion_scheduled_at IS NOT NULL AND deletion_scheduled_at <= ? LIMIT 20", iso(deps.clock.now()));
  for (const a of due) {
    const docs = deps.db.all<{ id: string }>("SELECT id FROM documents WHERE owner_account_id = ?", a.id);
    for (const d of docs) await purgeDocument(deps, d.id);
    deps.db.tx(() => {
      const families = deps.db.all<{ id: string; library_id: string }>("SELECT id, library_id FROM families WHERE owner_account_id = ?", a.id);
      for (const f of families) {
        deps.db.run("DELETE FROM families WHERE id = ?", f.id);
        deps.db.run("DELETE FROM folders WHERE library_id = ?", f.library_id);
        deps.db.run("DELETE FROM libraries WHERE id = ?", f.library_id);
      }
      deps.db.run("DELETE FROM folders WHERE library_id = ?", a.personal_library_id);
      deps.db.run("DELETE FROM accounts WHERE id = ?", a.id);
      deps.db.run("DELETE FROM libraries WHERE owner_account_id = ?", a.id);
    });
    deps.log.info("account deleted", { accountId: a.id });
  }
  return due.length;
}

/**
 * Hosted free accounts inactive for 12 months move to cold storage; warnings 90/30/7 days before
 * (§8.9.1). Nothing is deleted; signing in restores everything (accounts.createSession).
 */
export function coldStorage(deps: AppDeps): number {
  if (deps.config.selfHosted) return 0;
  const now = deps.clock.now();
  const earliestWarning = iso(addDays(addMonths(now, -COLD_STORAGE_INACTIVE_MONTHS), Math.max(...COLD_STORAGE_WARNING_DAYS)));
  const rows = deps.db.all<AccountRow>("SELECT * FROM accounts WHERE cold_storage_at IS NULL AND last_active_at <= ? LIMIT 500", earliestWarning);
  let n = 0;
  for (const a of rows) {
    if (effectivePlan(deps, a) !== "free") continue;
    const coldAt = addMonths(new Date(a.last_active_at), COLD_STORAGE_INACTIVE_MONTHS);
    const daysLeft = Math.ceil((coldAt.getTime() - now.getTime()) / DAY_MS);
    if (daysLeft <= 0) {
      deps.db.run("UPDATE accounts SET cold_storage_at = ? WHERE id = ?", iso(now), a.id);
      n++;
      continue;
    }
    const sent = parseJson<number[]>(a.cold_warnings, []);
    const step = COLD_STORAGE_WARNING_DAYS.find((d) => daysLeft <= d && !sent.includes(d) && !COLD_STORAGE_WARNING_DAYS.some((x) => x < d && daysLeft <= x));
    if (step === undefined || !a.email) continue;
    const locale = a.locale as Locale;
    sendLater(deps, a.id, { channel: "email", address: a.email, subject: t(locale, "cold.subject", { days: daysLeft }), text: t(locale, "cold.body", { days: daysLeft }), link: appLink.account });
    deps.db.run("UPDATE accounts SET cold_warnings = ? WHERE id = ?", JSON.stringify([...sent, step]), a.id);
    n++;
  }
  return n;
}

/** CN: notice ≥5 days before an automatic renewal (§11). */
export function renewNotices(deps: AppDeps): number {
  const days = deps.policy.legal.autoRenewNoticeDays;
  if (!days || deps.config.selfHosted) return 0;
  const now = deps.clock.now();
  const rows = deps.db.all<AccountRow>(
    "SELECT * FROM accounts WHERE auto_renew = 1 AND plan_renews_at IS NOT NULL AND plan_renews_at > ? AND plan_renews_at <= ? AND (renew_notice_for IS NULL OR renew_notice_for != plan_renews_at)",
    iso(now),
    iso(addDays(now, days)),
  );
  for (const a of rows) {
    const locale = a.locale as Locale;
    const date = deps.libs.i18n.formatDay(dayFor(deps, a.id, a.plan_renews_at!), locale);
    notify(deps, a.id, {
      kind: "auto_renew_notice",
      title: t(locale, "renew.title", { date }),
      body: t(locale, "renew.body", { date, plan: deps.libs.i18n.planLabel(a.plan as PlanId, locale) }),
      link: appLink.plans,
      dedupeKey: `renew:${a.plan_renews_at}`,
    });
    deps.db.run("UPDATE accounts SET renew_notice_for = plan_renews_at WHERE id = ?", a.id);
  }
  return rows.length;
}

/** Expired codes, sessions, OAuth state, temp files, hand-offs, abandoned inbox uploads and the news of last year. */
export async function cleanup(deps: AppDeps): Promise<number> {
  const now = deps.clock.now();
  const nowIso = iso(now);
  let n = 0;
  n += deps.db.run("DELETE FROM verification_codes WHERE created_at <= ?", iso(addDays(now, -1))).changes;
  n += deps.db.run("DELETE FROM sessions WHERE expires_at <= ?", nowIso).changes;
  n += deps.db.run("DELETE FROM oauth_requests WHERE expires_at <= ?", nowIso).changes;
  n += deps.db.run("DELETE FROM oauth_codes WHERE expires_at <= ?", iso(addDays(now, -1))).changes;
  n += deps.db.run("DELETE FROM oauth_tokens WHERE expires_at IS NOT NULL AND expires_at <= ?", iso(addDays(now, -30))).changes;
  // Any app may introduce itself. Of those that nobody has let in, none is remembered for ever.
  n += deps.db.run("DELETE FROM oauth_clients WHERE created_at <= ? AND NOT EXISTS (SELECT 1 FROM ai_clients a WHERE a.oauth_client_id = oauth_clients.id)", iso(addDays(now, -90))).changes;
  n += deps.db.run("DELETE FROM notifications WHERE created_at <= ?", iso(addDays(now, -365))).changes;
  for (const r of deps.db.all<{ key: string }>("SELECT key FROM temp_blobs WHERE expires_at <= ? LIMIT 500", nowIso)) {
    await deps.blobs.delete(r.key).catch(() => {});
    deps.db.run("DELETE FROM temp_blobs WHERE key = ?", r.key);
    n++;
  }
  const staleHandoffs = deps.db.all<{ id: string }>("SELECT id FROM handoffs WHERE expires_at <= ? LIMIT 200", iso(new Date(now.getTime() - 3600_000)));
  for (const h of staleHandoffs) {
    for (const f of deps.db.all<{ blob_key: string }>("SELECT blob_key FROM handoff_files WHERE handoff_id = ?", h.id)) await deps.blobs.delete(f.blob_key).catch(() => {});
    deps.db.run("DELETE FROM handoffs WHERE id = ?", h.id);
    n++;
  }
  const stale = deps.db.all<{ id: string }>(
    "SELECT id FROM inbox_submissions WHERE status = 'in_progress' AND created_at <= ? LIMIT 200",
    iso(addDays(now, -INBOX_STAGING_MAX_DAYS)),
  );
  for (const s of stale) {
    for (const f of deps.db.all<{ blob_key: string | null }>("SELECT blob_key FROM inbox_files WHERE submission_id = ?", s.id)) {
      if (f.blob_key) await deps.blobs.delete(f.blob_key).catch(() => {});
    }
    deps.db.run("UPDATE inbox_submissions SET status = 'rejected' WHERE id = ?", s.id);
    deps.db.run("UPDATE inbox_files SET blob_key = NULL WHERE submission_id = ?", s.id);
    n++;
  }
  for (const e of deps.db.all<{ id: string; blob_key: string | null }>("SELECT id, blob_key FROM exports WHERE expires_at <= ? LIMIT 100", nowIso)) {
    if (e.blob_key) await deps.blobs.delete(e.blob_key).catch(() => {});
    deps.db.run("DELETE FROM exports WHERE id = ?", e.id);
    n++;
  }
  return n;
}
