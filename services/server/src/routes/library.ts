import type { Hono } from "hono";
import { compress } from "hono/compress";
import { z } from "zod";
import { DefaultFolderKey, DocumentType, Field, FieldFilter, FilingRule, IsoDate, IsoDateTime, LIMITS, Locale, ReminderSpec, Sensitivity, UploadDraft, UseCase, withoutNewer, type VersionAuthor } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { fail } from "../http/errors.ts";
import { formFile, formFiles, formText, parseJsonPart, parseTextPart, readForm } from "../http/multipart.ts";
import { Id, idParam, jsonBody, parseOrFail, qBool, qInt, query, requireAuth, type AppEnv, type Ctx } from "../http/util.ts";
import { addVersion, currentMeta, deleteFromTrash, documentDetail, documentText, listChanges, listDocuments, listTags, listTrash, patchDocument, requireDocument, restoreDocument, restoreVersion, signedDocumentUrl, trashDocument, uploadDocument } from "../services/documents.ts";
import { createDefaultFolders, createFolder, defaultFolder, listFolders, loadScope, updateFolder, type Scope } from "../services/folders.ts";
import { pictureOf } from "../services/pictures.ts";
import {
  batchDocuments,
  createSmartFolder,
  deleteFolder,
  deleteSmartFolder,
  dryRunRule,
  getRules,
  importFiles,
  listSmartFolders,
  matchRules,
  putRules,
  refreshFolderSubtree,
  searchDocuments,
  syncChanges,
} from "../services/library.ts";

const Year = z.int().min(1900).max(2200);
const Tag = z.string().trim().min(1).max(LIMITS.tag);
const Draft = UploadDraft.extend({ folderId: Id.optional() });

/** The `meta` part is a complete document.json (with its `id`), or what the sender knows about the file. */
function splitMetaPart(raw: unknown): { metaOverride?: unknown; draft?: UploadDraft } {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === "object" && !Array.isArray(raw) && "schema" in raw && "id" in raw) return { metaOverride: raw };
  return { draft: parseOrFail(Draft, withoutNewer(raw), "meta") };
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
  const { account, deviceName } = c.var.auth;
  return { kind: "user", accountId: account.id, name: account.display_name, ...(deviceName ? { device: deviceName } : {}) };
}

const commaList = (s: string | string[] | undefined) =>
  (Array.isArray(s) ? s : s ? [s] : []).flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);

export function libraryRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const auth = requireAuth(deps);
  const most = deps.config.maxUploadBytes;
  // A thousand documents are half a megabyte of JSON, most of it the same words again and again.
  for (const list of ["/v1/documents", "/v1/documents/changes", "/v1/trash", "/v1/search"]) app.get(list, compress());
  for (const list of ["/v1/rules/matches", "/v1/rules/dry-run"]) app.post(list, compress());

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
    if (r.documentsToo) refreshFolderSubtree(deps, loadScope(deps, scope.account), r.folder.id);
    return c.json(r.folder);
  });
  app.delete("/v1/folders/:id", auth, (c) => c.json(deleteFolder(deps, scopeOf(deps, c), idParam(c))));
  app.post("/v1/folders/defaults", auth, async (c) => {
    const body = await jsonBody(c, z.object({ uses: z.array(UseCase).max(32), locale: Locale, year: Year }));
    return c.json(createDefaultFolders(deps, scopeOf(deps, c), body.uses, body.locale, body.year));
  });
  app.post("/v1/folders/defaults/:key", auth, async (c) => {
    const key = parseOrFail(DefaultFolderKey, c.req.param("key"), "path");
    const { locale, year } = await jsonBody(c, z.object({ locale: Locale, year: Year }));
    return c.json(defaultFolder(deps, scopeOf(deps, c), key, locale, year));
  });

  // --- Documents -----------------------------------------------------------------------------
  app.get("/v1/documents", auth, (c) => {
    const q = query(
      c,
      z.object({
        folderId: Id.optional(),
        includeSubfolders: qBool,
        tag: Tag.optional(),
        type: DocumentType.optional(),
        needsReview: qBool,
        sensitivity: Sensitivity.optional(),
        sort: z.enum(["document_date", "captured_at", "title"]).optional(),
        cursor: z.string().max(200).optional(),
        limit: qInt(1, LIMITS.documentsInList),
      }),
    );
    return c.json(listDocuments(deps, scopeOf(deps, c), q));
  });
  app.get("/v1/documents/changes", auth, (c) => c.json(listChanges(deps, scopeOf(deps, c), query(c, z.object({ cursor: z.string().max(100).optional() })).cursor)));

  /** (multipart) `file` + optional `meta`, `text`, `folderId`, `applyRules` (see `ApiRoutes`). */
  app.post("/v1/documents", auth, async (c) => {
    const form = await readForm(c, most, LIMITS.uploadText);
    const file = formFile(form, most, "file");
    if (!file) throw fail.validation('The "file" part is required.');
    const meta = splitMetaPart(parseJsonPart(formText(form, "meta", 1024 * 1024), "meta"));
    const text = parseTextPart(formText(form, "text", LIMITS.uploadText));
    const folderId = formText(form, "folderId", 100)?.trim() || undefined;
    const rules = formText(form, "applyRules", 10)?.trim();
    const detail = await uploadDocument(deps, scopeOf(deps, c), {
      bytes: file.bytes,
      fileName: file.name,
      ...meta,
      text,
      ...(folderId ? { folderId: parseOrFail(Id, folderId, "folderId") } : {}),
      ...(rules ? { applyRules: rules !== "false" } : {}),
      author: userAuthor(c),
    });
    c.header("ETag", `"${detail.versionNumber}"`);
    return c.json(detail);
  });

  app.post("/v1/documents/batch", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        ids: z.array(Id).min(1).max(LIMITS.batch),
        action: z.enum(["move", "tag", "delete", "restore", "purge", "reprocess"]),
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
        title: z.string().max(LIMITS.title).optional(),
        folderId: Id.optional(),
        tags: z.array(Tag).max(LIMITS.tags).optional(),
        fields: z.array(Field).max(500).optional(),
        type: DocumentType.optional(),
        documentDate: IsoDate.nullable().optional(),
        reminders: z.array(ReminderSpec).max(100).optional(),
        reason: z.string().max(500).optional(),
        sensitivity: Sensitivity.optional(),
        needsReview: z.boolean().optional(),
        needsReading: z.literal(false).optional(),
      }),
    );
    const scope = scopeOf(deps, c);
    const row = await patchDocument(deps, scope, idParam(c), body, userAuthor(c));
    return c.json(documentDetail(deps, loadScope(deps, scope.account), row.id));
  });

  /** (multipart) `file` + optional `reason`, `label`, `meta`, `text`, `createdAt`, `basedOn`. `If-Match: "<versionNumber>"` → 409 when stale. */
  app.post("/v1/documents/:id/versions", auth, async (c) => {
    const ifMatch = parseIfMatch(c.req.header("if-match"));
    const form = await readForm(c, most, LIMITS.uploadText);
    const file = formFile(form, most, "file");
    if (!file) throw fail.validation('The "file" part is required.');
    const basedOn = formText(form, "basedOn", 20)?.trim();
    const madeAt = formText(form, "createdAt", 40)?.trim();
    const scope = scopeOf(deps, c);
    const row = await addVersion(
      deps,
      scope,
      idParam(c),
      {
        bytes: file.bytes,
        reason: formText(form, "reason", 2000)?.trim().slice(0, 500) || undefined,
        label: formText(form, "label", 200)?.trim().slice(0, 80) || undefined,
        metaOverride: parseJsonPart(formText(form, "meta", 1024 * 1024), "meta"),
        text: parseTextPart(formText(form, "text", LIMITS.uploadText)),
        ifMatch,
        ...(basedOn ? { basedOn: parseOrFail(z.coerce.number().pipe(z.int().min(1)), basedOn, "basedOn") } : {}),
        ...(madeAt ? { madeAt: parseOrFail(IsoDateTime, madeAt, "createdAt") } : {}),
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
  app.get("/v1/documents/:id/picture", auth, async (c) => {
    const { row } = requireDocument(deps, scopeOf(deps, c), idParam(c), "read", { allowTrashed: true });
    const picture = await pictureOf(deps, row);
    if (!picture) throw fail.notFound("Picture");
    return c.body(picture as Uint8Array<ArrayBuffer>, 200, { "Content-Type": "image/webp" });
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
        snippets: qBool,
        limit: qInt(1, LIMITS.documentsInList),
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
  app.post("/v1/rules/matches", auth, async (c) => {
    const { rules } = await jsonBody(c, z.object({ rules: z.array(FilingRule).max(200) }));
    return c.json({ matches: await matchRules(deps, scopeOf(deps, c), rules) });
  });
  app.post("/v1/rules/dry-run", auth, async (c) => {
    const { rule } = await jsonBody(c, z.object({ rule: FilingRule }));
    return c.json({ matches: await dryRunRule(deps, scopeOf(deps, c), rule) });
  });

  // --- Import (§8.21) ------------------------------------------------------------------------------
  /** (multipart) `files[]` (or `files` / `file`), `source`, `keepOriginalNames`. */
  app.post("/v1/import", auth, async (c) => {
    const form = await readForm(c, most * 4);
    const files = formFiles(form, most * 4, "files[]", "files", "file").map((f) => ({ ...f, name: (f.name || "document.pdf").slice(0, 200) }));
    if (!files.length) throw fail.validation("Add at least one file.");
    const keep = formText(form, "keepOriginalNames", 10)?.trim();
    return c.json(
      await importFiles(deps, scopeOf(deps, c), files, {
        source: formText(form, "source", 100),
        keepOriginalNames: keep !== "false",
        author: userAuthor(c),
      }),
    );
  });
}
