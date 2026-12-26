import { appLink, PLAN_LIMITS, PLUS_TRIAL_DAYS, type Locale, type PlanId, type PlanLimits, type Usage } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import type { AccountRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { t } from "../i18n/messages.ts";
import { addDays, iso, isoDate, monthKey, startOfMonth, startOfNextDay } from "../util/time.ts";
import { notify } from "./notifications.ts";

/**
 * Plans, limits and usage (§10). Every plan has every feature; only cloud space, cloud AI pages,
 * remote-MCP calls and link counts differ. Self-hosted servers are plan "selfhost" (no billing).
 * Family plan: storage and AI pages are pooled across members (§8.16, §10.1).
 */

export interface FamilyMembership {
  familyId: string;
  libraryId: string;
  ownerAccountId: string;
  role: "manager" | "editor" | "viewer";
}

export function familyMembership(deps: AppDeps, accountId: string): FamilyMembership | null {
  const r = deps.db.get<{ family_id: string; library_id: string; owner_account_id: string; role: FamilyMembership["role"] }>(
    "SELECT m.family_id, f.library_id, f.owner_account_id, m.role FROM family_members m JOIN families f ON f.id = m.family_id WHERE m.account_id = ?",
    accountId,
  );
  return r ? { familyId: r.family_id, libraryId: r.library_id, ownerAccountId: r.owner_account_id, role: r.role } : null;
}

export function familyMemberIds(deps: AppDeps, familyId: string): string[] {
  return deps.db.all<{ account_id: string }>("SELECT account_id FROM family_members WHERE family_id = ?", familyId).map((r) => r.account_id);
}

function trialActive(a: AccountRow, now: Date): boolean {
  return !!a.trial_ends_at && Date.parse(a.trial_ends_at) > now.getTime();
}

export function effectivePlan(deps: AppDeps, a: AccountRow): PlanId {
  if (deps.config.selfHosted) return "selfhost";
  const base = a.plan as PlanId;
  if (base === "family" || base === "selfhost") return base;
  const fam = familyMembership(deps, a.id);
  if (fam) {
    const owner = fam.ownerAccountId === a.id ? a : deps.db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", fam.ownerAccountId);
    if (owner?.plan === "family") return "family";
  }
  if (base === "plus") return "plus";
  if (trialActive(a, deps.clock.now())) return "plus";
  return "free";
}

export function limitsFor(deps: AppDeps, a: AccountRow): { plan: PlanId; limits: PlanLimits } {
  const plan = effectivePlan(deps, a);
  return { plan, limits: PLAN_LIMITS[plan] };
}

/** Accounts whose usage is pooled with `a` (family plan → all members). */
export function usagePool(deps: AppDeps, a: AccountRow, plan: PlanId = effectivePlan(deps, a)): string[] {
  if (plan === "family") {
    const fam = familyMembership(deps, a.id);
    if (fam) return familyMemberIds(deps, fam.familyId);
  }
  return [a.id];
}

const placeholders = (n: number) => Array.from({ length: n }, () => "?").join(", ");

/** What the documents of the pool take with all their versions, as they are stored: the same file, or the same pages, count once. */
export function storageUsedBytes(deps: AppDeps, accountIds: string[]): number {
  if (!accountIds.length) return 0;
  const r = deps.db.get<{ n: number }>(
    `SELECT COALESCE(SUM(bytes), 0) AS n FROM stored_files WHERE key IN (
       SELECT v.blob_key FROM document_versions v JOIN documents d ON d.id = v.document_id
       WHERE d.owner_account_id IN (${placeholders(accountIds.length)}))`,
    ...accountIds,
  );
  return Number(r?.n ?? 0);
}

export function aiPagesUsed(deps: AppDeps, accountIds: string[], now: Date): number {
  if (!accountIds.length) return 0;
  const r = deps.db.get<{ n: number }>(
    `SELECT COALESCE(SUM(pages), 0) AS n FROM ai_usage WHERE period = ? AND account_id IN (${placeholders(accountIds.length)})`,
    monthKey(now),
    ...accountIds,
  );
  return Number(r?.n ?? 0);
}

export function mcpCallsToday(deps: AppDeps, accountId: string, now: Date): number {
  return Number(deps.db.get<{ calls: number }>("SELECT calls FROM mcp_usage WHERE account_id = ? AND day = ?", accountId, isoDate(now))?.calls ?? 0);
}

export function activeShareLinks(deps: AppDeps, accountId: string, now: Date): number {
  return Number(
    deps.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM share_links WHERE account_id = ? AND revoked_at IS NULL AND expires_at > ?",
      accountId,
      iso(now),
    )?.n ?? 0,
  );
}

export function activeInboxLinks(deps: AppDeps, accountId: string, now: Date): number {
  return Number(
    deps.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM inbox_links WHERE account_id = ? AND revoked_at IS NULL AND expires_at > ?",
      accountId,
      iso(now),
    )?.n ?? 0,
  );
}

export function inboxSubmissionsThisMonth(deps: AppDeps, accountId: string, now: Date): number {
  return Number(
    deps.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM inbox_submissions s JOIN inbox_links l ON l.id = s.link_id
       WHERE l.account_id = ? AND s.submitted_at IS NOT NULL AND s.submitted_at >= ?`,
      accountId,
      iso(startOfMonth(now)),
    )?.n ?? 0,
  );
}

export function usage(deps: AppDeps, a: AccountRow): Usage {
  const now = deps.clock.now();
  const { plan, limits } = limitsFor(deps, a);
  const pool = usagePool(deps, a, plan);
  const storageBytes = storageUsedBytes(deps, pool);
  return {
    storageBytes,
    storageLimitBytes: limits.storageBytes,
    aiPagesUsed: aiPagesUsed(deps, pool, now),
    aiPagesLimit: limits.aiPagesPerMonth,
    aiTopUpPages: a.ai_topup_pages,
    mcpCallsToday: mcpCallsToday(deps, a.id, now),
    mcpCallsLimit: limits.mcpCallsPerDay,
    activeShareLinks: activeShareLinks(deps, a.id, now),
    activeInboxLinks: activeInboxLinks(deps, a.id, now),
    inboxSubmissionsThisMonth: inboxSubmissionsThisMonth(deps, a.id, now),
    readOnly: limits.storageBytes !== null && storageBytes >= limits.storageBytes,
    periodStart: isoDate(startOfMonth(now)),
  };
}

export function loadAccount(deps: AppDeps, id: string): AccountRow | undefined {
  return deps.db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", id);
}

/**
 * Over quota → read-only (§8.9.1): nothing is deleted, but nothing can be added.
 * `ownerAccountId` is the account whose storage the new bytes count against.
 */
export function assertCanStore(deps: AppDeps, ownerAccountId: string, addBytes: number): void {
  const owner = loadAccount(deps, ownerAccountId);
  if (!owner) throw fail.notFound("Account");
  const { plan, limits } = limitsFor(deps, owner);
  if (limits.storageBytes === null) return;
  const used = storageUsedBytes(deps, usagePool(deps, owner, plan));
  if (used >= limits.storageBytes || used + addBytes > limits.storageBytes) {
    throw fail.readOnly({ readOnly: used >= limits.storageBytes, storageBytes: used, storageLimitBytes: limits.storageBytes, plan });
  }
  const share = (used + addBytes) / limits.storageBytes;
  if (share < ALMOST) return;
  const locale = owner.locale as Locale;
  notify(deps, owner.id, {
    kind: "storage_almost_full",
    title: t(locale, "storage.almost.title"),
    body: t(locale, "storage.almost.body", { percent: Math.floor(share * 100) }),
    link: appLink.storage,
    dedupeKey: `storage:${monthKey(deps.clock.now())}`,
  });
}

/** From here on people are told that something is nearly used up, once a month. */
export const ALMOST = 0.9;

export function startTrial(deps: AppDeps, a: AccountRow): { trialEndsAt: string } {
  if (deps.config.selfHosted) throw fail.conflict("Self-hosted servers already include everything; there is no trial.");
  if (a.trial_used) throw fail.conflict("The Plus trial can be used once per account.");
  if (a.plan !== "free") throw fail.conflict("Your plan already includes Plus features.");
  const trialEndsAt = iso(addDays(deps.clock.now(), PLUS_TRIAL_DAYS));
  deps.db.run("UPDATE accounts SET trial_ends_at = ?, trial_used = 1 WHERE id = ?", trialEndsAt, a.id);
  return { trialEndsAt };
}

/** Next UTC midnight (daily MCP quota reset). */
export function nextDayIso(now: Date): string {
  return iso(startOfNextDay(now));
}
