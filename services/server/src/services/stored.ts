import type { AppDeps } from "../context.ts";
import type { HowKept } from "../storage/packed.ts";
import { errorFields } from "../util/logger.ts";

/**
 * Account of the documents' files. A version that differs little from another one is stored as the difference
 * (`storage/packed.ts`), so a file may only go when none is built on it any more.
 */

const used = (deps: AppDeps, key: string): boolean => !!deps.db.get("SELECT 1 AS x FROM document_versions WHERE blob_key = ? LIMIT 1", key);

/** Written down together with the version that has this file. */
export function noteFile(deps: AppDeps, key: string, kept: HowKept): void {
  deps.db.run(
    "INSERT INTO stored_files (key, base_key, bytes, looked) VALUES (?, ?, ?, 1) ON CONFLICT(key) DO UPDATE SET base_key = excluded.base_key, bytes = excluded.bytes, looked = 1",
    key,
    kept.base,
    kept.bytes,
  );
}

/**
 * Deletes the files among `keys` that no version has any more. What was deleted for good is gone then: files of other
 * documents that were built on one of them are stored whole first.
 */
export async function dropFiles(deps: AppDeps, keys: Iterable<string>): Promise<void> {
  const all = [...new Set(keys)];
  // A database that is older than the files beside it (a backup) may not know yet what is built on what.
  for (const k of all) if (deps.db.get("SELECT 1 AS x FROM stored_files WHERE key = ? AND looked = 0", k)) await lookAt(deps, k);
  const dead = new Set(all.filter((k) => !used(deps, k)));
  for (const k of dead) {
    for (const { key } of deps.db.all<{ key: string }>("SELECT key FROM stored_files WHERE base_key = ?", k)) {
      const bytes = dead.has(key) ? null : await deps.blobs.get(key);
      if (!bytes) continue;
      await deps.blobs.put(key, bytes);
      noteFile(deps, key, { base: null, bytes: bytes.length });
    }
  }
  for (const k of dead) {
    await deps.blobs.delete(k);
    deps.db.run("DELETE FROM stored_files WHERE key = ?", k);
  }
}

/** What the blob itself says. Null when it is missing or can't be read: that is no reason to stop at it for ever. */
async function lookAt(deps: AppDeps, key: string): Promise<HowKept | null> {
  const kept = await deps.blobs.kept(key).catch((err: unknown) => {
    deps.log.error("a stored file can't be read", errorFields(err));
    return null;
  });
  if (kept) noteFile(deps, key, kept);
  else deps.db.run("UPDATE stored_files SET looked = 1 WHERE key = ?", key);
  return kept;
}

/**
 * A server that has been in use for a while holds every version as a whole file. A few documents at a time their later
 * versions are stored as what is different about them; each keeps its name and gives back the same bytes as before.
 * Returns how many bytes that has freed.
 */
export async function packOldVersions(deps: AppDeps, budgetMs = 4000): Promise<number> {
  const until = Date.now() + budgetMs;
  let freed = 0;
  while (Date.now() < until) {
    const next = deps.db.get<{ id: string }>("SELECT v.document_id AS id FROM stored_files f JOIN document_versions v ON v.blob_key = f.key WHERE f.looked = 0 LIMIT 1");
    if (!next) break;
    let before: string | undefined;
    for (const { key, looked } of deps.db.all<{ key: string; looked: number }>(
      "SELECT v.blob_key AS key, f.looked FROM document_versions v JOIN stored_files f ON f.key = v.blob_key WHERE v.document_id = ? ORDER BY v.number",
      next.id,
    )) {
      if (!looked && key !== before) {
        const kept = await lookAt(deps, key);
        if (!kept) continue; // its file is missing: nothing can be built on it
        const bytes = kept.base === null && before ? await deps.blobs.get(key) : null;
        const packed = bytes && (await deps.blobs.prepare(key, bytes, before, true));
        if (packed?.base) {
          await deps.blobs.store(packed);
          noteFile(deps, key, packed);
          freed += kept.bytes - packed.bytes;
        }
      }
      before = key;
    }
  }
  if (freed) deps.log.info("old versions packed", { freedBytes: freed });
  return freed;
}

/** Files that nobody refers to: the server was stopped between deleting a document and deleting its files. */
export async function dropLostFiles(deps: AppDeps): Promise<number> {
  if (deps.db.get("SELECT 1 AS x FROM stored_files WHERE looked = 0 LIMIT 1")) return 0;
  const lost = deps.db.all<{ key: string }>("SELECT key FROM stored_files f WHERE NOT EXISTS (SELECT 1 FROM document_versions v WHERE v.blob_key = f.key) LIMIT 500").map((r) => r.key);
  await dropFiles(deps, lost);
  return lost.length;
}
