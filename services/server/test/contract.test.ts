import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { makeEnv, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());

describe("contract coverage", () => {
  it("registers every route of ApiRoutes (@freedomscan/schema) with its exact method and path", () => {
    env = makeEnv();
    const src = readFileSync(new URL("../../../packages/schema/src/api.ts", import.meta.url), "utf8");
    const contract = [...src.matchAll(/^\s+"(GET|POST|PUT|PATCH|DELETE) (\/[^"]*)":/gm)].map((m) => `${m[1]} ${m[2]}`);
    expect(contract.length).toBeGreaterThan(100);
    const registered = new Set(env.app.routes.map((r) => `${r.method} ${r.path}`));
    expect(contract.filter((r) => !registered.has(r))).toEqual([]);
  });
});

describe("DELETE /v1/trash/:id", () => {
  it("deletes one trashed document for good: PDF, versions, text + search rows; emits purge; 404 otherwise", async () => {
    env = makeEnv();
    const { token } = await env.login("trash@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Zanzibar invoice"]), undefined, {}, "Invoice.pdf") });
    const keep = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Other paper"]), undefined, {}, "Other.pdf") });
    await env.ok("PATCH", `/v1/documents/${doc.id}`, { token, json: { title: "Zanzibar invoice v2" } }); // 2 versions
    const blobKeys = env.deps.db.all<{ blob_key: string }>("SELECT DISTINCT blob_key FROM document_versions WHERE document_id = ?", doc.id).map((r) => r.blob_key);
    expect(blobKeys.length).toBeGreaterThan(0);

    expect((await env.call("DELETE", `/v1/trash/${doc.id}`, { token })).status).toBe(404); // not in the trash yet
    await env.ok("DELETE", `/v1/documents/${doc.id}`, { token });
    const before = await env.ok("GET", "/v1/sync/changes", { token });
    const other = await env.login("intruder@example.com");
    expect((await env.call("DELETE", `/v1/trash/${doc.id}`, { token: other.token })).status).toBe(404);

    expect(await env.ok("DELETE", `/v1/trash/${doc.id}`, { token })).toEqual({ ok: true });
    expect((await env.ok("GET", "/v1/trash", { token })).map((d: { id: string }) => d.id)).not.toContain(doc.id);
    expect((await env.call("GET", `/v1/documents/${doc.id}`, { token })).status).toBe(404);
    expect((await env.call("DELETE", `/v1/trash/${doc.id}`, { token })).status).toBe(404);
    for (const k of blobKeys) expect(await env.blobs.exists(k)).toBe(false);
    for (const table of ["document_versions", "document_pages", "document_tags", "document_fields"]) {
      expect(env.deps.db.get(`SELECT 1 AS x FROM ${table} WHERE document_id = ?`, doc.id)).toBeUndefined();
    }
    if (env.deps.db.fts) expect(env.deps.db.get("SELECT COUNT(*) AS n FROM search_fts WHERE search_fts MATCH ?", '"zanzibar"')).toEqual({ n: 0 });
    // the other document is untouched and still searchable
    expect((await env.ok("GET", `/v1/documents/${keep.id}`, { token })).id).toBe(keep.id);
    expect((await env.ok("GET", "/v1/search?q=other", { token })).hits.map((h: { document: { id: string } }) => h.document.id)).toEqual([keep.id]);

    const feed = await env.ok("GET", `/v1/sync/changes?cursor=${before.cursor}`, { token });
    expect(feed.changes).toEqual([expect.objectContaining({ kind: "purge", documentId: doc.id, versionNumber: 2 })]);
    expect(feed.changes[0].fileName).toBeUndefined();
  });
});

describe("DELETE /v1/packets/:id", () => {
  it("removes the packet and its export files, keeps the documents; 404 for unknown or foreign packets", async () => {
    env = makeEnv();
    const { token } = await env.login("packets@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Passport"]), { title: "Passport", type: "passport" }, {}, "Passport.pdf") });
    const packet = await env.ok("POST", "/v1/packets", { token, json: { templateId: "us-rental-application" } });
    const exported = await env.ok("POST", `/v1/packets/${packet.id}/export`, { token, json: { method: "folder" } });
    expect(exported.downloadUrl).toBeTruthy();
    const exportKeys = env.deps.db.all<{ key: string }>("SELECT key FROM temp_blobs WHERE key LIKE ?", `tmp/packet/${packet.id}/%`).map((r) => r.key);
    expect(exportKeys).toHaveLength(1);

    const other = await env.login("someone@example.com");
    expect((await env.call("DELETE", `/v1/packets/${packet.id}`, { token: other.token })).status).toBe(404);
    expect(await env.ok("DELETE", `/v1/packets/${packet.id}`, { token })).toEqual({ ok: true });
    expect((await env.call("GET", `/v1/packets/${packet.id}`, { token })).status).toBe(404);
    expect(await env.ok("GET", "/v1/packets", { token })).toEqual([]);
    expect(await env.blobs.exists(exportKeys[0]!)).toBe(false);
    expect((await env.call("GET", new URL(exported.downloadUrl).pathname)).status).toBe(410);
    expect((await env.call("DELETE", `/v1/packets/${packet.id}`, { token })).status).toBe(404);
    expect((await env.ok("GET", `/v1/documents/${doc.id}`, { token })).id).toBe(doc.id);
  });
});
