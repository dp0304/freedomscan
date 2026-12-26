import { appLink, DOCUMENT_SCHEMA_VERSION, LIMITS, MODE_DEFAULT_TYPE, type InboxItem, type InboxLink, type InboxLinkCreate, type Locale, type PublicInboxView, type Submission } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type AccountRow, type FolderRow } from "../db/rows.ts";
import { ApiFail, fail } from "../http/errors.ts";
import { MINUTE } from "../http/rate-limit.ts";
import { t } from "../i18n/messages.ts";
import { safeEqual, sha256Hex, tokenHash } from "../util/crypto.ts";
import { newId, randomToken } from "../util/ids.ts";
import { sniffImage } from "../util/pdf-builder.ts";
import { addDays, iso } from "../util/time.ts";
import { dayFor } from "./days.ts";
import { checkCode, codeFailure, issueCode, normalizeEmail, normalizePhone } from "./codes.ts";
import { createDocumentFromPdf, saysAnything } from "./documents.ts";
import { sniffUpload } from "./files.ts";
import { ensureChildFolder, ensureSystemFolder, folderPath, loadScope, requireFolder, type Scope } from "./folders.ts";
import { notify, sendLater } from "./notifications.ts";
import { activeInboxLinks, assertCanStore, inboxSubmissionsThisMonth, limitsFor, loadAccount } from "./plans.ts";

/**
 * Inbox links (§8.12): ask someone for documents without them having an account. Files are
 * staged (encrypted), virus-scanned (+ moderated in CN), and on submit become documents in
 * `<destination>/<sender>/` named "<item> - <sender>". What a file has as text says which kind of paper it is and what
 * stands on it. Pages that are only pictures can't be read here: an app does that (`needsReading`).
 */
interface LinkRow {
  id: string;
  account_id: string;
  token_hash: string;
  token_enc: string;
  name: string;
  items: string;
  destination_folder_id: string;
  expires_at: string;
  max_submissions: number | null;
  verification: "none" | "email" | "phone";
  notify: number;
  created_at: string;
  revoked_at: string | null;
}

interface SubmissionRow {
  id: string;
  link_id: string;
  sender_name: string;
  sender_email: string | null;
  sender_phone: string | null;
  verified: number;
  status: Submission["status"];
  upload_token_hash: string;
  created_at: string;
  submitted_at: string | null;
}

interface FileRow {
  id: string;
  submission_id: string;
  item_id: string;
  file_name: string;
  mime: string;
  pages: number;
  size_bytes: number;
  blob_key: string | null;
  document_id: string | null;
  scan_status: "pending" | "clean" | "infected" | "rejected";
  created_at: string;
}

const MAX_FILES_PER_SUBMISSION = 60;
/** A PNG says in 400 KB what takes 400 MB to unpack. The largest cameras make 200 million, but no PNG of them. */
const MAX_PNG_PIXELS = 120_000_000;
/** How long a sender waits while the server reads what they have sent. */
const READING_MS = 60_000;

const submittedCount = (deps: AppDeps, linkId: string) =>
  deps.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM inbox_submissions WHERE link_id = ? AND submitted_at IS NOT NULL", linkId)?.n ?? 0;

export function inboxUrl(deps: AppDeps, token: string): string {
  return `${deps.config.portalBaseUrl}/r/${token}`;
}

function toLink(deps: AppDeps, r: LinkRow): InboxLink {
  const token = deps.keyring.openString(r.token_enc, `inbox:${r.id}`);
  return {
    id: r.id,
    token,
    url: inboxUrl(deps, token),
    name: r.name,
    ownerDisplayName: loadAccount(deps, r.account_id)?.display_name ?? "",
    items: parseJson<InboxItem[]>(r.items, []),
    destinationFolderId: r.destination_folder_id,
    expiresAt: r.expires_at,
    maxSubmissions: r.max_submissions,
    verification: r.verification,
    notifyOnSubmission: !!r.notify,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
    submissionCount: submittedCount(deps, r.id),
  };
}

function toSubmission(deps: AppDeps, s: SubmissionRow): Submission {
  const files = deps.db.all<FileRow>("SELECT * FROM inbox_files WHERE submission_id = ? ORDER BY created_at, id", s.id);
  return {
    id: s.id,
    inboxLinkId: s.link_id,
    senderName: s.sender_name,
    ...(s.sender_email ? { senderEmail: s.sender_email } : {}),
    ...(s.sender_phone ? { senderPhone: s.sender_phone } : {}),
    verified: !!s.verified,
    files: files.map((f) => ({
      itemId: f.item_id,
      fileName: f.file_name,
      pages: f.pages,
      sizeBytes: f.size_bytes,
      ...(f.document_id ? { documentId: f.document_id } : {}),
      scanStatus: f.scan_status,
    })),
    status: s.status,
    createdAt: s.created_at,
    submittedAt: s.submitted_at,
  };
}

// ---------------------------------------------------------------------------------------------
// Owner side
// ---------------------------------------------------------------------------------------------
export async function createInboxLink(deps: AppDeps, scope: Scope, body: InboxLinkCreate): Promise<InboxLink> {
  const now = deps.clock.now();
  requireFolder(scope, body.destinationFolderId, "write");
  if (new Set(body.items.map((i) => i.id)).size !== body.items.length) throw fail.validation("Item ids must be unique.");
  const expires = Date.parse(body.expiresAt);
  if (!(expires > now.getTime())) throw fail.validation("The expiry must be in the future.");
  // A day more than the longest choice of the apps: their clock may be ahead.
  if (expires > addDays(now, LIMITS.requestDays + 1).getTime()) throw fail.validation("Inbox links can stay open for up to a year.");
  const { limits } = limitsFor(deps, scope.account);
  if (limits.activeInboxLinks !== null && activeInboxLinks(deps, scope.account.id, now) >= limits.activeInboxLinks) {
    throw fail.planLimit(`Your plan allows ${limits.activeInboxLinks} active inbox links. Close one or upgrade.`, { limit: limits.activeInboxLinks });
  }
  if (deps.policy.inbox.contentModeration) {
    const v = await deps.moderator.check({ kind: "inbox_upload", text: [body.name, ...body.items.map((i) => `${i.name} ${i.description ?? ""}`)].join("\n") });
    if (!v.allowed) throw fail.forbidden("This request can't be published.", { reason: "moderation" });
  }
  const id = newId();
  const token = randomToken(32);
  deps.db.run(
    `INSERT INTO inbox_links (id, account_id, token_hash, token_enc, name, items, destination_folder_id, expires_at, max_submissions, verification, notify, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    scope.account.id,
    tokenHash(token),
    deps.keyring.sealString(token, `inbox:${id}`),
    body.name.trim(),
    JSON.stringify(body.items),
    body.destinationFolderId,
    new Date(expires).toISOString(),
    body.maxSubmissions ?? null,
    body.verification,
    body.notifyOnSubmission,
    iso(now),
  );
  return toLink(deps, deps.db.get<LinkRow>("SELECT * FROM inbox_links WHERE id = ?", id)!);
}

export function listInboxLinks(deps: AppDeps, accountId: string): InboxLink[] {
  return deps.db.all<LinkRow>("SELECT * FROM inbox_links WHERE account_id = ? ORDER BY created_at DESC LIMIT 500", accountId).map((r) => toLink(deps, r));
}

function ownLink(deps: AppDeps, accountId: string, id: string): LinkRow {
  const r = deps.db.get<LinkRow>("SELECT * FROM inbox_links WHERE id = ? AND account_id = ?", id, accountId);
  if (!r) throw fail.notFound("Inbox link");
  return r;
}

export function revokeInboxLink(deps: AppDeps, accountId: string, id: string): void {
  const r = ownLink(deps, accountId, id);
  if (!r.revoked_at) deps.db.run("UPDATE inbox_links SET revoked_at = ? WHERE id = ?", iso(deps.clock.now()), id);
}

export function listSubmissions(deps: AppDeps, accountId: string, id: string): Submission[] {
  ownLink(deps, accountId, id);
  return deps.db
    .all<SubmissionRow>("SELECT * FROM inbox_submissions WHERE link_id = ? AND status != 'in_progress' ORDER BY created_at DESC LIMIT 1000", id)
    .map((s) => toSubmission(deps, s));
}

/** A polite "still missing" message (§8.12) — the owner sends it themselves (email/SMS/WeChat). */
export function nudgeMessage(deps: AppDeps, account: AccountRow, linkId: string, submissionId: string): string {
  const link = ownLink(deps, account.id, linkId);
  const s = deps.db.get<SubmissionRow>("SELECT * FROM inbox_submissions WHERE id = ? AND link_id = ?", submissionId, linkId);
  if (!s) throw fail.notFound("Submission");
  const have = new Set(deps.db.all<{ item_id: string }>("SELECT item_id FROM inbox_files WHERE submission_id = ? AND scan_status = 'clean'", s.id).map((f) => f.item_id));
  const missing = parseJson<InboxItem[]>(link.items, []).filter((i) => i.required && !have.has(i.id));
  const locale = account.locale as Locale;
  if (!missing.length) return t(locale, "inbox.nudge.none", { sender: s.sender_name, name: link.name });
  const token = deps.keyring.openString(link.token_enc, `inbox:${link.id}`);
  return t(locale, "inbox.nudge", { sender: s.sender_name, name: link.name, items: missing.map((i) => i.name).join(", "), url: inboxUrl(deps, token) });
}

// ---------------------------------------------------------------------------------------------
// Public (sender) side
// ---------------------------------------------------------------------------------------------
function findLink(deps: AppDeps, token: string): LinkRow {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) throw fail.notFound("This link");
  const r = deps.db.get<LinkRow>("SELECT * FROM inbox_links WHERE token_hash = ?", tokenHash(token));
  if (!r) throw fail.notFound("This link");
  return r;
}

function closedReason(deps: AppDeps, r: LinkRow): PublicInboxView["closedReason"] | undefined {
  if (r.revoked_at) return "revoked";
  if (Date.parse(r.expires_at) <= deps.clock.now().getTime()) return "expired";
  if (r.max_submissions !== null && submittedCount(deps, r.id) >= r.max_submissions) return "full";
  return undefined;
}

function openLink(deps: AppDeps, token: string): LinkRow {
  const r = findLink(deps, token);
  const reason = closedReason(deps, r);
  // portal contract: gone = expired/closed, quota_exceeded = full
  if (reason === "full") throw fail.planLimit("This link has received all the submissions it can.", { closedReason: reason });
  if (reason) throw fail.gone(reason === "expired" ? "This link has expired." : "This link was closed by its owner.", { closedReason: reason });
  return r;
}

export function publicInboxView(deps: AppDeps, token: string): PublicInboxView {
  const r = findLink(deps, token);
  const reason = closedReason(deps, r);
  return {
    name: r.name,
    ownerDisplayName: loadAccount(deps, r.account_id)?.display_name ?? "",
    expiresAt: r.expires_at,
    items: parseJson<InboxItem[]>(r.items, []),
    verification: r.verification,
    closed: !!reason,
    ...(reason ? { closedReason: reason } : {}),
    canSendCopy: deps.config.mail.transport !== "console",
  };
}

function verificationTarget(deps: AppDeps, r: LinkRow, body: { email?: string; phone?: string }): string {
  if (r.verification === "email") {
    if (!body.email) throw fail.validation("Enter your email address.");
    return normalizeEmail(body.email);
  }
  if (!body.phone) throw fail.validation("Enter your phone number.");
  return normalizePhone(body.phone, deps.config.region);
}

export async function startSenderVerification(deps: AppDeps, token: string, body: { email?: string; phone?: string }, ip: string): Promise<void> {
  const r = openLink(deps, token);
  if (r.verification === "none") throw fail.validation("This link doesn't need verification.");
  const target = verificationTarget(deps, r, body);
  deps.limiter.enforce(`inbox:verify:${ip}`, 20, 60 * MINUTE);
  deps.limiter.enforce(`inbox:verify:${r.id}:${target}`, 5, 15 * MINUTE);
  const code = issueCode(deps, `inbox:${r.id}`, target, ip);
  const locale = (loadAccount(deps, r.account_id)?.locale ?? deps.policy.defaultLocale) as Locale;
  if (r.verification === "email") await deps.mailer.send({ to: target, subject: t(locale, "verify.subject", { name: r.name }), text: t(locale, "verify.body", { code }), meta: { code } });
  else await deps.sms.send({ to: target, text: t(locale, "verify.sms", { code }), meta: { code } });
}

/** Two days before a link closes with nothing sent: the last moment to ask again. Only for links that are older than a day. */
export function emptyInboxLinks(deps: AppDeps): number {
  const now = deps.clock.now();
  const rows = deps.db.all<Pick<LinkRow, "id" | "account_id" | "name" | "expires_at"> & { begun: string | null }>(
    `SELECT id, account_id, name, expires_at, (SELECT s.sender_name FROM inbox_submissions s WHERE s.link_id = l.id AND s.status = 'in_progress' ORDER BY s.created_at DESC LIMIT 1) AS begun
     FROM inbox_links l WHERE notify = 1 AND revoked_at IS NULL AND created_at <= ? AND expires_at > ? AND expires_at <= ?
       AND NOT EXISTS (SELECT 1 FROM inbox_submissions s WHERE s.link_id = l.id AND s.submitted_at IS NOT NULL)`,
    iso(addDays(now, -1)),
    iso(now),
    iso(addDays(now, 2)),
  );
  let told = 0;
  for (const r of rows) {
    const locale = loadAccount(deps, r.account_id)!.locale as Locale;
    const date = deps.libs.i18n.formatDay(dayFor(deps, r.account_id, r.expires_at), locale);
    const id = notify(deps, r.account_id, {
      kind: "inbox_missing_items",
      title: t(locale, "inbox.missing.title", { name: r.name }),
      body: r.begun ? t(locale, "inbox.missing.begun", { sender: r.begun, date }) : t(locale, "inbox.missing.none", { date }),
      link: appLink.inboxLinks,
      dedupeKey: `inbox-missing:${r.id}`,
    });
    if (id) told++;
  }
  return told;
}

function assertMonthlyRoom(deps: AppDeps, r: LinkRow): void {
  const owner = loadAccount(deps, r.account_id);
  if (!owner) throw fail.gone("This link is no longer available.");
  const { limits } = limitsFor(deps, owner);
  if (limits.inboxSubmissionsPerMonth !== null && inboxSubmissionsThisMonth(deps, owner.id, deps.clock.now()) >= limits.inboxSubmissionsPerMonth) {
    throw fail.planLimit("This link can't accept more submissions this month. Please contact the person who sent it.");
  }
}

export function createSubmission(
  deps: AppDeps,
  token: string,
  body: { senderName: string; email?: string; phone?: string; verificationCode?: string },
  ip: string,
): { submissionId: string; uploadToken: string } {
  const r = openLink(deps, token);
  deps.limiter.enforce(`inbox:submission:${ip}`, 30, 60 * MINUTE);
  assertMonthlyRoom(deps, r);
  let email = body.email ? normalizeEmail(body.email) : null;
  let phone = body.phone ? normalizePhone(body.phone, deps.config.region) : null;
  let verified = false;
  if (r.verification !== "none") {
    const target = verificationTarget(deps, r, body);
    if (!body.verificationCode) throw fail.verificationRequired("Enter the code we sent you.");
    const check = checkCode(deps, `inbox:${r.id}`, target, body.verificationCode, ip);
    if (!check.ok && check.reason === "wait") throw codeFailure(check);
    if (!check.ok) throw fail.verificationRequired("That code didn't work. Check it or ask for a new one.", { reason: check.reason });
    verified = true;
    if (r.verification === "email") email = target;
    else phone = target;
  }
  const id = newId();
  const uploadToken = randomToken(32);
  deps.db.run(
    `INSERT INTO inbox_submissions (id, link_id, sender_name, sender_email, sender_phone, verified, status, upload_token_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'in_progress', ?, ?)`,
    id,
    r.id,
    body.senderName.trim().slice(0, 100),
    email,
    phone,
    verified,
    tokenHash(uploadToken),
    iso(deps.clock.now()),
  );
  return { submissionId: id, uploadToken };
}

function ownSubmission(deps: AppDeps, r: LinkRow, submissionId: string, uploadToken: string | undefined): SubmissionRow {
  const s = deps.db.get<SubmissionRow>("SELECT * FROM inbox_submissions WHERE id = ? AND link_id = ?", submissionId, r.id);
  if (!s || !uploadToken || !safeEqual(tokenHash(uploadToken), s.upload_token_hash)) throw fail.forbidden("This upload session is not valid.");
  if (s.status !== "in_progress") throw fail.conflict("This submission was already sent.");
  return s;
}

export function assertSubmissionOpen(deps: AppDeps, token: string, submissionId: string, uploadToken: string | undefined): void {
  ownSubmission(deps, openLink(deps, token), submissionId, uploadToken);
}

export async function addSubmissionFile(
  deps: AppDeps,
  token: string,
  submissionId: string,
  uploadToken: string | undefined,
  file: { name: string; bytes: Uint8Array },
  itemId: string,
): Promise<Submission> {
  const r = openLink(deps, token);
  const s = ownSubmission(deps, r, submissionId, uploadToken);
  const item = parseJson<InboxItem[]>(r.items, []).find((i) => i.id === itemId);
  if (!item) throw fail.validation("Unknown item.");
  // Sent again because the answer was lost on the way: it is here already.
  const sha = sha256Hex(file.bytes);
  if (deps.db.get("SELECT 1 AS x FROM inbox_files WHERE submission_id = ? AND item_id = ? AND sha256 = ? AND scan_status = 'clean'", s.id, item.id, sha)) return toSubmission(deps, s);
  const count = deps.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM inbox_files WHERE submission_id = ?", s.id)?.n ?? 0;
  if (count >= MAX_FILES_PER_SUBMISSION) throw fail.validation(`Send up to ${MAX_FILES_PER_SUBMISSION} files.`);
  if (file.bytes.byteLength > deps.config.inboxMaxFileBytes) throw new ApiFail(413, "validation", "The file is too large.", { maxBytes: deps.config.inboxMaxFileBytes });
  const mime = sniffUpload(file.bytes);
  if (!mime) throw new ApiFail(415, "validation", "Only PDF, JPEG and PNG files are accepted.");
  const fileName = file.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 200) || "file";
  const fileId = newId();
  const record = (status: FileRow["scan_status"], pages: number, blobKey: string | null) =>
    deps.db.run(
      `INSERT INTO inbox_files (id, submission_id, item_id, file_name, mime, pages, size_bytes, blob_key, scan_status, sha256, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      fileId,
      s.id,
      item.id,
      fileName,
      mime,
      pages,
      file.bytes.byteLength,
      blobKey,
      status,
      sha,
      iso(deps.clock.now()),
    );

  const scan = await deps.scanner.scan(file.bytes, { fileName, mime });
  if (!scan.clean) {
    record("infected", 0, null);
    deps.log.warn("inbox upload rejected by virus scan", { inboxLinkId: r.id });
    throw new ApiFail(422, "validation", "This file didn't pass the safety check and was not accepted.", { scanStatus: "infected" });
  }
  if (deps.policy.inbox.contentModeration) {
    const v = await deps.moderator.check({ kind: "inbox_upload", fileName, bytes: file.bytes });
    if (!v.allowed) {
      record("rejected", 0, null);
      throw new ApiFail(422, "validation", "This file can't be accepted.", { scanStatus: "rejected" });
    }
  }
  let pdfBytes = file.bytes;
  if (mime !== "application/pdf") {
    const img = sniffImage(file.bytes);
    if (!img) throw new ApiFail(415, "validation", "The image could not be read.");
    if (img.mimeType === "image/png" && img.width * img.height > MAX_PNG_PIXELS) throw new ApiFail(413, "validation", "The picture is too large.", { maxPixels: MAX_PNG_PIXELS });
    pdfBytes = await deps.libs.pdf.strangers.imagesToPdf([{ image: { bytes: file.bytes, mimeType: img.mimeType, width: img.width, height: img.height }, size: "fit" }], { title: item.name });
  }
  const pages = await deps.libs.pdf.strangers.pageCount(pdfBytes);
  // Here the sender can still send another one. (A file that opens only with a password is fine: it has no pages for us.)
  if (pages === null) throw fail.validation("This file can't be opened. It is damaged, or not a PDF.");
  if (item.maxPages && pages > item.maxPages) throw fail.validation(`“${item.name}” can have up to ${item.maxPages} pages.`);
  try {
    assertCanStore(deps, r.account_id, pdfBytes.byteLength);
  } catch (err) {
    if (err instanceof ApiFail && err.status === 507) throw new ApiFail(507, "quota_exceeded", "This link can't accept files right now. Please contact the person who sent it.");
    throw err;
  }
  const blobKey = `inbox/${s.id}/${fileId}`;
  await deps.blobs.put(blobKey, pdfBytes);
  record("clean", pages, blobKey);
  return toSubmission(deps, deps.db.get<SubmissionRow>("SELECT * FROM inbox_submissions WHERE id = ?", s.id)!);
}

/** Submit → documents in `<destination>/<sender>/`, titled "<item> - <sender>" (§8.12). */
export async function submitSubmission(
  deps: AppDeps,
  token: string,
  submissionId: string,
  uploadToken: string | undefined,
  body: { sendCopyTo?: string },
): Promise<Submission> {
  // Idempotent: a retried submit of a submission that already went through returns it unchanged.
  const link = findLink(deps, token);
  const prior = deps.db.get<SubmissionRow>("SELECT * FROM inbox_submissions WHERE id = ? AND link_id = ?", submissionId, link.id);
  if (prior && prior.status !== "in_progress" && uploadToken && safeEqual(tokenHash(uploadToken), prior.upload_token_hash)) return toSubmission(deps, prior);
  const r = openLink(deps, token);
  const s = ownSubmission(deps, r, submissionId, uploadToken);
  assertMonthlyRoom(deps, r);
  const items = parseJson<InboxItem[]>(r.items, []);
  const files = deps.db.all<FileRow>("SELECT * FROM inbox_files WHERE submission_id = ? AND scan_status = 'clean' ORDER BY created_at, id", s.id);
  if (!files.length) throw fail.validation("Add at least one file before sending.");
  const missing = items.filter((i) => i.required && !files.some((f) => f.item_id === i.id));
  if (missing.length) throw fail.validation("Some required items are missing.", { missingItems: missing.map((i) => i.id) });
  let copyTo: string | null = null;
  if (body.sendCopyTo) {
    copyTo = normalizeEmail(body.sendCopyTo);
    if (!s.sender_email || !safeEqual(copyTo, s.sender_email)) throw fail.validation("A copy can only go to the email address you entered.");
  }

  const owner = loadAccount(deps, r.account_id)!;
  const scope = loadScope(deps, owner);
  let dest: FolderRow | undefined = scope.folders.get(r.destination_folder_id)?.row;
  if (!dest) dest = ensureSystemFolder(deps, owner.personal_library_id, "inbox", owner.locale as Locale);
  const sender = deps.libs.core.sanitizeFileName(s.sender_name, 80) || t(owner.locale as Locale, "inbox.sender");
  const senderFolder = ensureChildFolder(deps, dest, sender);
  const ownerScope: Scope = loadScope(deps, owner);
  const perItem = new Map<string, FileRow[]>();
  for (const f of files) perItem.set(f.item_id, [...(perItem.get(f.item_id) ?? []), f]);

  // A file that can't be read, or not in time, may have been made so: the sender waits for one of them, not for sixty.
  // What the server leaves, the owner's apps read.
  let patient = true;
  const until = Date.now() + READING_MS;
  for (const [itemId, group] of perItem) {
    const item = items.find((i) => i.id === itemId);
    const itemName = item?.name ?? t(owner.locale as Locale, "inbox.document");
    for (let i = 0; i < group.length; i++) {
      const f = group[i]!;
      if (f.document_id || !f.blob_key) continue;
      const bytes = await deps.blobs.get(f.blob_key);
      if (!bytes) continue;
      const title = group.length > 1 ? `${itemName} ${i + 1} - ${s.sender_name}` : `${itemName} - ${s.sender_name}`;
      const mode = item?.suggestedMode;
      // A file from the sender's own Freedomscan: what was read in it is of use here, to be looked at by the new owner.
      // Its id, name, tags and reminders are the sender's.
      const inTime = Date.now() < until;
      const papers = inTime ? await deps.libs.pdf.strangers.readDocumentMeta(bytes) : null;
      const asked = mode && MODE_DEFAULT_TYPE[mode];
      const toRead = !papers && inTime && patient && f.mime === "application/pdf" && f.pages > 0;
      const read = toRead ? await deps.libs.pdf.readPaper(bytes, { pages: f.pages, locale: owner.locale as Locale, region: deps.config.region, today: dayFor(deps, owner.id), ...(asked ? { type: asked } : {}) }) : null;
      if (toRead && !read) patient = false;
      const text = inTime ? await deps.libs.pdf.strangers.extractText(bytes) : null;
      const known = papers ?? read;
      const doc = await createDocumentFromPdf(deps, ownerScope, {
        bytes,
        text,
        // (a file without pages opens only with a password: no app can read it either)
        needsReading: f.pages > 0 && (read ? read.pictures : !papers || !saysAnything(text)),
        folderRow: senderFolder,
        applyRules: false,
        author: { kind: "inbox", name: s.sender_name },
        draft: {
          schema: DOCUMENT_SCHEMA_VERSION,
          title,
          ...(asked ? { type: asked } : known ? { type: known.type, typeConfidence: known.typeConfidence } : {}),
          ...(known ? { fields: known.fields.map(({ confirmed: _confirmed, ...f }) => f), documentDate: known.documentDate, language: known.language } : {}),
          source: { kind: "inbox_link", inboxLinkId: r.id, submissionId: s.id, originalFileName: f.file_name, ...(mode ? { mode } : {}) },
        },
      });
      deps.db.run("UPDATE inbox_files SET document_id = ?, blob_key = NULL WHERE id = ?", doc.id, f.id);
      await deps.blobs.delete(f.blob_key).catch(() => {});
    }
  }
  const now = iso(deps.clock.now());
  deps.db.run("UPDATE inbox_submissions SET status = 'submitted', submitted_at = ? WHERE id = ?", now, s.id);

  const locale = owner.locale as Locale;
  if (r.notify) {
    notify(deps, owner.id, {
      kind: "inbox_submission",
      title: t(locale, "inbox.received.title", { name: r.name }),
      body: t(locale, "inbox.received.body", { sender: s.sender_name, count: files.length, folder: folderPath(deps, senderFolder.id) }),
      link: appLink.folder(senderFolder.id),
    });
  }
  if (copyTo) {
    const lines = files.map((f) => `- ${items.find((i) => i.id === f.item_id)?.name ?? ""}: ${f.file_name}`).join("\n");
    sendLater(deps, owner.id, {
      channel: "email",
      address: copyTo,
      subject: t(locale, "inbox.copy.subject", { name: r.name }),
      text: t(locale, "inbox.copy.body", { sender: s.sender_name, owner: owner.display_name, items: lines }),
      link: appLink.folder(senderFolder.id),
    });
  }
  return toSubmission(deps, deps.db.get<SubmissionRow>("SELECT * FROM inbox_submissions WHERE id = ?", s.id)!);
}
