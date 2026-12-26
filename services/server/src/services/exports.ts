import type { DocumentMeta, StorageConnectRequest, StorageTarget } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type DocumentRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { newId } from "../util/ids.ts";
import { addDays, iso } from "../util/time.ts";
import type { ZipFile } from "../util/zip-stream.ts";
import { currentMeta, getVersion, signFileUrl } from "./documents.ts";
import { loadScope } from "./folders.ts";
import { loadAccount } from "./plans.ts";

// ---------------------------------------------------------------------------------------------
// "Export everything" (§8.9.7): ZIP with every PDF (document.json embedded), JSON + CSV index.
// ---------------------------------------------------------------------------------------------
/** The ZIP is made while it is downloaded, so there is nothing to wait for and nothing to keep. */
export function startExport(deps: AppDeps, accountId: string): { jobId: string } {
  const id = newId();
  const now = deps.clock.now();
  deps.db.run("INSERT INTO exports (id, account_id, status, created_at, expires_at) VALUES (?, ?, 'ready', ?, ?)", id, accountId, iso(now), iso(addDays(now, 7)));
  return { jobId: id };
}

export function exportStatus(deps: AppDeps, accountId: string, jobId: string): { status: "pending" | "ready" | "failed"; downloadUrl?: string } {
  if (!deps.db.get("SELECT 1 AS x FROM exports WHERE id = ? AND account_id = ? AND expires_at > ?", jobId, accountId, iso(deps.clock.now()))) throw fail.notFound("Export");
  return { status: "ready", downloadUrl: signFileUrl(deps, { k: "export", a: accountId }).url };
}

/** Everything the account can see, one document at a time. */
export async function* exportFiles(deps: AppDeps, accountId: string): AsyncGenerator<ZipFile> {
  const account = loadAccount(deps, accountId);
  if (!account) throw fail.notFound("Account");
  const scope = loadScope(deps, account);
  const ids = [...scope.folders.keys()];
  const docs = ids.length
    ? deps.db.all<DocumentRow>(`SELECT * FROM documents WHERE trashed_at IS NULL AND folder_id IN (${ids.map(() => "?").join(", ")}) ORDER BY created_at`, ...ids)
    : [];
  const metas: DocumentMeta[] = [];
  const missing: string[] = [];
  /** Names by folder, as a disk compares them. */
  const taken = new Map<string, Set<string>>();
  const same = (name: string) => name.normalize("NFC").toLowerCase();
  for (const d of docs) {
    const path = scope.folders.get(d.folder_id)!.path;
    const names = taken.get(path) ?? new Set<string>();
    taken.set(path, names);
    const wanted = `${deps.libs.core.sanitizeFileName(d.title, 120) || "document"}.pdf`;
    const own = names.has(same(wanted)) ? deps.libs.core.uniqueFileName(wanted, names) : wanted;
    names.add(same(own));
    const name = `${path ? `${path}/` : ""}${own}`;
    const version = getVersion(deps, d.id, d.current_version);
    const bytes = version && (await deps.blobs.get(version.blob_key));
    if (!bytes) {
      missing.push(name);
      continue;
    }
    metas.push(currentMeta(deps, d, path));
    yield { path: `Freedomscan/${name}`, bytes, modified: new Date(d.updated_at) };
  }
  const modified = deps.clock.now();
  const text = (name: string, content: string): ZipFile => ({ path: `Freedomscan/${name}`, bytes: new TextEncoder().encode(content), modified });
  yield text("index.json", JSON.stringify(metas, null, 2));
  yield text("index.csv", deps.libs.core.toCsvIndex(metas));
  // Whoever takes everything along has to know when something is not in it.
  if (missing.length) {
    deps.log.error("export: files are missing from the storage", { count: missing.length });
    yield text("MISSING.txt", missing.join("\n"));
  }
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
  if (!(await deps.libs.sync.testConnection(body.kind, rootPath, body.credentials))) throw fail.validation("Could not connect with these credentials.");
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
