import { isDeepStrictEqual } from "node:util";
import {
  appLink,
  DOCUMENT_SCHEMA_VERSION,
  DocumentMeta,
  LIMITS,
  SENSITIVE_DOCUMENT_TYPES,
  SIGNED_URL_TTL_SECONDS,
  TRASH_RETENTION_DAYS,
  needsReviewOf,
  reminderSpec,
  safeParseDocumentMeta,
  type AiAccessStatus,
  type AiGrant,
  type DocumentDetail,
  type DocumentSource,
  type DocumentSummary,
  type DocumentType,
  type Field,
  type FilingRule,
  type LeadTime,
  type Locale,
  type Page,
  type Reminder,
  type ReminderSpec,
  type RuleAction,
  type Sensitivity,
  type SyncChange,
  type UploadDraft,
  type VersionAuthor,
  type VersionInfo,
} from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type DocumentRow, type FolderRow, type ReminderRow, type VersionRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { t } from "../i18n/messages.ts";
import { sha256Hex } from "../util/crypto.ts";
import { newId } from "../util/ids.ts";
import { looksLikePdf } from "../util/pdf-builder.ts";
import { addDays, iso } from "../util/time.ts";
import { tellFamily } from "./family.ts";
import { canShare, canWrite, folderIsSensitive, folderPath, folderSubtree, loadScope, requireFolder, resolveFolderPath, toFolder, type FolderInfo, type Scope } from "./folders.ts";
import { assertCanStore } from "./plans.ts";
import { dayFor } from "./days.ts";
import { allowedAssignees, fireAt, syncDocumentReminders, toReminder } from "./reminders.ts";
import { dropPicture } from "./pictures.ts";
import { indexDocument } from "./search.ts";
import { dropFiles, noteFile } from "./stored.ts";

/**
 * Documents (§7.1, §8.8, §8.9.2). One document = one PDF (+ embedded document.json). Versions are
 * immutable: every change is a new version. Their files are content-addressed per owner account and stored as what is
 * different from the version before (`services/stored.ts`): another title costs a few KB, not the scan once more.
 * Deletes go to the trash for 30 days.
 */

export interface TextPage {
  page: number;
  text: string;
}

// ---------------------------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------------------------
export function toSummary(row: DocumentRow, path: string): DocumentSummary {
  return {
    id: row.id,
    libraryId: row.library_id,
    folderId: row.folder_id,
    folderPath: path,
    title: row.title,
    type: row.type as DocumentType,
    documentDate: row.document_date,
    capturedAt: row.captured_at,
    pages: row.pages,
    sensitivity: row.sensitivity as Sensitivity,
    tags: parseJson<string[]>(row.tags, []),
    needsReview: !!row.needs_review,
    ...(row.needs_reading ? { needsReading: true } : {}),
    syncState: "synced",
    versionNumber: row.current_version,
    sizeBytes: row.size_bytes,
    thumbnailUrl: `/v1/documents/${row.id}/picture?v=${row.pages_version}`,
    trashedAt: row.trashed_at,
  };
}

function toVersionInfo(v: VersionRow): VersionInfo {
  return {
    number: v.number,
    author: parseJson<VersionAuthor>(v.author, { kind: "system" }),
    createdAt: v.created_at,
    ...(v.reason ? { reason: v.reason } : {}),
    ...(v.parent_number ? { parentNumber: v.parent_number } : {}),
    ...(v.label ? { label: v.label } : {}),
  };
}

/** Corrections that come this soon one after the other are one step for whoever looks back. */
const ONE_STEP_MS = 10 * 60_000;
const RESTORED = "Restored version ";

/**
 * The versions as steps somebody can go back to, the newest first. Correcting a title, a date and a tag makes three
 * versions within a minute, all with the same pages: the last one stands for them, and says what was changed. Each
 * keeps its number and its file. What an AI did was allowed one by one and stays that way.
 */
function steps(rows: readonly VersionRow[]): VersionInfo[] {
  const together = (older: VersionRow, newer: VersionRow): boolean =>
    older.author === newer.author &&
    parseJson<VersionAuthor>(newer.author, { kind: "system" }).kind === "user" &&
    pagesOf(older) === pagesOf(newer) &&
    Date.parse(newer.created_at) - Date.parse(older.created_at) <= ONE_STEP_MS &&
    !older.label &&
    // "Restored version 3" is a sentence of its own, which the apps know and translate.
    ![older, newer].some((v) => v.reason?.startsWith(RESTORED));
  const out: VersionInfo[] = [];
  for (let i = 0; i < rows.length; i++) {
    const last = rows[i]!;
    const reasons = [last.reason];
    while (rows[i + 1] && together(rows[i + 1]!, rows[i]!)) reasons.unshift(rows[++i]!.reason);
    const reason = [...new Set(reasons.filter((r) => !!r))].join(" · ");
    out.push(toVersionInfo({ ...last, reason: reason.length > 300 ? `${cut(reason, 300)}…` : reason, parent_number: rows[i]!.parent_number }));
  }
  return out;
}

export function getRow(deps: AppDeps, id: string): DocumentRow | undefined {
  return deps.db.get<DocumentRow>("SELECT * FROM documents WHERE id = ?", id);
}

export function getVersion(deps: AppDeps, id: string, number: number): VersionRow | undefined {
  return deps.db.get<VersionRow>("SELECT * FROM document_versions WHERE document_id = ? AND number = ?", id, number);
}

/** The document must be reachable through the caller's scope. Unknown and inaccessible look the same (404). */
export function requireDocument(
  deps: AppDeps,
  scope: Scope,
  id: string,
  need: "read" | "write" | "share" = "read",
  opts: { allowTrashed?: boolean } = {},
): { row: DocumentRow; folder: FolderInfo } {
  const row = getRow(deps, id);
  const folder = row ? scope.folders.get(row.folder_id) : undefined;
  if (!row || !folder) throw fail.notFound("Document");
  if (row.trashed_at && !opts.allowTrashed) throw fail.notFound("Document");
  if (need === "write" && !canWrite(folder.role)) throw fail.forbidden("You can only view this document.");
  if (need === "share" && !canShare(folder.role)) throw fail.forbidden("You can't share this document.");
  return { row, folder };
}

/** document.json of the current version, with the folder path and the sensitivity as they are now. */
export function currentMeta(deps: AppDeps, row: DocumentRow, path?: string): DocumentMeta {
  const v = getVersion(deps, row.id, row.current_version)!;
  const meta = DocumentMeta.parse(JSON.parse(v.meta));
  return { ...meta, folder: path ?? folderPath(deps, row.folder_id), sensitivity: row.sensitivity as Sensitivity };
}

export function documentText(deps: AppDeps, id: string): TextPage[] {
  return deps.db.all<TextPage>("SELECT page, text FROM document_pages WHERE document_id = ? AND page > 0 ORDER BY page", id);
}

export function aiAccessFor(deps: AppDeps, scope: Scope, folder: FolderInfo): AiAccessStatus[] {
  const clients = deps.db.all<{ id: string; name: string; folders: string; default_level: string; profile_cards: number; share_links: number; expires_at: string | null; updated_at: string }>(
    `SELECT c.id, c.name, g.folders, g.default_level, g.profile_cards, g.share_links, g.expires_at, g.updated_at
     FROM ai_clients c JOIN ai_grants g ON g.client_id = c.id WHERE c.account_id = ? AND c.revoked_at IS NULL`,
    scope.account.id,
  );
  if (!clients.length) return [];
  const all = [...scope.folders.values()].map((f) => toFolder(f, scope));
  const target = toFolder(folder, scope);
  const now = deps.clock.now();
  const out: AiAccessStatus[] = [];
  for (const c of clients) {
    const grant: AiGrant = {
      clientId: c.id,
      folders: parseJson(c.folders, []),
      defaultLevel: c.default_level as AiGrant["defaultLevel"],
      profileCards: !!c.profile_cards,
      shareLinks: !!c.share_links,
      expiresAt: c.expires_at,
      updatedAt: c.updated_at,
    };
    const level = deps.libs.mcp.folderLevel(grant, target, all, now);
    if (level !== "hidden") out.push({ clientId: c.id, clientName: c.name, level });
  }
  return out;
}

export function documentDetail(deps: AppDeps, scope: Scope, id: string, opts: { allowTrashed?: boolean } = {}): DocumentDetail {
  const { row, folder } = requireDocument(deps, scope, id, "read", opts);
  const meta = currentMeta(deps, row, folder.path);
  const versions = deps.db.all<VersionRow>("SELECT * FROM document_versions WHERE document_id = ? ORDER BY number DESC", id);
  const reminders = deps.db.all<ReminderRow>("SELECT * FROM reminders WHERE document_id = ? ORDER BY due_date", id);
  return {
    ...toSummary(row, folder.path),
    fields: meta.fields,
    versions: steps(versions),
    reminders: reminders.map(toReminder),
    aiAccess: aiAccessFor(deps, scope, folder),
    ...(row.language ? { language: row.language } : {}),
    ...(row.type_confidence !== null ? { typeConfidence: row.type_confidence } : {}),
    source: meta.source,
  };
}

// ---------------------------------------------------------------------------------------------
// Writing versions
// ---------------------------------------------------------------------------------------------
export function recordChange(deps: AppDeps, row: Pick<DocumentRow, "id" | "library_id" | "folder_id" | "title">, kind: SyncChange["kind"], version: number): void {
  deps.db.run(
    "INSERT INTO sync_changes (library_id, folder_id, document_id, kind, version_number, folder_path, title, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    row.library_id,
    row.folder_id,
    row.id,
    kind,
    version,
    folderPath(deps, row.folder_id),
    row.title,
    iso(deps.clock.now()),
  );
}

function fieldRows(deps: AppDeps, fields: Field[]) {
  return fields.map((f, idx) => {
    const v = f.value;
    const text = Array.isArray(v) ? v.join(", ") : v === null ? null : String(v);
    const num = typeof v === "number" ? v : typeof v === "string" && /^-?[\d.,]+$/.test(v.trim()) ? deps.libs.core.typedNumber(v, deps.policy.defaultLocale) : null;
    const date = typeof v === "string" && /^\d{4}-\d{2}(-\d{2})?$/.test(v.trim()) ? v.trim() : null;
    return { idx, key: f.key, text, num, date };
  });
}

interface WriteArgs {
  isNew: boolean;
  meta: DocumentMeta;
  bytes: Uint8Array;
  text: TextPage[];
  folder: FolderRow;
  libraryId: string;
  ownerAccountId: string;
  /** Account that receives reminders for new documents. */
  reminderAccountId: string;
  reminders?: boolean;
  createdAt?: string;
  /** When this version was made, if that was not just now (it lay in a browser until now). */
  madeAt?: string;
  /** New documents: hash of the PDF as it arrived. */
  sourceSha?: string;
  needsReview: boolean;
  /** An app has to read its pages; undefined: as it was. */
  needsReading?: boolean;
  /** The version whose pages these are, when they are not new. */
  pagesOf?: number;
  /** The key of a file that is nearly the same; otherwise that of the version before. */
  like?: string;
}

/** The same bytes are kept once for each owner. */
export const documentBlobKey = (ownerAccountId: string, sha: string): string => `doc/${ownerAccountId}/${sha}`;

async function writeVersion(deps: AppDeps, a: WriteArgs): Promise<DocumentRow> {
  const now = iso(deps.clock.now());
  const sha = sha256Hex(a.bytes);
  const blobKey = documentBlobKey(a.ownerAccountId, sha);
  const meta = a.meta;
  const like = a.like ?? (a.isNew ? undefined : getVersion(deps, meta.id, meta.version.parentNumber ?? meta.version.number - 1)?.blob_key);
  const file = await deps.blobs.prepare(blobKey, a.bytes, like);
  assertCanStore(deps, a.ownerAccountId, file.data ? file.bytes : 0);
  await deps.blobs.store(file);
  const path = folderPath(deps, a.folder.id);
  const reminderSpecs: ReminderSpec[] =
    a.reminders === false ? [] : meta.reminders.length ? meta.reminders : deps.libs.core.generateReminders(meta, dayFor(deps, a.reminderAccountId));
  try {
    deps.db.tx(() => {
      const last = a.isNew ? undefined : getVersion(deps, meta.id, meta.version.parentNumber ?? meta.version.number - 1);
      const values = [
        a.libraryId,
        a.ownerAccountId,
        a.folder.id,
        meta.title,
        meta.type,
        meta.documentDate ?? null,
        meta.capturedAt,
        meta.pages,
        meta.sensitivity,
        JSON.stringify(meta.tags),
        a.needsReview,
        meta.version.number,
        a.bytes.byteLength,
        sha,
        meta.language ?? null,
        meta.typeConfidence ?? null,
        a.pagesOf ?? meta.version.number,
      ] as const;
      if (a.isNew) {
        // Sent twice at the same moment: the other one was faster.
        const there = getRow(deps, meta.id);
        if (there) throw idTaken(there);
        deps.db.run(
          `INSERT INTO documents (library_id, owner_account_id, folder_id, title, type, document_date, captured_at, pages, sensitivity, tags,
             needs_review, current_version, size_bytes, content_sha256, language, type_confidence, pages_version, id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ...values,
          meta.id,
          a.createdAt ?? now,
          now,
        );
        if (a.sourceSha) deps.db.run("UPDATE documents SET source_sha256 = ? WHERE id = ?", a.sourceSha, meta.id);
      } else {
        // Optimistic concurrency: the version this one was built on must still be current.
        const parent = meta.version.parentNumber ?? meta.version.number - 1;
        const r = deps.db.run(
          `UPDATE documents SET library_id = ?, owner_account_id = ?, folder_id = ?, title = ?, type = ?, document_date = ?, captured_at = ?,
             pages = ?, sensitivity = ?, tags = ?, needs_review = ?, current_version = ?, size_bytes = ?, content_sha256 = ?, language = ?,
             type_confidence = ?, pages_version = ?, updated_at = ? WHERE id = ? AND current_version = ?`,
          ...values,
          now,
          meta.id,
          parent,
        );
        if (r.changes === 0) {
          throw fail.conflict("This document changed while you were saving. Reload it and try again.", {
            currentVersion: getRow(deps, meta.id)?.current_version ?? null,
          });
        }
      }
      if (a.needsReading !== undefined) deps.db.run("UPDATE documents SET needs_reading = ? WHERE id = ?", a.needsReading, meta.id);
      const pages = JSON.stringify(a.text.map(({ page, text }) => ({ page, text })));
      const lastText = deps.db.get<{ number: number; pages: string }>(
        `SELECT t.number, t.pages FROM document_versions v JOIN version_texts t ON t.document_id = v.document_id AND t.number = v.text_version
         WHERE v.document_id = ? ORDER BY v.number DESC LIMIT 1`,
        meta.id,
      );
      const textVersion = lastText?.pages === pages ? lastText.number : meta.version.number;
      if (textVersion === meta.version.number) deps.db.run("INSERT INTO version_texts (document_id, number, pages) VALUES (?, ?, ?)", meta.id, textVersion, pages);
      deps.db.run(
        `INSERT INTO document_versions (document_id, number, blob_key, size_bytes, sha256, meta, author, reason, parent_number, label, created_at, text_version, pages_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        meta.id,
        meta.version.number,
        blobKey,
        a.bytes.byteLength,
        sha,
        JSON.stringify(meta),
        JSON.stringify(meta.version.author),
        meta.version.reason ?? null,
        meta.version.parentNumber ?? null,
        meta.version.label ?? null,
        a.madeAt ?? now,
        textVersion,
        a.pagesOf ?? meta.version.number,
      );
      noteFile(deps, blobKey, file);
      deps.db.run("DELETE FROM document_tags WHERE document_id = ?", meta.id);
      for (const tag of new Set(meta.tags)) deps.db.run("INSERT INTO document_tags (document_id, tag) VALUES (?, ?)", meta.id, tag);
      deps.db.run("DELETE FROM document_fields WHERE document_id = ?", meta.id);
      for (const f of fieldRows(deps, meta.fields)) {
        deps.db.run(
          "INSERT INTO document_fields (document_id, idx, key, value_text, value_num, value_date) VALUES (?, ?, ?, ?, ?, ?)",
          meta.id,
          f.idx,
          f.key,
          f.text,
          f.num,
          f.date,
        );
      }
      indexDocument(deps, meta.id, { title: meta.title, type: meta.type, folderPath: path, tags: meta.tags, fields: meta.fields, pages: a.text });
      const reminderOwner =
        deps.db.get<{ account_id: string }>("SELECT account_id FROM reminders WHERE document_id = ? LIMIT 1", meta.id)?.account_id ??
        a.reminderAccountId;
      syncDocumentReminders(deps, { id: meta.id, title: meta.title, accountId: reminderOwner }, reminderSpecs, last ? DocumentMeta.parse(JSON.parse(last.meta)) : null);
      recordChange(deps, { id: meta.id, library_id: a.libraryId, folder_id: a.folder.id, title: meta.title }, "upsert", meta.version.number);
    });
  } catch (err) {
    if (file.data) await dropFiles(deps, [blobKey]).catch(() => {});
    throw err;
  }
  return getRow(deps, meta.id)!;
}

function parseMetaOverride(raw: unknown): DocumentMeta {
  // Phones are updated before the server at home: what is new in a 1.x of theirs is left out, not refused.
  const r = safeParseDocumentMeta(raw);
  if (!r.success) {
    throw fail.validation("document.json is not valid.", {
      issues: r.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return r.data;
}

/** Cut to `max` without leaving half a character. */
const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trim();
const cleanTitle = (s: string): string => cut(s.replace(/\s+/g, " ").trim(), LIMITS.title);
const cleanTags = (tags: readonly string[]): string[] => [...new Set(tags.map((t) => cut(t.trim(), LIMITS.tag)).filter(Boolean))].slice(0, LIMITS.tags);

function stripPdfExt(name: string): string {
  return name.replace(/\.pdf$/i, "").trim();
}

/** What a filing rule does with a document besides putting it into a folder. */
export const doesMore = ({ addTags, rename, setSensitivity }: RuleAction): boolean => !!(addTags?.length || rename || setSensitivity);

export const saysAnything = (text: readonly TextPage[] | null | undefined): boolean => !!text?.some((p) => p.text.trim());

/** Client OCR text (the `text` part) wins when given; otherwise the PDF's own text layer. */
async function extractedOr(deps: AppDeps, bytes: Uint8Array, supplied: TextPage[] | null | undefined): Promise<TextPage[]> {
  if (supplied && saysAnything(supplied)) return supplied;
  return (await deps.libs.pdf.extractText(bytes)) ?? [];
}

function assertPdf(deps: AppDeps, bytes: Uint8Array): void {
  if (!bytes.byteLength) throw fail.validation("The file is empty.");
  if (bytes.byteLength > deps.config.maxUploadBytes) throw fail.validation("The file is too large.", { maxBytes: deps.config.maxUploadBytes });
  if (!looksLikePdf(bytes)) throw fail.validation("Only PDF files can be uploaded here.", { pdfError: "invalid_pdf" });
}

function effectiveSensitivity(deps: AppDeps, meta: Pick<DocumentMeta, "type" | "sensitivity">, folderId: string): Sensitivity {
  return SENSITIVE_DOCUMENT_TYPES.has(meta.type) || folderIsSensitive(deps, folderId) ? "sensitive" : meta.sensitivity;
}

/** Documents of another edition belong on another server, except on one that somebody runs for themselves. */
const isAtHome = (deps: AppDeps, meta: DocumentMeta): boolean => deps.config.selfHosted || meta.region === deps.config.region;

/** The caller can see the document that has this id: a phone brings it back from the trash with that, or sends a copy. */
const idTaken = (row: DocumentRow) => fail.conflict("A document with this id already exists. Upload a new version instead.", { id: row.id, trashed: !!row.trashed_at });

export interface UploadInput {
  bytes: Uint8Array;
  fileName?: string;
  /** A complete document.json that takes the place of the one in the file. */
  metaOverride?: unknown;
  /** What the sender knows about the file (`meta` part). */
  draft?: UploadDraft;
  text?: TextPage[] | null;
  folderId?: string;
  /** The folders it lay in where it comes from (an archive), by name. What the file itself says goes before that. */
  folderPath?: string;
  /** Whether the filing rules of the account have a say. Left out: about a document that nobody has put anywhere. */
  applyRules?: boolean;
  author: VersionAuthor;
  source?: Partial<DocumentSource>;
  /** false: a copy, whose original reminds already. */
  reminders?: boolean;
  /** An import: a document that is here already, or one of another edition, comes in as a copy instead of being refused. */
  import?: boolean;
  /** Nobody has read its pictures, and the server can't. */
  needsReading?: boolean;
  /** Skip the per-account rules + allow writing into a folder resolved by the caller (inbox, AI). */
  folderRow?: FolderRow;
  ownerAccountId?: string;
}

/** POST /v1/documents — PDF + embedded or supplied document.json → new document (version 1). */
export async function uploadDocument(deps: AppDeps, scope: Scope, input: UploadInput): Promise<DocumentDetail> {
  const row = await createDocumentFromPdf(deps, scope, input);
  // the folder path may have been created just now → reload the scope
  return documentDetail(deps, scope.folders.has(row.folder_id) ? scope : loadScope(deps, scope.account), row.id);
}

export async function createDocumentFromPdf(deps: AppDeps, scope: Scope, input: UploadInput): Promise<DocumentRow> {
  assertPdf(deps, input.bytes);
  const now = deps.clock.now();
  const sent = input.author.kind === "inbox";
  const pdf = sent ? deps.libs.pdf.strangers : deps.libs.pdf;
  const draft: UploadDraft = input.draft ?? {};
  const given = input.metaOverride !== undefined ? parseMetaOverride(input.metaOverride) : null;
  // A client that has read the file itself (`schema`) says all there is to say. What the file says may be about
  // another document: whatever a tool makes of a stored one still carries the papers of that one.
  const own = given ?? (draft.schema ? null : await pdf.readDocumentMeta(input.bytes));
  const existing = own ? getRow(deps, own.id) : undefined;
  const visible = !!existing && scope.folders.has(existing.folder_id);
  const abroad = !!own && !isAtHome(deps, own);
  const copy = !!draft.copy || (!!input.import && (visible || abroad));
  if (abroad && !copy) throw fail.regionMismatch(deps.config.region, own.region);
  if (visible && !copy) throw idTaken(existing);
  // The id of a document that the caller cannot see is taken, too, and nobody has to know why.
  const fresh = !own || copy || !!existing;
  const id = fresh ? newId(now.getTime()) : own.id;

  const pageCount = await pdf.pageCount(input.bytes);
  const base: DocumentMeta = own ?? {
    schema: DOCUMENT_SCHEMA_VERSION,
    id,
    region: deps.config.region,
    title: stripPdfExt(input.fileName ?? ""),
    type: "other",
    capturedAt: iso(now),
    source: { kind: "upload", ...(input.fileName ? { originalFileName: input.fileName.slice(0, 200) } : {}), ...input.source },
    folder: "",
    tags: [],
    sensitivity: "normal",
    pages: 0,
    fields: [],
    reminders: [],
    version: { number: 1, author: input.author, createdAt: iso(now) },
    typeConfidence: 0,
  };
  const { schema: _schema, copy: _copy, title: hint, folderId: _folder, tags: ownTags, versionLabel, versionCreatedAt, needsReview, ...known } = draft;
  const meta: DocumentMeta = {
    ...base,
    ...defined(known),
    ...(draft.type ? { typeConfidence: draft.typeConfidence ?? 1 } : {}),
    id,
    ...(fresh && !deps.config.selfHosted ? { region: deps.config.region } : {}),
  };

  // Folder: the one somebody chose, or the path in document.json, in the personal library. What was exported from
  // Freedomscan goes back to where it was.
  const folderId = draft.folderId ?? input.folderId;
  let folder: FolderRow;
  if (input.folderRow) folder = input.folderRow;
  else if (folderId) folder = requireFolder(scope, folderId, "write").row;
  else folder = resolveFolderPath(deps, scope, meta.folder || (input.folderPath ?? ""));
  let title = meta.title;
  let tags = ownTags ?? meta.tags;
  let ruled = false;

  // (what came by link has been read already, as far as that goes)
  const text = sent ? (input.text ?? []) : await extractedOr(deps, input.bytes, input.text);
  // Where somebody has put a document is where they look for it. What still lies in the inbox nobody has put anywhere.
  const unfiled = !input.folderRow && !folderId && folder.system_key === "inbox";
  if (input.applyRules ?? unfiled) {
    const target = ({ action }: FilingRule): FolderInfo | undefined => {
      const f = scope.folders.get(action.moveToFolderId ?? "");
      return f && canWrite(f.role) ? f : undefined;
    };
    // One whose folder is out of reach (somebody has left the family) and that does nothing else would only keep others from their work.
    const rules = parseJson<FilingRule[]>(deps.db.get<{ rules: string }>("SELECT rules FROM filing_rules WHERE account_id = ?", scope.account.id)?.rules, []).filter((r) => target(r) || doesMore(r.action));
    if (rules.length) {
      const rule = deps.libs.core.evaluateRules(
        { type: meta.type, title: hint || title, folderId: folder.id, text: text.map((p) => p.text).join("\n").slice(0, 100_000), fields: meta.fields, tags },
        rules,
      );
      if (rule) {
        ruled = true;
        folder = target(rule)?.row ?? folder;
        if (rule.action.addTags) tags = [...tags, ...rule.action.addTags];
        if (rule.action.rename) title = rule.action.rename;
        if (rule.action.setSensitivity) meta.sensitivity = rule.action.setSensitivity;
      }
    }
  }
  // A phone names the file it sends, and a file name can't hold every title: "A/B: C" arrives as "A B C", the second
  // of that name in its folder as "A B C (2)".
  if (hint && !(own && deps.libs.sync.sameTitle(own.title, hint))) title = hint;

  const library = folder.library_id;
  const ownerAccountId =
    input.ownerAccountId ?? deps.db.get<{ owner_account_id: string }>("SELECT owner_account_id FROM libraries WHERE id = ?", library)!.owner_account_id;

  const { parentNumber: _parent, ...version } = base.version;
  const label = versionLabel && cut(versionLabel.trim(), 80);
  const madeAt = versionCreatedAt && notAfter(versionCreatedAt, now);
  const finalMeta: DocumentMeta = {
    ...meta,
    title: cleanTitle(title) || t(scope.account.locale as Locale, "doc.untitled"),
    tags: cleanTags(tags),
    folder: folderPath(deps, folder.id),
    // (none can be counted in a file that opens only with a password: then what the app says)
    pages: pageCount || meta.pages,
    sensitivity: effectiveSensitivity(deps, meta, folder.id),
    version: { ...version, number: 1, ...(label ? { label } : {}), ...(madeAt ? { createdAt: madeAt } : {}) },
  };

  // Another name or folder is no reason to write the file anew: sync clients compare what they sent.
  const says = given || fresh || ruled || ownTags || versionLabel || Object.keys(defined(known)).length;
  const bytes = says ? await pdf.embedDocumentMeta(input.bytes, finalMeta) : input.bytes;

  // The original reminds already.
  const reminds = input.reminders !== false && !(copy && !draft.reminders && visible && !existing.trashed_at);
  const row = await writeVersion(deps, {
    isNew: true,
    meta: finalMeta,
    bytes,
    text,
    folder,
    libraryId: library,
    ownerAccountId,
    reminderAccountId: scope.account.id,
    ...(reminds ? {} : { reminders: false }),
    ...(madeAt ? { madeAt } : {}),
    sourceSha: sha256Hex(input.bytes),
    needsReview: needsReview ?? needsReviewOf(finalMeta),
    ...(input.needsReading ? { needsReading: true } : {}),
    // A copy has most of its original.
    ...(visible ? { like: getVersion(deps, existing.id, existing.current_version)!.blob_key } : {}),
  });
  // (what somebody sent by link has a notification of its own)
  if (!sent) tellFamily(deps, scope, folder);
  return row;
}

/** A date somebody else gives: what is still to come is a clock that is wrong. */
const notAfter = (given: string, now: Date): string => iso(new Date(Math.min(Date.parse(given), now.getTime())));

/** Without the keys that are there and say nothing: `{ ...a, ...{ type: undefined } }` would wipe out the type. */
function defined<T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

function nextVersionMeta(row: DocumentRow, author: VersionAuthor, now: Date, reason?: string, label?: string): DocumentMeta["version"] {
  return {
    number: row.current_version + 1,
    author,
    createdAt: iso(now),
    ...(reason ? { reason: reason.slice(0, 500) } : {}),
    parentNumber: row.current_version,
    ...(label ? { label } : {}),
  };
}

/** Versions of older libraries don't say whose pages they have: then their own. */
const pagesOf = (v: VersionRow): number => v.pages_version ?? v.number;

/** What a version leaves as it was needs no new look; another kind or other values are judged anew. */
const reviewAfter = (row: DocumentRow, prev: DocumentMeta, next: DocumentMeta): boolean =>
  next.type === prev.type && isDeepStrictEqual(next.fields, prev.fields) ? !!row.needs_review : needsReviewOf(next);

const remindersOf = (deps: AppDeps, id: string): Reminder[] => deps.db.all<ReminderRow>("SELECT * FROM reminders WHERE document_id = ? ORDER BY due_date, id", id).map(toReminder);

/** What somebody's change of the document does to its reminders. `wanted`: the list as they have just made it. */
function remindersAfter(deps: AppDeps, accountId: string, prev: DocumentMeta, next: DocumentMeta, wanted?: ReminderSpec[]): ReminderSpec[] {
  // A document whose file names none has those that its dates gave it when it came.
  const had = prev.reminders.length ? prev.reminders : remindersOf(deps, prev.id).map((r) => reminderSpec(r, prev.title));
  return deps.libs.core.remindersAfter({ ...prev, reminders: had }, next, dayFor(deps, accountId), wanted);
}

export interface DocumentPatch {
  title?: string;
  folderId?: string;
  tags?: string[];
  fields?: Field[];
  type?: DocumentType;
  documentDate?: string | null;
  reminders?: ReminderSpec[];
  reason?: string;
  sensitivity?: Sensitivity;
  needsReview?: boolean;
  needsReading?: false;
}

/** PATCH → new version with updated document.json. */
export async function patchDocument(deps: AppDeps, scope: Scope, id: string, patch: DocumentPatch, author: VersionAuthor): Promise<DocumentRow> {
  const { row } = requireDocument(deps, scope, id, "write");
  const { needsReview, needsReading, reason, ...change } = patch;
  if ((needsReview ?? needsReading) !== undefined && !Object.keys(defined(change)).length) {
    // "I have looked at it" says nothing about the document itself: no version of its own.
    deps.db.run(
      "UPDATE documents SET needs_review = COALESCE(?, needs_review), needs_reading = COALESCE(?, needs_reading), updated_at = ? WHERE id = ?",
      needsReview ?? null,
      needsReading ?? null,
      iso(deps.clock.now()),
      row.id,
    );
    recordChange(deps, row, "upsert", row.current_version);
    return getRow(deps, row.id)!;
  }
  let folder = deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", row.folder_id)!;
  if (patch.folderId && patch.folderId !== row.folder_id) folder = requireFolder(scope, patch.folderId, "write").row;
  const prev = currentMeta(deps, row);
  const meta: DocumentMeta = DocumentMeta.parse({
    ...prev,
    ...(patch.title !== undefined ? { title: cleanTitle(patch.title) || prev.title } : {}),
    ...(patch.tags !== undefined ? { tags: cleanTags(patch.tags) } : {}),
    ...(patch.fields !== undefined ? { fields: patch.fields } : {}),
    ...(patch.type !== undefined ? { type: patch.type, typeConfidence: 1 } : {}),
    ...(patch.documentDate !== undefined ? { documentDate: patch.documentDate } : {}),
    ...(patch.sensitivity !== undefined ? { sensitivity: patch.sensitivity } : {}),
    folder: folderPath(deps, folder.id),
    version: nextVersionMeta(row, author, deps.clock.now(), reason),
  });
  if (patch.fields !== undefined || patch.reminders !== undefined || meta.type !== prev.type) meta.reminders = remindersAfter(deps, scope.account.id, prev, meta, patch.reminders);
  meta.sensitivity = effectiveSensitivity(deps, meta, folder.id);
  const v = getVersion(deps, row.id, row.current_version)!;
  const old = await deps.blobs.get(v.blob_key);
  if (!old) throw fail.internal("The stored file is missing.");
  const bytes = await deps.libs.pdf.embedDocumentMeta(old, meta);
  const ownerAccountId = deps.db.get<{ owner_account_id: string }>("SELECT owner_account_id FROM libraries WHERE id = ?", folder.library_id)!.owner_account_id;
  return writeVersion(deps, {
    isNew: false,
    meta,
    bytes,
    text: documentText(deps, row.id),
    folder,
    libraryId: folder.library_id,
    ownerAccountId,
    reminderAccountId: scope.account.id,
    needsReview: needsReview ?? reviewAfter(row, prev, meta),
    ...(needsReading === undefined ? {} : { needsReading }),
    pagesOf: pagesOf(v),
  });
}

/**
 * PATCH /v1/reminders/:id — written into the document, where the phones read it. Who may only look at the document
 * can still say whether and when they are reminded themselves.
 */
export async function patchReminder(
  deps: AppDeps,
  scope: Scope,
  id: string,
  patch: { enabled?: boolean; leadTimes?: LeadTime[]; assigneeAccountIds?: string[]; dueDate?: string },
  author: VersionAuthor,
): Promise<Reminder> {
  const find = (): Reminder => {
    const r = deps.db.get<ReminderRow>("SELECT * FROM reminders WHERE id = ? AND account_id = ?", id, scope.account.id);
    if (!r) throw fail.notFound("Reminder");
    return toReminder(r);
  };
  const was = find();
  const family = allowedAssignees(deps, scope.account.id);
  if (patch.assigneeAccountIds?.some((a) => !family.has(a))) throw fail.validation("Reminders can only be assigned to family members.");
  if (patch.dueDate !== undefined && patch.dueDate !== was.dueDate && was.fieldKey) throw fail.validation("This day comes from the document. Correct the date there.");
  const next: Reminder = { ...was, ...defined(patch) };
  const row = was.documentId === null ? undefined : getRow(deps, was.documentId);
  const role = row && !row.trashed_at ? scope.folders.get(row.folder_id)?.role : undefined;
  if (row && role && canWrite(role)) {
    const reminders = remindersOf(deps, row.id).map((r) => reminderSpec(r.id === id ? next : r, row.title));
    await patchDocument(deps, scope, row.id, { reminders, reason: t(scope.account.locale as Locale, "reminder.changed") }, author);
  } else {
    deps.db.run(
      "UPDATE reminders SET enabled = ?, lead_times = ?, due_date = ?, assignees = ?, next_fire_at = ?, user_modified = 1, updated_at = ? WHERE id = ?",
      next.enabled,
      JSON.stringify(next.leadTimes),
      next.dueDate,
      next.assigneeAccountIds?.length ? JSON.stringify(next.assigneeAccountIds) : null,
      next.enabled ? fireAt(deps, next, [scope.account.id, ...(next.assigneeAccountIds ?? [])]) : null,
      iso(deps.clock.now()),
      id,
    );
  }
  return find();
}

/** What work on the pages can change about a document: a value that was blacked out, the page a value stands on. */
const TOLD_BY_THE_FILE = ["title", "type", "typeConfidence", "language", "documentDate", "tags", "sensitivity", "fields", "reminders", "pageInfo"] as const;

/**
 * What is known about a document after somebody has worked on its file: what they changed in the file's document.json
 * counts, and what others have changed meanwhile (a new name, a tag) stays.
 */
function afterWork(now: DocumentMeta, before: DocumentMeta | null, after: DocumentMeta): DocumentMeta {
  const changed = TOLD_BY_THE_FILE.filter((k) => !isDeepStrictEqual(before?.[k], after[k]));
  return { ...now, ...Object.fromEntries(changed.map((k) => [k, after[k]])) };
}

export interface VersionInput {
  bytes: Uint8Array;
  /** "sync": the next version from another device, which says itself what changed. */
  reason?: string;
  metaOverride?: unknown;
  text?: TextPage[] | null;
  label?: string;
  /** `If-Match` version number: reject with 409 when the document has moved on (sync clients). */
  ifMatch?: number;
  /** The version somebody worked on: 409 when its pages are no longer the current ones. A new name in between is no reason. */
  basedOn?: number;
  /** When it was made, if that was not just now. */
  madeAt?: string;
}

/** POST /v1/documents/:id/versions — new bytes (e.g. an edited PDF) as the next immutable version. */
export async function addVersion(deps: AppDeps, scope: Scope, id: string, input: VersionInput, author: VersionAuthor): Promise<DocumentRow> {
  const { row } = requireDocument(deps, scope, id, "write");
  const stale = () => fail.conflict("This document has a newer version. Download it before saving yours.", { currentVersion: row.current_version });
  if (input.ifMatch !== undefined && input.ifMatch !== row.current_version) throw stale();
  const current = getVersion(deps, row.id, row.current_version)!;
  const seen = input.basedOn === undefined ? current : getVersion(deps, row.id, input.basedOn);
  if (!seen || pagesOf(seen) !== pagesOf(current)) throw stale();
  assertPdf(deps, input.bytes);

  const prev = currentMeta(deps, row);
  const sync = input.reason === "sync";
  const given = input.metaOverride !== undefined ? parseMetaOverride(input.metaOverride) : null;
  if (given && given.id !== row.id) throw fail.validation("The document.json id does not match this document.");
  const inFile = given ? null : await deps.libs.pdf.readDocumentMeta(input.bytes);
  const told = given ?? (sync ? inFile : null);
  if (told && !isAtHome(deps, told)) throw fail.regionMismatch(deps.config.region, told.region);

  let base = prev;
  let title = prev.title;
  if (given) base = given;
  else if (sync && inFile) {
    base = inFile;
    // A phone names a document by its file: another name comes as a move, and the title in full along with the pages.
    if (deps.libs.sync.sameTitle(inFile.title, prev.title)) title = inFile.title;
  } else if (inFile?.id === row.id) {
    const before = await deps.blobs.get(seen.blob_key);
    base = afterWork(prev, before && (await deps.libs.pdf.readDocumentMeta(before)), inFile);
    if (base.type !== prev.type || !isDeepStrictEqual(base.fields, prev.fields)) base = { ...base, reminders: remindersAfter(deps, scope.account.id, prev, base, base.reminders) };
  }
  if (!sync) title = base.title;

  const folder = deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", row.folder_id)!;
  const pageCount = await deps.libs.pdf.pageCount(input.bytes);
  const phone = sync ? inFile?.version : undefined;
  const madeAt = input.madeAt && notAfter(input.madeAt, deps.clock.now());
  const meta: DocumentMeta = {
    ...base,
    id: row.id,
    title,
    folder: folderPath(deps, folder.id),
    pages: pageCount || base.pages,
    sensitivity: effectiveSensitivity(deps, base, folder.id),
    version: nextVersionMeta(
      row,
      phone?.author.kind === "user" && phone.author.device ? { ...author, device: phone.author.device } : author,
      madeAt ? new Date(madeAt) : deps.clock.now(),
      sync ? phone?.reason : input.reason,
      sync ? phone?.label : input.label,
    ),
  };
  // A phone compares what it sent with what is there now: only a file with the papers of another document is written anew.
  const bytes = sync && inFile?.id === row.id ? input.bytes : await deps.libs.pdf.embedDocumentMeta(input.bytes, meta);
  const samePages = await hasPagesOf(deps, current, bytes);
  const text = samePages && !saysAnything(input.text) ? documentText(deps, row.id) : await extractedOr(deps, bytes, input.text);
  return writeVersion(deps, {
    isNew: false,
    meta,
    bytes,
    text,
    // An app says what stands on the pages, or a phone sends them with their text: they have been read.
    ...(saysAnything(input.text) || (sync && saysAnything(text)) ? { needsReading: false } : {}),
    ...(samePages ? { pagesOf: pagesOf(current) } : {}),
    ...(madeAt ? { madeAt } : {}),
    folder,
    libraryId: row.library_id,
    ownerAccountId: row.owner_account_id,
    reminderAccountId: scope.account.id,
    needsReview: reviewAfter(row, prev, meta),
  });
}

/** Another title in a file changes its length by a few KB; whoever changed more than that has not only done that. */
const DATA_ALONE = 64 * 1024;

/**
 * Whether only what the file says about itself is new in it. A phone sends the whole PDF for another name, too: whoever
 * works on the pages in a browser meanwhile must not hear that they have changed.
 */
async function hasPagesOf(deps: AppDeps, v: VersionRow, bytes: Uint8Array): Promise<boolean> {
  if (Math.abs(v.size_bytes - bytes.byteLength) > DATA_ALONE) return false;
  const before = await deps.blobs.get(v.blob_key);
  return !!before && deps.libs.pdf.samePages(before, bytes);
}

/** What stood on the pages of that version. Older libraries didn't note it: then what its PDF says, or the current text. */
async function versionText(deps: AppDeps, v: VersionRow, bytes: Uint8Array): Promise<TextPage[]> {
  const kept = v.text_version && deps.db.get<{ pages: string }>("SELECT pages FROM version_texts WHERE document_id = ? AND number = ?", v.document_id, v.text_version);
  if (kept) return parseJson<TextPage[]>(kept.pages, []);
  const own = await deps.libs.pdf.extractText(bytes);
  return own?.some((p) => p.text.trim()) ? own : documentText(deps, v.document_id);
}

/** Restoring = a NEW version whose content is the old one (history stays immutable, §8.8.3). */
export async function restoreVersion(deps: AppDeps, scope: Scope, id: string, number: number, author: VersionAuthor): Promise<DocumentRow> {
  const { row } = requireDocument(deps, scope, id, "write");
  const v = getVersion(deps, id, number);
  if (!v) throw fail.notFound("Version");
  const bytes = await deps.blobs.get(v.blob_key);
  if (!bytes) throw fail.internal("The stored file is missing.");
  const old = DocumentMeta.parse(JSON.parse(v.meta));
  const folder = deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", row.folder_id)!;
  const meta: DocumentMeta = {
    ...old,
    folder: folderPath(deps, folder.id),
    sensitivity: effectiveSensitivity(deps, old, folder.id),
    version: nextVersionMeta(row, author, deps.clock.now(), `${RESTORED}${number}`, v.label ?? undefined),
  };
  const out = await deps.libs.pdf.embedDocumentMeta(bytes, meta);
  const text = await versionText(deps, v, out);
  return writeVersion(deps, {
    isNew: false,
    meta,
    bytes: out,
    text,
    folder,
    libraryId: row.library_id,
    ownerAccountId: row.owner_account_id,
    reminderAccountId: scope.account.id,
    needsReview: reviewAfter(row, currentMeta(deps, row), meta),
    pagesOf: pagesOf(v),
    like: v.blob_key,
  });
}

export function trashDocument(deps: AppDeps, scope: Scope, id: string): string {
  const { row } = requireDocument(deps, scope, id, "write");
  const at = iso(deps.clock.now());
  deps.db.tx(() => {
    deps.db.run("UPDATE documents SET trashed_at = ?, updated_at = ? WHERE id = ?", at, at, id);
    recordChange(deps, row, "trash", row.current_version);
  });
  return at;
}

export function restoreDocument(deps: AppDeps, scope: Scope, id: string): DocumentSummary {
  const { row, folder } = requireDocument(deps, scope, id, "write", { allowTrashed: true });
  if (!row.trashed_at) return toSummary(row, folder.path);
  if (Date.parse(row.trashed_at) + TRASH_RETENTION_DAYS * 86_400_000 <= deps.clock.now().getTime()) {
    throw fail.gone("This document was in the trash for more than 30 days and has been removed.");
  }
  const at = iso(deps.clock.now());
  deps.db.tx(() => {
    deps.db.run("UPDATE documents SET trashed_at = NULL, updated_at = ? WHERE id = ?", at, id);
    recordChange(deps, row, "restore", row.current_version);
  });
  return toSummary(getRow(deps, id)!, folder.path);
}

/**
 * Deletes a document for good: all versions' PDFs (unless another document shares the same bytes),
 * versions, tags, fields, page text + full-text rows (FK cascade fires the FTS delete trigger),
 * reminders and mistakes; records a `purge` change for sync clients. `onlyIfTrashed` makes it a no-op
 * when the document was restored meanwhile. Returns whether it deleted anything.
 */
export async function purgeDocument(deps: AppDeps, id: string, opts: { onlyIfTrashed?: boolean } = {}): Promise<boolean> {
  const row = getRow(deps, id);
  if (!row) return false;
  const keys = deps.db.all<{ blob_key: string }>("SELECT DISTINCT blob_key FROM document_versions WHERE document_id = ?", id).map((r) => r.blob_key);
  const deleted = deps.db.tx(() => {
    const r = deps.db.run(`DELETE FROM documents WHERE id = ?${opts.onlyIfTrashed ? " AND trashed_at IS NOT NULL" : ""}`, id);
    if (!r.changes) return false;
    deps.db.run("DELETE FROM mistakes WHERE document_id = ?", id);
    deps.db.run("DELETE FROM notifications WHERE link = ?", appLink.document(id)); // (they carry its title)
    recordChange(deps, row, "purge", row.current_version);
    return true;
  });
  if (!deleted) return false;
  await dropFiles(deps, keys);
  await dropPicture(deps, id);
  return true;
}

/** DELETE /v1/trash/:id — "delete forever" for one document in the trash (404 when it isn't there). */
export async function deleteFromTrash(deps: AppDeps, scope: Scope, id: string): Promise<void> {
  const { row, folder } = requireDocument(deps, scope, id, "write", { allowTrashed: true });
  if (!row.trashed_at) throw fail.notFound("Document in the trash");
  // Shared folders: editors may trash (recoverable), only the document's owner or a manager may destroy.
  if (row.owner_account_id !== scope.account.id && folder.role !== "owner" && folder.role !== "manager") {
    throw fail.forbidden("Only the owner or a family manager can delete this document for good.");
  }
  if (!(await purgeDocument(deps, id, { onlyIfTrashed: true }))) throw fail.notFound("Document in the trash");
}

export async function readVersionBytes(deps: AppDeps, id: string, version: number): Promise<{ bytes: Uint8Array; row: DocumentRow }> {
  const row = getRow(deps, id);
  const v = row ? getVersion(deps, id, version) : undefined;
  if (!row || !v) throw fail.notFound("Document");
  const bytes = await deps.blobs.get(v.blob_key);
  if (!bytes) throw fail.notFound("File");
  return { bytes, row };
}

// ---------------------------------------------------------------------------------------------
// Signed URLs (HMAC, short-lived): GET /v1/files/<payload>.<sig>
// ---------------------------------------------------------------------------------------------
export type FileGrant =
  | { k: "doc"; d: string; v: number; x: number }
  | { k: "share"; s: string; d: string; x: number }
  | { k: "tmp"; b: string; n: string; t: string; x: number }
  /** Everything the account has, as a ZIP. */
  | { k: "export"; a: string; x: number };
/** A grant before the expiry is stamped on (distributive over the union). */
export type FileGrantInput = FileGrant extends infer G ? (G extends unknown ? Omit<G, "x"> : never) : never;

export function signFileUrl(deps: AppDeps, grant: FileGrantInput, ttlSeconds = SIGNED_URL_TTL_SECONDS): { url: string; expiresAt: string } {
  const exp = Math.floor(deps.clock.now().getTime() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ ...grant, x: exp })).toString("base64url");
  const sig = deps.keyring.sign(`file:${payload}`);
  return { url: `${deps.config.publicBaseUrl}/v1/files/${payload}.${sig}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifyFileToken(deps: AppDeps, token: string): FileGrant | null {
  const dot = token.indexOf(".");
  if (dot < 1 || token.length > 2048) return null;
  const payload = token.slice(0, dot);
  if (!deps.keyring.verify(`file:${payload}`, token.slice(dot + 1))) return null;
  try {
    const g = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as FileGrant;
    if (typeof g.x !== "number" || g.x * 1000 <= deps.clock.now().getTime()) return null;
    return g;
  } catch {
    return null;
  }
}

export function signedDocumentUrl(deps: AppDeps, scope: Scope, id: string, version?: number, ttlSeconds?: number): { url: string; expiresAt: string } {
  const { row } = requireDocument(deps, scope, id, "read");
  const v = version ?? row.current_version;
  if (!getVersion(deps, id, v)) throw fail.notFound("Version");
  return signFileUrl(deps, { k: "doc", d: id, v }, ttlSeconds);
}

// ---------------------------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------------------------
export function encodeCursor(n: number): string {
  return Buffer.from(`o:${n}`).toString("base64url");
}

export function decodeCursor(c: string | undefined): number {
  if (!c) return 0;
  const s = Buffer.from(c, "base64url").toString("utf8");
  const n = Number(s.startsWith("o:") ? s.slice(2) : NaN);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw fail.validation("Invalid cursor.");
  return n;
}

export function listDocuments(
  deps: AppDeps,
  scope: Scope,
  q: { folderId?: string; includeSubfolders?: boolean; tag?: string; type?: DocumentType; needsReview?: boolean; sensitivity?: Sensitivity; sort?: "document_date" | "captured_at" | "title"; cursor?: string; limit?: number },
): Page<DocumentSummary> & { total?: number } {
  const root = q.folderId && requireFolder(scope, q.folderId).row.id;
  const folderIds = !root ? [...scope.folders.keys()] : q.includeSubfolders ? folderSubtree(scope, root) : [root];
  if (!folderIds.length) return { items: [], nextCursor: null, total: 0 };
  const where = ["d.trashed_at IS NULL", `d.folder_id IN (${folderIds.map(() => "?").join(", ")})`];
  const params: (string | number)[] = [...folderIds];
  if (q.type) {
    where.push("d.type = ?");
    params.push(q.type);
  }
  if (q.needsReview !== undefined) {
    where.push("d.needs_review = ?");
    params.push(q.needsReview ? 1 : 0);
  }
  if (q.sensitivity) {
    where.push("d.sensitivity = ?");
    params.push(q.sensitivity);
  }
  if (q.tag) {
    where.push("EXISTS (SELECT 1 FROM document_tags t WHERE t.document_id = d.id AND t.tag = ?)");
    params.push(q.tag);
  }
  // One without a date of its own (a fresh scan) stands with the day it came, not behind everything else.
  const order =
    q.sort === "title" ? "d.title COLLATE NOCASE ASC, d.id" : q.sort === "document_date" ? "COALESCE(d.document_date, substr(d.captured_at, 1, 10)) DESC, d.captured_at DESC, d.id" : "d.captured_at DESC, d.id";
  const limit = Math.min(Math.max(q.limit ?? 50, 1), LIMITS.documentsInList);
  const offset = decodeCursor(q.cursor);
  const rows = deps.db.all<DocumentRow>(
    `SELECT d.* FROM documents d WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params,
    limit + 1,
    offset,
  );
  const items = rows.slice(0, limit).map((r) => toSummary(r, scope.folders.get(r.folder_id)!.path));
  const more = rows.length > limit;
  const total = offset ? undefined : more ? deps.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM documents d WHERE ${where.join(" AND ")}`, ...params)!.n : items.length;
  return { items, nextCursor: more ? encodeCursor(offset + limit) : null, ...(total === undefined ? {} : { total }) };
}

/** More than this is read again as a whole. */
const CHANGES_AT_ONCE = 500;

/**
 * What changed in the list of everything this account can see, for a browser that keeps the list. The feed of the phones
 * (`syncChanges`) knows only folders that can be written in, and says nothing about a document but its name and place.
 */
export function listChanges(deps: AppDeps, scope: Scope, cursor: string | undefined): { changed: DocumentSummary[]; gone: string[]; cursor: string; total: number; versions: number; startOver?: boolean } {
  const ids = [...scope.folders.keys()];
  const marks = ids.map(() => "?").join(", ");
  // Whose folders are in reach: with others, documents have appeared or gone that nobody changed.
  const theirs = [...new Set([...scope.folders.values()].filter((f) => f.row.library_id !== scope.personalLibraryId && !scope.folders.has(f.row.parent_id ?? "")).map((f) => (f.row.library_id === scope.family?.libraryId ? f.row.library_id : f.row.id)))];
  const reach = theirs.length ? sha256Hex(theirs.sort().join(" ")).slice(0, 12) : "";
  const now = deps.db.get<{ n: number | null }>("SELECT MAX(seq) AS n FROM sync_changes")?.n ?? 0;
  const { total, versions } = deps.db.get<{ total: number; versions: number }>(`SELECT COUNT(*) AS total, COALESCE(SUM(current_version), 0) AS versions FROM documents WHERE trashed_at IS NULL AND folder_id IN (${marks})`, ...ids)!;
  const answer = { changed: [], gone: [], cursor: Buffer.from(`l:${now}:${reach}`).toString("base64url"), total, versions };
  if (!cursor) return answer;
  const since = /^l:(\d{1,15}):([0-9a-f]*)$/.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  if (!since) throw fail.validation("Invalid cursor.");
  if (since[2] !== reach) return { ...answer, startOver: true };
  const touched = deps.db
    .all<{ id: string }>(
      // (one that went to a folder that is out of reach has been in one of these before)
      `SELECT DISTINCT c.document_id AS id FROM sync_changes c
       WHERE c.seq > ? AND (c.folder_id IN (${marks}) OR EXISTS (SELECT 1 FROM sync_changes b WHERE b.document_id = c.document_id AND b.folder_id IN (${marks}))) LIMIT ?`,
      Number(since[1]),
      ...ids,
      ...ids,
      CHANGES_AT_ONCE + 1,
    )
    .map((r) => r.id);
  if (touched.length > CHANGES_AT_ONCE) return { ...answer, startOver: true };
  if (!touched.length) return answer;
  const changed = deps.db
    .all<DocumentRow>(`SELECT * FROM documents WHERE trashed_at IS NULL AND id IN (${touched.map(() => "?").join(", ")}) AND folder_id IN (${marks})`, ...touched, ...ids)
    .map((r) => toSummary(r, scope.folders.get(r.folder_id)!.path));
  const here = new Set(changed.map((d) => d.id));
  return { ...answer, changed, gone: touched.filter((id) => !here.has(id)) };
}

export function listTrash(deps: AppDeps, scope: Scope): DocumentSummary[] {
  const ids = [...scope.folders.values()].filter((f) => canWrite(f.role)).map((f) => f.row.id);
  if (!ids.length) return [];
  return deps.db
    .all<DocumentRow>(`SELECT * FROM documents WHERE trashed_at IS NOT NULL AND folder_id IN (${ids.map(() => "?").join(", ")}) ORDER BY trashed_at DESC`, ...ids)
    .map((r) => toSummary(r, scope.folders.get(r.folder_id)!.path));
}

export function listTags(deps: AppDeps, scope: Scope): { name: string; count: number }[] {
  const ids = [...scope.folders.keys()];
  if (!ids.length) return [];
  return deps.db.all<{ name: string; count: number }>(
    `SELECT t.tag AS name, COUNT(*) AS count FROM document_tags t JOIN documents d ON d.id = t.document_id
     WHERE d.trashed_at IS NULL AND d.folder_id IN (${ids.map(() => "?").join(", ")}) GROUP BY t.tag ORDER BY count DESC, name`,
    ...ids,
  );
}

/** Re-index from stored bytes (text layer when the PDF library is available) — "reprocess" (§8.8). */
export async function reprocessDocument(deps: AppDeps, scope: Scope, id: string): Promise<void> {
  const { row, folder } = requireDocument(deps, scope, id, "write");
  const meta = currentMeta(deps, row, folder.path);
  const v = getVersion(deps, id, row.current_version)!;
  const bytes = await deps.blobs.get(v.blob_key);
  const extracted = bytes ? await deps.libs.pdf.extractText(bytes) : null;
  const text = extracted && extracted.some((p) => p.text.trim()) ? extracted : documentText(deps, id);
  const specs = meta.reminders.length ? meta.reminders : deps.libs.core.generateReminders(meta, dayFor(deps, scope.account.id));
  deps.db.tx(() => {
    indexDocument(deps, id, { title: meta.title, type: meta.type, folderPath: folder.path, tags: meta.tags, fields: meta.fields, pages: text });
    const owner = deps.db.get<{ account_id: string }>("SELECT account_id FROM reminders WHERE document_id = ? LIMIT 1", id)?.account_id ?? scope.account.id;
    syncDocumentReminders(deps, { id, title: meta.title, accountId: owner }, specs, meta);
  });
}

export function trashCutoff(now: Date): string {
  return iso(addDays(now, -TRASH_RETENTION_DAYS));
}
