/** Libraries with thousands of documents: all of them are in the lists, and what changes costs one small question. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentSummary, FilingRule } from "@freedomscan/schema";
import { signInWeb } from "./browser.ts";
import { makeEnv, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeEach(() => {
  env = makeEnv({ env: { SELF_HOSTED: "true" } });
});
afterEach(() => env.close());

const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;

/** `count` documents like `like`, a day apart, each with a change of its own in the feed. */
function fill(count: number, like: string): void {
  const { db } = env.deps;
  const row = db.get<Record<string, string | number | null>>("SELECT * FROM documents WHERE id = ?", like)!;
  const version = db.get<Record<string, string | number | null>>("SELECT * FROM document_versions WHERE document_id = ?", like)!;
  const insert = (table: string, r: Record<string, string | number | null>) => db.run(`INSERT INTO ${table} (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`, ...Object.values(r));
  db.tx(() => {
    for (let n = 1; n <= count; n++) {
      const at = new Date(Date.UTC(2026, 11, 20) - n * 86_400_000).toISOString();
      insert("documents", { ...row, id: id(n), title: `Paper ${n}`, captured_at: at, document_date: n % 3 ? at.slice(0, 10) : null, needs_review: n % 10 ? 0 : 1, sensitivity: n % 7 ? "normal" : "sensitive", tags: n % 5 ? "[]" : '["fives"]' });
      insert("document_versions", { ...version, document_id: id(n) });
      if (!(n % 5)) insert("document_tags", { document_id: id(n), tag: "fives" });
      db.run("INSERT INTO sync_changes (library_id, folder_id, document_id, kind, version_number, folder_path, title, at) VALUES (?, ?, ?, 'upsert', 1, 'Inbox', ?, ?)", row.library_id!, row.folder_id!, id(n), `Paper ${n}`, at);
    }
  });
}

const count = async (list: Promise<DocumentSummary[]>) => (await list).length;

describe("a library with more documents than one answer holds", () => {
  it("is there as a whole: filters, folders and orders, and its beginning at once with how many there are", async () => {
    const log: string[] = [];
    const { data, token } = await signInWeb(env, "own@example.com", { log });
    const like = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Paper"]), undefined, {}, "Paper.pdf") });
    fill(2400, like.id);

    const beginning: [number, number][] = [];
    const all = await data.allDocuments({ sort: "document_date" }, (docs, total) => beginning.push([docs.length, total]));
    // It used to end after 1000.
    expect(all).toHaveLength(2401);
    expect(beginning).toEqual([[200, 2401]]);
    // One without a date stands with the day it came, on the server as well: nothing moves when the rest is there.
    const first = await env.ok("GET", "/v1/documents?sort=document_date&limit=200", { token });
    expect(first.total).toBe(2401);
    expect(all.slice(0, 200).map((d) => d.id)).toEqual(first.items.map((d: DocumentSummary) => d.id));
    expect(all.slice(1, 5).map((d) => d.title)).toEqual(["Paper 1", "Paper 2", "Paper 3", "Paper 4"]);

    // From here on nothing is asked again: every list is made of what is there.
    log.length = 0;
    expect(await count(data.allDocuments({ needsReview: true }))).toBe(240);
    expect(await count(data.allDocuments({ tag: "fives" }))).toBe(480);
    expect(await count(data.allDocuments({ sensitive: true }))).toBe(342);
    expect((await data.listDocuments({ sort: "captured_at", limit: 6 })).items.map((d) => d.title)).toEqual([like.title, "Paper 1", "Paper 2", "Paper 3", "Paper 4", "Paper 5"]);
    // (names are in order as people count: 9 before 10)
    expect((await data.allDocuments({ sort: "title" })).slice(1, 12).map((d) => d.title).at(-2)).toBe("Paper 10");
    expect(log).toEqual([]);

    // The server itself gives the same answers.
    for (const [query, n] of [["needsReview=true", 240], ["tag=fives", 480], ["sensitivity=sensitive", 342]] as const) expect((await env.ok("GET", `/v1/documents?${query}&limit=1`, { token })).total).toBe(n);
  });

  it("learns what changed with one question, whoever changed it", async () => {
    const log: string[] = [];
    const { data, token } = await signInWeb(env, "own@example.com", { log });
    const like = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Paper"]), undefined, {}, "Paper.pdf") });
    fill(1500, like.id);
    await data.allDocuments();
    log.length = 0;

    // From this browser: the next list has it.
    await data.updateDocument(like.id, { title: "Lease" });
    expect((await data.allDocuments({ sort: "captured_at" }))[0]!.title).toBe("Lease");
    expect(log).toEqual([`PATCH /v1/documents/${like.id}`, "GET /v1/documents/changes"]);

    // From a phone: whoever looks hears of it, and nobody is disturbed without a reason.
    let news = 0;
    data.subscribe(() => news++);
    await data.look();
    expect(news).toBe(0);
    const scan = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["New"]), undefined, {}, "From the phone.pdf") });
    await env.ok("DELETE", `/v1/documents/${like.id}`, { token });
    await data.look();
    await vi.waitFor(() => expect(news).toBe(1));
    const after = await data.allDocuments();
    expect(after.some((d) => d.id === scan.id)).toBe(true);
    expect(after.some((d) => d.id === like.id)).toBe(false);
    expect(after).toHaveLength(1501);
    // "I have looked at it", a folder with another name, one that becomes sensitive: no new version, but the lists say something else.
    await env.ok("PATCH", `/v1/documents/${scan.id}`, { token, json: { needsReview: !scan.needsReview } });
    const inbox = (await data.listFolders()).find((f) => f.systemKey === "inbox")!;
    const trip = await data.createFolder({ name: "Trip", parentId: null });
    await data.updateDocument(scan.id, { folderId: trip.id });
    await env.ok("PATCH", `/v1/folders/${trip.id}`, { token, json: { name: "Journey", sensitive: true } });
    data.changed();
    const one = (await data.allDocuments({ folderId: trip.id }))[0]!;
    expect(one).toMatchObject({ id: scan.id, needsReview: !scan.needsReview, folderPath: "Journey", sensitivity: "sensitive" });
    expect(await count(data.allDocuments({ folderId: inbox.id }))).toBe(1500);
    // Never the whole list again.
    expect(log.filter((l) => l === "GET /v1/documents")).toEqual([]);
  });

  it("reads all of it again when something does not add up, or too much has changed", async () => {
    const log: string[] = [];
    const { data, token } = await signInWeb(env, "own@example.com", { log });
    const like = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Paper"]), undefined, {}, "Paper.pdf") });
    fill(20, like.id);
    expect(await count(data.allDocuments())).toBe(21);
    // Something nobody wrote down.
    env.deps.db.run("UPDATE documents SET trashed_at = '2026-12-20T00:00:00.000Z' WHERE id = ?", id(3));
    data.changed();
    expect(await count(data.allDocuments())).toBe(20);
    env.deps.db.run("INSERT INTO sync_changes (library_id, folder_id, document_id, kind, version_number, folder_path, title, at) SELECT library_id, folder_id, 'x' || value, 'upsert', 1, '', '', '' FROM documents, (WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM n WHERE value < 600) SELECT value FROM n) WHERE id = ?", like.id);
    log.length = 0;
    data.changed();
    expect(await count(data.allDocuments())).toBe(20);
    expect(log).toEqual(["GET /v1/documents/changes", "GET /v1/documents/changes", "GET /v1/documents"]);
  });

  it("follows what the family gives and takes away, also in folders that are only for looking", async () => {
    env.close();
    env = makeEnv();
    const owner = await env.login("owner@example.com");
    env.deps.db.run("UPDATE accounts SET plan = 'family' WHERE id = ?", owner.accountId);
    const fam = await env.ok("POST", "/v1/family", { token: owner.token });
    const { inviteUrl } = await env.ok("POST", "/v1/family/invites", { token: owner.token, json: { emailOrPhone: "kid@example.com", role: "viewer" } });
    const kid = await signInWeb(env, "kid@example.com");
    expect(await count(kid.data.allDocuments())).toBe(0);
    await env.ok("POST", "/v1/family/join", { token: kid.token, json: { inviteToken: new URL(inviteUrl).searchParams.get("invite")! } });
    const shared = (await env.ok("GET", "/v1/folders", { token: owner.token })).find((f: { libraryId: string }) => f.libraryId === fam.libraryId);
    const doc = await env.ok("POST", "/v1/documents", { token: owner.token, form: uploadForm(samplePdf(), undefined, { folderId: shared.id }, "Insurance.pdf") });
    kid.data.changed();
    expect((await kid.data.allDocuments()).map((d) => d.title)).toEqual(["Insurance"]);
    await env.ok("PATCH", `/v1/documents/${doc.id}`, { token: owner.token, json: { title: "Insurance 2027" } });
    kid.data.changed();
    expect((await kid.data.allDocuments()).map((d) => d.title)).toEqual(["Insurance 2027"]);
    // Into a folder of the owner's own: gone for the others, and they hear nothing about it but that.
    const own = (await env.ok("GET", "/v1/folders", { token: owner.token })).find((f: { systemKey?: string; libraryId: string }) => f.systemKey === "inbox" && f.libraryId !== fam.libraryId);
    const { cursor } = await env.ok("GET", "/v1/documents/changes", { token: kid.token });
    await env.ok("PATCH", `/v1/documents/${doc.id}`, { token: owner.token, json: { folderId: own.id, title: "Secret" } });
    await env.ok("POST", "/v1/documents", { token: owner.token, form: uploadForm(samplePdf(), undefined, { folderId: own.id }, "Another secret.pdf") });
    const heard = await env.ok("GET", `/v1/documents/changes?cursor=${cursor}`, { token: kid.token });
    expect(heard).toMatchObject({ changed: [], gone: [doc.id], total: 0 });
    kid.data.changed();
    expect(await count(kid.data.allDocuments())).toBe(0);
    // Whoever leaves the family has none of it left.
    await env.ok("PATCH", `/v1/documents/${doc.id}`, { token: owner.token, json: { folderId: shared.id } });
    kid.data.changed();
    expect(await count(kid.data.allDocuments())).toBe(1);
    await env.ok("DELETE", `/v1/family/members/${kid.accountId}`, { token: owner.token });
    expect(await env.ok("GET", `/v1/documents/changes?cursor=${cursor}`, { token: kid.token })).toMatchObject({ startOver: true, total: 0 });
    kid.data.changed();
    expect(await count(kid.data.allDocuments())).toBe(0);
  });

  it("works with a server of last week, as it did", async () => {
    const log: string[] = [];
    const { data, token } = await signInWeb(env, "own@example.com", { log });
    const like = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Paper"]), undefined, {}, "Paper.pdf") });
    fill(430, like.id);
    // It knows nothing of changes and totals, and gives two hundred at once.
    const real = env.app.fetch;
    env.app.fetch = async (req: Request) => {
      const url = new URL(req.url);
      if (req.method === "OPTIONS") return real(req);
      if (url.pathname === "/v1/documents/changes") return new Response('{"error":{"code":"validation","message":"Not an id."}}', { status: 400, headers: { "access-control-allow-origin": req.headers.get("origin") ?? "*", "content-type": "application/json" } });
      if (Number(url.searchParams.get("limit")) > 200) return new Response('{"error":{"code":"validation","message":"Too many."}}', { status: 400, headers: { "access-control-allow-origin": req.headers.get("origin") ?? "*", "content-type": "application/json" } });
      return real(req);
    };
    expect(await count(data.allDocuments())).toBe(431);
    await data.updateDocument(like.id, { title: "Lease" });
    expect((await data.allDocuments({ sort: "captured_at" }))[0]!.title).toBe("Lease");
  });
});

it("a saved search shows everything it finds", async () => {
  const log: string[] = [];
  const { data, token } = await signInWeb(env, "own@example.com", { log });
  const like = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Paper"]), { title: "Receipt", type: "receipt" }, {}, "Receipt.pdf") });
  fill(720, like.id);
  log.length = 0;
  expect(await count(data.searchAll("type:receipt"))).toBe(721);
  expect(log).toEqual(["GET /v1/search"]);
  const some = await data.search({ q: "type:receipt", limit: 50 });
  expect([some.hits.length, some.total]).toEqual([50, 721]);
});

describe("filing rules in a library with thousands of documents", () => {
  const rule = (id: string, conditions: FilingRule["conditions"], more: Partial<FilingRule> = {}): FilingRule => ({ id, name: "", order: 0, enabled: true, match: "all", conditions, action: { addTags: ["x"] }, ...more });
  const receipts = rule("receipts", [{ field: "type", op: "eq", value: "receipt" }]);
  const papers = rule("papers", [{ field: "text", op: "contains", value: "paper" }], { enabled: false });

  it("are tried on all of them, and on each only once for all rules", async () => {
    const log: string[] = [];
    const { data, token } = await signInWeb(env, "own@example.com", { log });
    const like = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Paper"]), undefined, {}, "Paper.pdf") });
    fill(2400, like.id);
    env.deps.db.run("UPDATE document_versions SET meta = json_set(meta, '$.type', 'receipt') WHERE CAST(substr(document_id, -12) AS INTEGER) % 4 = 0 AND document_id != ?", like.id);

    log.length = 0;
    const [some, all, none] = await data.matchRules([receipts, papers, rule("none", [{ field: "party", op: "contains", value: "Uber" }])]);
    // It used to end after 200: older papers stayed where they were, and nothing said so.
    expect([some!.length, all!.length, none!.length]).toEqual([600, 2401, 0]);
    expect(some!.slice(0, 2).map((d) => d.title)).toEqual(["Paper 4", "Paper 8"]);
    expect(log.filter((x) => x.includes("/rules"))).toEqual(["POST /v1/rules/matches"]);
    // What was looked up is known, also under another name or with another folder.
    log.length = 0;
    expect((await data.matchRules([{ ...receipts, id: "other", action: { moveToFolderId: like.folderId } }]))[0]).toEqual(some);
    expect(log).toEqual([]);

    // Whoever asks about one rule only gets all that fit it as well.
    const { matches } = await env.ok<{ matches: DocumentSummary[] }>("POST", "/v1/rules/dry-run", { token, json: { rule: receipts } });
    expect(matches.map((d) => d.id)).toEqual(some!.map((d) => d.id));
    // Somebody else's papers are nobody's business.
    const other = await env.login("other@example.com");
    expect((await env.ok("POST", "/v1/rules/matches", { token: other.token, json: { rules: [papers] } })).matches).toEqual([[]]);
  });
});

describe("many documents in the trash", () => {
  /** Everything of somebody who has pressed "Select all" and the wrong button after it. */
  async function allGone(count: number) {
    const log: string[] = [];
    const { data, token } = await signInWeb(env, "own@example.com", { log });
    const like = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Paper"]), undefined, {}, "Paper.pdf") });
    fill(count, like.id);
    const ids = (await data.allDocuments()).map((d) => d.id);
    expect(await data.batch({ ids, action: "delete" })).toEqual({ ok: count + 1, failed: [] });
    expect(await data.allDocuments()).toEqual([]);
    log.length = 0;
    return { data, token, ids, log };
  }

  it("all come back, a hundred with one question", async () => {
    const { data, ids, log } = await allGone(1200);
    const far: number[] = [];
    expect(await data.batch({ ids, action: "restore" }, (done) => far.push(done))).toEqual({ ok: 1201, failed: [] });
    // Each of them used to be a question of its own, all at once: the browser gave up on most of them.
    expect(log).toEqual(Array(13).fill("POST /v1/documents/batch"));
    expect([far.length, far[0], far.at(-1)]).toEqual([13, 100, 1201]);
    expect(await count(data.allDocuments())).toBe(1201);
    expect(await count(data.listTrash())).toBe(0);
  });

  it("are deleted for good together, but never one that isn't in the trash", async () => {
    const { data, token, ids } = await allGone(150);
    const [back, ...rest] = ids;
    expect(await data.batch({ ids: [back!], action: "restore" })).toEqual({ ok: 1, failed: [] });
    expect(await data.batch({ ids, action: "purge" })).toEqual({ ok: 150, failed: [back] });
    expect(await count(data.listTrash())).toBe(0);
    expect((await data.allDocuments()).map((d) => d.id)).toEqual([back]);
    // What is gone is gone.
    expect(await data.batch({ ids: rest.slice(0, 2), action: "restore" })).toEqual({ ok: 0, failed: rest.slice(0, 2) });
    // Somebody else's trash is nobody's business.
    const other = await env.login("other@example.com");
    await env.ok("DELETE", `/v1/documents/${back}`, { token });
    for (const action of ["restore", "purge"]) expect(await env.ok("POST", "/v1/documents/batch", { token: other.token, json: { ids: [back], action } })).toEqual({ ok: 0, failed: [back] });
    expect(await count(data.listTrash())).toBe(1);
  });

  it("come back from a server of last week, too, which only knows one at a time", async () => {
    const { data, ids, log } = await allGone(60);
    const real = env.app.fetch;
    let [now, most] = [0, 0];
    env.app.fetch = async (req: Request) => {
      const { pathname } = new URL(req.url);
      if (req.method === "POST" && pathname === "/v1/documents/batch") return new Response('{"error":{"code":"validation","message":"The request body is not valid."}}', { status: 400, headers: { "access-control-allow-origin": req.headers.get("origin") ?? "*", "content-type": "application/json" } });
      if (!pathname.endsWith("/restore") || req.method === "OPTIONS") return real(req);
      most = Math.max(most, ++now);
      await new Promise((go) => setTimeout(go, 1));
      return Promise.resolve(real(req)).finally(() => now--);
    };
    expect(await data.batch({ ids: [...ids, "missing"], action: "restore" })).toEqual({ ok: 61, failed: ["missing"] });
    expect(log.filter((x) => x.endsWith("/restore"))).toHaveLength(62);
    expect(most).toBeLessThanOrEqual(6);
    expect(await count(data.allDocuments())).toBe(61);
    expect(await data.batch({ ids: ids.slice(0, 3), action: "delete" }).catch((e: Error) => e.message)).toMatch(/not valid/);
  });
});
