import { appLink, FAMILY_MAX_MEMBERS, type EmergencyAccess, type Family, type FamilyRole, type Locale } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type AccountRow, type FolderRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { t } from "../i18n/messages.ts";
import { safeEqual, tokenHash } from "../util/crypto.ts";
import { newId, randomToken } from "../util/ids.ts";
import { addDays, iso, isoDate } from "../util/time.ts";
import { dayFor } from "./days.ts";
import { normalizeEmail, normalizePhone } from "./codes.ts";
import { insertFolder, loadScope, type Scope } from "./folders.ts";
import { notify, sendLater } from "./notifications.ts";
import { familyMemberIds, familyMembership, limitsFor, loadAccount } from "./plans.ts";

/**
 * Family (§8.16, App. G): up to 6 members, a shared family library, folders members share from their
 * own library, roles manager/editor/viewer, and emergency access that activates after a waiting period
 * unless the owner denies it.
 */
interface FamilyRow {
  id: string;
  library_id: string;
  owner_account_id: string;
  created_at: string;
}
interface EmergencyRow {
  owner_account_id: string;
  trustee_account_id: string;
  family_id: string;
  folder_ids: string;
  waiting_days: number;
  requested_at: string | null;
  status: "pending" | "granted" | "denied" | "revoked" | null;
  grants_at: string | null;
  decided_at: string | null;
}

const FAMILY_FOLDER: Record<string, string> = { en: "Family", "zh-Hant": "家庭", "zh-Hans": "家庭", ja: "家族", ko: "가족", de: "Familie", fr: "Famille", es: "Familia", pt: "Família", it: "Famiglia" };

export type FamilyView = Family & { emergencyAccess: (EmergencyAccess & { ownerAccountId: string })[] };

export function familyView(deps: AppDeps, familyId: string, viewerId: string): FamilyView {
  const f = deps.db.get<FamilyRow>("SELECT * FROM families WHERE id = ?", familyId)!;
  const members = deps.db.all<{ account_id: string; role: FamilyRole; managed_child: number; joined_at: string; display_name: string }>(
    `SELECT m.account_id, m.role, m.managed_child, m.joined_at, a.display_name FROM family_members m JOIN accounts a ON a.id = m.account_id
     WHERE m.family_id = ? ORDER BY m.joined_at`,
    familyId,
  );
  const shared = deps.db.all<{ folder_id: string }>("SELECT folder_id FROM family_shared_folders WHERE family_id = ?", familyId);
  const emergency = deps.db.all<EmergencyRow>(
    "SELECT * FROM emergency_access WHERE family_id = ? AND (owner_account_id = ? OR trustee_account_id = ?)",
    familyId,
    viewerId,
    viewerId,
  );
  const now = deps.clock.now().getTime();
  return {
    id: f.id,
    libraryId: f.library_id,
    ownerAccountId: f.owner_account_id,
    members: members.map((m) => ({
      accountId: m.account_id,
      displayName: m.display_name,
      role: m.role,
      ...(m.managed_child ? { managedChild: true } : {}),
      joinedAt: m.joined_at,
    })),
    sharedFolderIds: shared.map((s) => s.folder_id),
    emergencyAccess: emergency.map((e) => {
      // lazy activation: a pending request past its waiting period is granted
      const status = e.status === "pending" && e.grants_at && Date.parse(e.grants_at) <= now ? "granted" : e.status;
      return {
        ownerAccountId: e.owner_account_id,
        trusteeAccountId: e.trustee_account_id,
        folderIds: parseJson<string[]>(e.folder_ids, []),
        waitingDays: e.waiting_days,
        request: status && e.requested_at && e.grants_at ? { requestedAt: e.requested_at, status, grantsAt: e.grants_at } : null,
      };
    }),
    createdAt: f.created_at,
  };
}

function requireFamily(deps: AppDeps, a: AccountRow): { familyId: string; role: FamilyRole; ownerId: string } {
  const m = familyMembership(deps, a.id);
  if (!m) throw fail.notFound("Family");
  const f = deps.db.get<FamilyRow>("SELECT * FROM families WHERE id = ?", m.familyId)!;
  return { familyId: m.familyId, role: m.role, ownerId: f.owner_account_id };
}

const requireManager = (role: FamilyRole) => {
  if (role !== "manager") throw fail.forbidden("Only family managers can do this.");
};

export function getFamily(deps: AppDeps, a: AccountRow): FamilyView | null {
  const m = familyMembership(deps, a.id);
  return m ? familyView(deps, m.familyId, a.id) : null;
}

export function createFamily(deps: AppDeps, a: AccountRow): FamilyView {
  if (familyMembership(deps, a.id)) throw fail.conflict("You are already in a family.");
  const { plan, limits } = limitsFor(deps, a);
  if (limits.members <= 1) throw fail.paymentRequired("Family sharing needs the Family plan.", { plan });
  const now = iso(deps.clock.now());
  const familyId = newId();
  const libraryId = newId();
  deps.db.tx(() => {
    deps.db.run("INSERT INTO libraries (id, kind, owner_account_id, created_at) VALUES (?, 'family', ?, ?)", libraryId, a.id, now);
    deps.db.run("INSERT INTO families (id, library_id, owner_account_id, created_at) VALUES (?, ?, ?, ?)", familyId, libraryId, a.id, now);
    deps.db.run("INSERT INTO family_members (family_id, account_id, role, joined_at) VALUES (?, ?, 'manager', ?)", familyId, a.id, now);
    insertFolder(deps, { libraryId, parentId: null, name: FAMILY_FOLDER[a.locale] ?? "Family", sensitive: false });
  });
  return familyView(deps, familyId, a.id);
}

function capacity(deps: AppDeps, ownerId: string): number {
  const owner = loadAccount(deps, ownerId)!;
  return Math.min(limitsFor(deps, owner).limits.members, FAMILY_MAX_MEMBERS);
}

const memberCount = (deps: AppDeps, familyId: string) => deps.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM family_members WHERE family_id = ?", familyId)?.n ?? 0;

export async function inviteMember(deps: AppDeps, a: AccountRow, emailOrPhone: string, role: FamilyRole): Promise<{ inviteUrl: string }> {
  const fam = requireFamily(deps, a);
  requireManager(fam.role);
  if (memberCount(deps, fam.familyId) >= capacity(deps, fam.ownerId)) throw fail.planLimit(`A family can have up to ${FAMILY_MAX_MEMBERS} members.`);
  const raw = emailOrPhone.trim();
  const isEmail = raw.includes("@");
  const target = isEmail ? normalizeEmail(raw) : normalizePhone(raw, deps.config.region);
  const token = randomToken(32);
  const now = deps.clock.now();
  deps.db.run(
    "INSERT INTO family_invites (id, family_id, token_hash, target, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    newId(),
    fam.familyId,
    tokenHash(token),
    target,
    role,
    a.id,
    iso(now),
    iso(addDays(now, 7)),
  );
  const inviteUrl = deps.config.appBaseUrl + appLink.familyInvite(token);
  const locale = a.locale as Locale;
  // The invitation stands, whatever becomes of the message: the address is in the answer.
  sendLater(deps, a.id, {
    channel: isEmail ? "email" : "sms",
    address: target,
    subject: t(locale, "family.invite.subject", { inviter: a.display_name }),
    text: t(locale, isEmail ? "family.invite.body" : "family.invite.sms", { inviter: a.display_name, url: inviteUrl }),
    link: appLink.family,
  });
  return { inviteUrl };
}

/** The others in the family hear of a new document in a folder they share: once a day for each folder and person, however many there are. */
export function tellFamily(deps: AppDeps, scope: Scope, folder: FolderRow): void {
  const { account, family } = scope;
  if (!family || (folder.library_id !== family.libraryId && !scope.folders.get(folder.id)?.shared)) return;
  const now = deps.clock.now();
  for (const id of familyMemberIds(deps, family.familyId)) {
    if (id === account.id) continue;
    const locale = loadAccount(deps, id)!.locale as Locale;
    const dedupeKey = `family:${folder.id}:${account.id}:${isoDate(now)}`;
    const first = notify(deps, id, {
      kind: "family_new_document",
      title: t(locale, "family.new.title", { folder: folder.name }),
      body: t(locale, "family.new.body", { name: account.display_name }),
      link: appLink.folder(folder.id),
      dedupeKey,
    });
    // Somebody who has looked already finds more there now.
    if (!first) deps.db.run("UPDATE notifications SET read_at = NULL, created_at = ? WHERE account_id = ? AND dedupe_key = ? AND read_at IS NOT NULL", iso(now), id, dedupeKey);
  }
}

export function joinFamily(deps: AppDeps, a: AccountRow, inviteToken: string): FamilyView {
  const inv = deps.db.get<{ id: string; family_id: string; target: string; role: FamilyRole; expires_at: string; used_at: string | null }>(
    "SELECT * FROM family_invites WHERE token_hash = ?",
    tokenHash(inviteToken),
  );
  if (!inv || inv.used_at) throw fail.notFound("Invitation");
  if (Date.parse(inv.expires_at) <= deps.clock.now().getTime()) throw fail.gone("This invitation has expired. Ask for a new one.");
  // The invite is bound to the address it was sent to.
  const mine = [a.email, a.phone].filter((x): x is string => !!x);
  if (!mine.some((x) => safeEqual(x, inv.target))) throw fail.forbidden("This invitation was sent to a different email address or phone number.");
  if (familyMembership(deps, a.id)) throw fail.conflict("You are already in a family. Leave it first.");
  const f = deps.db.get<FamilyRow>("SELECT * FROM families WHERE id = ?", inv.family_id);
  if (!f) throw fail.gone("This family no longer exists.");
  if (memberCount(deps, f.id) >= capacity(deps, f.owner_account_id)) throw fail.planLimit(`A family can have up to ${FAMILY_MAX_MEMBERS} members.`);
  const now = iso(deps.clock.now());
  deps.db.tx(() => {
    deps.db.run("UPDATE family_invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL", now, a.id, inv.id);
    deps.db.run("INSERT INTO family_members (family_id, account_id, role, joined_at) VALUES (?, ?, ?, ?)", f.id, a.id, inv.role, now);
  });
  return familyView(deps, f.id, a.id);
}

export function setMemberRole(deps: AppDeps, a: AccountRow, accountId: string, role: FamilyRole): FamilyView {
  const fam = requireFamily(deps, a);
  requireManager(fam.role);
  if (accountId === fam.ownerId) throw fail.forbidden("The family owner is always a manager.");
  const r = deps.db.run("UPDATE family_members SET role = ? WHERE family_id = ? AND account_id = ?", role, fam.familyId, accountId);
  if (!r.changes) throw fail.notFound("Member");
  return familyView(deps, fam.familyId, a.id);
}

/** Managers remove members; anyone can leave. The owner can't leave their own family. */
export function removeMember(deps: AppDeps, a: AccountRow, accountId: string): FamilyView {
  const fam = requireFamily(deps, a);
  if (accountId !== a.id) requireManager(fam.role);
  if (accountId === fam.ownerId) throw fail.conflict("The family owner can't leave the family.");
  if (!deps.db.get("SELECT 1 AS x FROM family_members WHERE family_id = ? AND account_id = ?", fam.familyId, accountId)) throw fail.notFound("Member");
  const leaver = loadAccount(deps, accountId)!;
  deps.db.tx(() => {
    deps.db.run("DELETE FROM family_members WHERE family_id = ? AND account_id = ?", fam.familyId, accountId);
    deps.db.run(
      "DELETE FROM family_shared_folders WHERE family_id = ? AND folder_id IN (SELECT id FROM folders WHERE library_id = ?)",
      fam.familyId,
      leaver.personal_library_id,
    );
    deps.db.run("DELETE FROM emergency_access WHERE family_id = ? AND (owner_account_id = ? OR trustee_account_id = ?)", fam.familyId, accountId, accountId);
  });
  return familyView(deps, fam.familyId, a.id);
}

/** The caller's own folders shared with the family (replaces the caller's previous set). */
export function setSharedFolders(deps: AppDeps, a: AccountRow, folderIds: string[]): FamilyView {
  const fam = requireFamily(deps, a);
  if (fam.role === "viewer") throw fail.forbidden("Viewers can't share folders.");
  const own = new Set(deps.db.all<{ id: string }>("SELECT id FROM folders WHERE library_id = ?", a.personal_library_id).map((f) => f.id));
  for (const id of folderIds) if (!own.has(id)) throw fail.validation("You can only share folders from your own library.");
  deps.db.tx(() => {
    deps.db.run("DELETE FROM family_shared_folders WHERE family_id = ? AND folder_id IN (SELECT id FROM folders WHERE library_id = ?)", fam.familyId, a.personal_library_id);
    for (const id of new Set(folderIds)) deps.db.run("INSERT INTO family_shared_folders (family_id, folder_id) VALUES (?, ?)", fam.familyId, id);
  });
  return familyView(deps, fam.familyId, a.id);
}

/** Owner side: name a trustee, the folders and the waiting period; `null` turns emergency access off. */
export function setEmergencyAccess(deps: AppDeps, a: AccountRow, body: { trusteeAccountId: string; folderIds: string[]; waitingDays: number } | null): FamilyView {
  const fam = requireFamily(deps, a);
  if (body === null) {
    deps.db.run("DELETE FROM emergency_access WHERE owner_account_id = ?", a.id);
    return familyView(deps, fam.familyId, a.id);
  }
  if (body.trusteeAccountId === a.id) throw fail.validation("Choose another family member.");
  if (!deps.db.get("SELECT 1 AS x FROM family_members WHERE family_id = ? AND account_id = ?", fam.familyId, body.trusteeAccountId)) {
    throw fail.validation("The trustee must be a member of your family.");
  }
  const own = new Set([...loadScope(deps, a).folders.values()].filter((f) => f.row.library_id === a.personal_library_id).map((f) => f.row.id));
  for (const id of body.folderIds) if (!own.has(id)) throw fail.validation("Emergency access can only cover folders from your own library.");
  deps.db.run(
    `INSERT INTO emergency_access (owner_account_id, trustee_account_id, family_id, folder_ids, waiting_days) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(owner_account_id, trustee_account_id) DO UPDATE SET folder_ids = excluded.folder_ids, waiting_days = excluded.waiting_days`,
    a.id,
    body.trusteeAccountId,
    fam.familyId,
    JSON.stringify([...new Set(body.folderIds)]),
    body.waitingDays,
  );
  return familyView(deps, fam.familyId, a.id);
}

/** Trustee side: ask for access. It is granted after `waitingDays` unless the owner denies it. */
export function requestEmergencyAccess(deps: AppDeps, a: AccountRow, ownerAccountId: string): FamilyView {
  const fam = requireFamily(deps, a);
  const e = deps.db.get<EmergencyRow>("SELECT * FROM emergency_access WHERE owner_account_id = ? AND trustee_account_id = ? AND family_id = ?", ownerAccountId, a.id, fam.familyId);
  if (!e) throw fail.notFound("Emergency access");
  if (e.status === "pending" || e.status === "granted") return familyView(deps, fam.familyId, a.id);
  const now = deps.clock.now();
  const grantsAt = iso(addDays(now, e.waiting_days));
  deps.db.run(
    "UPDATE emergency_access SET requested_at = ?, status = 'pending', grants_at = ?, decided_at = NULL WHERE owner_account_id = ? AND trustee_account_id = ?",
    iso(now),
    grantsAt,
    ownerAccountId,
    a.id,
  );
  const owner = loadAccount(deps, ownerAccountId)!;
  const locale = owner.locale as Locale;
  notify(deps, owner.id, {
    kind: "emergency_access_requested",
    title: t(locale, "emergency.requested.title", { trustee: a.display_name }),
    body: t(locale, "emergency.requested.body", { date: deps.libs.i18n.formatDay(dayFor(deps, owner.id, grantsAt), locale) }),
    link: appLink.family,
    channels: ["push", "email", "sms", "in_app"],
  });
  return familyView(deps, fam.familyId, a.id);
}

export function decideEmergencyAccess(deps: AppDeps, a: AccountRow, trusteeAccountId: string, decision: "deny" | "revoke"): FamilyView {
  const fam = requireFamily(deps, a);
  const e = deps.db.get<EmergencyRow>("SELECT * FROM emergency_access WHERE owner_account_id = ? AND trustee_account_id = ?", a.id, trusteeAccountId);
  if (!e) throw fail.notFound("Emergency access");
  const now = iso(deps.clock.now());
  if (decision === "deny") {
    if (e.status !== "pending") throw fail.conflict("There is no pending request to deny.");
    if (e.grants_at && Date.parse(e.grants_at) <= deps.clock.now().getTime()) throw fail.conflict("The waiting period is over; revoke access instead.");
  }
  deps.db.run(
    "UPDATE emergency_access SET status = ?, decided_at = ? WHERE owner_account_id = ? AND trustee_account_id = ?",
    decision === "deny" ? "denied" : "revoked",
    now,
    a.id,
    trusteeAccountId,
  );
  return familyView(deps, fam.familyId, a.id);
}
