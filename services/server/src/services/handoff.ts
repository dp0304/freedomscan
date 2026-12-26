import type { HandoffEvent, HandoffSession } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { ApiFail, fail } from "../http/errors.ts";
import { HOUR, MINUTE } from "../http/rate-limit.ts";
import { safeEqual, sha256Hex, tokenHash } from "../util/crypto.ts";
import { newId, randomToken } from "../util/ids.ts";
import { addMs, iso } from "../util/time.ts";
import { signedTempUrl, sniffUpload } from "./files.ts";

/**
 * Phone → desktop hand-off (§8.2.3): the desktop shows a QR code with an unguessable id; the phone
 * (app or apps/portal) uploads scans; the desktop follows along over SSE with the secret.
 *
 * Works without an account for one-time use ("只用一次時不需要帳號，傳輸加密"):
 *  - an anonymous code can be scanned for 10 minutes, is single-use (closed for good once the phone
 *    says "done") and creation is rate-limited per IP;
 *  - only the holder of the secret sees events, and download links only travel inside that stream;
 *  - files are encrypted at rest like every blob, and an anonymous session keeps nothing once it
 *    ends: downloads stop at the end (expiry, or a short grace after "done") and the files and
 *    events are purged by the jobs runner;
 *  - it ends after six hours, all of them together get 2 GB of the disk, and a server that says who may
 *    have an account (`SIGN_UP_ALLOWED`) keeps nothing for the others.
 * Signed-in sessions behave as before (15 minutes, files kept for an hour after expiry).
 * Once a phone is there, a session lasts an hour from its last sign of life: whoever scans a long
 * contract sends everything at the end, and lost all of it when the code ran out in the meantime.
 */
interface HandoffRow {
  id: string;
  account_id: string | null;
  secret_hash: string;
  created_at: string;
  expires_at: string;
  connected_at: string | null;
  done_at: string | null;
  purged_at: string | null;
}

const TTL_MS = 15 * MINUTE;
const ANON_TTL_MS = 10 * MINUTE;
const CONNECTED_TTL_MS = HOUR;
/** After "done", the desktop still has this long to fetch the last files of an anonymous session. */
export const ANON_DONE_GRACE_MS = 2 * MINUTE;
const MAX_FILES = 30;
const ANON_MAX_BYTES = 100 * 1024 * 1024;
const ANON_ALL_BYTES = 2 * 1024 * 1024 * 1024;
const ANON_LONGEST_MS = 6 * HOUR;

export const handoffChannel = (id: string) => `handoff:${id}`;

/** `accountId` null = anonymous one-time session; `ip` is used for its rate limit only (never stored). */
export function createHandoff(deps: AppDeps, accountId: string | null, ip: string): HandoffSession {
  if (accountId) deps.limiter.enforce(`handoff:create:${accountId}`, 30, HOUR);
  else {
    if (deps.config.signUpAllowed.length) throw fail.unauthorized("Sign in to receive files from your phone on this server.");
    // generous enough for an office behind one NAT address, tight enough to stop scripted abuse
    deps.limiter.enforce(`handoff:anon:min:${ip}`, 5, MINUTE);
    deps.limiter.enforce(`handoff:anon:hour:${ip}`, 30, HOUR);
  }
  const id = randomToken(16); // 128-bit, URL-safe: the capability for the phone side
  const secret = randomToken(32); // 256-bit: the capability for the desktop side
  const now = deps.clock.now();
  const expiresAt = iso(addMs(now, accountId ? TTL_MS : ANON_TTL_MS));
  deps.db.run(
    "INSERT INTO handoffs (id, account_id, secret_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    id,
    accountId,
    tokenHash(secret),
    iso(now),
    expiresAt,
  );
  return { id, url: `${deps.config.portalBaseUrl}/h/${id}`, secret, expiresAt };
}

function find(deps: AppDeps, id: string): HandoffRow | undefined {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) return undefined;
  return deps.db.get<HandoffRow>("SELECT * FROM handoffs WHERE id = ?", id);
}

const live = (deps: AppDeps, h: HandoffRow) => !h.done_at && !h.purged_at && Date.parse(h.expires_at) > deps.clock.now().getTime();

/** When an anonymous session stops serving anything: expiry, or "done" + grace, whichever is first. */
function anonEnd(h: HandoffRow): number {
  const expires = Date.parse(h.expires_at);
  return h.done_at ? Math.min(expires, Date.parse(h.done_at) + ANON_DONE_GRACE_MS) : expires;
}

function ended(deps: AppDeps, h: HandoffRow): boolean {
  return !h.account_id && (!!h.purged_at || anonEnd(h) <= deps.clock.now().getTime());
}

function emit(deps: AppDeps, id: string, event: Record<string, unknown>): void {
  deps.db.run("INSERT INTO handoff_events (handoff_id, event) VALUES (?, ?)", id, JSON.stringify(event));
  deps.bus.emit(handoffChannel(id), event);
}

/** File events carry a fresh download link each time they are delivered (never past the session's end). */
export function hydrate(deps: AppDeps, raw: Record<string, unknown>): HandoffEvent {
  if (raw.kind !== "file") return raw as HandoffEvent;
  const f = deps.db.get<{ blob_key: string; file_name: string; mime: string; expires_at: string | null }>(
    "SELECT f.blob_key, f.file_name, f.mime, t.expires_at FROM handoff_files f LEFT JOIN temp_blobs t ON t.key = f.blob_key WHERE f.id = ?",
    raw.fileId as string,
  );
  let downloadUrl = "";
  if (f?.expires_at) {
    const left = Math.floor((Date.parse(f.expires_at) - deps.clock.now().getTime()) / 1000);
    if (left > 0) downloadUrl = signedTempUrl(deps, f.blob_key, f.file_name, f.mime, Math.min(600, left)).url;
  }
  return { ...(raw as Omit<Extract<HandoffEvent, { kind: "file" }>, "downloadUrl">), downloadUrl } as HandoffEvent;
}

/** Desktop side: verify the secret (constant time); returns the events so far. */
export function openHandoffStream(deps: AppDeps, id: string, secret: string | undefined): { row: HandoffRow; past: HandoffEvent[] } {
  const h = find(deps, id);
  if (!h || !secret || secret.length > 200 || !safeEqual(tokenHash(secret), h.secret_hash)) throw fail.notFound("Hand-off");
  if (ended(deps, h)) throw fail.gone("This hand-off has ended and its files were deleted. Start a new one.");
  const past = deps.db
    .all<{ event: string }>("SELECT event FROM handoff_events WHERE handoff_id = ? ORDER BY id", id)
    .map((e) => hydrate(deps, JSON.parse(e.event) as Record<string, unknown>));
  return { row: h, past };
}

/** The phone is there: the session goes on, and with it what was sent already. */
function goOn(deps: AppDeps, h: HandoffRow): void {
  const last = h.account_id ? Infinity : Date.parse(h.created_at) + ANON_LONGEST_MS;
  const end = iso(new Date(Math.min(deps.clock.now().getTime() + CONNECTED_TTL_MS, last)));
  if (end <= h.expires_at) return;
  h.expires_at = end;
  deps.db.run("UPDATE handoffs SET expires_at = ? WHERE id = ?", h.expires_at, h.id);
  deps.db.run("UPDATE temp_blobs SET expires_at = ? WHERE key IN (SELECT blob_key FROM handoff_files WHERE handoff_id = ?)", blobEnd(h), h.id);
}

/** Anonymous: downloadable only while the session lasts. Signed-in: an hour longer. */
const blobEnd = (h: HandoffRow) => (h.account_id ? iso(addMs(new Date(h.expires_at), HOUR)) : h.expires_at);

/** When the stream to the computer may end: the session goes on while the phone is at work. */
export function handoffEnd(deps: AppDeps, id: string): number {
  return Date.parse(find(deps, id)?.expires_at ?? "") || 0;
}

export function publicHandoff(deps: AppDeps, id: string): { valid: boolean; expiresAt: string } {
  const h = find(deps, id);
  if (!h) throw fail.notFound("This link");
  const valid = live(deps, h);
  if (valid) goOn(deps, h);
  if (valid && !h.connected_at) {
    const at = iso(deps.clock.now());
    deps.db.run("UPDATE handoffs SET connected_at = ? WHERE id = ?", at, id);
    emit(deps, id, { kind: "connected", at });
  }
  return { valid, expiresAt: h.expires_at };
}

export function assertHandoffOpen(deps: AppDeps, id: string): HandoffRow {
  const h = find(deps, id);
  if (!h) throw fail.notFound("This link");
  if (!live(deps, h)) throw fail.gone("This hand-off has ended. Scan the QR code again.");
  return h;
}

export async function addHandoffFile(deps: AppDeps, id: string, file: { name: string; bytes: Uint8Array }): Promise<{ fileId: string }> {
  const h = assertHandoffOpen(deps, id);
  // Sent again because the answer was lost on the way: it is here already.
  const sha = sha256Hex(file.bytes);
  const again = deps.db.get<{ id: string }>("SELECT id FROM handoff_files WHERE handoff_id = ? AND sha256 = ?", id, sha);
  if (again) return { fileId: again.id };
  const totals = deps.db.get<{ n: number; bytes: number }>("SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS bytes FROM handoff_files WHERE handoff_id = ?", id);
  if ((totals?.n ?? 0) >= MAX_FILES) throw fail.validation(`Send up to ${MAX_FILES} files per hand-off.`);
  if (!h.account_id && Number(totals?.bytes ?? 0) + file.bytes.byteLength > ANON_MAX_BYTES) {
    throw new ApiFail(413, "validation", "This hand-off is full. Sign in to send more, or start a new one.", { maxBytes: ANON_MAX_BYTES });
  }
  if (!h.account_id) {
    const all = deps.db.get<{ bytes: number }>("SELECT COALESCE(SUM(f.size_bytes), 0) AS bytes FROM handoff_files f JOIN handoffs h ON h.id = f.handoff_id WHERE h.account_id IS NULL");
    if (Number(all?.bytes ?? 0) + file.bytes.byteLength > ANON_ALL_BYTES) throw new ApiFail(507, "quota_exceeded", "This server has no room for more files without an account right now. Sign in, or try again later.");
  }
  const mime = sniffUpload(file.bytes);
  if (!mime) throw new ApiFail(415, "validation", "Only PDF, JPEG and PNG files are accepted.");
  goOn(deps, h);
  const scan = await deps.scanner.scan(file.bytes, { fileName: file.name, mime });
  if (!scan.clean) throw new ApiFail(422, "validation", "This file didn't pass the safety check.");
  const pages = mime === "application/pdf" ? ((await deps.libs.pdf.strangers.pageCount(file.bytes)) ?? 0) : 1;
  const fileId = newId();
  const fileName = file.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 200) || (mime === "application/pdf" ? "scan.pdf" : "scan.jpg");
  const blobKey = `tmp/handoff/${id}/${fileId}`;
  await deps.blobs.put(blobKey, file.bytes);
  const now = deps.clock.now();
  deps.db.tx(() => {
    deps.db.run(
      "INSERT INTO handoff_files (id, handoff_id, file_name, mime, pages, size_bytes, blob_key, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      fileId,
      id,
      fileName,
      mime,
      pages,
      file.bytes.byteLength,
      blobKey,
      sha,
      iso(now),
    );
    deps.db.run("INSERT INTO temp_blobs (key, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)", blobKey, h.account_id, blobEnd(h), iso(now));
  });
  emit(deps, id, { kind: "file", at: iso(now), fileId, fileName, pages });
  return { fileId };
}

/** The phone is finished. Single use: no more uploads; anonymous files stay fetchable for a short grace. */
export function finishHandoff(deps: AppDeps, id: string): void {
  const h = find(deps, id);
  if (!h) throw fail.notFound("This link");
  if (h.done_at) return;
  const now = deps.clock.now();
  const at = iso(now);
  deps.db.run("UPDATE handoffs SET done_at = ? WHERE id = ?", at, id);
  if (!h.account_id) {
    const end = iso(new Date(Math.min(Date.parse(h.expires_at), now.getTime() + ANON_DONE_GRACE_MS)));
    deps.db.run("UPDATE temp_blobs SET expires_at = ? WHERE key IN (SELECT blob_key FROM handoff_files WHERE handoff_id = ?) AND expires_at > ?", end, id, end);
  }
  emit(deps, id, { kind: "done", at });
}

/**
 * Jobs runner: delete the files and events of anonymous sessions that have ended. The session row
 * (id + secret hash only) stays until the hourly cleanup so late visitors get "ended", not "unknown".
 */
export async function purgeEndedHandoffs(deps: AppDeps): Promise<number> {
  const now = deps.clock.now();
  const rows = deps.db.all<{ id: string }>(
    `SELECT id FROM handoffs WHERE account_id IS NULL AND purged_at IS NULL
       AND (expires_at <= ? OR (done_at IS NOT NULL AND done_at <= ?)) LIMIT 200`,
    iso(now),
    iso(addMs(now, -ANON_DONE_GRACE_MS)),
  );
  for (const { id } of rows) {
    const files = deps.db.all<{ blob_key: string }>("SELECT blob_key FROM handoff_files WHERE handoff_id = ?", id);
    for (const f of files) await deps.blobs.delete(f.blob_key).catch(() => {});
    deps.db.tx(() => {
      for (const f of files) deps.db.run("DELETE FROM temp_blobs WHERE key = ?", f.blob_key);
      deps.db.run("DELETE FROM handoff_files WHERE handoff_id = ?", id);
      deps.db.run("DELETE FROM handoff_events WHERE handoff_id = ?", id);
      deps.db.run("UPDATE handoffs SET purged_at = ? WHERE id = ?", iso(now), id);
    });
  }
  return rows.length;
}
