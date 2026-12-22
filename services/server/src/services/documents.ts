import {
  CONFIDENCE,
  DOCUMENT_SCHEMA_VERSION,
  DocumentMeta,
  SENSITIVE_DOCUMENT_TYPES,
  SIGNED_URL_TTL_SECONDS,
  TRASH_RETENTION_DAYS,
  type AiAccessStatus,
  type AiGrant,
  type DocumentDetail,
  type DocumentSource,
  type DocumentSummary,
  type DocumentType,
  type Field,
  type Page,
  type ReminderSpec,
  type Sensitivity,
  type SyncChange,
  type VersionAuthor,
  type VersionInfo,
} from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type DocumentRow, type FolderRow, type ReminderRow, type VersionRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { sha256Hex } from "../util/crypto.ts";
import { newId } from "../util/ids.ts";
import { looksLikePdf } from "../util/pdf-builder.ts";
import { addDays, iso } from "../util/time.ts";
import { canShare, canWrite, folderIsSensitive, folderPath, loadScope, requireFolder, resolveFolderPath, toFolder, type FolderInfo, type Scope } from "./folders.ts";
import { assertCanStore } from "./plans.ts";
import { toReminder, syncDocumentReminders } from "./reminders.ts";
import { indexDocument } from "./search.ts";

/**
 * Documents (§7.1, §8.8, §8.9.2). One document = one PDF (+ embedded document.json). Versions are
 * immutable: every change is a new version; blobs are content-addressed per owner account, so
 * metadata-only versions share bytes. Deletes go to the trash for 30 days.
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
    syncState: "synced",
    versionNumber: row.current_version,
    sizeBytes: row.size_bytes,
    trashedAt: row.trashed_at,
  };
}

export function needsReviewOf(meta: DocumentMeta): boolean {
  if (meta.typeConfidence !== undefined && meta.typeConfidence < CONFIDENCE.high) return true;
  return meta.fields.some((f) => f.needsReview || (!f.confirmed && f.confidence < CONFIDENCE.high));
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

/** document.json of the current version, with the folder path as it is now. */
export function currentMeta(deps: AppDeps, row: DocumentRow, path?: string): DocumentMeta {
  const v = getVersion(deps, row.id, row.current_version)!;
  const meta = DocumentMeta.parse(JSON.parse(v.meta));
  return { ...meta, folder: path ?? folderPath(deps, row.folder_id) };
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
    versions: versions.map(toVersionInfo),
    reminders: reminders.map(toReminder),
    aiAccess: aiAccessFor(deps, scope, folder),
    ...(row.language ? { language: row.language } : {}),
    ...(row.type_confidence !== null ? { typeConfidence: row.type_confidence } : {}),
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

function fieldRows(fields: Field[]) {
  return fields.map((f, idx) => {
    const v = f.value;
    const text = Array.isArray(v) ? v.join(", ") : v === null ? null : String(v);
    let num: number | null = null;
    if (typeof v === "number") num = v;
    else if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim().replace(/,/g, ""))) num = Number(v.trim().replace(/,/g, ""));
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
  createdAt?: string;
}

async function writeVersion(deps: AppDeps, a: WriteArgs): Promise<DocumentRow> {
  const now = iso(deps.clock.now());
  const sha = sha256Hex(a.bytes);
  const blobKey = `doc/${a.ownerAccountId}/${sha}`;
  const fresh = !(await deps.blobs.exists(blobKey));
  if (fresh) await deps.blobs.put(blobKey, a.bytes);
  const meta = a.meta;
  const path = folderPath(deps, a.folder.id);
  const reminderSpecs: ReminderSpec[] = meta.reminders.length ? meta.reminders : deps.libs.core.generateReminders(meta, deps.clock.now());
  try {
    deps.db.tx(() => {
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
        needsReviewOf(meta),
        meta.version.number,
        a.bytes.byteLength,
        sha,
        meta.language ?? null,
        meta.typeConfidence ?? null,
      ] as const;
      if (a.isNew) {
        deps.db.run(
          `INSERT INTO documents (library_id, owner_account_id, folder_id, title, type, document_date, captured_at, pages, sensitivity, tags,
             needs_review, current_version, size_bytes, content_sha256, language, type_confidence, id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ...values,
          meta.id,
          a.createdAt ?? now,
          now,
        );
      } else {
        // Optimistic concurrency: the version this one was built on must still be current.
        const parent = meta.version.parentNumber ?? meta.version.number - 1;
        const r = deps.db.run(
          `UPDATE documents SET library_id = ?, owner_account_id = ?, folder_id = ?, title = ?, type = ?, document_date = ?, captured_at = ?,
             pages = ?, sensitivity = ?, tags = ?, needs_review = ?, current_version = ?, size_bytes = ?, content_sha256 = ?, language = ?,
             type_confidence = ?, updated_at = ? WHERE id = ? AND current_version = ?`,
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
      deps.db.run(
        `INSERT INTO document_versions (document_id, number, blob_key, size_bytes, sha256, meta, author, reason, parent_number, label, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        now,
      );
      deps.db.run("DELETE FROM document_tags WHERE document_id = ?", meta.id);
      for (const tag of new Set(meta.tags)) deps.db.run("INSERT INTO document_tags (document_id, tag) VALUES (?, ?)", meta.id, tag);
      deps.db.run("DELETE FROM document_fields WHERE document_id = ?", meta.id);
      for (const f of fieldRows(meta.fields)) {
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
      syncDocumentReminders(deps, meta.id, reminderOwner, meta.title, reminderSpecs);
      recordChange(deps, { id: meta.id, library_id: a.libraryId, folder_id: a.folder.id, title: meta.title }, "upsert", meta.version.number);
    });
  } catch (err) {
    if (fresh) {
      const used = deps.db.get("SELECT 1 AS x FROM document_versions WHERE blob_key = ? LIMIT 1", blobKey);
      if (!used) await deps.blobs.delete(blobKey).catch(() => {});
    }
    throw err;
  }
  return getRow(deps, meta.id)!;
}

function parseMetaOverride(raw: unknown): DocumentMeta {
  const r = DocumentMeta.safeParse(raw);
  if (!r.success) {
    throw fail.validation("document.json is not valid.", {
      issues: r.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return r.data;
}

function stripPdfExt(name: string): string {
  return name.replace(/\.pdf$/i, "").trim();
}

/** Client OCR text (the `text` part) wins when given; otherwise the PDF's own text layer. */
async function extractedOr(deps: AppDeps, bytes: Uint8Array, supplied: TextPage[] | null | undefined): Promise<TextPage[]> {
  if (supplied && supplied.some((p) => p.text.trim())) return supplied;
  return (await deps.libs.pdf.extractText(bytes)) ?? [];
}

function assertPdf(deps: AppDeps, bytes: Uint8Array): void {
  if (!bytes.byteLength) throw fail.validation("The file is empty.");
  if (bytes.byteLength > deps.config.maxUploadBytes) throw fail.validation("The file is too large.", { maxBytes: deps.config.maxUploadBytes });
  if (!looksLikePdf(bytes)) throw fail.validation("Only PDF files can be uploaded here.");
}

function effectiveSensitivity(deps: AppDeps, meta: DocumentMeta, folderId: string): Sensitivity {
  if (meta.sensitivity === "sensitive") return "sensitive";
  return folderIsSensitive(deps, folderId) ? "sensitive" : meta.sensitivity;
}

export interface UploadInput {
  bytes: Uint8Array;
  fileName?: string;
  metaOverride?: unknown;
  text?: TextPage[] | null;
  folderId?: string;
  applyRules?: boolean;
  author: VersionAuthor;
  source?: Partial<DocumentSource>;
  /** Title override (inbox naming) applied after rules. */
  title?: string;
  type?: DocumentType;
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
  const embedded = await deps.libs.pdf.readDocumentMeta(input.bytes);
  const override = input.metaOverride !== undefined ? parseMetaOverride(input.metaOverride) : null;
  const pageCount = await deps.libs.pdf.pageCount(input.bytes);
  let changed = !!override;
  let meta: DocumentMeta;
  if (override ?? embedded) meta = (override ?? embedded)!;
  else {
    changed = true;
    meta = DocumentMeta.parse({
      schema: DOCUMENT_SCHEMA_VERSION,
      id: newId(now.getTime()),
      region: deps.config.region,
      title: stripPdfExt(input.fileName ?? "") || "Untitled",
      type: input.type ?? "other",
      capturedAt: iso(now),
      source: { kind: "upload", ...(input.fileName ? { originalFileName: input.fileName.slice(0, 200) } : {}), ...input.source },
      folder: "",
      tags: [],
      sensitivity: "normal",
      pages: pageCount ?? 0,
      fields: [],
      reminders: [],
      version: { number: 1, author: input.author, createdAt: iso(now) },
      typeConfidence: input.type ? 1 : 0,
    });
  }
  if (meta.region !== deps.config.region) throw fail.regionMismatch(deps.config.region, meta.region);
  if (getRow(deps, meta.id)) throw fail.conflict("A document with this id already exists. Upload a new version instead.", { id: meta.id });

  // Folder: explicit (caller-resolved / multipart folderId) or document.json path in the personal library.
  let folder: FolderRow;
  if (input.folderRow) folder = input.folderRow;
  else if (input.folderId) folder = requireFolder(scope, input.folderId, "write").row;
  else folder = resolveFolderPath(deps, scope, meta.folder);
  let title = meta.title;
  let tags = [...meta.tags];
  let sensitivity = meta.sensitivity;

  const text = await extractedOr(deps, input.bytes, input.text);
  if (input.applyRules) {
    const rules = parseJson(deps.db.get<{ rules: string }>("SELECT rules FROM filing_rules WHERE account_id = ?", scope.account.id)?.rules, []);
    if (rules.length) {
      const rule = deps.libs.core.evaluateRules(
        { type: meta.type, title, folderId: folder.id, text: text.map((p) => p.text).join("\n").slice(0, 100_000), fields: meta.fields, tags },
        rules,
      );
      if (rule) {
        changed = true;
        const target = rule.action.moveToFolderId ? scope.folders.get(rule.action.moveToFolderId) : undefined;
        if (target && canWrite(target.role)) folder = target.row;
        if (rule.action.addTags) tags = [...new Set([...tags, ...rule.action.addTags])];
        if (rule.action.rename) title = rule.action.rename;
        if (rule.action.setSensitivity) sensitivity = rule.action.setSensitivity;
      }
    }
  }
  if (input.title) title = input.title;
  if (input.type && input.type !== meta.type) changed = true;

  const library = folder.library_id;
  const ownerAccountId =
    input.ownerAccountId ?? deps.db.get<{ owner_account_id: string }>("SELECT owner_account_id FROM libraries WHERE id = ?", library)!.owner_account_id;

  const finalMeta: DocumentMeta = {
    ...meta,
    type: input.type ?? meta.type,
    title: title.slice(0, 300),
    tags,
    folder: folderPath(deps, folder.id),
    pages: pageCount ?? meta.pages,
    version: { ...meta.version, number: 1, parentNumber: undefined },
  };
  finalMeta.sensitivity = sensitivity === "sensitive" ? "sensitive" : effectiveSensitivity(deps, finalMeta, folder.id);
  if (SENSITIVE_DOCUMENT_TYPES.has(finalMeta.type)) finalMeta.sensitivity = "sensitive";

  let bytes = input.bytes;
  if (changed) bytes = (await deps.libs.pdf.embedDocumentMeta(input.bytes, finalMeta)) ?? input.bytes;
  assertCanStore(deps, ownerAccountId, bytes.byteLength);

  return writeVersion(deps, {
    isNew: true,
    meta: finalMeta,
    bytes,
    text,
    folder,
    libraryId: library,
    ownerAccountId,
    reminderAccountId: scope.account.id,
  });
}

function nextVersionMeta(prev: DocumentMeta, row: DocumentRow, author: VersionAuthor, now: Date, reason?: string, label?: string): DocumentMeta["version"] {
  return {
    number: row.current_version + 1,
    author,
    createdAt: iso(now),
    ...(reason ? { reason: reason.slice(0, 500) } : {}),
    parentNumber: row.current_version,
    ...(label ? { label } : {}),
  };
}

export interface DocumentPatch {
  title?: string;
  folderId?: string;
  tags?: string[];
  fields?: Field[];
  type?: DocumentType;
  reason?: string;
  sensitivity?: Sensitivity;
}

/** PATCH → new version with updated document.json (bytes re-embedded when the PDF library is available). */
export async function patchDocument(deps: AppDeps, scope: Scope, id: string, patch: DocumentPatch, author: VersionAuthor): Promise<DocumentRow> {
  const { row } = requireDocument(deps, scope, id, "write");
  let folder = deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", row.folder_id)!;
  if (patch.folderId && patch.folderId !== row.folder_id) folder = requireFolder(scope, patch.folderId, "write").row;
  const prev = currentMeta(deps, row);
  const now = deps.clock.now();
  const meta: DocumentMeta = DocumentMeta.parse({
    ...prev,
    ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, 300) || prev.title } : {}),
    ...(patch.tags !== undefined ? { tags: [...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))] } : {}),
    ...(patch.fields !== undefined ? { fields: patch.fields } : {}),
    ...(patch.type !== undefined ? { type: patch.type, typeConfidence: 1 } : {}),
    ...(patch.sensitivity !== undefined ? { sensitivity: patch.sensitivity } : {}),
    folder: folderPath(deps, folder.id),
    version: nextVersionMeta(prev, row, author, now, patch.reason),
  });
  if (patch.fields !== undefined) meta.reminders = [];
  if (SENSITIVE_DOCUMENT_TYPES.has(meta.type) || folderIsSensitive(deps, folder.id)) meta.sensitivity = "sensitive";
  const v = getVersion(deps, row.id, row.current_version)!;
  const old = await deps.blobs.get(v.blob_key);
  if (!old) throw fail.internal("The stored file is missing.");
  const bytes = (await deps.libs.pdf.embedDocumentMeta(old, meta)) ?? old;
  const ownerAccountId = deps.db.get<{ owner_account_id: string }>("SELECT owner_account_id FROM libraries WHERE id = ?", folder.library_id)!.owner_account_id;
  if (bytes !== old) assertCanStore(deps, ownerAccountId, bytes.byteLength);
  return writeVersion(deps, {
    isNew: false,
    meta,
    bytes,
    text: documentText(deps, row.id),
    folder,
    libraryId: folder.library_id,
    ownerAccountId,
    reminderAccountId: scope.account.id,
  });
}

/** POST /v1/documents/:id/versions — new bytes (e.g. an edited PDF) as the next immutable version. */
export async function addVersion(
  deps: AppDeps,
  scope: Scope,
  id: string,
  input: {
    bytes: Uint8Array;
    reason?: string;
    metaOverride?: unknown;
    text?: TextPage[] | null;
    label?: string;
    /** `If-Match` version number: reject with 409 when the document has moved on (sync clients). */
    ifMatch?: number;
  },
  author: VersionAuthor,
): Promise<DocumentRow> {
  const { row } = requireDocument(deps, scope, id, "write");
  if (input.ifMatch !== undefined && input.ifMatch !== row.current_version) {
    throw fail.conflict("This document has a newer version. Download it before saving yours.", { currentVersion: row.current_version });
  }
  assertPdf(deps, input.bytes);
  const now = deps.clock.now();
  const prev = currentMeta(deps, row);
  const supplied = input.metaOverride !== undefined ? parseMetaOverride(input.metaOverride) : await deps.libs.pdf.readDocumentMeta(input.bytes);
  if (supplied && supplied.id !== row.id) throw fail.validation("The document.json id does not match this document.");
  if (supplied && supplied.region !== deps.config.region) throw fail.regionMismatch(deps.config.region, supplied.region);
  const base = supplied ?? prev;
  const pageCount = await deps.libs.pdf.pageCount(input.bytes);
  const folder = deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", row.folder_id)!;
  const meta: DocumentMeta = {
    ...base,
    folder: folderPath(deps, folder.id),
    pages: pageCount ?? base.pages,
    version: nextVersionMeta(prev, row, author, now, input.reason, input.label),
  };
  if (SENSITIVE_DOCUMENT_TYPES.has(meta.type) || folderIsSensitive(deps, folder.id)) meta.sensitivity = "sensitive";
  const bytes = (await deps.libs.pdf.embedDocumentMeta(input.bytes, meta)) ?? input.bytes;
  assertCanStore(deps, row.owner_account_id, bytes.byteLength);
  const text = await extractedOr(deps, bytes, input.text);
  return writeVersion(deps, {
    isNew: false,
    meta,
    bytes,
    text,
    folder,
    libraryId: row.library_id,
    ownerAccountId: row.owner_account_id,
    reminderAccountId: scope.account.id,
  });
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
    version: nextVersionMeta(old, row, author, deps.clock.now(), `Restored version ${number}`),
  };
  const out = (await deps.libs.pdf.embedDocumentMeta(bytes, meta)) ?? bytes;
  if (out !== bytes) assertCanStore(deps, row.owner_account_id, out.byteLength);
  const indexed = documentText(deps, id);
  const text = indexed.some((p) => p.text.trim()) ? indexed : ((await deps.libs.pdf.extractText(out)) ?? []);
  return writeVersion(deps, {
    isNew: false,
    meta,
    bytes: out,
    text,
    folder,
    libraryId: row.library_id,
    ownerAccountId: row.owner_account_id,
    reminderAccountId: scope.account.id,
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

/** Hard delete after the trash period (job). Blobs no longer referenced are removed. */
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
    recordChange(deps, row, "purge", row.current_version);
    return true;
  });
  if (!deleted) return false;
  for (const k of keys) {
    if (!deps.db.get("SELECT 1 AS x FROM document_versions WHERE blob_key = ? LIMIT 1", k)) await deps.blobs.delete(k);
  }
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
  | { k: "tmp"; b: string; n: string; t: string; x: number };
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
  q: { folderId?: string; tag?: string; type?: DocumentType; needsReview?: boolean; sort?: "document_date" | "captured_at" | "title"; cursor?: string; limit?: number },
): Page<DocumentSummary> {
  const folderIds = q.folderId ? [requireFolder(scope, q.folderId).row.id] : [...scope.folders.keys()];
  if (!folderIds.length) return { items: [], nextCursor: null };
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
  if (q.tag) {
    where.push("EXISTS (SELECT 1 FROM document_tags t WHERE t.document_id = d.id AND t.tag = ?)");
    params.push(q.tag);
  }
  const order =
    q.sort === "title" ? "d.title COLLATE NOCASE ASC, d.id" : q.sort === "document_date" ? "d.document_date DESC NULLS LAST, d.captured_at DESC, d.id" : "d.captured_at DESC, d.id";
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
  const offset = decodeCursor(q.cursor);
  const rows = deps.db.all<DocumentRow>(
    `SELECT d.* FROM documents d WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params,
    limit + 1,
    offset,
  );
  const items = rows.slice(0, limit).map((r) => toSummary(r, scope.folders.get(r.folder_id)!.path));
  return { items, nextCursor: rows.length > limit ? encodeCursor(offset + limit) : null };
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
  const specs = meta.reminders.length ? meta.reminders : deps.libs.core.generateReminders(meta, deps.clock.now());
  deps.db.tx(() => {
    indexDocument(deps, id, { title: meta.title, type: meta.type, folderPath: folder.path, tags: meta.tags, fields: meta.fields, pages: text });
    const owner = deps.db.get<{ account_id: string }>("SELECT account_id FROM reminders WHERE document_id = ? LIMIT 1", id)?.account_id ?? scope.account.id;
    syncDocumentReminders(deps, id, owner, meta.title, specs);
  });
}

export function trashCutoff(now: Date): string {
  return iso(addDays(now, -TRASH_RETENTION_DAYS));
}
