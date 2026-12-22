import {
  FilingRule,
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
import { parseJson, type DocumentRow, type FolderRow } from "../db/rows.ts";
import { ApiFail, fail } from "../http/errors.ts";
import { LibraryUnavailable } from "../lib/adapt.ts";
import { sha256Hex } from "../util/crypto.ts";
import { newId } from "../util/ids.ts";
import { looksLikePdf } from "../util/pdf-builder.ts";
import { iso } from "../util/time.ts";
import {
  createDocumentFromPdf,
  currentMeta,
  decodeCursor,
  documentText,
  encodeCursor,
  patchDocument,
  recordChange,
  reprocessDocument,
  toSummary,
  trashDocument,
} from "./documents.ts";
import { canWrite, ensureSystemFolder, requireFolder, type Scope } from "./folders.ts";
import { indexDocument, needlesOf, runSearch, snippetsFor } from "./search.ts";

// ---------------------------------------------------------------------------------------------
// Folder helpers
// ---------------------------------------------------------------------------------------------

/** The folder and everything below it that the caller can see. */
export function folderSubtree(scope: Scope, rootId: string): string[] {
  const children = new Map<string, string[]>();
  for (const f of scope.folders.values()) {
    if (f.row.parent_id) children.set(f.row.parent_id, [...(children.get(f.row.parent_id) ?? []), f.row.id]);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id) || !scope.folders.has(id)) continue;
    seen.add(id);
    out.push(id);
    stack.push(...(children.get(id) ?? []));
  }
  return out;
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
    for (const d of docs) {
      const meta = currentMeta(deps, d);
      indexDocument(deps, d.id, { title: meta.title, type: meta.type, folderPath: meta.folder, tags: meta.tags, fields: meta.fields, pages: documentText(deps, d.id) });
      recordChange(deps, d, "upsert", d.current_version);
    }
  });
  return docs.length;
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
  limit?: number;
  cursor?: string;
  dateFrom?: string;
  dateTo?: string;
}

export function searchDocuments(deps: AppDeps, scope: Scope, input: SearchInput): { hits: SearchHit[]; nextCursor: string | null } {
  const parsed = deps.libs.core.parseSearchQuery(input.q.slice(0, 500));
  const folderIds = input.folderId ? folderSubtree(scope, requireFolder(scope, input.folderId).row.id) : [...scope.folders.keys()];
  const scored = runSearch(deps, {
    parsed,
    folderIds,
    types: input.types,
    extraFilters: input.filters,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
  });
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
  const offset = decodeCursor(input.cursor);
  const page = scored.slice(offset, offset + limit);
  const hits = page.map((s) => ({
    document: toSummary(s.row, scope.folders.get(s.row.folder_id)?.path ?? ""),
    snippets: snippetsFor(deps, s.row.id, s.needles.length ? s.needles : needlesOf(parsed)),
    score: Math.round(s.score * 1000) / 1000,
  }));
  return { hits, nextCursor: offset + limit < scored.length ? encodeCursor(offset + limit) : null };
}

// ---------------------------------------------------------------------------------------------
// Sync change feed (§8.9.3)
// ---------------------------------------------------------------------------------------------
export function syncChanges(deps: AppDeps, scope: Scope, cursor: string | undefined, limitIn?: number): { changes: SyncChange[]; cursor: string; hasMore: boolean } {
  let after = 0;
  if (cursor) {
    const s = Buffer.from(cursor, "base64url").toString("utf8");
    after = Number(s.startsWith("s:") ? s.slice(2) : NaN);
    if (!Number.isSafeInteger(after) || after < 0) throw fail.validation("Invalid cursor.");
  }
  const limit = Math.min(Math.max(limitIn ?? 500, 1), 1000);
  const folderIds = [...scope.folders.keys()];
  if (!folderIds.length) return { changes: [], cursor: Buffer.from(`s:${after}`).toString("base64url"), hasMore: false };
  const rows = deps.db.all<{
    seq: number;
    document_id: string;
    kind: SyncChange["kind"];
    version_number: number;
    folder_path: string;
    title: string;
    at: string;
    size_bytes: number | null;
  }>(
    `SELECT c.seq, c.document_id, c.kind, c.version_number, c.folder_path, c.title, c.at, v.size_bytes
     FROM sync_changes c LEFT JOIN document_versions v ON v.document_id = c.document_id AND v.number = c.version_number
     WHERE c.seq > ? AND c.folder_id IN (${folderIds.map(() => "?").join(", ")}) ORDER BY c.seq LIMIT ?`,
    after,
    ...folderIds,
    limit + 1,
  );
  const page = rows.slice(0, limit);
  const last = page.length ? page[page.length - 1]!.seq : after;
  return {
    changes: page.map((r): SyncChange => {
      const base = { documentId: r.document_id, kind: r.kind, versionNumber: r.version_number, folderPath: r.folder_path, title: r.title, at: r.at };
      // upserts (and restores, which bring the file back) carry the file name + size for download checks
      if (r.kind !== "upsert" && r.kind !== "restore") return base;
      return { ...base, fileName: deps.libs.sync.documentFileName(r.title), ...(r.size_bytes !== null ? { sizeBytes: Number(r.size_bytes) } : {}) };
    }),
    cursor: Buffer.from(`s:${last}`).toString("base64url"),
    hasMore: rows.length > limit,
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
  if (!n || n.length > 100) throw fail.validation("Name must be 1–100 characters.");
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

function assertRuleTargets(scope: Scope, rules: FilingRule[]): void {
  for (const rule of rules) {
    if (rule.action.moveToFolderId) {
      const f = scope.folders.get(rule.action.moveToFolderId);
      if (!f || !canWrite(f.role)) throw fail.validation(`Rule "${rule.name}" moves documents to a folder you can't write to.`);
    }
  }
}

export function putRules(deps: AppDeps, scope: Scope, rules: FilingRule[]): FilingRule[] {
  if (rules.length > 200) throw fail.validation("You can have up to 200 rules.");
  if (new Set(rules.map((r) => r.id)).size !== rules.length) throw fail.validation("Rule ids must be unique.");
  assertRuleTargets(scope, rules);
  const now = iso(deps.clock.now());
  deps.db.run(
    "INSERT INTO filing_rules (account_id, rules, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET rules = excluded.rules, updated_at = excluded.updated_at",
    scope.account.id,
    JSON.stringify(rules),
    now,
  );
  return getRules(deps, scope.account.id);
}

/** Which existing documents a rule would match (nothing is changed). */
export function dryRunRule(deps: AppDeps, scope: Scope, rule: FilingRule): DocumentSummary[] {
  const folderIds = [...scope.folders.keys()];
  if (!folderIds.length) return [];
  const needsText = rule.conditions.some((c) => c.field === "text");
  const docs = deps.db.all<DocumentRow>(
    `SELECT * FROM documents WHERE trashed_at IS NULL AND folder_id IN (${folderIds.map(() => "?").join(", ")}) ORDER BY captured_at DESC LIMIT 5000`,
    ...folderIds,
  );
  const out: DocumentSummary[] = [];
  const probe: FilingRule = { ...rule, enabled: true };
  for (const d of docs) {
    const meta = currentMeta(deps, d);
    const text = needsText ? documentText(deps, d.id).map((p) => p.text).join("\n").slice(0, 100_000) : "";
    const hit = deps.libs.core.evaluateRules({ type: meta.type, title: meta.title, folderId: d.folder_id, text, fields: meta.fields, tags: meta.tags }, [probe]);
    if (hit) out.push(toSummary(d, scope.folders.get(d.folder_id)!.path));
    if (out.length >= 200) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Batch actions
// ---------------------------------------------------------------------------------------------
export async function batchDocuments(
  deps: AppDeps,
  scope: Scope,
  body: { ids: string[]; action: "move" | "tag" | "delete" | "reprocess"; folderId?: string; addTags?: string[]; removeTags?: string[] },
  author: VersionAuthor,
): Promise<{ ok: number; failed: string[] }> {
  if (body.action === "move") {
    if (!body.folderId) throw fail.validation("folderId is required to move documents.");
    requireFolder(scope, body.folderId, "write");
  }
  if (body.action === "tag" && !body.addTags?.length && !body.removeTags?.length) throw fail.validation("addTags or removeTags is required.");
  let ok = 0;
  const failed: string[] = [];
  for (const id of [...new Set(body.ids)]) {
    try {
      if (body.action === "move") await patchDocument(deps, scope, id, { folderId: body.folderId, reason: "Moved" }, author);
      else if (body.action === "delete") trashDocument(deps, scope, id);
      else if (body.action === "reprocess") await reprocessDocument(deps, scope, id);
      else {
        const row = deps.db.get<DocumentRow>("SELECT * FROM documents WHERE id = ?", id);
        const tags = new Set(parseJson<string[]>(row?.tags, []));
        for (const t of body.addTags ?? []) tags.add(t.trim());
        for (const t of body.removeTags ?? []) tags.delete(t.trim());
        tags.delete("");
        await patchDocument(deps, scope, id, { tags: [...tags], reason: "Tags changed" }, author);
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

export async function importFiles(
  deps: AppDeps,
  scope: Scope,
  files: { name: string; bytes: Uint8Array }[],
  opts: { source?: string; keepOriginalNames: boolean; author: VersionAuthor },
): Promise<ImportReport> {
  const report: ImportReport = { imported: 0, duplicates: 0, failed: [] };
  const queue: { name: string; bytes: Uint8Array }[] = [];
  for (const f of files) {
    if (isZip(f.bytes)) {
      try {
        const entries = await deps.libs.sync.readZip(f.bytes);
        for (const e of entries) if (/\.pdf$/i.test(e.path)) queue.push({ name: e.path.split("/").pop() ?? e.path, bytes: e.bytes });
      } catch (err) {
        report.failed.push({ fileName: f.name, reason: err instanceof LibraryUnavailable ? "ZIP import is not available on this server yet." : "The ZIP file could not be read." });
      }
    } else queue.push(f);
  }
  if (queue.length > MAX_IMPORT_FILES) throw fail.validation(`Import up to ${MAX_IMPORT_FILES} files at a time.`);
  const inbox: FolderRow = ensureSystemFolder(deps, scope.personalLibraryId, "inbox", scope.account.locale as Locale);
  const source = opts.source?.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40) || undefined;
  for (const f of queue) {
    if (!looksLikePdf(f.bytes)) {
      report.failed.push({ fileName: f.name, reason: "Not a PDF file." });
      continue;
    }
    const sha = sha256Hex(f.bytes);
    const dup = deps.db.get("SELECT 1 AS x FROM documents WHERE owner_account_id = ? AND content_sha256 = ? LIMIT 1", scope.account.id, sha);
    if (dup) {
      report.duplicates++;
      continue;
    }
    try {
      await createDocumentFromPdf(deps, scope, {
        bytes: f.bytes,
        fileName: f.name,
        folderRow: undefined,
        applyRules: true,
        author: opts.author,
        source: { kind: "import", ...(source ? { importedFrom: source } : {}), originalFileName: f.name.slice(0, 200) },
        ...(opts.keepOriginalNames ? { title: f.name.replace(/\.pdf$/i, "").slice(0, 300) || undefined } : {}),
        ...(scope.folders.has(inbox.id) ? { folderId: inbox.id } : {}),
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
