import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalDiskBlobStore, MemoryBlobStore } from "../src/storage/blobs.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());

describe("health, config, region", () => {
  it("serves health and config for its single region", async () => {
    env = makeEnv();
    expect(await env.ok("GET", "/v1/health")).toMatchObject({ ok: true, region: "intl-us" });
    const cfg = await env.ok("GET", "/v1/config");
    expect(cfg).toMatchObject({ region: "intl-us", edition: "intl", selfHosted: false });
    expect(cfg.loginMethods).toContain("email_link");
    expect(cfg.plans.length).toBeGreaterThan(0);
  });

  it("rejects a client pinned to another region with 409 region_mismatch", async () => {
    env = makeEnv();
    const res = await env.call("GET", "/v1/health", { headers: { "X-Freedomscan-Region": "cn" } });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("region_mismatch");
  });

  it("returns ApiError bodies for unknown routes and bad input", async () => {
    env = makeEnv();
    const nf = await env.call("GET", "/v1/nope");
    expect(nf.status).toBe(404);
    expect((await nf.json()).error.code).toBe("not_found");
    const bad = await env.call("POST", "/v1/auth/email/start", { json: { email: "not an email" } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("validation");
  });
});

describe("auth", () => {
  it("email code → session → me → devices → logout", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("Ann@Example.com");
    expect(token).toMatch(/^fss_/);
    const me = await env.ok("GET", "/v1/me", { token });
    expect(me.account).toMatchObject({ id: accountId, email: "ann@example.com", plan: "free" });
    expect(me.usage.storageBytes).toBe(0);
    const devices = await env.ok("GET", "/v1/devices", { token });
    expect(devices).toHaveLength(1);
    expect(devices[0].current).toBe(true);
    // the session token is stored hashed, never in clear
    const raw = env.deps.db.all<{ token_hash: string }>("SELECT token_hash FROM sessions");
    expect(raw[0]!.token_hash).not.toContain(token.slice(4));
    await env.ok("POST", "/v1/auth/logout", { token });
    expect((await env.call("GET", "/v1/me", { token })).status).toBe(401);
  });

  it("rejects wrong codes, limits attempts and rate-limits starts", async () => {
    env = makeEnv();
    await env.ok("POST", "/v1/auth/email/start", { json: { email: "bob@example.com" } });
    const code = env.mail.mails.at(-1)!.meta!.code!;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const r = await env.call("POST", "/v1/auth/email/verify", { json: { email: "bob@example.com", code: wrong, deviceName: "x" } });
      expect(r.status).toBe(400);
    }
    // after 5 failures even the right code is refused
    const r = await env.call("POST", "/v1/auth/email/verify", { json: { email: "bob@example.com", code, deviceName: "x" } });
    expect(r.status).toBe(400);
    let limited = 0;
    for (let i = 0; i < 6; i++) {
      const s = await env.call("POST", "/v1/auth/email/start", { json: { email: "bob@example.com" } });
      if (s.status === 429) {
        limited++;
        expect(s.headers.get("retry-after")).toBeTruthy();
      }
    }
    expect(limited).toBeGreaterThan(0);
  });

  it("codes expire after 10 minutes", async () => {
    env = makeEnv();
    await env.ok("POST", "/v1/auth/email/start", { json: { email: "c@example.com" } });
    const code = env.mail.mails.at(-1)!.meta!.code!;
    env.clock.advance(11 * 60_000);
    const r = await env.call("POST", "/v1/auth/email/verify", { json: { email: "c@example.com", code, deviceName: "x" } });
    expect(r.status).toBe(400);
  });

  it("cn edition signs in with SMS codes and refuses email", async () => {
    env = makeEnv({ env: { REGION: "cn" } });
    const { token } = await env.loginPhone("13800138000");
    const me = await env.ok("GET", "/v1/me", { token });
    expect(me.account.phone).toBe("+8613800138000");
    expect(me.edition).toBe("cn");
    expect((await env.call("POST", "/v1/auth/email/start", { json: { email: "x@example.com" } })).status).toBe(403);
  });

  it("starts a 14-day Plus trial once", async () => {
    env = makeEnv();
    const { token } = await env.login("t@example.com");
    const r = await env.ok("POST", "/v1/billing/trial", { token });
    expect(Date.parse(r.trialEndsAt) - env.clock.ms).toBe(14 * 86_400_000);
    expect((await env.ok("GET", "/v1/me", { token })).account.plan).toBe("plus");
    expect((await env.call("POST", "/v1/billing/trial", { token })).status).toBe(409);
    env.clock.advanceDays(15);
    expect((await env.ok("GET", "/v1/me", { token })).account.plan).toBe("free");
  });
});

describe("folders and documents", () => {
  it("creates default folders idempotently", async () => {
    env = makeEnv();
    const { token } = await env.login("f@example.com");
    const a = await env.ok("POST", "/v1/folders/defaults", { token, json: { uses: ["household", "work"], locale: "en", year: 2026 } });
    const b = await env.ok("POST", "/v1/folders/defaults", { token, json: { uses: ["household", "work"], locale: "en", year: 2026 } });
    expect(a.length).toBeGreaterThan(2);
    expect(b.map((f: { id: string }) => f.id).sort()).toEqual(a.map((f: { id: string }) => f.id).sort());
    const all = await env.ok("GET", "/v1/folders", { token });
    expect(new Set(all.map((f: { path: string }) => f.path)).size).toBe(all.length);
  });

  it("upload → search → patch (new version) → restore version → trash → restore", async () => {
    env = makeEnv();
    const { token } = await env.login("d@example.com");
    const meta = metaFor({
      id: "01JDOC0000000000000000000A",
      title: "Lease agreement",
      type: "lease",
      folder: "Home/Lease",
      documentDate: "2026-03-01",
      fields: [{ key: "monthlyRent", value: 2150, confidence: 0.99, confirmed: true }],
      tags: ["home"],
    });
    const text = JSON.stringify({ pages: [{ page: 1, text: "Residential lease. Landlord: Maple Properties. Tenant shall pay rent monthly." }] });
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Lease"]), meta, { text }) });
    expect(doc).toMatchObject({ id: meta.id, title: "Lease agreement", folderPath: "Home/Lease", versionNumber: 1 });

    const hits = (await env.ok("GET", "/v1/search?q=maple", { token })).hits;
    expect(hits).toHaveLength(1);
    expect(hits[0].snippets[0].text.toLowerCase()).toContain("maple");
    const [s, e] = hits[0].snippets[0].highlights[0];
    expect(hits[0].snippets[0].text.slice(s, e).toLowerCase()).toBe("maple");
    expect((await env.ok("GET", "/v1/search?q=type:lease", { token })).hits).toHaveLength(1);
    expect((await env.ok("GET", "/v1/search?q=type:receipt", { token })).hits).toHaveLength(0);
    expect((await env.ok("GET", "/v1/search?q=monthlyRent>2000", { token })).hits).toHaveLength(1);
    expect((await env.ok("GET", "/v1/search?q=monthlyRent>3000", { token })).hits).toHaveLength(0);

    const patched = await env.ok("PATCH", `/v1/documents/${meta.id}`, { token, json: { title: "Apartment lease", reason: "rename" } });
    expect(patched.versionNumber).toBe(2);
    expect(patched.versions.map((v: { number: number }) => v.number)).toEqual([2, 1]);
    expect((await env.ok("GET", "/v1/search?q=apartment", { token })).hits).toHaveLength(1);

    const restored = await env.ok("POST", `/v1/documents/${meta.id}/versions/1/restore`, { token });
    expect(restored).toMatchObject({ versionNumber: 3, title: "Lease agreement" });
    expect(restored.versions[0].reason).toContain("1");

    const trashed = await env.ok("DELETE", `/v1/documents/${meta.id}`, { token });
    expect(trashed.trashedAt).toBeTruthy();
    expect((await env.call("GET", `/v1/documents/${meta.id}`, { token })).status).toBe(404);
    expect(await env.ok("GET", "/v1/trash", { token })).toHaveLength(1);
    expect((await env.ok("GET", "/v1/search?q=maple", { token })).hits).toHaveLength(0);
    await env.ok("POST", `/v1/documents/${meta.id}/restore`, { token });
    expect((await env.ok("GET", "/v1/search?q=maple", { token })).hits).toHaveLength(1);

    const changes = await env.ok("GET", "/v1/sync/changes", { token });
    expect(changes.changes.map((c: { kind: string }) => c.kind)).toEqual(["upsert", "upsert", "upsert", "trash", "restore"]);
    const later = await env.ok("GET", `/v1/sync/changes?cursor=${changes.cursor}`, { token });
    expect(later.changes).toHaveLength(0);
  });

  it("a scan that is read later gets its type, date and sensitivity; the detail names the file it came from", async () => {
    env = makeEnv();
    const { token } = await env.login("later@example.com");
    const up = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["scan"]), undefined, {}, "IMG_0042.pdf") });
    const before = await env.ok("GET", `/v1/documents/${up.id}`, { token });
    expect(before).toMatchObject({ type: "other", sensitivity: "normal", source: { kind: "upload", originalFileName: "IMG_0042.pdf" } });

    const read = await env.ok("PATCH", `/v1/documents/${up.id}`, { token, json: { type: "invoice", documentDate: "2026-12-01", reason: "Text recognized" } });
    expect(read).toMatchObject({ type: "invoice", documentDate: "2026-12-01", sensitivity: "normal", versionNumber: 2 });
    const secret = await env.ok("PATCH", `/v1/documents/${up.id}`, { token, json: { sensitivity: "sensitive" } });
    expect(secret).toMatchObject({ sensitivity: "sensitive", documentDate: "2026-12-01" });
    // a passport is sensitive whatever the request says; the date can be taken away again
    const passport = await env.ok("PATCH", `/v1/documents/${up.id}`, { token, json: { type: "passport", sensitivity: "normal", documentDate: null } });
    expect(passport).toMatchObject({ type: "passport", sensitivity: "sensitive", documentDate: null });
    expect((await env.call("PATCH", `/v1/documents/${up.id}`, { token, json: { documentDate: "01/12/2026" } })).status).toBe(400);
  });

  it("trash older than 30 days can't be restored and is purged by the job", async () => {
    env = makeEnv();
    const { token } = await env.login("p@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), undefined, {}, "Receipt.pdf") });
    expect(doc.title).toBe("Receipt");
    await env.ok("DELETE", `/v1/documents/${doc.id}`, { token });
    env.clock.advanceDays(31);
    expect((await env.call("POST", `/v1/documents/${doc.id}/restore`, { token })).status).toBe(410);
    const { runJobs } = await import("../src/jobs/index.ts");
    const out = await runJobs(env.deps);
    expect(out.trashPurged).toBe(1);
    expect(env.blobs.data.size).toBe(0);
  });

  it("signed file URLs work for 10 minutes, then expire; tampering fails", async () => {
    env = makeEnv();
    const { token } = await env.login("s@example.com");
    const pdf = samplePdf(["Signed"]);
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(pdf) });
    const { url } = await env.ok("GET", `/v1/documents/${doc.id}/file`, { token });
    const path = new URL(url).pathname;
    const res = await env.call("GET", path);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    const served = new Uint8Array(await res.arrayBuffer());
    expect(Buffer.from(served.subarray(0, 5)).toString()).toBe("%PDF-");
    expect(served.byteLength).toBeGreaterThanOrEqual(pdf.byteLength * 0.5);
    expect((await env.call("GET", path.slice(0, -2) + "xx")).status).toBe(410);
    env.clock.advance(601_000);
    expect((await env.call("GET", path)).status).toBe(410);
  });

  it("rejects non-PDF uploads, region-mismatched document.json and duplicates", async () => {
    env = makeEnv();
    const { token } = await env.login("r@example.com");
    const notPdf = new FormData();
    notPdf.append("file", new Blob(["hello"]), "a.txt");
    expect((await env.call("POST", "/v1/documents", { token, form: notPdf })).status).toBe(400);
    const cnMeta = metaFor({ id: "01JDOC0000000000000000000B", region: "cn" });
    const mm = await env.call("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), cnMeta) });
    expect(mm.status).toBe(409);
    expect((await mm.json()).error.code).toBe("region_mismatch");
    const meta = metaFor({ id: "01JDOC0000000000000000000C" });
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), meta) });
    expect((await env.call("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), meta) })).status).toBe(409);
  });

  it("imports a ZIP of PDFs, and knows a file it already has", async () => {
    env = makeEnv();
    const { token } = await env.login("move@example.com");
    const pdf = (name: string) => ({ path: `Scans/${name}.pdf`, bytes: samplePdf([name]) });
    const send = async (files: { path: string; bytes: Uint8Array }[], maxBytes?: number) => {
      const form = new FormData();
      form.append("files[]", new Blob([(await env.deps.libs.sync.createZip(files)) as Uint8Array<ArrayBuffer>]), "export.zip");
      form.append("source", "genius_scan");
      if (maxBytes) env.deps.config.maxUploadBytes = maxBytes;
      return env.ok("POST", "/v1/import", { token, form });
    };
    expect(await send([pdf("Lease"), pdf("Receipt"), { path: "notes.txt", bytes: new Uint8Array(3) }])).toEqual({ imported: 2, duplicates: 0, failed: [] });
    expect(await send([pdf("Lease"), pdf("Letter")])).toEqual({ imported: 1, duplicates: 1, failed: [] });
    const { items } = await env.ok("GET", "/v1/documents", { token });
    expect(items.map((d: { title: string }) => d.title).sort()).toEqual(["Lease", "Letter", "Receipt"]);
    // Out of the trash it would come back as nothing: a file that was thrown away is taken again.
    await env.ok("DELETE", `/v1/documents/${items.find((d: { title: string }) => d.title === "Lease").id}`, { token });
    expect(await send([pdf("Lease")])).toMatchObject({ imported: 1, duplicates: 0 });
    // An archive that unpacks to far more than anybody may send.
    expect(await send([{ path: "big.txt", bytes: new Uint8Array(200_000) }], 2_000)).toMatchObject({ imported: 0, failed: [{ fileName: "export.zip" }] });
  });

  it("other accounts can't see or touch a document (404)", async () => {
    env = makeEnv();
    const a = await env.login("a@example.com");
    const b = await env.login("b@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token: a.token, form: uploadForm(samplePdf()) });
    expect((await env.call("GET", `/v1/documents/${doc.id}`, { token: b.token })).status).toBe(404);
    expect((await env.call("DELETE", `/v1/documents/${doc.id}`, { token: b.token })).status).toBe(404);
    expect((await env.call("GET", `/v1/documents/${doc.id}/file`, { token: b.token })).status).toBe(404);
  });

  it("over the storage limit the library is read-only (507) and nothing is deleted", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("q@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf()) });
    // simulate a full account: pretend the stored version is 5 GB
    env.deps.db.run("UPDATE stored_files SET bytes = ? WHERE key = (SELECT blob_key FROM document_versions WHERE document_id = ?)", 5 * 1024 ** 3, doc.id);
    const res = await env.call("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Another"])) });
    expect(res.status).toBe(507);
    const body = await res.json();
    expect(body.error.code).toBe("quota_exceeded");
    expect(body.error.details.readOnly).toBe(true);
    expect((await env.ok("GET", "/v1/usage", { token })).readOnly).toBe(true);
    // still readable
    expect((await env.ok("GET", `/v1/documents/${doc.id}`, { token })).id).toBe(doc.id);
    expect(env.deps.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM documents WHERE owner_account_id = ?", accountId)!.n).toBe(1);
  });

  it("rules: dry-run and apply on upload", async () => {
    env = makeEnv();
    const { token } = await env.login("rules@example.com");
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Receipts", parentId: null } });
    const rule = { id: "r1", name: "Uber", order: 1, enabled: true, match: "all", conditions: [{ field: "title", op: "contains", value: "uber" }], action: { moveToFolderId: folder.id, addTags: ["travel"] } };
    await env.ok("PUT", "/v1/rules", { token, json: [rule] });
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), undefined, {}, "Uber ride.pdf") });
    expect(doc.folderId).toBe(folder.id);
    expect(doc.tags).toContain("travel");
    const dry = await env.ok("POST", "/v1/rules/dry-run", { token, json: { rule } });
    expect(dry.matches.map((m: { id: string }) => m.id)).toEqual([doc.id]);
  });

  it("sync-client contract: meta hints, If-Match versions (409 when stale), feed carries fileName + sizeBytes", async () => {
    env = makeEnv();
    const { token } = await env.login("sync@example.com");
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Synced", parentId: null } });
    const res = await env.call("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Lease"]), { title: "Lease: 2027/2028", folderId: folder.id }, {}, "x.pdf") });
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBe('"1"');
    const doc = await res.json();
    expect(doc.title).toBe("Lease: 2027/2028");
    expect(doc.folderId).toBe(folder.id);
    // malformed hints are rejected, not silently ignored
    const bad = await env.call("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["x"]), { title: "", folderId: "not an id" }) });
    expect(bad.status).toBe(400);

    const v2 = await env.call("POST", `/v1/documents/${doc.id}/versions`, { token, form: uploadForm(samplePdf(["Lease v2"]), undefined, { reason: "sync" }), headers: { "If-Match": '"1"' } });
    expect(v2.status).toBe(200);
    expect(v2.headers.get("etag")).toBe('"2"');
    const stale = await env.call("POST", `/v1/documents/${doc.id}/versions`, { token, form: uploadForm(samplePdf(["Lease v2b"])), headers: { "If-Match": '"1"' } });
    expect(stale.status).toBe(409);
    const body = await stale.json();
    expect(body.error.code).toBe("conflict");
    expect(body.error.details.currentVersion).toBe(2);
    const junk = await env.call("POST", `/v1/documents/${doc.id}/versions`, { token, form: uploadForm(samplePdf(["x"])), headers: { "If-Match": "abc" } });
    expect(junk.status).toBe(400);

    const feed = await env.ok("GET", "/v1/sync/changes", { token });
    const ups = feed.changes.filter((ch: { documentId: string; kind: string }) => ch.documentId === doc.id && ch.kind === "upsert");
    expect(ups.map((ch: { versionNumber: number }) => ch.versionNumber)).toEqual([1, 2]);
    for (const ch of ups) {
      expect(ch.fileName).toBe("Lease- 2027-2028.pdf"); // named as the phone names it
      expect(ch.sizeBytes).toBeGreaterThan(100);
    }
    await env.ok("DELETE", `/v1/documents/${doc.id}`, { token });
    const after = await env.ok("GET", `/v1/sync/changes?cursor=${feed.cursor}`, { token });
    expect(after.changes).toEqual([expect.objectContaining({ kind: "trash", documentId: doc.id })]);
    expect(after.changes[0].fileName).toBeUndefined();
    expect(after.changes[0].sizeBytes).toBeUndefined();
  });

  it("smart folders, tags and batch actions", async () => {
    env = makeEnv();
    const { token } = await env.login("batch@example.com");
    const d1 = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), undefined, {}, "One.pdf") });
    const d2 = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), undefined, {}, "Two.pdf") });
    const r = await env.ok("POST", "/v1/documents/batch", { token, json: { ids: [d1.id, d2.id, "missing"], action: "tag", addTags: ["tax"] } });
    expect(r).toEqual({ ok: 2, failed: ["missing"] });
    expect(await env.ok("GET", "/v1/tags", { token })).toEqual([{ name: "tax", count: 2 }]);
    const sf = await env.ok("POST", "/v1/smart-folders", { token, json: { name: "Tax", query: "tag:tax" } });
    expect(await env.ok("GET", "/v1/smart-folders", { token })).toEqual([sf]);
    await env.ok("DELETE", `/v1/smart-folders/${sf.id}`, { token });
  });
});

describe("storage keys", () => {
  it("takes every random token as part of a key, and no way out of its folder", async () => {
    const root = mkdtempSync(join(tmpdir(), "fs-blobs-"));
    try {
      for (const store of [new MemoryBlobStore(), new LocalDiskBlobStore(root)]) {
        for (const id of ["_n6J9PaiLQ97eKbJoGDqvQ", "-xvbCdGgXS1smZGyhKXOFA", "a-_b"]) {
          await store.put(`tmp/handoff/${id}/file`, new Uint8Array([1, 2]));
          expect(await store.get(`tmp/handoff/${id}/file`)).toEqual(new Uint8Array([1, 2]));
        }
        for (const key of ["../x", "a/../b", "/etc/x", ".hidden", "a/.git", "a//b", "a b"]) await expect(store.put(key, new Uint8Array(1)), key).rejects.toThrow("invalid blob key");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
