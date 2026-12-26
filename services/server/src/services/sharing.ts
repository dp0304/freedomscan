import { LIMITS, type PublicShareView, type ShareAccessEvent, type ShareLink, type ShareLinkCreate } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type AccountRow, type DocumentRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { MINUTE } from "../http/rate-limit.ts";
import { t } from "../i18n/messages.ts";
import { hashPassword, safeEqual, tokenHash, verifyPassword } from "../util/crypto.ts";
import { extractionCode, newId, randomToken } from "../util/ids.ts";
import { addDays, iso } from "../util/time.ts";
import { checkCode, codeFailure, issueCode, normalizeEmail } from "./codes.ts";
import { getRow, getVersion, requireDocument, signFileUrl } from "./documents.ts";
import { loadScope, type Scope } from "./folders.ts";
import { activeShareLinks, limitsFor, loadAccount } from "./plans.ts";

/**
 * Share links (§8.11): ≥256-bit tokens (stored hashed + sealed so the owner can copy the URL again),
 * expiry capped by plan, scrypt passwords, CN 4-char extraction code on by default, optional e-mail
 * verification, watermark, page subsets, access log with approximate region only, revoke.
 */
export interface ShareRow {
  id: string;
  account_id: string;
  token_hash: string;
  token_enc: string;
  document_ids: string;
  pages: string | null;
  expires_at: string;
  password_hash: string | null;
  extraction_code_enc: string | null;
  allow_download: number;
  watermark_text: string | null;
  require_email: number;
  active: number;
  created_by_client_id: string | null;
  failed_unlocks: number;
  created_at: string;
  revoked_at: string | null;
  view_count: number;
}

const MAX_DAYS_UNLIMITED = 3650;
/** The link itself is asked again for every file, so a page that stays open may keep its addresses. */
const SHARED_FILE_TTL_S = 12 * 3600;

export function shareUrl(deps: AppDeps, token: string): string {
  return `${deps.config.portalBaseUrl}/s/${token}`;
}

export function toShareLink(deps: AppDeps, r: ShareRow): ShareLink {
  const token = deps.keyring.openString(r.token_enc, `share:${r.id}`);
  const pages = parseJson<Record<string, number[]> | null>(r.pages, null);
  const documentIds = parseJson<string[]>(r.document_ids, []);
  return {
    id: r.id,
    token,
    url: shareUrl(deps, token),
    documentIds,
    titles: documentIds.flatMap((id) => deps.db.get<{ title: string }>("SELECT title FROM documents WHERE id = ? AND trashed_at IS NULL", id)?.title ?? []),
    ...(pages ? { pages } : {}),
    expiresAt: r.expires_at,
    hasPassword: !!r.password_hash,
    ...(r.extraction_code_enc ? { extractionCode: deps.keyring.openString(r.extraction_code_enc, `share-code:${r.id}`) } : {}),
    allowDownload: !!r.allow_download,
    ...(r.watermark_text ? { watermarkText: r.watermark_text } : {}),
    requireEmailVerification: !!r.require_email,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
    viewCount: r.view_count,
  };
}

export async function createShareLink(
  deps: AppDeps,
  scope: Scope,
  input: ShareLinkCreate,
  opts: { clientId?: string; active?: boolean } = {},
): Promise<ShareLink> {
  const now = deps.clock.now();
  const ids = [...new Set(input.documentIds)];
  if (!ids.length || ids.length > LIMITS.shareDocuments) throw fail.validation(`Share 1–${LIMITS.shareDocuments} documents per link.`);
  const docs: DocumentRow[] = ids.map((id) => requireDocument(deps, scope, id, "share").row);
  if (input.pages) {
    for (const [docId, pages] of Object.entries(input.pages)) {
      const d = docs.find((x) => x.id === docId);
      if (!d) throw fail.validation("Page selections must refer to shared documents.");
      if (!pages.length || pages.some((p) => d.pages > 0 && p > d.pages)) throw fail.validation("A selected page is outside the document.");
    }
  }
  const { limits } = limitsFor(deps, scope.account);
  const maxDays = limits.shareLinkMaxDays ?? MAX_DAYS_UNLIMITED;
  if (input.expiresInDays > maxDays) {
    throw fail.planLimit(`Links on your plan can last up to ${maxDays} days.`, { maxDays });
  }
  if (limits.activeShareLinks !== null && activeShareLinks(deps, scope.account.id, now) >= limits.activeShareLinks) {
    throw fail.planLimit(`Your plan allows ${limits.activeShareLinks} active share links. Revoke one or upgrade.`, { limit: limits.activeShareLinks });
  }
  const watermark = input.watermarkText?.trim() || null;
  // Said to whoever shares, not to the person who opens the link.
  if (watermark && !deps.libs.pdf.canWrite(watermark)) throw fail.font();
  if (deps.policy.share.contentModeration) {
    const verdict = await deps.moderator.check({ kind: "share", text: docs.map((d) => d.title).join("\n") });
    if (!verdict.allowed) throw fail.forbidden("This content can't be shared publicly.", { reason: "moderation" });
  }
  const wantCode = input.extractionCode ?? deps.policy.share.extractionCodeByDefault;
  const id = newId();
  const token = randomToken(32);
  const code = wantCode ? extractionCode(4) : null;
  deps.db.run(
    `INSERT INTO share_links (id, account_id, token_hash, token_enc, document_ids, pages, expires_at, password_hash, extraction_code_enc,
       allow_download, watermark_text, require_email, active, created_by_client_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    scope.account.id,
    tokenHash(token),
    deps.keyring.sealString(token, `share:${id}`),
    JSON.stringify(ids),
    input.pages ? JSON.stringify(input.pages) : null,
    iso(addDays(now, input.expiresInDays)),
    input.password ? await hashPassword(input.password) : null,
    code ? deps.keyring.sealString(code, `share-code:${id}`) : null,
    input.allowDownload,
    watermark,
    !!input.requireEmailVerification,
    opts.active ?? true,
    opts.clientId ?? null,
    iso(now),
  );
  return toShareLink(deps, getShareRow(deps, id)!);
}

export function getShareRow(deps: AppDeps, id: string): ShareRow | undefined {
  return deps.db.get<ShareRow>("SELECT * FROM share_links WHERE id = ?", id);
}

export function listShareLinks(deps: AppDeps, accountId: string): ShareLink[] {
  return deps.db
    .all<ShareRow>("SELECT * FROM share_links WHERE account_id = ? AND active = 1 ORDER BY created_at DESC LIMIT 1000", accountId)
    .map((r) => toShareLink(deps, r));
}

export function revokeShareLink(deps: AppDeps, accountId: string, id: string): void {
  const r = deps.db.get<ShareRow>("SELECT * FROM share_links WHERE id = ? AND account_id = ?", id, accountId);
  if (!r) throw fail.notFound("Share link");
  if (!r.revoked_at) deps.db.run("UPDATE share_links SET revoked_at = ? WHERE id = ?", iso(deps.clock.now()), id);
}

export function shareAccessLog(deps: AppDeps, accountId: string, id: string): ShareAccessEvent[] {
  if (!deps.db.get("SELECT 1 AS x FROM share_links WHERE id = ? AND account_id = ?", id, accountId)) throw fail.notFound("Share link");
  return deps.db
    .all<{ at: string; action: ShareAccessEvent["action"]; approx_region: string | null; verified_email: string | null }>(
      "SELECT at, action, approx_region, verified_email FROM share_access WHERE share_link_id = ? ORDER BY id DESC LIMIT 1000",
      id,
    )
    .map((e) => ({ at: e.at, action: e.action, ...(e.approx_region ? { approxRegion: e.approx_region } : {}), ...(e.verified_email ? { verifiedEmail: e.verified_email } : {}) }));
}

function logAccess(deps: AppDeps, linkId: string, action: ShareAccessEvent["action"], region?: string, email?: string): void {
  deps.db.run(
    "INSERT INTO share_access (share_link_id, at, action, approx_region, verified_email) VALUES (?, ?, ?, ?, ?)",
    linkId,
    iso(deps.clock.now()),
    action,
    region ?? null,
    email ?? null,
  );
}

// ---------------------------------------------------------------------------------------------
// Public side (apps/portal)
// ---------------------------------------------------------------------------------------------

/** Unknown or not-yet-approved → 404; revoked or expired → 410. Same answer for every caller. */
export function findLiveShare(deps: AppDeps, token: string): ShareRow {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) throw fail.notFound("This link");
  const r = deps.db.get<ShareRow>("SELECT * FROM share_links WHERE token_hash = ?", tokenHash(token));
  if (!r || !r.active) throw fail.notFound("This link");
  if (r.revoked_at) throw fail.gone("This link was turned off by its owner.");
  if (Date.parse(r.expires_at) <= deps.clock.now().getTime()) throw fail.gone("This link has expired.");
  return r;
}

type LockKind = NonNullable<PublicShareView["lockKind"]>;
const locksOf = (r: ShareRow): LockKind[] => [
  ...(r.extraction_code_enc ? (["extraction_code"] as const) : []),
  ...(r.password_hash ? (["password"] as const) : []),
  ...(r.require_email ? (["email"] as const) : []),
];

/** The sharer's documents that are still reachable through their scope (left family → gone). */
function liveDocuments(deps: AppDeps, r: ShareRow): { owner: AccountRow; docs: DocumentRow[] } {
  const owner = loadAccount(deps, r.account_id);
  if (!owner) throw fail.gone("This link is no longer available.");
  const scope = loadScope(deps, owner);
  const docs: DocumentRow[] = [];
  for (const id of parseJson<string[]>(r.document_ids, [])) {
    const d = getRow(deps, id);
    if (d && !d.trashed_at && scope.folders.has(d.folder_id)) docs.push(d);
  }
  if (!docs.length) throw fail.gone("The shared documents are no longer available.");
  return { owner, docs };
}

function view(deps: AppDeps, r: ShareRow, unlocked: boolean): PublicShareView {
  const { owner, docs } = liveDocuments(deps, r);
  const locks = locksOf(r);
  const locked = !unlocked && locks.length > 0;
  const pages = parseJson<Record<string, number[]> | null>(r.pages, null);
  const base = {
    title: locked ? `${docs.length} ${docs.length === 1 ? "document" : "documents"}` : docs.length === 1 ? docs[0]!.title : `${docs[0]!.title} (+${docs.length - 1})`,
    ownerDisplayName: owner.display_name,
    expiresAt: r.expires_at,
    locked,
    ...(locked ? { lockKind: locks[0]! } : {}),
    documentCount: docs.length,
    allowDownload: !!r.allow_download,
    ...(r.watermark_text ? { watermarkText: r.watermark_text } : {}),
    poweredBy: true as const,
  };
  if (locked) return base;
  return {
    ...base,
    documents: docs.map((d) => ({
      id: d.id,
      title: d.title,
      pages: pages?.[d.id]?.length ?? d.pages,
      fileUrl: signFileUrl(deps, { k: "share", s: r.id, d: d.id }, SHARED_FILE_TTL_S).url,
    })),
  };
}

export function publicShareView(deps: AppDeps, token: string, region?: string): PublicShareView {
  const r = findLiveShare(deps, token);
  const v = view(deps, r, false);
  if (!v.locked) {
    deps.db.run("UPDATE share_links SET view_count = view_count + 1 WHERE id = ?", r.id);
    logAccess(deps, r.id, "view", region);
  }
  return v;
}

export async function unlockShare(
  deps: AppDeps,
  token: string,
  body: { password?: string; extractionCode?: string; email?: string; emailCode?: string },
  ctx: { ip: string; region?: string },
): Promise<PublicShareView> {
  const r = findLiveShare(deps, token);
  deps.limiter.enforce(`share:unlock:${r.id}:${ctx.ip}`, 10, 15 * MINUTE);
  deps.limiter.enforce(`share:unlock:${r.id}`, 100, 60 * MINUTE);
  const locks = locksOf(r);
  // A link may have several locks, and the page opens them one after the other: what is still missing isn't wrong.
  const failed = (lockKind: LockKind, given: boolean) => {
    if (!given) return fail.passwordRequired(lockKind === "extraction_code" ? "Enter the extraction code." : "Enter the password.", { lockKind, locks, missing: true });
    deps.db.run("UPDATE share_links SET failed_unlocks = failed_unlocks + 1 WHERE id = ?", r.id);
    logAccess(deps, r.id, "unlock_failed", ctx.region);
    return fail.passwordRequired(lockKind === "extraction_code" ? "The extraction code is not correct." : "The password is not correct.", { lockKind, locks });
  };
  if (r.extraction_code_enc) {
    const code = deps.keyring.openString(r.extraction_code_enc, `share-code:${r.id}`);
    if (!body.extractionCode || !safeEqual(body.extractionCode.trim().toLowerCase(), code.toLowerCase())) throw failed("extraction_code", !!body.extractionCode);
  }
  if (r.password_hash && !(body.password && (await verifyPassword(body.password, r.password_hash)))) throw failed("password", !!body.password);
  let verifiedEmail: string | undefined;
  if (r.require_email) {
    if (!body.email) throw fail.verificationRequired("Enter your email address to get a code.", { lockKind: "email", locks, missing: true });
    const email = normalizeEmail(body.email);
    if (!body.emailCode) {
      deps.limiter.enforce(`share:code:${r.id}:${email}`, 5, 15 * MINUTE);
      const owner = loadAccount(deps, r.account_id);
      const locale = (owner?.locale ?? deps.policy.defaultLocale) as Parameters<typeof t>[0];
      const code = issueCode(deps, `share:${r.id}`, email, ctx.ip);
      await deps.mailer.send({ to: email, subject: t(locale, "verify.subject", { name: owner?.display_name ?? "" }), text: t(locale, "verify.body", { code }), meta: { code } });
      // portal contract: `{ email }` alone → 200 with the still-locked view = "code sent"
      return { ...view(deps, r, false), locked: true, lockKind: "email" };
    }
    const check = checkCode(deps, `share:${r.id}`, email, body.emailCode, ctx.ip);
    if (!check.ok) {
      logAccess(deps, r.id, "unlock_failed", ctx.region);
      if (check.reason === "wait") throw codeFailure(check);
      throw fail.verificationRequired("That code didn't work. Check it or ask for a new one.", { lockKind: "email", reason: check.reason, locks });
    }
    verifiedEmail = email;
  }
  const v = view(deps, r, true);
  deps.db.run("UPDATE share_links SET view_count = view_count + 1 WHERE id = ?", r.id);
  logAccess(deps, r.id, "view", ctx.region, verifiedEmail);
  return v;
}

export function reportShare(deps: AppDeps, token: string, reason: string, ip: string): void {
  const r = findLiveShare(deps, token);
  deps.limiter.enforce(`share:report:${ip}`, 10, 60 * MINUTE);
  deps.db.run("INSERT INTO share_reports (id, share_link_id, reason, at) VALUES (?, ?, ?, ?)", newId(), r.id, reason.trim().slice(0, 2000), iso(deps.clock.now()));
  deps.log.warn("share link reported", { shareLinkId: r.id });
}

/** Bytes for GET /v1/files/<share grant>: link must still be live; watermark + page subset applied. */
export async function shareFileBytes(
  deps: AppDeps,
  linkId: string,
  documentId: string,
  download: boolean,
  region?: string,
): Promise<{ bytes: Uint8Array; title: string }> {
  const r = getShareRow(deps, linkId);
  if (!r || !r.active) throw fail.notFound("File");
  if (r.revoked_at || Date.parse(r.expires_at) <= deps.clock.now().getTime()) throw fail.gone("This link is no longer available.");
  if (download && !r.allow_download) throw fail.forbidden("The owner turned off downloads for this link.");
  const { docs } = liveDocuments(deps, r);
  const d = docs.find((x) => x.id === documentId);
  if (!d) throw fail.notFound("File");
  const v = getVersion(deps, d.id, d.current_version)!;
  let bytes = await deps.blobs.get(v.blob_key);
  if (!bytes) throw fail.notFound("File");
  const pages = parseJson<Record<string, number[]> | null>(r.pages, null)?.[d.id];
  if (pages?.length) bytes = await deps.libs.pdf.strangers.selectPages(bytes, pages);
  if (r.watermark_text) bytes = await deps.libs.pdf.strangers.addWatermark(bytes, { text: r.watermark_text, tiled: true, opacity: 0.18 });
  if (download) logAccess(deps, r.id, "download", region);
  return { bytes, title: d.title };
}
