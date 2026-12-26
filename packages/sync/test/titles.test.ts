/**
 * A service that knows documents by their titles (`ProviderCapabilities.titles`): several in a folder may be called the
 * same there, while each needs a file name of its own here. With the real server: `services/server/test/phone-sync.test.ts`.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { FreedomscanCloudProvider } from "../src/providers/freedomscan-cloud.ts";
import { sameTitle } from "../src/util/paths.ts";
import { Clock, Device, fakePdf } from "./helpers.ts";
import { bodyText, bytesRes, fast, json, mockFetch } from "./mock-fetch.ts";

interface Doc {
  id: string;
  title: string;
  folder: string;
  versions: string[];
  trashedAt: string | null;
}

/** The server in short: every change is a line of its log. A file keeps the title it came with. */
class Server {
  readonly docs = new Map<string, Doc>();
  readonly folders = ["Shop", "Food"];
  private readonly log: string[] = [];
  readonly remote = mockFetch((req) => {
    const u = new URL(req.url);
    const [, id = "", rest = ""] = /^\/v1\/documents\/([^/]+)\/?(.*)$/.exec(u.pathname) ?? [];
    const doc = this.docs.get(id);
    const file = () => /filename="[^"]*"\r\ncontent-type: application\/pdf\r\n\r\n([\s\S]*?)\r\n--/i.exec(bodyText(req))![1]!;
    if (u.pathname === "/v1/folders") return json(200, this.folders.map((f) => ({ id: `F-${f}`, libraryId: "L", parentId: null, name: f, path: f, sensitive: false })));
    if (u.pathname === "/v1/sync/changes") {
      const ids = [...new Set(this.log.slice(Number(u.searchParams.get("cursor") ?? 0)))];
      return json(200, { changes: ids.map((i) => this.docs.get(i)!).map((d) => ({ documentId: d.id, kind: d.trashedAt ? "trash" : "upsert", versionNumber: d.versions.length, folderPath: d.folder, title: d.title, at: "2026-12-21T10:00:00Z" })), cursor: String(this.log.length), hasMore: false });
    }
    if (u.pathname === "/v1/documents" && req.method === "POST") {
      const meta = JSON.parse(/\{"title".*\}/.exec(bodyText(req))![0]) as { title: string; folderId: string; copy?: boolean };
      const body = file();
      const own = (!meta.copy && /%FSID:(\w+)\n/.exec(body)?.[1]) || `N${this.docs.size}`;
      if (this.docs.has(own)) return json(409, { error: { code: "conflict", message: "known", details: { id: own, trashed: this.docs.get(own)!.trashedAt !== null } } });
      return this.said(this.put(own, meta.title.replace(/ \(\d+\)$/, ""), meta.folderId.slice(2), body));
    }
    if (u.pathname.startsWith("/files/")) return bytesRes(this.docs.get(u.pathname.slice(7))!.versions.at(-1)!);
    if (!doc) return json(404, { error: { code: "not_found", message: "?" } });
    if (rest === "file") return json(200, { url: `/files/${id}`, expiresAt: "" });
    if (rest === "versions") {
      if (req.headers["if-match"] !== `"${doc.versions.length}"`) return json(409, { error: { code: "conflict", message: "newer version", details: { currentVersion: doc.versions.length } } });
      this.change(id, { versions: [...doc.versions, file()] });
    }
    if (rest === "restore") this.change(id, { trashedAt: null });
    if (req.method === "DELETE") this.change(id, { trashedAt: "2026-12-21T10:00:00Z" });
    if (req.method === "PATCH") {
      const p = JSON.parse(bodyText(req)) as { title?: string; folderId?: string };
      this.change(id, { ...(p.title ? { title: p.title } : {}), ...(p.folderId ? { folder: p.folderId.slice(2) } : {}) });
    }
    return this.said(this.docs.get(id)!);
  });

  put(id: string, title: string, folder: string, body: string): Doc {
    const doc = { id, title, folder, versions: [body], trashedAt: null };
    this.docs.set(id, doc);
    this.log.push(id);
    return doc;
  }
  change(id: string, how: Partial<Doc>): void {
    this.docs.set(id, { ...this.docs.get(id)!, ...how });
    this.log.push(id);
  }
  private said = (d: Doc) => json(200, { id: d.id, folderId: `F-${d.folder}`, folderPath: d.folder, title: d.title, capturedAt: "2026-12-21T09:00:00Z", versionNumber: d.versions.length, sizeBytes: 1, trashedAt: d.trashedAt });
}

let server: Server;
const clock = new Clock();
const device = (name: string) => new Device(new FreedomscanCloudProvider({ baseUrl: "https://home.example.org", accessToken: "S", fetch: server.remote.fetch, ...fast }), clock, name, { root: "/" });
const paths = async (d: Device) => (await d.store.all()).filter((r) => !r.trashedAt).map((r) => `${r.documentId} ${r.path}`).sort();
/** Until nobody has anything new, and what was written over there for it. */
async function settle(...devices: Device[]): Promise<string[]> {
  server.remote.calls.length = 0;
  for (const d of [...devices, ...devices]) expect((await d.sync()).errors).toEqual([]);
  return server.remote.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${new URL(c.url).pathname}`);
}
/** Two receipts of one title on a phone. */
async function two(): Promise<Device> {
  const a = device("Pixel");
  await a.create("A", "Shop/Receipt.pdf", "one");
  await a.create("B", "Shop/Receipt (2).pdf", "two");
  return a;
}

beforeEach(() => {
  server = new Server();
});

describe("titles instead of file names", () => {
  it("are what a name says without the number and the cut that a disk asks for", () => {
    expect([sameTitle("Receipt", "Receipt (2)"), sameTitle("A/B: C", "A-B- C (3)"), sameTitle("Bill (1)", "Bill (2)"), sameTitle("Receipt", "Receipts")]).toEqual([true, true, true, false]);
    const long = "合約".repeat(60);
    expect([sameTitle(long, long.slice(0, 78)), sameTitle(long, `${long.slice(0, 74)} (2)`), sameTitle(long, long.slice(0, 40))]).toEqual([true, true, false]);
    const words = "Agreement about the flat ".repeat(8).trim();
    expect([sameTitle(words, words.slice(0, 112)), sameTitle(words, words.slice(0, 60))]).toEqual([true, false]);
  });

  it("two of one title are two documents: each is sent once, and nothing is renamed on either side", async () => {
    const [a, b] = [await two(), device("iPhone")];
    expect(await settle(a, b)).toEqual(["POST /v1/documents", "POST /v1/documents"]);
    expect([...server.docs.values()].map((d) => [d.id, d.title, d.versions.length]).sort()).toEqual([["A", "Receipt", 1], ["B", "Receipt", 1]]);
    expect(await paths(a)).toEqual(["A Shop/Receipt.pdf", "B Shop/Receipt (2).pdf"]);
    // Which one has the number is each device's own business.
    expect((await b.store.all()).map((r) => r.path).sort()).toEqual(["Shop/Receipt (2).pdf", "Shop/Receipt.pdf"]);
    expect([...a.eventsOf("renamed"), ...b.eventsOf("renamed")]).toEqual([]);
    expect(await settle(a, b)).toEqual([]);
  });

  it("the second one is known by its id: changed on both sides it is kept twice, and deleted there it leaves", async () => {
    const [a, b] = [await two(), device("iPhone")];
    await settle(a, b);
    await a.edit("B", "two, signed");
    await b.edit("B", "two, paid");
    await settle(a, b);
    expect(server.docs.size).toBe(3);
    expect(await paths(a)).toHaveLength(3);
    server.change("A", { trashedAt: "2026-12-22T10:00:00Z" });
    await settle(a, b);
    for (const d of [a, b]) {
      expect((await d.record("A"))!.trashOrigin).toBe("remote");
      expect(await paths(d)).toHaveLength(2);
    }
  });

  it("another name there is followed, and its file gets a number here when that name is taken", async () => {
    const [a, b] = [await two(), device("iPhone")];
    await settle(a, b);
    server.change("B", { title: "Lunch" });
    server.put("C", "Lunch", "Shop", new TextDecoder().decode(fakePdf("C", "three")));
    expect(await settle(a, b)).toEqual([]);
    for (const d of [a, b]) expect((await paths(d)).slice(1)).toEqual(["B Shop/Lunch.pdf", "C Shop/Lunch (2).pdf"]);
    // Another folder: the files keep their names.
    for (const id of ["C", "B"]) server.change(id, { folder: "Food" });
    expect(await settle(a, b)).toEqual([]);
    for (const d of [a, b]) expect((await paths(d)).slice(1)).toEqual(["B Food/Lunch.pdf", "C Food/Lunch (2).pdf"]);
  });

  it("only another title or folder here is told there", async () => {
    const a = await two();
    await settle(a);
    const move = async (id: string, path: string) => a.store.put({ ...(await a.record(id))!, path });
    await move("B", "Shop/Receipt (7).pdf");
    expect(await settle(a)).toEqual([]);
    await move("B", "Food/Receipt.pdf");
    expect(await settle(a)).toEqual(["PATCH /v1/documents/B"]);
    expect(server.docs.get("B")).toMatchObject({ title: "Receipt", folder: "Food" });
    await move("A", "Shop/Lunch.pdf");
    expect(await settle(a)).toEqual(["PATCH /v1/documents/A"]);
    expect(server.docs.get("A")).toMatchObject({ title: "Lunch", folder: "Shop" });
    expect(await settle(a)).toEqual([]);
    expect(await paths(a)).toEqual(["A Shop/Lunch.pdf", "B Food/Receipt.pdf"]);
  });

  it("an upload that arrived before the app was stopped is taken for what it is, under its number too", async () => {
    const a = await two();
    await a.sync();
    const { remoteId: _r, remotePath: _p, syncedPath: _s, etag: _e, baseHash: _b, ...rec } = (await a.record("B"))!;
    await a.store.put({ ...rec, dirty: true, syncState: "syncing" });
    await a.store.setCursor("0");
    expect(await settle(a)).toEqual([]);
    expect([...server.docs.keys()].sort()).toEqual(["A", "B"]);
    expect(await paths(a)).toEqual(["A Shop/Receipt.pdf", "B Shop/Receipt (2).pdf"]);
    expect((await a.record("B"))!.dirty).toBe(false);
  });
});
