import {
  appLink,
  type AiClient,
  type AiClientKind,
  type AiGrant,
  type AuditEvent,
  type FolderGrant,
  type GrantDuration,
  Locale,
  type Page,
  PERMISSION_ORDER,
  type PermissionLevel,
  type Proposal,
} from "@freedomscan/schema";
import type { McpContext } from "@freedomscan/mcp";
import type { AppDeps } from "../context.ts";
import { parseJson } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { newId } from "../util/ids.ts";
import { addDays, addMs, iso, isoDate } from "../util/time.ts";
import { decodeCursor, encodeCursor } from "./documents.ts";
import type { Scope } from "./folders.ts";
import { markRead } from "./notifications.ts";
import { effectivePlan, loadAccount } from "./plans.ts";

/** AI connections (§8.18): clients, per-folder grants, audit log, proposals. */
export interface AiClientRow {
  id: string;
  account_id: string;
  oauth_client_id: string;
  name: string;
  kind: string;
  connected_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

interface GrantRow {
  client_id: string;
  folders: string;
  default_level: string;
  profile_cards: number;
  share_links: number;
  expires_at: string | null;
  updated_at: string;
}

export interface ProposalRow {
  id: string;
  account_id: string;
  client_id: string;
  client_name: string;
  kind: string;
  summary: string;
  document_id: string | null;
  target_folder_id: string | null;
  diff: string;
  payload: string;
  status: Proposal["status"];
  created_at: string;
  decided_at: string | null;
  result_version: number | null;
  result_document_id: string | null;
}

export const toAiClient = (r: AiClientRow): AiClient => ({
  id: r.id,
  name: r.name,
  kind: r.kind as AiClientKind,
  connectedAt: r.connected_at,
  lastUsedAt: r.last_used_at,
  revokedAt: r.revoked_at,
});

export function loadGrant(deps: AppDeps, clientId: string): AiGrant {
  const g = deps.db.get<GrantRow>("SELECT * FROM ai_grants WHERE client_id = ?", clientId);
  if (!g) return { clientId, folders: [], defaultLevel: "hidden", profileCards: false, shareLinks: false, expiresAt: null, updatedAt: iso(new Date(0)) };
  return {
    clientId,
    folders: parseJson<FolderGrant[]>(g.folders, []),
    defaultLevel: g.default_level as PermissionLevel,
    profileCards: !!g.profile_cards,
    shareLinks: !!g.share_links,
    expiresAt: g.expires_at,
    updatedAt: g.updated_at,
  };
}

export function grantExpiry(now: Date, duration: GrantDuration): string | null {
  return duration === "1h" ? iso(addMs(now, 3600_000)) : duration === "30d" ? iso(addDays(now, 30)) : null;
}

/** Stores a grant. Folder ids must be visible to the owner; "write" never applies to sensitive folders by default. */
export function saveGrant(
  deps: AppDeps,
  scope: Scope,
  clientId: string,
  g: { folders: FolderGrant[]; defaultLevel: PermissionLevel; profileCards: boolean; shareLinks: boolean; duration: GrantDuration },
): AiGrant {
  const client = deps.db.get<AiClientRow>("SELECT * FROM ai_clients WHERE id = ? AND account_id = ? AND revoked_at IS NULL", clientId, scope.account.id);
  if (!client) throw fail.notFound("AI connection");
  const seen = new Set<string>();
  for (const f of g.folders) {
    if (!scope.folders.has(f.folderId)) throw fail.validation("A folder in the grant doesn't exist.");
    if (seen.has(f.folderId)) throw fail.validation("Each folder can appear once.");
    seen.add(f.folderId);
    if (!(f.level in PERMISSION_ORDER)) throw fail.validation("Unknown permission level.");
  }
  const now = deps.clock.now();
  deps.db.run(
    `INSERT INTO ai_grants (client_id, folders, default_level, profile_cards, share_links, expires_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_id) DO UPDATE SET folders = excluded.folders, default_level = excluded.default_level, profile_cards = excluded.profile_cards,
       share_links = excluded.share_links, expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
    clientId,
    JSON.stringify(g.folders),
    g.defaultLevel,
    g.profileCards,
    g.shareLinks,
    grantExpiry(now, g.duration),
    iso(now),
  );
  return loadGrant(deps, clientId);
}

export function callsToday(deps: AppDeps, clientId: string): number {
  return deps.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events WHERE client_id = ? AND at >= ?", clientId, `${isoDate(deps.clock.now())}T00:00:00.000Z`)?.n ?? 0;
}

export function listAiClients(deps: AppDeps, accountId: string): (AiClient & { grant: AiGrant; callsToday: number })[] {
  return deps.db
    .all<AiClientRow>("SELECT * FROM ai_clients WHERE account_id = ? ORDER BY connected_at DESC", accountId)
    .map((r) => ({ ...toAiClient(r), grant: loadGrant(deps, r.id), callsToday: callsToday(deps, r.id) }));
}

/** Revoking a client kills its tokens immediately (§8.18.6). */
export function revokeAiClient(deps: AppDeps, accountId: string, id: string): void {
  const r = deps.db.get<AiClientRow>("SELECT * FROM ai_clients WHERE id = ? AND account_id = ?", id, accountId);
  if (!r) throw fail.notFound("AI connection");
  const now = iso(deps.clock.now());
  deps.db.tx(() => {
    deps.db.run("UPDATE ai_clients SET revoked_at = coalesce(revoked_at, ?) WHERE id = ?", now, id);
    deps.db.run("UPDATE oauth_tokens SET revoked_at = coalesce(revoked_at, ?) WHERE ai_client_id = ?", now, id);
    deps.db.run("UPDATE proposals SET status = 'expired', decided_at = ? WHERE client_id = ? AND status = 'pending'", now, id);
    forgetAnswered(deps, accountId);
  });
}

export function revokeAllAiClients(deps: AppDeps, accountId: string): number {
  const ids = deps.db.all<{ id: string }>("SELECT id FROM ai_clients WHERE account_id = ? AND revoked_at IS NULL", accountId);
  for (const { id } of ids) revokeAiClient(deps, accountId, id);
  return ids.length;
}

/** Context for MCP calls (and for applying an approved proposal on the client's behalf). */
export function mcpContextFor(deps: AppDeps, client: AiClientRow): McpContext {
  const account = loadAccount(deps, client.account_id);
  if (!account) throw fail.notFound("Account");
  return {
    accountId: account.id,
    client: toAiClient(client),
    grant: loadGrant(deps, client.id),
    plan: effectivePlan(deps, account),
    region: deps.config.region,
    now: deps.clock.now(),
    locale: Locale.catch("en").parse(account.locale),
  };
}

// ---------------------------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------------------------
export function recordAudit(deps: AppDeps, accountId: string, e: Omit<AuditEvent, "id">, clientId?: string | null): void {
  deps.db.run(
    "INSERT INTO audit_events (id, account_id, at, actor, client_id, action, document_ids, folder_ids, detail, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    newId(),
    accountId,
    e.at,
    JSON.stringify(e.actor),
    clientId ?? (e.actor.kind === "ai" ? (e.actor.id ?? null) : null),
    e.action.slice(0, 100),
    JSON.stringify(e.documentIds ?? []),
    JSON.stringify(e.folderIds ?? []),
    e.detail?.slice(0, 500) ?? null,
    e.outcome ?? "ok",
  );
}

export function listAudit(deps: AppDeps, accountId: string, q: { clientId?: string; cursor?: string }): Page<AuditEvent> {
  const offset = decodeCursor(q.cursor);
  const limit = 100;
  const rows = deps.db.all<{ id: string; at: string; actor: string; action: string; document_ids: string; folder_ids: string; detail: string | null; outcome: string }>(
    `SELECT * FROM audit_events WHERE account_id = ? ${q.clientId ? "AND client_id = ?" : ""} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`,
    accountId,
    ...(q.clientId ? [q.clientId] : []),
    limit + 1,
    offset,
  );
  return {
    items: rows.slice(0, limit).map((r) => ({
      id: r.id,
      at: r.at,
      actor: JSON.parse(r.actor) as AuditEvent["actor"],
      action: r.action,
      documentIds: parseJson<string[]>(r.document_ids, []),
      folderIds: parseJson<string[]>(r.folder_ids, []),
      ...(r.detail ? { detail: r.detail } : {}),
      outcome: r.outcome as AuditEvent["outcome"],
    })),
    nextCursor: rows.length > limit ? encodeCursor(offset + limit) : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Proposals
// ---------------------------------------------------------------------------------------------
export const toProposal = (r: ProposalRow): Proposal => ({
  id: r.id,
  clientId: r.client_id,
  clientName: r.client_name,
  kind: r.kind as Proposal["kind"],
  summary: r.summary,
  ...(r.document_id ? { documentId: r.document_id } : {}),
  ...(r.target_folder_id ? { targetFolderId: r.target_folder_id } : {}),
  diff: parseJson<Proposal["diff"]>(r.diff, []),
  payload: parseJson<unknown>(r.payload, null),
  status: r.status,
  createdAt: r.created_at,
  decidedAt: r.decided_at,
  ...(r.result_version !== null ? { resultVersion: r.result_version } : {}),
  ...(r.result_document_id ? { resultDocumentId: r.result_document_id } : {}),
});

export function listProposals(deps: AppDeps, accountId: string, status?: Proposal["status"]): Proposal[] {
  return deps.db
    .all<ProposalRow>(`SELECT * FROM proposals WHERE account_id = ? ${status ? "AND status = ?" : ""} ORDER BY created_at DESC LIMIT 500`, accountId, ...(status ? [status] : []))
    .map(toProposal);
}

/** Compare-and-set out of "pending": only one caller can ever win (no double apply). */
export function claimProposal(deps: AppDeps, accountId: string, id: string, status: "approved" | "rejected" | "expired", resultVersion?: number): Proposal | null {
  const r = deps.db.run(
    "UPDATE proposals SET status = ?, decided_at = ?, result_version = coalesce(?, result_version) WHERE id = ? AND account_id = ? AND status = 'pending'",
    status,
    iso(deps.clock.now()),
    resultVersion ?? null,
    id,
    accountId,
  );
  if (!r.changes) return null;
  forgetAnswered(deps, accountId);
  return toProposal(deps.db.get<ProposalRow>("SELECT * FROM proposals WHERE id = ?", id)!);
}

/** A request that waits for nobody any more is no news, wherever it was answered. */
export function forgetAnswered(deps: AppDeps, accountId: string): void {
  const waiting = new Set(deps.db.all<{ id: string }>("SELECT id FROM proposals WHERE account_id = ? AND status = 'pending'", accountId).map((p) => appLink.request(p.id)));
  const unread = deps.db.all<{ id: string; link: string }>("SELECT id, link FROM notifications WHERE account_id = ? AND kind = 'ai_write_request' AND read_at IS NULL", accountId);
  markRead(deps, accountId, unread.filter((n) => !waiting.has(n.link)).map((n) => n.id));
}
