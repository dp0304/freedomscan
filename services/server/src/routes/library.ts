import type { Hono } from "hono";
import { z } from "zod";
import { DocumentType, Field, FieldFilter, FilingRule, IsoDate, Locale, Sensitivity, UseCase, type VersionAuthor } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { fail } from "../http/errors.ts";
import { fileBytes, formFile, formFiles, formText, parseJsonPart, parseTextPart, readForm, uploadLimit } from "../http/multipart.ts";
import { Id, idParam, jsonBody, parseOrFail, qBool, qInt, query, requireAuth, type AppEnv, type Ctx } from "../http/util.ts";
import { addVersion, currentMeta, deleteFromTrash, documentDetail, documentText, listDocuments, listTags, listTrash, patchDocument, requireDocument, restoreDocument, restoreVersion, signedDocumentUrl, trashDocument, uploadDocument } from "../services/documents.ts";
import { createDefaultFolders, createFolder, listFolders, loadScope, updateFolder, type Scope } from "../services/folders.ts";
import {
  batchDocuments,
  createSmartFolder,
  deleteSmartFolder,
  dryRunRule,
  getRules,
  importFiles,
  listSmartFolders,
  putRules,
  refreshFolderSubtree,
  searchDocuments,
  syncChanges,
} from "../services/library.ts";

/**
 * The `meta` part is either a full document.json (has `schema`) or upload hints from sync clients:
 * `{ title?, folderId?, type? }`.
 */
const UploadHints = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  folderId: Id.optional(),
  type: DocumentType.optional(),
});

function splitMetaPart(raw: unknown): { metaOverride?: unknown; hints?: z.infer<typeof UploadHints> } {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === "object" && !Array.isArray(raw) && "schema" in raw) return { metaOverride: raw };
  return { hints: parseOrFail(UploadHints, raw, "meta") };
}

/** `If-Match: "12"` / `W/"12"` / `12` → 12; `*` or absent → undefined (any version). */
function parseIfMatch(header: string | undefined): number | undefined {
  const v = header?.trim();
  if (!v || v === "*") return undefined;
  const first = v.split(",")[0]!.trim().replace(/^W\//, "");
  const m = /^"?(\d{1,9})"?$/.exec(first);
  if (!m) throw fail.validation('If-Match must be the version number in quotes, e.g. "3".');
  return Number(m[1]);
}

export function scopeOf(deps: AppDeps, c: Ctx): Scope {
  return loadScope(deps, c.var.auth.account);
}

export function userAuthor(c: Ctx): VersionAuthor {
  const a = c.var.auth.account;
  return { kind: "user", accountId: a.id, name: a.display_name, device: c.var.auth.deviceId };
}

const Tag = z.string().trim().min(1).max(64);
const commaList = (s: string | string[] | undefined) =>
  (Array.isArray(s) ? s : s ? [s] : []).flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);

export function libraryRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const auth = requireAuth(deps);
  const upload = uploadLimit(deps.config.maxUploadBytes);

  // --- Folders ------------------------------------------------------------------------------
  app.get("/v1/folders", auth, (c) => c.json(listFolders(scopeOf(deps, c))));
  app.post("/v1/folders", auth, async (c) => {
    const body = await jsonBody(c, z.object({ name: z.string().max(200), parentId: Id.nullable(), sensitive: z.boolean().optional() }));
    return c.json(createFolder(deps, scopeOf(deps, c), body));
  });
  app.patch("/v1/folders/:id", auth, async (c) => {
    const body = await jsonBody(c, z.object({ name: z.string().max(200).optional(), parentId: Id.nullable().optional(), sensitive: z.boolean().optional() }));
    const scope = scopeOf(deps, c);
    const r = updateFolder(deps, scope, idParam(c), body);
    if (r.movedOrRenamed) refreshFolderSubtree(deps, loadScope(deps, scope.account), r.folder.id);
    return c.json(r.folder);
  });
  app.post("/v1/folders/defaults", auth, async (c) => {
    const body = await jsonBody(c, z.object({ uses: z.array(UseCase).max(32), locale: Locale, year: z.int().min(1900).max(2200) }));
    return c.json(createDefaultFolders(deps, scopeOf(deps, c), body.uses, body.locale, body.year));
  });

  // --- Documents -----------------------------------------------------------------------------
  app.get("/v1/documents", auth, (c) => {
    const q = query(
      c,
      z.object({
        folderId: Id.optional(),
        tag: Tag.optional(),
        type: DocumentType.optional(),
        needsReview: qBool,
        sort: z.enum(["document_date", "captured_at", "title"]).optional(),
        cursor: z.string().max(200).optional(),
        limit: qInt(1, 200),
      }),
    );
    return c.json(listDocuments(deps, scopeOf(deps, c), q));
  });

  /** (multipart) `file` (PDF, embedded document.json) + optional `meta`, `text`, `folderId`, `applyRules`. */
  app.post("/v1/documents", auth, upload, async (c) => {
    const form = await readForm(c);
    const file = formFile(form, "file");
    if (!file) throw fail.validation('The "file" part is required.');
    const bytes = await fileBytes(file, deps.config.maxUploadBytes);
    const { metaOverride, hints } = splitMetaPart(parseJsonPart(await formText(form, "meta", 1024 * 1024), "meta"));
    const text = parseTextPart(await formText(form, "text", 20 * 1024 * 1024));
    const folderId = (await formText(form, "folderId", 100))?.trim() || undefined;
    const applyRules = (await formText(form, "applyRules", 10))?.trim() !== "false";
    const detail = await uploadDocument(deps, scopeOf(deps, c), {
      bytes,
      fileName: file.name,
      metaOverride,
      text,
      folderId: hints?.folderId ?? (folderId ? parseOrFail(Id, folderId, "folderId") : undefined),
      title: hints?.title,
      type: hints?.type,
      applyRules,
      author: userAuthor(c),
    });
    c.header("ETag", `"${detail.versionNumber}"`);
    return c.json(detail);
  });

  app.post("/v1/documents/batch", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        ids: z.array(Id).min(1).max(500),
        action: z.enum(["move", "tag", "delete", "reprocess"]),
        folderId: Id.optional(),
        addTags: z.array(Tag).max(50).optional(),
        removeTags: z.array(Tag).max(50).optional(),
      }),
    );
    return c.json(await batchDocuments(deps, scopeOf(deps, c), body, userAuthor(c)));
  });

  app.get("/v1/documents/:id", auth, (c) => {
    const detail = documentDetail(deps, scopeOf(deps, c), idParam(c));
    c.header("ETag", `"${detail.versionNumber}"`);
    return c.json(detail);
  });
  app.get("/v1/documents/:id/meta", auth, (c) => {
    const { row, folder } = requireDocument(deps, scopeOf(deps, c), idParam(c));
    return c.json(currentMeta(deps, row, folder.path));
  });
  app.patch("/v1/documents/:id", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        title: z.string().max(300).optional(),
        folderId: Id.optional(),
        tags: z.array(Tag).max(100).optional(),
        fields: z.array(Field).max(500).optional(),
        type: DocumentType.optional(),
        reason: z.string().max(500).optional(),
        sensitivity: Sensitivity.optional(),
      }),
    );
    const scope = scopeOf(deps, c);
    const row = await patchDocument(deps, scope, idParam(c), body, userAuthor(c));
    return c.json(documentDetail(deps, loadScope(deps, scope.account), row.id));
  });

  /** (multipart) `file` + optional `reason`, `label`, `meta`, `text`. `If-Match: "<versionNumber>"` → 409 when stale. */
  app.post("/v1/documents/:id/versions", auth, upload, async (c) => {
    const ifMatch = parseIfMatch(c.req.header("if-match"));
    const form = await readForm(c);
    const file = formFile(form, "file");
    if (!file) throw fail.validation('The "file" part is required.');
    const scope = scopeOf(deps, c);
    const row = await addVersion(
      deps,
      scope,
      idParam(c),
      {
        bytes: await fileBytes(file, deps.config.maxUploadBytes),
        reason: (await formText(form, "reason", 2000))?.trim().slice(0, 500) || undefined,
        label: (await formText(form, "label", 200))?.trim().slice(0, 80) || undefined,
        metaOverride: parseJsonPart(await formText(form, "meta", 1024 * 1024), "meta"),
        text: parseTextPart(await formText(form, "text", 20 * 1024 * 1024)),
        ifMatch,
      },
      userAuthor(c),
    );
    c.header("ETag", `"${row.current_version}"`);
    return c.json(documentDetail(deps, scope, row.id));
  });

  app.post("/v1/documents/:id/versions/:number/restore", auth, async (c) => {
    const n = parseOrFail(z.coerce.number().pipe(z.int().min(1).max(1_000_000)), c.req.param("number"), "path");
    const scope = scopeOf(deps, c);
    const row = await restoreVersion(deps, scope, idParam(c), n, userAuthor(c));
    return c.json(documentDetail(deps, scope, row.id));
  });

  app.get("/v1/documents/:id/file", auth, (c) => {
    const q = query(c, z.object({ version: qInt(1, 1_000_000) }));
    return c.json(signedDocumentUrl(deps, scopeOf(deps, c), idParam(c), q.version));
  });
  app.get("/v1/documents/:id/text", auth, (c) => {
    const { row } = requireDocument(deps, scopeOf(deps, c), idParam(c));
    return c.json({ pages: documentText(deps, row.id) });
  });
  app.delete("/v1/documents/:id", auth, (c) => c.json({ trashedAt: trashDocument(deps, scopeOf(deps, c), idParam(c)) }));
  app.post("/v1/documents/:id/restore", auth, (c) => c.json(restoreDocument(deps, scopeOf(deps, c), idParam(c))));

  app.get("/v1/trash", auth, (c) => c.json(listTrash(deps, scopeOf(deps, c))));
  /** Delete forever, now (otherwise the trash empties itself after 30 days). */
  app.delete("/v1/trash/:id", auth, async (c) => {
    await deleteFromTrash(deps, scopeOf(deps, c), idParam(c));
    return c.json({ ok: true as const });
  });
  app.get("/v1/tags", auth, (c) => c.json(listTags(deps, scopeOf(deps, c))));

  app.get("/v1/sync/changes", auth, (c) => {
    const q = query(c, z.object({ cursor: z.string().max(100).optional(), limit: qInt(1, 1000) }));
    return c.json(syncChanges(deps, scopeOf(deps, c), q.cursor, q.limit));
  });

  // --- Search ----------------------------------------------------------------------------------
  /** `types` = comma list or repeated; `filters` = JSON array of FieldFilter; `semantic` falls back to keyword search. */
  app.get("/v1/search", auth, (c) => {
    const raw = c.req.queries();
    const q = query(
      c,
      z.object({
        q: z.string().max(500).default(""),
        folderId: Id.optional(),
        semantic: qBool,
        limit: qInt(1, 100),
        cursor: z.string().max(200).optional(),
        dateFrom: IsoDate.optional(),
        dateTo: IsoDate.optional(),
      }).loose(),
    );
    const types = parseOrFail(z.array(DocumentType).max(20), commaList(raw.types ?? raw["types[]"]), "types");
    const filtersRaw = c.req.query("filters");
    const filters = filtersRaw ? parseOrFail(z.array(FieldFilter).max(20), parseJsonPart(filtersRaw, "filters"), "filters") : undefined;
    return c.json(searchDocuments(deps, scopeOf(deps, c), { ...q, types, filters }));
  });

  app.get("/v1/smart-folders", auth, (c) => c.json(listSmartFolders(deps, c.var.auth.account.id)));
  app.post("/v1/smart-folders", auth, async (c) => {
    const body = await jsonBody(c, z.object({ name: z.string().max(200), query: z.string().max(500) }));
    return c.json(createSmartFolder(deps, c.var.auth.account.id, body.name, body.query));
  });
  app.delete("/v1/smart-folders/:id", auth, (c) => {
    deleteSmartFolder(deps, c.var.auth.account.id, idParam(c));
    return c.json({ ok: true as const });
  });

  // --- Rules -------------------------------------------------------------------------------------
  app.get("/v1/rules", auth, (c) => c.json(getRules(deps, c.var.auth.account.id)));
  app.put("/v1/rules", auth, async (c) => {
    const body = await jsonBody(c, z.array(FilingRule).max(200));
    return c.json(putRules(deps, scopeOf(deps, c), body));
  });
  app.post("/v1/rules/dry-run", auth, async (c) => {
    const body = await jsonBody(c, z.object({ rule: FilingRule }));
    return c.json({ matches: dryRunRule(deps, scopeOf(deps, c), body.rule) });
  });

  // --- Import (§8.21) ------------------------------------------------------------------------------
  /** (multipart) `files[]` (or `files` / `file`), `source`, `keepOriginalNames`. */
  app.post("/v1/import", auth, uploadLimit(deps.config.maxUploadBytes * 4), async (c) => {
    const form = await readForm(c);
    const files = formFiles(form, "files[]", "files", "file");
    if (!files.length) throw fail.validation("Add at least one file.");
    const loaded: { name: string; bytes: Uint8Array }[] = [];
    for (const f of files) loaded.push({ name: (f.name || "document.pdf").slice(0, 200), bytes: await fileBytes(f, deps.config.maxUploadBytes * 4) });
    const keep = (await formText(form, "keepOriginalNames", 10))?.trim();
    return c.json(
      await importFiles(deps, scopeOf(deps, c), loaded, {
        source: await formText(form, "source", 100),
        keepOriginalNames: keep !== "false",
        author: userAuthor(c),
      }),
    );
  });
}
