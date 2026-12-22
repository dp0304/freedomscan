import { SIGNED_URL_TTL_SECONDS } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { newId } from "../util/ids.ts";
import { addMs, iso } from "../util/time.ts";
import { signFileUrl } from "./documents.ts";

/**
 * Short-lived blobs (exports, packet exports, hand-off files). Stored encrypted like documents,
 * tracked in `temp_blobs` and removed by the cleanup job after `expires_at`.
 */
export async function putTempBlob(
  deps: AppDeps,
  opts: { accountId: string | null; prefix: string; bytes: Uint8Array; ttlMs: number; key?: string },
): Promise<string> {
  const key = opts.key ?? `tmp/${opts.prefix}/${newId()}`;
  await deps.blobs.put(key, opts.bytes);
  const now = deps.clock.now();
  deps.db.run(
    "INSERT INTO temp_blobs (key, account_id, expires_at, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at",
    key,
    opts.accountId,
    iso(addMs(now, opts.ttlMs)),
    iso(now),
  );
  return key;
}

/** A signed download link for a temp blob (`n` = file name, `t` = content type). */
export function signedTempUrl(deps: AppDeps, key: string, fileName: string, mime: string, ttlSeconds = SIGNED_URL_TTL_SECONDS) {
  return signFileUrl(deps, { k: "tmp", b: key, n: fileName, t: mime }, ttlSeconds);
}

export function tempBlobAlive(deps: AppDeps, key: string): boolean {
  const r = deps.db.get<{ expires_at: string }>("SELECT expires_at FROM temp_blobs WHERE key = ?", key);
  return !!r && Date.parse(r.expires_at) > deps.clock.now().getTime();
}

export async function deleteTempBlob(deps: AppDeps, key: string): Promise<void> {
  await deps.blobs.delete(key).catch(() => {});
  deps.db.run("DELETE FROM temp_blobs WHERE key = ?", key);
}

/** Magic-byte sniffing for the formats the public upload routes accept. */
export function sniffUpload(bytes: Uint8Array): "application/pdf" | "image/jpeg" | "image/png" | null {
  if (bytes.byteLength >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) return "application/pdf";
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.byteLength >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  return null;
}
