import type { DocumentMeta, Locale, StorageConnectRequest, StorageTarget } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type DocumentRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { t } from "../i18n/messages.ts";
import { newId } from "../util/ids.ts";
import { addDays, iso } from "../util/time.ts";
import { currentMeta, getVersion } from "./documents.ts";
import { signedTempUrl, tempBlobAlive } from "./files.ts";
import { loadScope, type Scope } from "./folders.ts";
import { loadAccount } from "./plans.ts";

// ---------------------------------------------------------------------------------------------
// "Export everything" (§8.9.7): ZIP with every PDF (document.json embedded), JSON + CSV index.
// ---------------------------------------------------------------------------------------------
export async function startExport(deps: AppDeps, scope: Scope): Promise<{ jobId: string }> {
  if (!(await deps.libs.sync.available("createZip"))) throw fail.notImplemented("sync.createZip", "Export is not available on this server yet.");
  const running = deps.db.get<{ id: string }>("SELECT id FROM exports WHERE account_id = ? AND status = 'pending'", scope.account.id);
  if (running) return { jobId: running.id };
  const id = newId();
  const now = deps.clock.now();
  deps.db.run("INSERT INTO exports (id, account_id, status, created_at, expires_at) VALUES (?, ?, 'pending', ?, ?)", id, scope.account.id, iso(now), iso(addDays(now, 7)));
  deps.background.run("export", () => buildExport(deps, scope.account.id, id));
  return { jobId: id };
}

async function buildExport(deps: AppDeps, accountId: string, jobId: string): Promise<void> {
  try {
    const account = loadAccount(deps, accountId)!;
    const scope = loadScope(deps, account);
    const ids = [...scope.folders.keys()];
    const docs = ids.length
      ? deps.db.all<DocumentRow>(`SELECT * FROM documents WHERE trashed_at IS NULL AND folder_id IN (${ids.map(() => "?").join(", ")}) ORDER BY created_at`, ...ids)
      : [];
    const files: { path: string; bytes: Uint8Array }[] = [];
    const metas: DocumentMeta[] = [];
    const taken = new Set<string>();
    for (const d of docs) {
      const path = scope.folders.get(d.folder_id)!.path;
      const meta = currentMeta(deps, d, path);
      const bytes = await deps.blobs.get(getVersion(deps, d.id, d.current_version)!.blob_key);
      if (!bytes) continue;
      const base = `${path ? `${path}/` : ""}${deps.libs.core.sanitizeFileName(d.title, 120) || "document"}.pdf`;
      const name = deps.libs.core.uniqueFileName(base, taken);
      taken.add(name);
      files.push({ path: `Freedomscan/${name}`, bytes });
      metas.push(meta);
    }
    files.push({ path: "Freedomscan/index.json", bytes: new TextEncoder().encode(JSON.stringify(metas, null, 2)) });
    files.push({ path: "Freedomscan/index.csv", bytes: new TextEncoder().encode(deps.libs.core.toCsvIndex(metas)) });
    const zip = await deps.libs.sync.createZip(files);
    const key = `tmp/export/${accountId}/${jobId}.zip`;
    await deps.blobs.put(key, zip);
    const expires = deps.db.get<{ expires_at: string }>("SELECT expires_at FROM exports WHERE id = ?", jobId)!.expires_at;
    deps.db.run("INSERT INTO temp_blobs (key, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)", key, accountId, expires, iso(deps.clock.now()));
    deps.db.run("UPDATE exports SET status = 'ready', blob_key = ?, finished_at = ? WHERE id = ?", key, iso(deps.clock.now()), jobId);
    if (account.email) {
      const locale = account.locale as Locale;
      await deps.mailer.send({ to: account.email, subject: t(locale, "export.ready.title"), text: t(locale, "export.ready.body") });
    }
  } catch (err) {
    deps.db.run("UPDATE exports SET status = 'failed', error = ?, finished_at = ? WHERE id = ?", err instanceof Error ? err.name : "error", iso(deps.clock.now()), jobId);
    throw err;
  }
}

export function exportStatus(deps: AppDeps, accountId: string, jobId: string): { status: "pending" | "ready" | "failed"; downloadUrl?: string } {
  const r = deps.db.get<{ status: "pending" | "ready" | "failed"; blob_key: string | null }>("SELECT status, blob_key FROM exports WHERE id = ? AND account_id = ?", jobId, accountId);
  if (!r) throw fail.notFound("Export");
  if (r.status === "ready" && r.blob_key && tempBlobAlive(deps, r.blob_key)) {
    return { status: "ready", downloadUrl: signedTempUrl(deps, r.blob_key, "Freedomscan export.zip", "application/zip").url };
  }
  return { status: r.status === "ready" ? "failed" : r.status };
}

// ---------------------------------------------------------------------------------------------
// Storage targets (§8.9): the server itself + drives connected for web/remote-MCP access.
// ---------------------------------------------------------------------------------------------
interface TargetRow {
  id: string;
  account_id: string;
  kind: string;
  account_label: string | null;
  root_path: string;
  scope: string | null;
  sync_state: string;
  last_synced_at: string | null;
  remote_access: number;
  write_sidecars: number;
  version_retention: string | null;
  credentials_enc: string | null;
  created_at: string;
}

const toTarget = (r: TargetRow): StorageTarget => ({
  id: r.id,
  kind: r.kind as StorageTarget["kind"],
  ...(r.account_label ? { accountLabel: r.account_label } : {}),
  rootPath: r.root_path,
  ...(r.scope ? { scope: r.scope } : {}),
  syncState: r.sync_state as StorageTarget["syncState"],
  lastSyncedAt: r.last_synced_at,
  remoteAccessEnabled: !!r.remote_access,
  writeSidecars: !!r.write_sidecars,
  ...(r.version_retention ? { versionRetention: parseJson(r.version_retention, { keepLast: 10, maxAgeDays: 365 }) } : {}),
});

export function listTargets(deps: AppDeps, accountId: string): StorageTarget[] {
  const self: StorageTarget = {
    id: "server",
    kind: deps.config.selfHosted ? "self_hosted" : "freedomscan_cloud",
    accountLabel: new URL(deps.config.publicBaseUrl).host,
    rootPath: "/",
    syncState: "synced",
    lastSyncedAt: null,
    remoteAccessEnabled: true,
  };
  return [self, ...deps.db.all<TargetRow>("SELECT * FROM storage_targets WHERE account_id = ? ORDER BY created_at", accountId).map(toTarget)];
}

const SERVER_SIDE = new Set(["device", "freedomscan_cloud", "self_hosted", "icloud_drive"]);

export async function connectTarget(deps: AppDeps, accountId: string, body: StorageConnectRequest): Promise<StorageTarget> {
  if (!deps.policy.storageKinds.includes(body.kind)) throw fail.validation("This storage is not available in this edition.");
  if (SERVER_SIDE.has(body.kind)) throw fail.validation("This storage is managed by the app, not the server.");
  const rootPath = (body.rootPath ?? "/Freedomscan").slice(0, 500);
  const test = await deps.libs.sync.testConnection(body.kind, rootPath, body.credentials);
  if (!test.ok) {
    if (test.reason === "unavailable") throw fail.notImplemented(`sync.${body.kind}`, test.message);
    throw fail.validation(test.message);
  }
  const id = newId();
  const now = iso(deps.clock.now());
  // Remote access is off by default (§8.9.5): credentials are only kept while it is on.
  deps.db.run(
    "INSERT INTO storage_targets (id, account_id, kind, root_path, sync_state, remote_access, credentials_enc, created_at) VALUES (?, ?, ?, ?, 'synced', 0, NULL, ?)",
    id,
    accountId,
    body.kind,
    rootPath,
    now,
  );
  return toTarget(deps.db.get<TargetRow>("SELECT * FROM storage_targets WHERE id = ?", id)!);
}

export function updateTarget(
  deps: AppDeps,
  accountId: string,
  id: string,
  patch: { remoteAccessEnabled?: boolean; writeSidecars?: boolean; versionRetention?: { keepLast: number; maxAgeDays: number }; rootPath?: string; credentials?: Record<string, string> },
): StorageTarget {
  const r = deps.db.get<TargetRow>("SELECT * FROM storage_targets WHERE id = ? AND account_id = ?", id, accountId);
  if (!r) throw fail.notFound("Storage");
  const remote = patch.remoteAccessEnabled ?? !!r.remote_access;
  let creds = r.credentials_enc;
  if (!remote) creds = null; // turning remote access off deletes the stored credentials
  else if (patch.credentials) creds = deps.keyring.sealString(JSON.stringify(patch.credentials), `storage:${id}`);
  deps.db.run(
    "UPDATE storage_targets SET remote_access = ?, write_sidecars = ?, version_retention = ?, root_path = ?, credentials_enc = ? WHERE id = ?",
    remote,
    patch.writeSidecars ?? !!r.write_sidecars,
    patch.versionRetention ? JSON.stringify(patch.versionRetention) : r.version_retention,
    patch.rootPath?.slice(0, 500) ?? r.root_path,
    creds,
    id,
  );
  return toTarget(deps.db.get<TargetRow>("SELECT * FROM storage_targets WHERE id = ?", id)!);
}

export function deleteTarget(deps: AppDeps, accountId: string, id: string): void {
  if (!deps.db.run("DELETE FROM storage_targets WHERE id = ? AND account_id = ?", id, accountId).changes) throw fail.notFound("Storage");
}
