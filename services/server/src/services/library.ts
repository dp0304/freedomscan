import {
  FilingRule,
  LIMITS,
  type DocumentMeta,
  type DocumentSummary,
  type DocumentType,
  type FieldFilter,
  type ImportReport,
  type Locale,
  type SearchHit,
  type SmartFolder,
  type SyncChange,
  type VersionAuthor,
} from "@freedomscan/schema";
import { z } from "zod";
import type { AppDeps } from "../context.ts";
import { parseJson, type DocumentRow } from "../db/rows.ts";
import { ApiFail, fail } from "../http/errors.ts";
import { t } from "../i18n/messages.ts";
import { sha256Hex } from "../util/crypto.ts";
import { newId } from "../util/ids.ts";
import { looksLikePdf } from "../util/pdf-builder.ts";
import { iso } from "../util/time.ts";
import { othersFirst } from "../util/turns.ts";
import { dayFor } from "./days.ts";
import {
  createDocumentFromPdf,
  currentMeta,
  decodeCursor,
  deleteFromTrash,
  documentBlobKey,
  documentText,
  doesMore,
  encodeCursor,
  getVersion,
  patchDocument,
  recordChange,
  reprocessDocument,
  restoreDocument,
  toSummary,
  trashDocument,
} from "./documents.ts";
import { canManage, canWrite, ensureSystemFolder, folderSubtree, requireFolder, type Scope } from "./folders.ts";
import { indexDocument, runSearch, snippetsFor } from "./search.ts";

/** A document whose folder has another path now: the search finds it there, and phones hear of it. */
function refreshPlace(deps: AppDeps, d: DocumentRow): void {
  const meta = currentMeta(deps, d);
  indexDocument(deps, d.id, { title: meta.title, type: meta.type, folderPath: meta.folder, tags: meta.tags, fields: meta.fields, pages: documentText(deps, d.id) });
  recordChange(deps, d, d.trashed_at ? "trash" : "upsert", d.current_version);
}

/** After a rename/move: refresh the metadata index line + emit sync changes for every document below. */
export function refreshFolderSubtree(deps: AppDeps, scope: Scope, rootId: string): number {
  const ids = folderSubtree(scope, rootId);
  if (!ids.length) return 0;
  const docs = deps.db.all<DocumentRow>(
    `SELECT * FROM documents WHERE trashed_at IS NULL AND folder_id IN (${ids.map(() => "?").join(", ")})`,
    ...ids,
  );
  deps.db.tx(() => {
    for (const d of docs) refreshPlace(deps, d);
  });
  return docs.length;
}

/**
 * Takes a folder away with the folders in it, as the phone does: nothing is lost. The documents move to the inbox, those
 * in the trash would come back there, and what lay in a sensitive folder stays sensitive. Folders the app files into stay.
 */
export function deleteFolder(deps: AppDeps, scope: Scope, id: string): { moved: number } {
  const root = requireFolder(scope, id, "write");
  const ours = root.row.library_id === scope.personalLibraryId || (root.row.library_id === scope.family?.libraryId && canManage(root.role));
  if (!ours) throw fail.forbidden("Only the owner or a family manager can delete this folder.");
  const gone = folderSubtree(scope, id).map((x) => scope.folders.get(x)!);
  if (gone.some((f) => f.row.system_key)) throw fail.conflict("Documents are filed into this folder automatically, so it can't be deleted.", { reason: "folder_in_use" });
  const ids = gone.map((f) => f.row.id);
  const list = ids.map(() => "?").join(", ");
  const sensitive = new Set(gone.filter((f) => f.sensitive).map((f) => f.row.id));
  let moved = 0;
  deps.db.tx(() => {
    const inbox = ensureSystemFolder(deps, root.row.library_id, "inbox", scope.account.locale as Locale);
    const at = iso(deps.clock.now());
    // Phones ask for changes by the folders they may see: what happened in this one must still reach them.
    deps.db.run(`UPDATE sync_changes SET folder_id = ? WHERE folder_id IN (${list})`, inbox.id, ...ids);
    for (const d of deps.db.all<DocumentRow>(`SELECT * FROM documents WHERE folder_id IN (${list})`, ...ids)) {
      const there = { ...d, folder_id: inbox.id, sensitivity: sensitive.has(d.folder_id) ? "sensitive" : d.sensitivity };
      deps.db.run("UPDATE documents SET folder_id = ?, sensitivity = ?, updated_at = ? WHERE id = ?", there.folder_id, there.sensitivity, at, d.id);
      refreshPlace(deps, there);
      if (!d.trashed_at) moved++;
    }
    deps.db.run(`UPDATE inbox_links SET destination_folder_id = ? WHERE destination_folder_id IN (${list})`, inbox.id, ...ids);
    deps.db.run(`UPDATE proposals SET target_folder_id = ? WHERE status = 'pending' AND target_folder_id IN (${list})`, inbox.id, ...ids);
    forgetFolders(deps, scope, new Set(ids));
    deps.db.run("DELETE FROM folders WHERE id = ?", id);
  });
  return { moved };
}

/** Rules, AI permissions and emergency access keep lists of folder ids. One that no longer exists would make the next change there fail. */
function forgetFolders(deps: AppDeps, scope: Scope, gone: Set<string>): void {
  const people = scope.family
    ? deps.db.all<{ account_id: string }>("SELECT account_id FROM family_members WHERE family_id = ?", scope.family.familyId).map((m) => m.account_id)
    : [scope.account.id];
  const list = people.map(() => "?").join(", ");
  for (const g of deps.db.all<{ client_id: string; folders: string }>(`SELECT g.client_id, g.folders FROM ai_grants g JOIN ai_clients c ON c.id = g.client_id WHERE c.account_id IN (${list})`, ...people)) {
    const all = parseJson<{ folderId: string }[]>(g.folders, []);
    const left = all.filter((f) => !gone.has(f.folderId));
    if (left.length < all.length) deps.db.run("UPDATE ai_grants SET folders = ? WHERE client_id = ?", JSON.stringify(left), g.client_id);
  }
  for (const e of deps.db.all<{ owner_account_id: string; trustee_account_id: string; folder_ids: string }>(`SELECT * FROM emergency_access WHERE owner_account_id IN (${list})`, ...people)) {
    const all = parseJson<string[]>(e.folder_ids, []);
    const left = all.filter((f) => !gone.has(f));
    if (left.length < all.length) deps.db.run("UPDATE emergency_access SET folder_ids = ? WHERE owner_account_id = ? AND trustee_account_id = ?", JSON.stringify(left), e.owner_account_id, e.trustee_account_id);
  }
  for (const id of people) {
    const rules = getRules(deps, id);
    if (!rules.some((r) => gone.has(r.action.moveToFolderId ?? ""))) continue;
    // As on the phone and in a browser's own library: a rule never files into a folder nobody chose. It waits for another
    // one, switched off (as the first that fits it would keep others from their work), or goes on with its tags.
    const left = rules.map((r) => {
      if (!gone.has(r.action.moveToFolderId ?? "")) return r;
      const { moveToFolderId: _gone, ...action } = r.action;
      return { ...r, action, enabled: r.enabled && doesMore(action) };
    });
    deps.db.run("UPDATE filing_rules SET rules = ?, updated_at = ? WHERE account_id = ?", JSON.stringify(left), iso(deps.clock.now()), id);
  }
}

// ---------------------------------------------------------------------------------------------
// Search (§8.8.4)
// ---------------------------------------------------------------------------------------------
export interface SearchInput {
  q: string;
  folderId?: string;
  types?: DocumentType[];
  filters?: FieldFilter[];
  semantic?: boolean;
  snippets?: boolean;
  limit?: number;
  cursor?: string;
  dateFrom?: string;
  dateTo?: string;
}

export function searchDocuments(deps: AppDeps, scope: Scope, input: SearchInput): { hits: SearchHit[]; nextCursor: string | null; total: number } {
  const parsed = deps.libs.core.parseSearchQuery(input.q.slice(0, 500), scope.account.locale as Locale);
  const folderIds = input.folderId ? folderSubtree(scope, requireFolder(scope, input.folderId).row.id) : [...scope.folders.keys()];
  const scored = runSearch(deps, {
    parsed,
    folders: folderIds.map((id) => ({ id, path: scope.folders.get(id)!.path })),
    ...(input.semantic ? { sentence: { today: dayFor(deps, scope.account.id) } } : {}),
    types: input.types,
    extraFilters: input.filters,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
  });
  const limit = Math.min(Math.max(input.limit ?? 20, 1), input.snippets === false ? LIMITS.documentsInList : LIMITS.hitsAtOnce);
  const offset = decodeCursor(input.cursor);
  const page = scored.slice(offset, offset + limit);
  const hits = page.map((s) => ({
    document: toSummary(s.row, scope.folders.get(s.row.folder_id)?.path ?? ""),
    snippets: input.snippets === false ? [] : snippetsFor(deps, s.row.id, s.needles),
    score: Math.round(s.score * 1000) / 1000,
  }));
  return { hits, nextCursor: offset + limit < scored.length ? encodeCursor(offset + limit) : null, total: scored.length };
}

// ---------------------------------------------------------------------------------------------
// Sync change feed (§8.9.3)
// ---------------------------------------------------------------------------------------------

/**
 * The folders a device keeps in step: those that can be written in. What can only be looked at is seen in the
 * browser; in a library that is synced both ways it would be a copy whose changes never arrive anywhere.
 */
const syncedFolders = (scope: Scope) => [...scope.folders.values()].filter((f) => canWrite(f.role));

/**
 * What others gave access to, as a short word; empty without any. When it is another one, documents that are older
 * than the device's last visit have appeared for it, or are not its business any more: the feed starts over.
 */
function givenTo(scope: Scope): string {
  const synced = syncedFolders(scope);
  const ids = new Set(synced.map((f) => f.row.id));
  const given = synced
    .filter((f) => f.row.library_id !== scope.personalLibraryId && (!f.row.parent_id || !ids.has(f.row.parent_id)))
    // New folders of the family's own library are nothing new.
    .map((f) => (f.row.library_id === scope.family?.libraryId ? f.row.library_id : f.row.id));
  return given.length ? sha256Hex([...new Set(given)].sort().join(" ")).slice(0, 12) : "";
}

export function syncChanges(deps: AppDeps, scope: Scope, cursor: string | undefined, limitIn?: number): { changes: SyncChange[]; cursor: string; hasMore: boolean; full?: boolean } {
  const given = givenTo(scope);
  const cursorAt = (seq: number) => Buffer.from(given ? `s:${seq}:${given}` : `s:${seq}`).toString("base64url");
  let after = 0;
  let full = false;
  if (cursor) {
    const m = /^s:(\d{1,15})(?::([0-9a-f]{12}))?$/.exec(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!m) throw fail.validation("Invalid cursor.");
    full = (m[2] ?? "") !== given;
    after = full ? 0 : Number(m[1]);
  }
  const limit = Math.min(Math.max(limitIn ?? 500, 1), 1000);
  const folderIds = syncedFolders(scope).map((f) => f.row.id);
  if (!folderIds.length) return { changes: [], cursor: cursorAt(after), hasMore: false, ...(full ? { full } : {}) };
  const marks = folderIds.map(() => "?").join(", ");
  const rows = deps.db.all<{
    seq: number;
    document_id: string;
    kind: SyncChange["kind"];
    version_number: number;
    folder_path: string;
    title: string;
    at: string;
    size_bytes: number | null;
    here: number;
  }>(
    // A document that went from one of these folders to one that is out of reach: for the device it is gone.
    `SELECT c.seq, c.document_id, c.kind, c.version_number, c.folder_path, c.title, c.at, v.size_bytes, c.folder_id IN (${marks}) AS here
     FROM sync_changes c LEFT JOIN document_versions v ON v.document_id = c.document_id AND v.number = c.version_number
     WHERE c.seq > ? AND (c.folder_id IN (${marks}) OR c.document_id IN (SELECT document_id FROM sync_changes WHERE folder_id IN (${marks})))
     ORDER BY c.seq LIMIT ?`,
    ...folderIds,
    after,
    ...folderIds,
    ...folderIds,
    limit + 1,
  );
  const page = rows.slice(0, limit);
  const last = page.length ? page[page.length - 1]!.seq : after;
  return {
    changes: page.map((r): SyncChange => {
      if (!r.here) return { documentId: r.document_id, kind: "trash", versionNumber: r.version_number, folderPath: "", title: "", at: r.at };
      const base = { documentId: r.document_id, kind: r.kind, versionNumber: r.version_number, folderPath: r.folder_path, title: r.title, at: r.at };
      // upserts (and restores, which bring the file back) carry the file name + size for download checks
      if (r.kind !== "upsert" && r.kind !== "restore") return base;
      return { ...base, fileName: deps.libs.sync.documentFileName(r.title), ...(r.size_bytes !== null ? { sizeBytes: Number(r.size_bytes) } : {}) };
    }),
    cursor: cursorAt(last),
    hasMore: rows.length > limit,
    ...(full ? { full } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Smart folders
// ---------------------------------------------------------------------------------------------
const toSmart = (r: { id: string; name: string; query: string; created_at: string }): SmartFolder => ({
  id: r.id,
  name: r.name,
  query: r.query,
  createdAt: r.created_at,
});

export function listSmartFolders(deps: AppDeps, accountId: string): SmartFolder[] {
  return deps.db.all<{ id: string; name: string; query: string; created_at: string }>("SELECT * FROM smart_folders WHERE account_id = ? ORDER BY name", accountId).map(toSmart);
}

export function createSmartFolder(deps: AppDeps, accountId: string, name: string, query: string): SmartFolder {
  const n = name.trim();
  if (!n || n.length > LIMITS.searchName) throw fail.validation(`Name must be 1–${LIMITS.searchName} characters.`);
  if (query.length > 500) throw fail.validation("The query is too long.");
  deps.libs.core.parseSearchQuery(query); // validates (throws → 400 via the error mapper)
  const count = deps.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM smart_folders WHERE account_id = ?", accountId)?.n ?? 0;
  if (count >= 200) throw fail.planLimit("You can have up to 200 smart folders.");
  const row = { id: newId(), name: n, query, created_at: iso(deps.clock.now()) };
  deps.db.run("INSERT INTO smart_folders (id, account_id, name, query, created_at) VALUES (?, ?, ?, ?, ?)", row.id, accountId, row.name, row.query, row.created_at);
  return toSmart(row);
}

export function deleteSmartFolder(deps: AppDeps, accountId: string, id: string): void {
  const r = deps.db.run("DELETE FROM smart_folders WHERE id = ? AND account_id = ?", id, accountId);
  if (!r.changes) throw fail.notFound("Smart folder");
}

// ---------------------------------------------------------------------------------------------
// Filing rules (§8.8.5)
// ---------------------------------------------------------------------------------------------
export function getRules(deps: AppDeps, accountId: string): FilingRule[] {
  const raw = parseJson<unknown[]>(deps.db.get<{ rules: string }>("SELECT rules FROM filing_rules WHERE account_id = ?", accountId)?.rules, []);
  const r = z.array(FilingRule).safeParse(raw);
  return r.success ? r.data.sort((a, b) => a.order - b.order) : [];
}

function assertRuleTargets(scope: Scope, rules: FilingRule[], kept: FilingRule[]): void {
  const before = new Map(kept.map((r) => [r.id, r.action.moveToFolderId]));
  for (const rule of rules) {
    const to = rule.action.moveToFolderId;
    // What was there and is as it was is let be: somebody who left a family could change none of their rules otherwise.
    if (!to || before.get(rule.id) === to) continue;
    const f = scope.folders.get(to);
    if (!f || !canWrite(f.role)) throw fail.validation(`Rule "${rule.name}" moves documents to a folder you can't write to.`);
  }
}

export function putRules(deps: AppDeps, scope: Scope, rules: FilingRule[]): FilingRule[] {
  if (rules.length > 200) throw fail.validation("You can have up to 200 rules.");
  if (new Set(rules.map((r) => r.id)).size !== rules.length) throw fail.validation("Rule ids must be unique.");
  assertRuleTargets(scope, rules, getRules(deps, scope.account.id));
  const now = iso(deps.clock.now());
  deps.db.run(
    "INSERT INTO filing_rules (account_id, rules, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET rules = excluded.rules, updated_at = excluded.updated_at",
    scope.account.id,
    JSON.stringify(rules),
    now,
  );
  return getRules(deps, scope.account.id);
}

/** Longest that work on many documents may keep the server from answering others. */
const TURN_MS = 12;

/**
 * The documents that each of these rules fits, the newest first, switched on or not and whatever the others say. One look
 * at a document is enough for all of them: with ten rules and thousands of documents that is most of the work.
 */
export async function matchRules(deps: AppDeps, scope: Scope, rules: FilingRule[]): Promise<string[][]> {
  const found = rules.map((): string[] => []);
  const folders = [...scope.folders.keys()];
  if (!rules.length || !folders.length) return found;
  const docs = deps.db.all<{ id: string; folder_id: string; current_version: number }>(
    `SELECT id, folder_id, current_version FROM documents WHERE trashed_at IS NULL AND folder_id IN (${folders.map(() => "?").join(", ")}) ORDER BY captured_at DESC, id DESC`,
    ...folders,
  );
  let since = performance.now();
  for (const d of docs) {
    const v = getVersion(deps, d.id, d.current_version);
    if (!v) continue; // deleted for good since the list was made
    const { type, title, fields, tags } = JSON.parse(v.meta) as DocumentMeta;
    const paper = {
      type,
      title,
      folderId: d.folder_id,
      fields,
      tags,
      // Most rules see from the kind of paper that it is none of theirs: what stands on it is only read when one asks.
      get text() {
        return documentText(deps, d.id).map((p) => p.text).join("\n").slice(0, 100_000);
      },
    };
    for (const [i, rule] of rules.entries()) if (deps.libs.core.ruleMatches(paper, rule)) found[i]!.push(d.id);
    if (performance.now() - since > TURN_MS) {
      await othersFirst();
      since = performance.now();
    }
  }
  return found;
}

/** Which existing documents a rule would match (nothing is changed). */
export async function dryRunRule(deps: AppDeps, scope: Scope, rule: FilingRule): Promise<DocumentSummary[]> {
  const [ids] = await matchRules(deps, scope, [rule]);
  return ids!.flatMap((id) => {
    const d = deps.db.get<DocumentRow>("SELECT * FROM documents WHERE id = ?", id);
    const folder = d && scope.folders.get(d.folder_id);
    return folder ? [toSummary(d, folder.path)] : [];
  });
}

// ---------------------------------------------------------------------------------------------
// Batch actions
// ---------------------------------------------------------------------------------------------
export async function batchDocuments(
  deps: AppDeps,
  scope: Scope,
  body: { ids: string[]; action: "move" | "tag" | "delete" | "restore" | "purge" | "reprocess"; folderId?: string; addTags?: string[]; removeTags?: string[] },
  author: VersionAuthor,
): Promise<{ ok: number; failed: string[] }> {
  if (body.action === "move") {
    if (!body.folderId) throw fail.validation("folderId is required to move documents.");
    requireFolder(scope, body.folderId, "write");
  }
  if (body.action === "tag" && !body.addTags?.length && !body.removeTags?.length) throw fail.validation("addTags or removeTags is required.");
  const locale = scope.account.locale as Locale;
  let ok = 0;
  const failed: string[] = [];
  let since = performance.now();
  for (const id of [...new Set(body.ids)]) {
    if (performance.now() - since > TURN_MS) {
      await othersFirst();
      since = performance.now();
    }
    try {
      if (body.action === "move") await patchDocument(deps, scope, id, { folderId: body.folderId, reason: t(locale, "version.moved") }, author);
      else if (body.action === "delete") trashDocument(deps, scope, id);
      else if (body.action === "restore") restoreDocument(deps, scope, id);
      else if (body.action === "purge") await deleteFromTrash(deps, scope, id);
      else if (body.action === "reprocess") await reprocessDocument(deps, scope, id);
      else {
        const row = deps.db.get<DocumentRow>("SELECT * FROM documents WHERE id = ?", id);
        const tags = new Set(parseJson<string[]>(row?.tags, []));
        for (const tag of body.addTags ?? []) tags.add(tag.trim());
        for (const tag of body.removeTags ?? []) tags.delete(tag.trim());
        tags.delete("");
        await patchDocument(deps, scope, id, { tags: [...tags], reason: t(locale, "version.tags") }, author);
      }
      ok++;
    } catch (err) {
      if (!(err instanceof ApiFail)) deps.log.error("batch action failed", { action: body.action });
      failed.push(id);
    }
  }
  return { ok, failed };
}

// ---------------------------------------------------------------------------------------------
// Import from other apps (§8.21)
// ---------------------------------------------------------------------------------------------
const isZip = (b: Uint8Array) => b.byteLength > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const MAX_IMPORT_FILES = 2000;

/** The folders that each of these files lies in. One around all of them is what the archive was made from: it says nothing about any of them. */
function foldersIn(paths: string[]): string[] {
  const at = paths.map((p) => p.split("/").slice(0, -1));
  const around = at.every((names) => names.length && names[0] === at[0]![0]);
  return at.map((names) => names.slice(around ? 1 : 0).join("/"));
}

export async function importFiles(
  deps: AppDeps,
  scope: Scope,
  files: { name: string; bytes: Uint8Array }[],
  opts: { source?: string; keepOriginalNames: boolean; author: VersionAuthor },
): Promise<ImportReport> {
  const report: ImportReport = { imported: 0, duplicates: 0, failed: [] };
  const queue: { name: string; bytes: Uint8Array; folder?: string }[] = [];
  for (const f of files) {
    if (isZip(f.bytes)) {
      try {
        // PDFs hardly shrink: what unpacks to much more than was sent is no archive of documents.
        const entries = await deps.libs.sync.readZip(f.bytes, { maxTotalBytes: deps.config.maxUploadBytes * 8, maxFiles: 5 * MAX_IMPORT_FILES });
        const pdfs = entries.filter((e) => /\.pdf$/i.test(e.path));
        const folders = foldersIn(pdfs.map((e) => e.path));
        for (const [i, e] of pdfs.entries()) queue.push({ name: e.path.split("/").pop() ?? e.path, bytes: e.bytes, folder: folders[i]! });
      } catch {
        report.failed.push({ fileName: f.name, reason: "The ZIP file could not be read, or it holds more than can be imported at once." });
      }
    } else queue.push(f);
  }
  if (queue.length > MAX_IMPORT_FILES) throw fail.validation(`Import up to ${MAX_IMPORT_FILES} files at a time.`);
  const source = opts.source?.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40) || undefined;
  for (const f of queue) {
    if (!looksLikePdf(f.bytes)) {
      report.failed.push({ fileName: f.name, reason: "Not a PDF file." });
      continue;
    }
    const sha = sha256Hex(f.bytes);
    // As it arrived, or as any version of it is stored: somebody may bring back what they exported some time ago.
    const dup =
      deps.db.get("SELECT 1 AS x FROM documents WHERE owner_account_id = ? AND trashed_at IS NULL AND source_sha256 = ? LIMIT 1", scope.account.id, sha) ??
      deps.db.get("SELECT 1 AS x FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE v.blob_key = ? AND d.trashed_at IS NULL LIMIT 1", documentBlobKey(scope.account.id, sha));
    if (dup) {
      report.duplicates++;
      continue;
    }
    try {
      await createDocumentFromPdf(deps, scope, {
        bytes: f.bytes,
        fileName: f.name,
        import: true,
        ...(f.folder ? { folderPath: f.folder } : {}),
        author: opts.author,
        source: { kind: "import", ...(source ? { importedFrom: source } : {}), originalFileName: f.name.slice(0, 200) },
        ...(opts.keepOriginalNames ? { draft: { title: f.name.replace(/\.pdf$/i, "") } } : {}),
      });
      report.imported++;
    } catch (err) {
      if (err instanceof ApiFail && err.status === 507) throw err; // storage full → stop, nothing more fits
      report.failed.push({ fileName: f.name, reason: err instanceof ApiFail ? err.message : "Import failed." });
      if (!(err instanceof ApiFail)) deps.log.error("import failed", { reason: "unexpected" });
    }
  }
  return report;
}
