import { COLD_STORAGE_INACTIVE_MONTHS, COLD_STORAGE_WARNING_DAYS, INBOX_STAGING_MAX_DAYS, type Locale, type ReminderKind } from "@freedomscan/schema";
import { purgeEndedHandoffs } from "../services/handoff.ts";
import type { AppDeps } from "../context.ts";
import { parseJson, type AccountRow, type ReminderRow } from "../db/rows.ts";
import { t } from "../i18n/messages.ts";
import { purgeDocument, trashCutoff } from "../services/documents.ts";
import { flushOutbox, notify } from "../services/notifications.ts";
import { effectivePlan } from "../services/plans.ts";
import { fireAt } from "../services/reminders.ts";
import { errorFields } from "../util/logger.ts";
import { addDays, addMonths, DAY_MS, iso, isoDate } from "../util/time.ts";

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
  await step("handoffsPurged", () => purgeEndedHandoffs(deps));
  await step("cleaned", () => cleanup(deps));
  await step("delivered", () => flushOutbox(deps));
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
  const due = deps.db.all<ReminderRow & { trashed_at: string | null }>(
    `SELECT r.*, d.trashed_at FROM reminders r LEFT JOIN documents d ON d.id = r.document_id
     WHERE r.enabled = 1 AND r.next_fire_at IS NOT NULL AND r.next_fire_at <= ? LIMIT 1000`,
    iso(now),
  );
  for (const r of due) {
    if (!r.trashed_at) {
      for (const accountId of new Set([r.account_id, ...parseJson<string[]>(r.assignees, [])])) {
        const locale = localeOf(deps, accountId);
        notify(deps, accountId, {
          kind: "reminder_due",
          title: t(locale, "reminder.due.title", { title: r.title }),
          body: t(locale, "reminder.due.body", { date: r.due_date }),
          ...(r.document_id ? { link: `/documents/${r.document_id}` } : {}),
          dedupeKey: `reminder:${r.id}:${r.next_fire_at}`,
        });
      }
    }
    const next = fireAt(
      { ...deps, clock: { now: () => new Date(Math.max(now.getTime(), Date.parse(r.next_fire_at!)) + 1000) } },
      { kind: r.kind as ReminderKind, dueDate: r.due_date, leadTimes: parseJson(r.lead_times, []), enabled: true },
      true,
    );
    deps.db.run("UPDATE reminders SET next_fire_at = ? WHERE id = ?", next, r.id);
  }
  return due.length;
}

export function mistakeDigests(deps: AppDeps): number {
  const today = isoDate(deps.clock.now());
  const rows = deps.db.all<{ account_id: string; n: number }>(
    "SELECT account_id, COUNT(*) AS n FROM mistakes WHERE next_review_date IS NOT NULL AND next_review_date <= ? GROUP BY account_id",
    today,
  );
  let sent = 0;
  for (const r of rows) {
    const locale = localeOf(deps, r.account_id);
    const id = notify(deps, r.account_id, {
      kind: "mistake_review",
      title: t(locale, "mistake.review.title"),
      body: t(locale, "mistake.review.body", { count: String(r.n) }),
      link: "/study/review",
      dedupeKey: `mistakes:${today}`,
    });
    if (id) sent++;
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
      link: "/family",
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
    deps.background.run("cold-storage-mail", () =>
      deps.mailer.send({ to: a.email!, subject: t(locale, "cold.subject", { days: String(daysLeft) }), text: t(locale, "cold.body", { days: String(daysLeft) }) }),
    );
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
    notify(deps, a.id, {
      kind: "auto_renew_notice",
      title: t(locale, "renew.title", { date: a.plan_renews_at!.slice(0, 10) }),
      body: t(locale, "renew.body", { date: a.plan_renews_at!.slice(0, 10), plan: a.plan }),
      dedupeKey: `renew:${a.plan_renews_at}`,
    });
    deps.db.run("UPDATE accounts SET renew_notice_for = plan_renews_at WHERE id = ?", a.id);
  }
  return rows.length;
}

/** Expired codes, sessions, OAuth state, temp files, hand-offs and abandoned inbox uploads. */
export async function cleanup(deps: AppDeps): Promise<number> {
  const now = deps.clock.now();
  const nowIso = iso(now);
  let n = 0;
  n += deps.db.run("DELETE FROM verification_codes WHERE created_at <= ?", iso(addDays(now, -1))).changes;
  n += deps.db.run("DELETE FROM sessions WHERE expires_at <= ?", nowIso).changes;
  n += deps.db.run("DELETE FROM oauth_requests WHERE expires_at <= ?", nowIso).changes;
  n += deps.db.run("DELETE FROM oauth_codes WHERE expires_at <= ?", iso(addDays(now, -1))).changes;
  n += deps.db.run("DELETE FROM oauth_tokens WHERE expires_at IS NOT NULL AND expires_at <= ?", iso(addDays(now, -30))).changes;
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
