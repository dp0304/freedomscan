import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { embedDocumentMeta, extractText, imagesToPdf, readDocumentMeta, editPages } from "@freedomscan/pdf";
import { samePages } from "@freedomscan/pdf/same";
import type { DocumentMeta } from "@freedomscan/schema";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { jpegImage, rng } from "../../../packages/pdf/test/helpers/fixtures.ts";
import { Db } from "../src/db/db.ts";
import { MIGRATIONS } from "../src/db/migrations.ts";
import { runJobs } from "../src/jobs/index.ts";
import { dropFiles, packOldVersions } from "../src/services/stored.ts";
import { MemoryBlobStore } from "../src/storage/blobs.ts";
import { difference, rebuilt } from "../src/storage/difference.ts";
import { PackedBlobStore } from "../src/storage/packed.ts";
import { sha256Hex } from "../src/util/crypto.ts";
import { makeEnv, metaFor, uploadForm, type TestEnv } from "./helpers.ts";

const ID = "01JVERS10NS000000000000001";
const same = (a: Uint8Array | null, b: Uint8Array): boolean => !!a && Buffer.from(a).equals(Buffer.from(b));

/** Bytes nobody can pack, as a photo has them. */
function noise(n: number, seed: number): Uint8Array {
  const r = rng(seed);
  return Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
}

describe("what is different between two files", () => {
  it("gives back exactly the file it was made from, whatever was done to it", () => {
    const r = rng(7);
    const base = noise(60_000, 1);
    const upTo = (n: number) => Math.floor(r() * n);
    for (let round = 0; round < 300; round++) {
      let next: Uint8Array = base.slice(upTo(3) === 0 ? upTo(base.length) : 0);
      for (let i = upTo(6); i > 0; i--) {
        const [at, len] = [upTo(next.length + 1), upTo(3000)];
        const put = [new Uint8Array(0), noise(len, round * 10 + i), new Uint8Array(len), next.slice(upTo(next.length + 1)).slice(0, len)][upTo(4)]!;
        next = Buffer.concat([next.subarray(0, at), put, next.subarray(at + (upTo(2) ? len : 0))]);
      }
      const diff = difference(base, next)!;
      expect(same(rebuilt(base, diff), next)).toBe(true);
    }
    for (const [a, b] of [[new Uint8Array(0), base], [base, new Uint8Array(0)], [base, base], [new Uint8Array(500), new Uint8Array(100_000)], [base.subarray(0, 63), base]] as const) {
      expect(same(rebuilt(a, difference(a, b)!), b)).toBe(true);
    }
    // A few bytes in the middle of 60 000 cost a few bytes.
    const typo = base.slice();
    typo.set([1, 2, 3], 30_000);
    expect(difference(base, typo)!.length).toBeLessThan(40);
  });

  it("is no difference any more when nearly everything is new, and fits no other file", () => {
    const [a, b] = [noise(20_000, 1), noise(20_000, 2)];
    expect(difference(a, b, 10_000)).toBeNull();
    const diff = difference(a, Buffer.concat([a.subarray(0, 9000), b.subarray(0, 50), a.subarray(9000)]))!;
    expect(() => rebuilt(a.subarray(0, 5000), diff)).toThrow();
    expect(() => rebuilt(a, diff.subarray(0, 20))).toThrow();
  });
});

describe("files that are nearly the same", () => {
  const key = (n: number, owner = "anna") => `doc/${owner}/${String(n).padStart(64, "0")}`;
  const scan = noise(300_000, 3);
  /** The same scan with something else written on it at `at`. */
  const with_ = (note: Uint8Array, at = 1000) => new Uint8Array(Buffer.concat([scan.subarray(0, at), note, scan.subarray(at)]));

  it("take little, and come back as they went in", async () => {
    const disk = new MemoryBlobStore();
    const store = new PackedBlobStore(disk);
    await store.put(key(1), scan);
    const files = [scan];
    for (let n = 2; n < 30; n++) {
      // Every fifth one has a page more than the one before: 60 KB.
      const last = files.at(-1)!;
      const next = n % 5 ? with_(noise(200, n), 1000 + n) : new Uint8Array(Buffer.concat([last, noise(60_000, n)]));
      const p = await store.prepare(key(n), next, key(n - 1));
      expect(p.base).not.toBeNull();
      await store.store(p);
      files.push(next);
    }
    for (const [i, f] of files.entries()) expect(same(await store.get(key(i + 1)), f)).toBe(true);
    const all = [...disk.data.values()].reduce((n, b) => n + b.length, 0);
    expect(all).toBeLessThan(scan.length + 5 * 62_000 + 30 * 1000);
    // What it is built on is missing: so is the file.
    disk.data.delete(key(1));
    expect(await store.get(key(3))).toBeNull();
  });

  it("nobody can write a blob that is taken for a difference, or build on somebody else's file", async () => {
    const disk = new MemoryBlobStore();
    const store = new PackedBlobStore(disk);
    await store.put(key(1), scan);
    const p = await store.prepare(key(2), with_(noise(100, 9)), key(1));
    await store.store(p);
    const forged = disk.data.get(key(2))!;
    await store.put(key(5, "eve"), forged);
    expect(same(await store.get(key(5, "eve")), forged)).toBe(true);
    // Written past the store, it leads nowhere either.
    disk.data.set(key(6, "eve"), forged);
    await expect(store.get(key(6, "eve"))).rejects.toThrow();
    expect((await store.prepare(key(7, "eve"), with_(noise(100, 9)), key(1))).base).toBeNull();
  });
});

describe("a scan that is corrected again and again", () => {
  let env: TestEnv;
  let photos: Awaited<ReturnType<typeof jpegImage>>[];
  let scan: Uint8Array;
  beforeAll(async () => {
    photos = [];
    for (let i = 0; i < 3; i++) photos.push(await jpegImage(500, 700, { seed: i + 1, noise: 60 }));
    scan = await imagesToPdf(photos.slice(0, 2).map((image, i) => ({ image, words: [{ text: `Rent${i + 1}`, box: [0.1, 0.1, 0.3, 0.13] }] })), { meta: metaFor({ id: ID, title: "Scan", pages: 2, region: "intl-us" }) });
  });
  afterEach(() => env.close());

  /** What the files of the documents take; the small pictures (`pic/`) are no part of it. */
  const stored = () => [...env.blobs.data].reduce((n, [key, b]) => n + (key.startsWith("doc/") ? b.length : 0), 0);
  async function fileOf(token: string, id: string, version?: number): Promise<Uint8Array> {
    const { url } = await env.ok("GET", `/v1/documents/${id}/file${version ? `?version=${version}` : ""}`, { token });
    const res = await env.call("GET", new URL(url).pathname);
    expect(res.status).toBe(200);
    return new Uint8Array(await res.arrayBuffer());
  }
  const rows = (id: string) => env.deps.db.all<{ number: number; sha256: string; size_bytes: number; blob_key: string; pages_version: number }>("SELECT * FROM document_versions WHERE document_id = ? ORDER BY number", id);
  async function start(over: Record<string, string> = { SELF_HOSTED: "true" }) {
    env = makeEnv({ env: over });
    const { token, accountId } = await env.login("own@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(scan) });
    return { token, accountId, doc };
  }
  const correct = (token: string, json: Record<string, unknown>, id = ID) => env.ok("PATCH", `/v1/documents/${id}`, { token, json });

  it("takes the pages once, and every version comes back as it was", async () => {
    const { token } = await start();
    const first = stored();
    const given = [await fileOf(token, ID)];
    for (let n = 1; n <= 8; n++) {
      await correct(token, n % 2 ? { title: `Lease ${n}`, reason: "Title" } : { tags: [`t${n}`], reason: "Tags" });
      env.clock.advance(3600_000);
      given.push(await fileOf(token, ID));
    }
    // Before: nine whole files.
    expect(given.reduce((n, f) => n + f.length, 0)).toBeGreaterThan(8.9 * first);
    expect(stored()).toBeLessThan(first + 8 * 8000);
    expect((await env.ok("GET", "/v1/usage", { token })).storageBytes).toBe(stored());
    for (const [i, row] of rows(ID).entries()) {
      const again = await fileOf(token, ID, row.number);
      expect(same(again, given[i]!)).toBe(true);
      expect(sha256Hex(again)).toBe(row.sha256);
      expect(again.length).toBe(row.size_bytes);
      expect((await readDocumentMeta(again))?.version.number).toBe(row.number);
      expect(await samePages(again, given[0]!)).toBe(true);
    }
    expect((await env.ok("GET", `/v1/documents/${ID}`, { token })).versions).toHaveLength(9);

    // An old one is taken back: its data again, and nothing is stored twice.
    const back = await env.ok("POST", `/v1/documents/${ID}/versions/2/restore`, { token });
    expect(back).toMatchObject({ versionNumber: 10, title: "Lease 1" });
    expect(stored()).toBeLessThan(first + 9 * 8000);

    // Another page: only that page is new. And the name after it costs a name.
    const now = await fileOf(token, ID);
    const more = await editPages(now, [{ op: "insert_pdf", after: 2, pdf: await imagesToPdf([{ image: photos[2]! }]) }]);
    const before = stored();
    const f = new FormData();
    f.append("file", new Blob([more as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), "scan.pdf");
    f.append("reason", "Another page");
    expect((await env.ok("POST", `/v1/documents/${ID}/versions`, { token, form: f })).pages).toBe(3);
    expect(stored() - before).toBeLessThan(photos[2]!.bytes.length + 12_000);
    await correct(token, { title: "Lease with annex" });
    expect(stored() - before).toBeLessThan(photos[2]!.bytes.length + 20_000);
    expect((await extractText(await fileOf(token, ID))).map((p) => p.text.trim())).toEqual(["Rent1", "Rent2", ""]);

    // Deleted for good, nothing of it is left.
    await env.ok("DELETE", `/v1/documents/${ID}`, { token });
    await env.ok("DELETE", `/v1/trash/${ID}`, { token });
    expect(env.blobs.data.size).toBe(0);
    expect(env.deps.db.all("SELECT key FROM stored_files")).toEqual([]);
  });

  it("corrections made in one go are one step back, under the number of the last one", async () => {
    const { token } = await start();
    env.clock.advance(3600_000);
    await correct(token, { title: "Lease", reason: "Title" });
    env.clock.advance(60_000);
    await correct(token, { tags: ["home"], reason: "Tags" });
    env.clock.advance(120_000);
    await correct(token, { title: "Lease 2027", reason: "Title" });
    const shown = async () => (await env.ok("GET", `/v1/documents/${ID}`, { token })).versions.map((v: { number: number; reason?: string; parentNumber?: number }) => [v.number, v.reason, v.parentNumber]);
    expect(await shown()).toEqual([[4, "Title · Tags", 1], [1, undefined, undefined]]);
    // The ones in between are still there for whoever has one of them open.
    expect((await readDocumentMeta(await fileOf(token, ID, 2)))?.title).toBe("Lease");
    // Later, by somebody else, or other pages: a step of its own.
    env.clock.advance(11 * 60_000);
    await correct(token, { tags: [], reason: "Tags" });
    const turned = await editPages(await fileOf(token, ID), [{ op: "rotate", pages: [1], degrees: 90 }]);
    const f = new FormData();
    f.append("file", new Blob([turned as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), "scan.pdf");
    f.append("reason", "Turned");
    await env.ok("POST", `/v1/documents/${ID}/versions`, { token, form: f });
    await env.ok("POST", `/v1/documents/${ID}/versions/5/restore`, { token });
    await correct(token, { title: "Lease 2028", reason: "Title" });
    expect((await shown()).map((v: unknown[]) => v.slice(0, 2))).toEqual([[8, "Title"], [7, "Restored version 5"], [6, "Turned"], [5, "Tags"], [4, "Title · Tags"], [1, undefined]]);
  });

  it("a new name from a phone does not disturb whoever works on the pages in a browser", async () => {
    const { token } = await start();
    const file = await fileOf(token, ID);
    const meta = (await readDocumentMeta(file))!;
    const send = (bytes: Uint8Array, parts: Record<string, string>) => {
      const f = new FormData();
      f.append("file", new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), "scan.pdf");
      for (const [k, v] of Object.entries(parts)) f.append(k, v);
      return env.call("POST", `/v1/documents/${ID}/versions`, { token, form: f });
    };
    const renamed = await embedDocumentMeta(file, { ...meta, tags: ["phone"] } as DocumentMeta);
    expect((await send(renamed, { reason: "sync" })).status).toBe(200);
    expect(rows(ID).map((r) => r.pages_version)).toEqual([1, 1]);
    expect((await env.ok("GET", `/v1/documents/${ID}/text`, { token })).pages.map((p: { text: string }) => p.text.trim())).toEqual(["Rent1", "Rent2"]);
    // The phone gets back what it sent, byte for byte.
    expect(same(await fileOf(token, ID, 2), renamed)).toBe(true);
    const turned = await editPages(file, [{ op: "rotate", pages: [1], degrees: 90 }]);
    const saved = await send(turned, { reason: "Turned", basedOn: "1" });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ versionNumber: 3, tags: ["phone"] });
    // But other pages from the phone do.
    expect((await send(file, { reason: "sync" })).status).toBe(200);
    expect((await send(turned, { reason: "Turned", basedOn: "3" })).status).toBe(409);
  });

  it("near the limit a new name still fits when another scan does not", async () => {
    const { token, doc } = await start({});
    env.deps.db.run("UPDATE stored_files SET bytes = ?", 5 * 1024 ** 3 - 30_000);
    expect((await env.call("PATCH", `/v1/documents/${doc.id}`, { token, json: { title: "Lease" } })).status).toBe(200);
    expect((await env.call("POST", "/v1/documents", { token, form: uploadForm(await imagesToPdf([{ image: photos[2]! }])) })).status).toBe(507);
  });

  it("a copy does without the pages of its original, until the original is deleted for good", async () => {
    const { token } = await start();
    const first = stored();
    const copy = await env.ok("POST", "/v1/documents", { token, form: uploadForm(scan, { title: "Copy", copy: true }) });
    expect(copy.id).not.toBe(ID);
    expect(stored()).toBeLessThan(first + 8000);
    await correct(token, { title: "Copy, corrected" }, copy.id);
    const files = [await fileOf(token, copy.id, 1), await fileOf(token, copy.id, 2)];
    await env.ok("DELETE", `/v1/documents/${ID}`, { token });
    await env.ok("DELETE", `/v1/trash/${ID}`, { token });
    const known = env.deps.db.all<{ blob_key: string }>("SELECT blob_key FROM document_versions").map((r) => r.blob_key).sort();
    expect([...env.blobs.data.keys()].sort()).toEqual(known);
    for (const [i, f] of files.entries()) expect(same(await fileOf(token, copy.id, i + 1), f)).toBe(true);
  });

  it("a server that has been in use keeps every file, and gets its space back", async () => {
    const { token } = await start();
    for (let n = 1; n <= 4; n++) {
      await correct(token, { title: `Lease ${n}` });
      env.clock.advance(3600_000);
    }
    const copy = await env.ok("POST", "/v1/documents", { token, form: uploadForm(scan, { title: "Copy", copy: true }) });
    // As the server of last week had it: every version whole, and nothing noted.
    const versions = env.deps.db.all<{ document_id: string; number: number; blob_key: string; sha256: string }>("SELECT * FROM document_versions");
    for (const v of versions) await env.deps.blobs.put(v.blob_key, (await env.deps.blobs.get(v.blob_key))!);
    env.deps.db.exec("DROP TABLE stored_files; DELETE FROM schema_migrations WHERE version = 11");
    const old = stored();
    env.deps.db.exec(MIGRATIONS.find((m) => m.version === 11)!.sql);
    expect((await env.ok("GET", "/v1/usage", { token })).storageBytes).toBe(old);
    expect((await fileOf(token, ID)).length).toBeGreaterThan(0);

    // A backup of the database from just before, put back beside the files of just after.
    const snapshot = env.deps.db.all<{ key: string; bytes: number; looked: number }>("SELECT * FROM stored_files");
    expect(snapshot.filter((r) => r.looked === 1)).toHaveLength(1); // the copy, which has one version
    const freed = (await runJobs(env.deps)).bytesPacked!;
    expect(freed).toBeGreaterThan(old * 0.6);
    expect(old - stored()).toBe(freed);
    expect((await env.ok("GET", "/v1/usage", { token })).storageBytes).toBe(stored());
    const check = async () => {
      for (const v of versions) if (env.deps.db.get("SELECT 1 AS x FROM document_versions WHERE blob_key = ?", v.blob_key)) expect(sha256Hex((await env.deps.blobs.get(v.blob_key))!)).toBe(v.sha256);
    };
    await check();
    expect((await runJobs(env.deps)).bytesPacked).toBe(0);

    env.deps.db.exec("DELETE FROM stored_files");
    for (const r of snapshot) env.deps.db.run("INSERT INTO stored_files (key, base_key, bytes, looked) VALUES (?, NULL, ?, ?)", r.key, r.bytes, r.looked);
    const now = stored();
    expect(await packOldVersions(env.deps)).toBe(0);
    expect(stored()).toBe(now);
    expect((await env.ok("GET", "/v1/usage", { token })).storageBytes).toBe(now);
    await check();
    await env.ok("DELETE", `/v1/documents/${ID}`, { token });
    await env.ok("DELETE", `/v1/trash/${ID}`, { token });
    await check();
    expect(await fileOf(token, copy.id)).toBeTruthy();
    expect([...env.blobs.data.keys()].filter((k) => k.startsWith("doc/"))).toHaveLength(1);
  });

  it("files that lost their document are found, and those in use are left alone", async () => {
    const { token } = await start();
    await correct(token, { title: "Lease" });
    const lost = `doc/x/${"f".repeat(64)}`;
    await env.deps.blobs.put(lost, scan);
    env.deps.db.run("INSERT INTO stored_files (key, base_key, bytes) VALUES (?, NULL, ?)", lost, scan.length);
    await dropFiles(env.deps, rows(ID).map((r) => r.blob_key));
    await runJobs(env.deps);
    expect([...env.blobs.data.keys()].filter((k) => k.startsWith("doc/")).sort()).toEqual(rows(ID).map((r) => r.blob_key).sort());
  });
});

it("the database of last week opens, with an entry for every file", () => {
  const dir = mkdtempSync(join(tmpdir(), "fs-old-"));
  const path = join(dir, "old.sqlite");
  const db = new Db(path);
  const doc = (id: string, keys: string[]) => {
    db.run("INSERT INTO documents (id, library_id, owner_account_id, folder_id, title, type, captured_at, pages, sensitivity, current_version, size_bytes, content_sha256, created_at, updated_at) VALUES (?, 'l', 'a', 'f', 't', 'other', '', 1, 'normal', 1, 1, '', '', '')", id);
    for (const [i, k] of keys.entries()) db.run("INSERT INTO document_versions (document_id, number, blob_key, size_bytes, sha256, meta, author, created_at) VALUES (?, ?, ?, 1000, '', '{}', '{}', '')", id, i + 1, k);
  };
  db.run("INSERT INTO libraries (id, kind, owner_account_id, created_at) VALUES ('l', 'personal', 'a', '')");
  db.run("INSERT INTO folders (id, library_id, name, created_at) VALUES ('f', 'l', 'x', '')");
  doc("one", ["k1"]);
  doc("two", ["k2", "k3"]);
  doc("shares", ["k3"]);
  db.exec("DROP TABLE stored_files; DELETE FROM schema_migrations WHERE version = 11");
  db.close();
  const again = new Db(path);
  expect(again.all("SELECT key, bytes, looked FROM stored_files ORDER BY key").map((r) => ({ ...(r as object) }))).toEqual([
    { key: "k1", bytes: 1000, looked: 1 },
    { key: "k2", bytes: 1000, looked: 0 },
    { key: "k3", bytes: 1000, looked: 0 },
  ]);
  again.close();
  rmSync(dir, { recursive: true, force: true });
});
