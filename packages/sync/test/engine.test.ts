/**
 * Scenario suite for the two-way sync rules (§8.9.3), the state machine (§14.3), versions
 * (§8.8.3) and trash (§8.8.5), using MemoryProvider + MemoryLocalStore.
 */
import { SYSTEM_DIR_README } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { LIBRARY_GONE } from "../src/engine/engine.ts";
import type { SyncProgress } from "../src/engine/types.ts";
import { SyncError } from "../src/errors.ts";
import type { LocalStore } from "../src/local-store.ts";
import { MemoryProvider } from "../src/providers/memory.ts";
import type { RemoteEntry, StorageProvider, WriteOptions } from "../src/types.ts";
import { Clock, Device, fakePdf, pageHashes, readDocumentId, text } from "./helpers.ts";

const ROOT = "/Freedomscan";
const remoteText = (p: MemoryProvider, path: string) => p.files()[`${ROOT}/${path}`];

describe("§8.9.3 add in the app → upload", () => {
  it("uploads a new document: local → syncing → synced, creates .freedomscan with a localized README", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock(), "iPhone", { locale: "zh-Hant" });
    await a.create("DOC1", "收件匣/租約.pdf", "lease v1");

    const report = await a.sync();

    expect(report.state).toBe("synced");
    expect(report.uploaded).toBe(1);
    expect(a.states.get("DOC1")).toEqual(["local", "syncing", "synced"]);
    expect(remoteText(provider, "收件匣/租約.pdf")).toContain("lease v1");
    const readme = remoteText(provider, ".freedomscan/README.txt")!;
    expect(readme).toContain(SYSTEM_DIR_README["zh-Hant"]);
    const rec = (await a.record("DOC1"))!;
    expect(rec).toMatchObject({ syncState: "synced", dirty: false, remotePath: "收件匣/租約.pdf" });
    expect(rec.remoteId).toBeDefined();
    expect(rec.pendingOp).toBeUndefined();
    expect(a.eventsOf("uploaded")).toEqual([{ type: "uploaded", documentId: "DOC1", path: "收件匣/租約.pdf" }]);
  });

  it("is idempotent: a second pass changes nothing", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    const writesBefore = provider.requests.filter((r) => r.op === "write").length;
    a.clearEvents();

    const report = await a.sync();

    expect(report).toMatchObject({ state: "synced", uploaded: 0, downloaded: 0, conflicts: 0, errors: [] });
    expect(a.events).toEqual([]);
    expect(provider.requests.filter((r) => r.op === "write").length).toBe(writesBefore);
  });

  it("a local edit uploads a new version and archives the previous one in .freedomscan/versions", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    await a.edit("DOC1", "v2");

    const report = await a.sync();

    expect(report.uploaded).toBe(1);
    expect(remoteText(provider, "inbox/a.pdf")).toContain("v2");
    expect(remoteText(provider, ".freedomscan/versions/DOC1/1.pdf")).toContain("v1");
    expect(await a.record("DOC1")).toMatchObject({ versionNumber: 2, syncedVersion: 2, dirty: false, syncState: "synced" });
  });

  it("propagates to a second device, which receives later edits as new versions", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock, "iPhone");
    const b = new Device(provider, clock, "Web");
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();

    await b.sync();
    expect(b.eventsOf("downloaded")).toEqual([{ type: "downloaded", documentId: "DOC1", path: "inbox/a.pdf" }]);
    expect(await b.content("DOC1")).toContain("v1");

    await b.edit("DOC1", "v2");
    await b.sync();
    await a.sync();
    expect(await a.content("DOC1")).toContain("v2");
    expect(a.eventsOf("new_version")).toHaveLength(1);
    expect((await a.record("DOC1"))!.versionNumber).toBe(2);
    expect(a.eventsOf("conflict")).toHaveLength(0);
  });
});

describe("§8.9.3 renamed or moved in the drive → follow it (same document, no duplicate)", () => {
  it("stable ids: rename is recognized by the provider file id", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    const rec = (await a.record("DOC1"))!;

    await provider.move(rec.remoteId!, `${ROOT}/inbox/Lease 2026.pdf`);
    const reads = provider.requests.filter((r) => r.op === "read").length;
    await a.sync();

    expect(await a.record("DOC1")).toMatchObject({ path: "inbox/Lease 2026.pdf", remotePath: "inbox/Lease 2026.pdf" });
    expect(a.eventsOf("renamed")).toEqual([
      { type: "renamed", documentId: "DOC1", path: "inbox/Lease 2026.pdf", fromPath: "inbox/a.pdf", detail: "inbox/a.pdf" },
    ]);
    expect(provider.requests.filter((r) => r.op === "read").length).toBe(reads); // no download for a rename
    expect(a.store.snapshot()).toHaveLength(1);
  });

  it("stable ids: move to another folder → moved event", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    await provider.move((await a.record("DOC1"))!.remoteId!, `${ROOT}/Home/a.pdf`);

    await a.sync();

    expect((await a.record("DOC1"))!.path).toBe("Home/a.pdf");
    expect(a.eventsOf("moved")).toHaveLength(1);
    expect(a.eventsOf("trashed")).toHaveLength(0);
  });

  it("path-only provider (WebDAV/S3-like): a 'new' file carrying a vanished document's id is a rename", async () => {
    const provider = new MemoryProvider({ stableIds: false });
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();

    await provider.move(`${ROOT}/inbox/a.pdf`, `${ROOT}/inbox/renamed.pdf`);
    await a.sync();

    expect(a.store.snapshot()).toHaveLength(1);
    expect(await a.record("DOC1")).toMatchObject({ path: "inbox/renamed.pdf", remoteId: `${ROOT}/inbox/renamed.pdf` });
    expect((await a.record("DOC1"))!.trashedAt).toBeUndefined();
    expect(a.eventsOf("renamed")).toHaveLength(1);
    expect(a.eventsOf("imported")).toHaveLength(0);
    expect(a.eventsOf("trashed")).toHaveLength(0);
  });

  it("path-only provider: renaming a folder moves every document inside it", async () => {
    const provider = new MemoryProvider({ stableIds: false });
    const a = new Device(provider, new Clock());
    await a.create("D1", "Work/x.pdf", "x");
    await a.create("D2", "Work/sub/y.pdf", "y");
    await a.sync();

    await provider.move(`${ROOT}/Work`, `${ROOT}/Job`);
    await a.sync();

    expect((await a.record("D1"))!.path).toBe("Job/x.pdf");
    expect((await a.record("D2"))!.path).toBe("Job/sub/y.pdf");
    expect(a.eventsOf("moved")).toHaveLength(2);
    expect(a.store.snapshot()).toHaveLength(2);
  });

  it("path-only provider: a file without an embedded id is matched by content", async () => {
    const provider = new MemoryProvider({ stableIds: false });
    const clock = new Clock();
    const a = new Device(provider, clock);
    await provider.write(`${ROOT}/scan.pdf`, fakePdf(null, "foreign"));
    await a.sync();
    const [imported] = a.store.snapshot();
    await provider.move(`${ROOT}/scan.pdf`, `${ROOT}/Archive/scan.pdf`);

    await a.sync();

    expect(a.store.snapshot()).toHaveLength(1);
    expect((await a.record(imported!.documentId))!.path).toBe("Archive/scan.pdf");
  });
});

describe("the library's folder is not there: a disk that is not connected, a folder that was renamed or deleted", () => {
  it.each([true, false])("nothing is deleted here and nothing is written there; when it is back, everything goes on (stable ids: %s)", async (stableIds) => {
    const provider = new MemoryProvider({ stableIds });
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.create("DOC1", "Inbox/a.pdf", "first");
    await a.create("DOC2", "b.pdf", "second");
    await a.sync();
    await provider.move(ROOT, "/away");
    await a.create("DOC3", "c.pdf", "third");

    // In this run of the app, and after a new start, which knows nothing of what the drive listed before.
    const later = new Device(provider, clock, "iPhone", { store: a.store });
    for (const d of [a, later, later]) {
      const report = await d.sync();
      expect(report.state).toBe("failed");
      expect(report.errors).toEqual([LIBRARY_GONE]);
      expect(a.store.snapshot().filter((r) => r.trashedAt)).toEqual([]);
      expect(Object.keys(provider.files()).some((p) => p.startsWith(ROOT))).toBe(false);
    }

    await provider.move("/away", ROOT);
    const back = await new Device(provider, clock, "iPhone", { store: a.store }).sync();
    expect(back).toMatchObject({ state: "synced", uploaded: 1, downloaded: 0, errors: [] });
    expect(a.store.snapshot().filter((r) => !r.trashedAt).map((r) => r.documentId).sort()).toEqual(["DOC1", "DOC2", "DOC3"]);
  });

  it("the user emptied it by hand, and the app's own folder is still in it: that is meant", async () => {
    const provider = new MemoryProvider({ stableIds: false });
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "a.pdf", "first");
    await a.create("DOC2", "b.pdf", "second");
    await a.sync();
    await provider.remove(`${ROOT}/a.pdf`);
    await provider.remove(`${ROOT}/b.pdf`);

    expect((await a.sync()).state).toBe("synced");
    expect(a.store.snapshot().every((r) => r.trashedAt)).toBe(true);
  });

  it("only the app's own folder was deleted: it is made again", async () => {
    const provider = new MemoryProvider({ stableIds: false });
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.create("DOC1", "a.pdf", "first");
    await a.sync();
    await provider.remove(`${ROOT}/.freedomscan`);

    expect((await new Device(provider, clock, "iPhone", { store: a.store }).sync()).state).toBe("synced");
    expect(a.store.snapshot().some((r) => r.trashedAt)).toBe(false);
    expect(remoteText(provider, ".freedomscan/README.txt")).toBeDefined();
  });
});

describe("a drive or a phone that is wrong for a moment", () => {
  it("a listing that leaves a file out: it is asked for once more before the document goes to the trash", async () => {
    const provider = new MemoryProvider({ stableIds: false, changeFeed: "poll" });
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.create("DOC1", "a.pdf", "first");
    await a.create("DOC2", "b.pdf", "second");
    await a.sync();
    const changes = provider.changes.bind(provider);
    provider.changes = async () => {
      const all = await changes(null);
      return { ...all, changes: all.changes.filter((c) => c.type !== "upsert" || c.entry.name !== "a.pdf") };
    };
    await a.sync();
    expect(a.store.snapshot().filter((r) => r.trashedAt)).toEqual([]);

    // It is the next listing that is right, and by then the file is really gone.
    provider.changes = changes;
    await provider.remove(`${ROOT}/a.pdf`);
    await a.sync();
    expect(a.store.snapshot().filter((r) => r.trashedAt).map((r) => r.documentId)).toEqual(["DOC1"]);
  });

  it("a phone whose clock is ten years ahead empties nobody's trash", async () => {
    const clock = new Clock();
    const provider = new MemoryProvider({ serverSideTrash: false, now: clock.now });
    const a = new Device(provider, clock);
    await a.create("DOC1", "a.pdf", "first");
    await a.create("DOC2", "b.pdf", "second");
    await a.sync();
    const rec = (await a.record("DOC1"))!;
    await a.store.put({ ...rec, trashedAt: clock.now().toISOString(), trashOrigin: "local" });
    await a.sync();
    const trashed = () => Object.keys(provider.files()).filter((p) => p.includes("/trash/"));
    expect(trashed()).toHaveLength(1);

    const ahead = new Clock(new Date("2036-12-21T10:00:00Z"));
    const b = new Device(provider, ahead, "Pixel", { store: a.store });
    expect((await b.sync()).state).toBe("synced");
    expect(trashed()).toHaveLength(1);
    expect(await a.content("DOC1")).toContain("first");

    // Thirty days later for everybody.
    clock.advanceDays(31);
    await new Device(provider, clock, "iPhone", { store: a.store }).sync();
    expect(trashed()).toEqual([]);
    expect(await a.record("DOC1")).toBeNull();
  });
});

describe("drives that know files only by their path: who is at a path is told by the file", () => {
  const pathIds = () => new MemoryProvider({ stableIds: false });

  it("two documents exchanged their names", async () => {
    const provider = pathIds();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "one.pdf", "first");
    await a.create("DOC2", "two.pdf", "second");
    await a.sync();
    await provider.move(`${ROOT}/one.pdf`, `${ROOT}/x.pdf`);
    await provider.move(`${ROOT}/two.pdf`, `${ROOT}/one.pdf`);
    await provider.move(`${ROOT}/x.pdf`, `${ROOT}/two.pdf`);

    await a.sync();

    expect(a.store.snapshot().map((r) => [r.documentId, r.path, r.versionNumber, r.trashedAt])).toEqual([
      ["DOC2", "one.pdf", 1, undefined],
      ["DOC1", "two.pdf", 1, undefined],
    ]);
    expect(await a.content("DOC1")).toContain("first");
    expect(await a.content("DOC2")).toContain("second");
    expect(Object.keys(provider.files()).filter((p) => p.endsWith(".pdf"))).toHaveLength(2);
  });

  it("deleted and scanned again under the same name: a new document, the old one is in the trash", async () => {
    const provider = pathIds();
    const [a, b] = [new Device(provider, new Clock()), new Device(provider, new Clock(), "Pixel")];
    await a.create("DOC1", "lease.pdf", "blurred");
    await a.sync();
    await b.sync();
    await a.store.put({ ...(await a.record("DOC1"))!, trashedAt: a.clock.now().toISOString(), trashOrigin: "local" });
    await a.sync();
    await a.create("DOC2", "lease.pdf", "sharp");
    await a.sync();

    await b.sync();

    expect(await b.record("DOC1")).toMatchObject({ trashOrigin: "remote", versionNumber: 1 });
    expect(await b.content("DOC1")).toContain("blurred");
    expect(await b.record("DOC2")).toMatchObject({ path: "lease.pdf", syncState: "synced" });
    expect(await b.content("DOC2")).toContain("sharp");
  });

  it("another document has the place, and this one was changed here: both stay", async () => {
    const provider = pathIds();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "lease.pdf", "v1");
    await a.sync();
    await provider.write(`${ROOT}/lease.pdf`, fakePdf("DOC2", "somebody else's"));
    await a.edit("DOC1", "v2 edited here");

    await a.sync();
    await a.sync();

    expect((await a.record("DOC1"))!.trashedAt).toBeUndefined();
    const texts = Object.entries(provider.files()).filter(([p]) => p.endsWith(".pdf") && !p.includes(".freedomscan"));
    expect(texts.map(([, t]) => t).join()).toMatch(/somebody else's/);
    expect(texts.map(([, t]) => t).join()).toMatch(/v2 edited here/);
    expect(a.store.snapshot().filter((r) => !r.trashedAt)).toHaveLength(2);
  });

  it("a duplicate that is renamed stays the document it was", async () => {
    const provider = pathIds();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "a.pdf", "v1");
    await a.sync();
    await provider.write(`${ROOT}/a copy.pdf`, fakePdf("DOC1", "v1"));
    await a.sync();
    const copy = a.store.snapshot().find((r) => r.path === "a copy.pdf")!;
    await provider.move(`${ROOT}/a copy.pdf`, `${ROOT}/b.pdf`);

    await a.sync();

    expect(await a.record(copy.documentId)).toMatchObject({ path: "b.pdf", syncState: "synced" });
    expect(a.store.snapshot()).toHaveLength(2);
  });

  it("trashed here, restored by another device: the same document is back", async () => {
    const provider = pathIds();
    const [a, b] = [new Device(provider, new Clock()), new Device(provider, new Clock(), "Pixel")];
    await a.create("DOC1", "lease.pdf", "v1");
    await a.sync();
    await b.sync();
    await a.store.put({ ...(await a.record("DOC1"))!, trashedAt: a.clock.now().toISOString(), trashOrigin: "local" });
    await a.sync();
    await b.sync();
    const back = (await b.record("DOC1"))!;
    delete back.trashedAt;
    await b.store.put(back);
    await b.sync();

    await a.sync();

    expect(a.store.snapshot().map((r) => [r.documentId, r.path, r.trashedAt])).toEqual([["DOC1", "lease.pdf", undefined]]);
  });
});

describe("§8.9.3 deleted in the drive → trash for 30 days (§8.8.5)", () => {
  it("moves the document to the local trash, keeps the bytes, purges only after 30 days", async () => {
    const clock = new Clock();
    const provider = new MemoryProvider({ now: clock.now });
    const a = new Device(provider, clock);
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    await provider.remove((await a.record("DOC1"))!.remoteId!);

    await a.sync();
    const rec = (await a.record("DOC1"))!;
    expect(rec.trashedAt).toBe(clock.now().toISOString());
    expect(rec.trashOrigin).toBe("remote");
    expect(await a.content("DOC1")).toContain("v1");
    expect(a.eventsOf("trashed")).toEqual([
      { type: "trashed", documentId: "DOC1", path: "inbox/a.pdf", detail: "deleted in storage" },
    ]);

    clock.advanceDays(29);
    await a.sync();
    expect(await a.record("DOC1")).not.toBeNull();

    clock.advanceDays(2);
    await a.sync();
    expect(await a.record("DOC1")).toBeNull();
    expect(await a.store.readFile("DOC1")).toBeNull();
  });

  it("restoring it in the drive's trash brings it back", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    const id = (await a.record("DOC1"))!.remoteId!;
    await provider.remove(id);
    await a.sync();

    provider.restore(id);
    await a.sync();

    const rec = (await a.record("DOC1"))!;
    expect(rec.trashedAt).toBeUndefined();
    expect(rec.remoteTrashed).toBe(false);
    expect(a.events.some((e) => e.type === "downloaded" && e.detail === "restored")).toBe(true);
  });

  it("restored in the drive after it was deleted for good here: its file comes in again", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    const id = (await a.record("DOC1"))!.remoteId!;
    await provider.remove(id);
    await a.sync();
    const readFile = a.store.readFile.bind(a.store);
    let gone = true;
    a.store.readFile = async (doc) => (gone ? null : readFile(doc));
    const writeFile = a.store.writeFile.bind(a.store);
    a.store.writeFile = async (doc, bytes) => {
      gone = false;
      return writeFile(doc, bytes);
    };

    provider.restore(id);
    expect((await a.sync()).downloaded).toBe(1);

    expect(await a.content("DOC1")).toContain("v1");
    expect(await a.record("DOC1")).toMatchObject({ syncState: "synced", dirty: false, versionNumber: 1 });
  });

  it("deleted remotely while edited locally: the edit is uploaded again, nothing is lost", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    await provider.remove((await a.record("DOC1"))!.remoteId!);
    await a.edit("DOC1", "v2 local edit");

    await a.sync();

    expect((await a.record("DOC1"))!.trashedAt).toBeUndefined();
    expect(remoteText(provider, "inbox/a.pdf")).toContain("v2 local edit");
  });
});

describe("§8.9.3 another program changed the PDF → new version, re-OCR changed pages only", () => {
  it("stores a new version, archives the old one and reports changedPages", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock(), "iPhone", { pageHashes });
    await a.create("DOC1", "inbox/a.pdf", ["page one", "page two", "page three"]);
    await a.sync();

    await provider.write(`${ROOT}/inbox/a.pdf`, fakePdf("DOC1", ["page one", "page TWO edited", "page three", "page four"]));
    await a.sync();

    expect(a.eventsOf("new_version")).toEqual([
      { type: "new_version", documentId: "DOC1", path: "inbox/a.pdf", detail: "version 2", changedPages: [2, 4] },
    ]);
    expect(await a.content("DOC1")).toContain("page TWO edited");
    expect(remoteText(provider, ".freedomscan/versions/DOC1/1.pdf")).toContain("page two");
    expect(await a.record("DOC1")).toMatchObject({ versionNumber: 2, dirty: false, syncState: "synced" });
  });

  it("an etag change without a content change is not a new version", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "same");
    await a.sync();
    await provider.write(`${ROOT}/inbox/a.pdf`, fakePdf("DOC1", "same")); // touched, identical bytes

    await a.sync();

    expect(a.eventsOf("new_version")).toHaveLength(0);
    expect((await a.record("DOC1"))!.versionNumber).toBe(1);
  });
});

describe("§8.9.3 user dropped new files into the folder → import", () => {
  it("imports PDFs and images, ignores junk and sidecars", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await provider.write(`${ROOT}/inbox/scan.pdf`, fakePdf(null, "from scanner"));
    await provider.write(`${ROOT}/inbox/photo.JPG`, new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]));
    await provider.write(`${ROOT}/inbox/.DS_Store`, new Uint8Array([1]));
    await provider.write(`${ROOT}/inbox/~$draft.pdf`, new Uint8Array([1]));
    await provider.write(`${ROOT}/inbox/notes.json`, new Uint8Array([123, 125]));

    const report = await a.sync();

    const imported = a.eventsOf("imported").map((e) => e.path).sort();
    expect(imported).toEqual(["inbox/photo.JPG", "inbox/scan.pdf"]);
    expect(report.downloaded).toBe(2);
    expect(a.store.snapshot().every((r) => r.syncState === "synced" && !r.dirty)).toBe(true);
  });

  it("a PDF from another Freedomscan device keeps its embedded document id", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await provider.write(`${ROOT}/Tax/2026/w2.pdf`, fakePdf("01JFZ6Q8K3V5W7X9Y2Z4A6B8C0", "w-2"));

    await a.sync();

    expect(a.eventsOf("downloaded")).toEqual([
      { type: "downloaded", documentId: "01JFZ6Q8K3V5W7X9Y2Z4A6B8C0", path: "Tax/2026/w2.pdf" },
    ]);
  });

  it("a PDF that could not be looked at waits for the next pass instead of becoming a second document", async () => {
    const provider = new MemoryProvider();
    let awake = false;
    const a = new Device(provider, new Clock(), "Android", {
      readDocumentId: async (pdf) => {
        if (!awake) throw new SyncError("server", "the reader is not running");
        return readDocumentId(pdf);
      },
    });
    await provider.write(`${ROOT}/Tax/2026/w2.pdf`, fakePdf("01JFZ6Q8K3V5W7X9Y2Z4A6B8C0", "w-2"));

    await a.sync();
    expect(a.store.snapshot()).toEqual([]);

    awake = true;
    await a.sync();
    expect(a.store.snapshot().map((r) => r.documentId)).toEqual(["01JFZ6Q8K3V5W7X9Y2Z4A6B8C0"]);
  });

  it("a duplicated document in the drive becomes its own document (id derived identically on every device)", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock);
    const b = new Device(provider, clock, "Web");
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    await b.sync();
    await provider.copy(`${ROOT}/inbox/a.pdf`, `${ROOT}/inbox/a copy.pdf`);

    await a.sync();
    await b.sync();

    const idA = a.eventsOf("imported")[0]!.documentId;
    const idB = b.eventsOf("imported")[0]!.documentId;
    expect(idA).toBe(idB);
    expect(idA).toMatch(/^DOC1-[0-9a-f]{12}$/);
    expect(a.eventsOf("imported")[0]!.detail).toBe("copy_of:DOC1");
  });

  it("fullRescan finds files the change feed never reported (limited-scope picker flow)", async () => {
    const provider = new MemoryProvider({ limitedScope: true });
    const a = new Device(provider, new Clock());
    await a.sync();
    // Simulate a file that became visible without a change entry (picked via Google Picker).
    const hidden = new MemoryProvider({ limitedScope: true });
    await hidden.write(`${ROOT}/picked.pdf`, fakePdf(null, "picked"));
    const wrapped: StorageProvider = Object.create(provider) as StorageProvider;
    wrapped.changes = async (cursor) => (cursor === null ? hidden.changes(null) : provider.changes(cursor));
    wrapped.read = (id) => hidden.read(id);
    const b = new Device(wrapped, new Clock(), "iPhone", { store: a.store, initLibrary: false });

    await b.sync({ fullRescan: true });

    expect(b.eventsOf("imported").map((e) => e.path)).toEqual(["picked.pdf"]);
  });
});

describe("§8.9.3 both sides changed → keep both, localized conflict name", () => {
  it("keeps both versions; the remote one is saved as '名稱（衝突 2026-12-21 iPad）.pdf'", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock, "iPhone", { locale: "zh-Hant" });
    const b = new Device(provider, clock, "iPad", { locale: "zh-Hant" });
    await a.create("DOC1", "住家/租約.pdf", "v1");
    await a.sync();
    await b.sync();

    await a.edit("DOC1", "edited on iPhone");
    await a.sync();
    await b.edit("DOC1", "edited on iPad");
    const report = await b.sync();

    const conflictPath = "住家/租約（衝突 2026-12-21 iPad）.pdf";
    expect(report.conflicts).toBe(1);
    expect(report.state).toBe("conflict");
    expect(b.eventsOf("conflict")).toHaveLength(1);
    expect(b.eventsOf("conflict")[0]).toMatchObject({ path: conflictPath, detail: "DOC1" });
    // Both versions exist in storage and on the device.
    expect(remoteText(provider, "住家/租約.pdf")).toContain("edited on iPad");
    expect(remoteText(provider, conflictPath)).toContain("edited on iPhone");
    const copy = b.store.snapshot().find((r) => r.path === conflictPath)!;
    expect(copy).toMatchObject({ conflictOf: "DOC1", syncState: "conflict", dirty: false });
    expect(await b.content(copy.documentId)).toContain("edited on iPhone");
    expect((await b.record("DOC1"))!.syncState).toBe("conflict");

    // The other device converges: gets the iPad version + the conflict copy (same id).
    await a.sync();
    expect(await a.content("DOC1")).toContain("edited on iPad");
    expect(await a.content(copy.documentId)).toContain("edited on iPhone");

    // The user resolves → synced (§14.3 Conflict → Synced).
    await b.engine.resolveConflict(copy.documentId);
    expect(await b.engine.stateOf("DOC1")).toBe("synced");
    expect(await b.engine.stateOf(copy.documentId)).toBe("synced");
  });

  it.each([
    ["en", "Lease (conflict 2026-12-21 iPad).pdf"],
    ["ja", "Lease（競合 2026-12-21 iPad）.pdf"],
    ["de", "Lease (Konflikt 2026-12-21 iPad).pdf"],
  ] as const)("conflict copy name in %s", async (locale, expected) => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock, "iPhone");
    const b = new Device(provider, clock, "iPad", { locale });
    await a.create("DOC1", "Lease.pdf", "v1");
    await a.sync();
    await b.sync();
    await a.edit("DOC1", "a");
    await a.sync();
    await b.edit("DOC1", "b");
    await b.sync();
    expect(b.eventsOf("conflict")[0]!.path).toBe(expected);
  });

  it("a race inside the push (remote changed between pull and upload) is a conflict, not an overwrite", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.create("DOC1", "a.pdf", "v1");
    await a.sync();
    await a.edit("DOC1", "local edit");
    // Another client writes right after our pull: hook the first archive copy.
    const copy = provider.copy.bind(provider);
    let raced = false;
    provider.copy = async (src: string, to: string) => {
      if (!raced) {
        raced = true;
        await provider.write(`${ROOT}/a.pdf`, fakePdf("DOC1", "other client"));
      }
      return copy(src, to);
    };

    await a.sync();

    const files = provider.files();
    expect(Object.values(files).some((t) => t.includes("other client"))).toBe(true);
    expect(files[`${ROOT}/a.pdf`]).toContain("local edit");
    expect(a.eventsOf("conflict")).toHaveLength(1);
  });
});

describe("§8.9.3 offline → keep working, sync later", () => {
  it("marks the queue offline and uploads once back online", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.sync();
    await a.create("DOC1", "a.pdf", "v1");
    provider.setOffline(true);

    const offline = await a.sync();
    expect(offline.state).toBe("offline");
    expect(offline.pending).toBe(1);
    expect(await a.record("DOC1")).toMatchObject({ syncState: "offline", dirty: true });
    expect(a.engine.state).toBe("offline");

    provider.setOffline(false);
    const online = await a.sync();
    expect(online.state).toBe("synced");
    expect(await a.record("DOC1")).toMatchObject({ syncState: "synced", dirty: false });
    expect(remoteText(provider, "a.pdf")).toContain("v1");
  });

  it("does not advance the change cursor when the pass is interrupted", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.sync();
    const cursor = await a.store.getCursor();
    await provider.write(`${ROOT}/new.pdf`, fakePdf(null, "x"));
    provider.failNext(new SyncError("offline", "dropped"), { op: "read" });

    const r = await a.sync();

    expect(r.state).toBe("offline");
    expect(await a.store.getCursor()).toBe(cursor);
    await a.sync();
    expect(a.eventsOf("imported")).toHaveLength(1);
  });
});

describe("§8.9.3 storage full → stop uploading, suggest cleanup", () => {
  it("stops uploads and emits quota_exceeded with large files, duplicates and old versions", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.create("BIG", "big.pdf", "x".repeat(4000));
    await a.create("DUP1", "dup-1.pdf", "same");
    await a.sync();
    await a.edit("BIG", "y".repeat(4000)); // creates an archived version
    await a.sync();
    // A byte-identical copy (dup detection is by content hash).
    const dupBytes = (await a.store.readFile("DUP1"))!;
    await a.store.writeFile("DUP2", dupBytes);
    const dupRec = (await a.record("DUP1"))!;
    await a.store.put({ ...dupRec, documentId: "DUP2", path: "dup-2.pdf", remoteId: undefined, remotePath: undefined, etag: undefined, dirty: true, syncState: "local" });
    await a.create("NEW1", "new-1.pdf", "n".repeat(2000));
    await a.create("NEW2", "new-2.pdf", "m".repeat(2000));
    const used = (await provider.quota()).usedBytes;
    provider.quotaBytes = used + 10; // nothing pending fits
    a.clearEvents();

    const report = await a.sync();

    expect(report.state).toBe("failed");
    const q = a.eventsOf("quota_exceeded");
    expect(q).toHaveLength(1);
    expect(q[0]!.pendingCount).toBe(3);
    const kinds = q[0]!.suggestions!.map((s) => s.kind);
    expect(kinds).toEqual(["large_files", "duplicates", "old_versions"]);
    const dups = q[0]!.suggestions!.find((s) => s.kind === "duplicates")!;
    expect(dups.documentIds).toEqual(["DUP2"]);
    const versions = q[0]!.suggestions!.find((s) => s.kind === "old_versions")!;
    expect(versions.paths).toEqual([".freedomscan/versions/BIG/1.pdf"]);
    for (const id of ["NEW1", "NEW2", "DUP2"]) {
      expect(await a.record(id)).toMatchObject({ syncState: "failed", dirty: true, lastError: expect.stringMatching(/^quota_exceeded/) });
    }
    // Nothing was deleted.
    expect(remoteText(provider, "big.pdf")).toContain("y");
    expect(a.eventsOf("trashed")).toHaveLength(0);

    provider.quotaBytes = null;
    const after = await a.sync();
    expect(after.state).toBe("synced");
    expect(after.uploaded).toBe(3);
  });
});

describe("§8.9.3 / §13.17 sign-in expired", () => {
  it("emits auth_expired with the number of waiting documents, then recovers", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.sync();
    await a.create("D1", "a.pdf", "1");
    await a.create("D2", "b.pdf", "2");
    await a.create("D3", "c.pdf", "3");
    provider.setAuthExpired(true);

    const report = await a.sync();

    expect(report.state).toBe("failed");
    expect(a.eventsOf("auth_expired")).toHaveLength(1);
    expect(a.eventsOf("auth_expired")[0]!.pendingCount).toBe(3);
    expect((await a.record("D1"))!.syncState).toBe("failed");

    provider.setAuthExpired(false);
    const ok = await a.sync();
    expect(ok.uploaded).toBe(3);
    expect(ok.state).toBe("synced");
  });
});

describe("§8.8.3 version retention", () => {
  it("keeps the last N versions or anything younger than maxAgeDays", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock, "iPhone", { versionRetention: { keepLast: 2, maxAgeDays: 30 } });
    await a.create("DOC1", "a.pdf", "v1");
    await a.sync();
    for (let v = 2; v <= 6; v++) {
      clock.advanceDays(40);
      await a.edit("DOC1", `v${v}`);
      await a.sync();
    }
    const names = provider
      .entries()
      .filter((e) => e.path.startsWith(`${ROOT}/.freedomscan/versions/DOC1/`))
      .map((e) => e.name)
      .sort();
    // Versions 1..5 were archived; each is 40 days older than the next → only the last 2 survive.
    expect(names).toEqual(["4.pdf", "5.pdf"]);
    expect(remoteText(provider, "a.pdf")).toContain("v6");
  });
});

describe("crash safety: idempotent re-runs (upload temp → verify → rename / journal)", () => {
  /** Performs the remote write, then "crashes" (throws) before the engine can record it. */
  function crashAfterWrite(provider: MemoryProvider, times = 1) {
    const write = provider.write.bind(provider);
    let left = times;
    provider.write = async (path: string, bytes: Uint8Array, opts?: WriteOptions): Promise<RemoteEntry> => {
      const entry = await write(path, bytes, opts);
      if (!path.includes("/.freedomscan/") && left-- > 0) throw new Error("process killed");
      return entry;
    };
  }

  it("a new upload that landed before the crash is adopted (no duplicate, no conflict)", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.create("DOC1", "a.pdf", "v1");
    crashAfterWrite(provider);
    await a.sync();
    expect((await a.record("DOC1"))!.pendingOp).toBeDefined(); // journal survived

    // "Restart": a fresh engine instance over the same store.
    const restarted = new Device(provider, clock, "iPhone", { store: a.store });
    const report = await restarted.sync();

    expect(report.state).toBe("synced");
    expect(restarted.eventsOf("conflict")).toHaveLength(0);
    expect(restarted.eventsOf("imported")).toHaveLength(0);
    expect(Object.keys(provider.files()).filter((p) => !p.includes(".freedomscan"))).toEqual([`${ROOT}/a.pdf`]);
    expect(await restarted.record("DOC1")).toMatchObject({ dirty: false, syncState: "synced" });
    expect((await restarted.record("DOC1"))!.pendingOp).toBeUndefined();
  });

  it("an update that landed before the crash is adopted, not treated as a conflict", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.create("DOC1", "a.pdf", "v1");
    await a.sync();
    await a.edit("DOC1", "v2");
    crashAfterWrite(provider);
    await a.sync();

    const restarted = new Device(provider, clock, "iPhone", { store: a.store });
    await restarted.sync();

    expect(restarted.eventsOf("conflict")).toHaveLength(0);
    expect(restarted.eventsOf("new_version")).toHaveLength(0);
    expect(await restarted.record("DOC1")).toMatchObject({ dirty: false, syncState: "synced", versionNumber: 2 });
    expect(remoteText(provider, "a.pdf")).toContain("v2");
  });

  it("non-atomic providers: stages in .freedomscan/tmp, verifies, moves; reuses the staged file after a crash", async () => {
    const provider = new MemoryProvider({ atomicWrites: false, stableIds: false });
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.sync();
    await a.create("DOC1", "inbox/a.pdf", "v1");
    provider.failNext(new SyncError("offline", "connection dropped"), { op: "move" });

    const first = await a.sync();
    expect(first.state).toBe("offline");
    const staged = Object.keys(provider.files()).filter((p) => p.includes("/.freedomscan/tmp/"));
    expect(staged).toHaveLength(1);
    expect(Object.keys(provider.files())).not.toContain(`${ROOT}/inbox/a.pdf`); // never a partial file in place

    const writes = provider.requests.filter((r) => r.op === "write").length;
    await a.sync();
    expect(provider.requests.filter((r) => r.op === "write").length).toBe(writes); // staged upload reused
    expect(remoteText(provider, "inbox/a.pdf")).toContain("v1");
    expect(Object.keys(provider.files()).filter((p) => p.includes("/.freedomscan/tmp/"))).toEqual([]);
  });

  it("a corrupted download never replaces local bytes", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "a.pdf", "good");
    await a.sync();
    await provider.write(`${ROOT}/a.pdf`, fakePdf("DOC1", "newer"));
    const read = provider.read.bind(provider);
    provider.read = async (id: string) => (await read(id)).slice(0, 5); // truncated transfer

    const r = await a.sync();

    expect(r.state).toBe("failed");
    expect(await a.content("DOC1")).toContain("good");
    provider.read = read;
    await a.sync();
    expect(await a.content("DOC1")).toContain("newer");
  });
});

describe("a place that is taken by something without a record", () => {
  it("a new file gets a free name beside it, here and in the drive", async () => {
    const provider = new MemoryProvider();
    const [a, b] = [new Device(provider, new Clock()), new Device(provider, new Clock(), "Pixel")];
    await a.create("DOC1", "Home/scan.pdf", "from the other phone");
    await a.sync();
    // A scan of the same name is being saved on this one.
    (b.store as LocalStore).taken = async (path, id) => path === "Home/scan.pdf" && id !== "DOC2";

    await b.sync();

    expect((await b.record("DOC1"))!.path).toBe("Home/scan (2).pdf");
    expect(remoteText(provider, "Home/scan (2).pdf")).toContain("from the other phone");
    await b.create("DOC2", "Home/scan.pdf", "from this one");
    await b.sync();
    expect(remoteText(provider, "Home/scan.pdf")).toContain("from this one");
    await a.sync();
    expect((await a.record("DOC1"))!.path).toBe("Home/scan (2).pdf");
  });
});

describe("app-side trash, restore and moves", () => {
  it("trash in the app → provider trash; restore in the app → back in storage", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.create("DOC1", "a.pdf", "v1");
    await a.sync();
    const rec = (await a.record("DOC1"))!;
    await a.store.put({ ...rec, trashedAt: clock.now().toISOString(), trashOrigin: "local" });

    await a.sync();
    expect(provider.files()[`${ROOT}/a.pdf`]).toBeUndefined();
    expect(provider.trashed().map((e) => e.path)).toContain(`${ROOT}/a.pdf`);
    expect(a.eventsOf("trashed")).toHaveLength(0); // our own action is not reported back

    const trashed = (await a.record("DOC1"))!;
    delete trashed.trashedAt;
    await a.store.put(trashed);
    await a.sync();
    expect(remoteText(provider, "a.pdf")).toContain("v1");
  });

  it("providers without a (30-day) trash: moves to .freedomscan/trash/<date>/ and purges after 30 days", async () => {
    const clock = new Clock();
    const provider = new MemoryProvider({ serverSideTrash: false, now: clock.now });
    const a = new Device(provider, clock);
    await a.create("DOC1", "Work/a.pdf", "v1");
    await a.sync();
    const rec = (await a.record("DOC1"))!;
    await a.store.put({ ...rec, trashedAt: clock.now().toISOString(), trashOrigin: "local" });

    await a.sync();
    expect(remoteText(provider, ".freedomscan/trash/2026-12-21/Work/a.pdf")).toContain("v1");
    expect(provider.files()[`${ROOT}/Work/a.pdf`]).toBeUndefined();

    clock.advanceDays(31);
    await a.sync();
    expect(await a.record("DOC1")).toBeNull();
    expect(Object.keys(provider.files()).some((p) => p.includes("/.freedomscan/trash/"))).toBe(false);
  });

  it("a short provider trash (e.g. 10 days) is not trusted for the 30-day promise", async () => {
    const provider = new MemoryProvider({ serverSideTrash: true, trashRetentionDays: 10 });
    const clock = new Clock();
    const a = new Device(provider, clock);
    await a.create("DOC1", "a.pdf", "v1");
    await a.sync();
    const rec = (await a.record("DOC1"))!;
    await a.store.put({ ...rec, trashedAt: clock.now().toISOString(), trashOrigin: "local" });
    await a.sync();
    expect(remoteText(provider, ".freedomscan/trash/2026-12-21/a.pdf")).toContain("v1");
  });

  it("move in the app → moved in storage (never overwriting an existing file)", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "inbox/a.pdf", "v1");
    await a.sync();
    await provider.write(`${ROOT}/Home/a.pdf`, fakePdf(null, "someone else's file"));
    await a.sync(); // imports the other file
    const rec = (await a.record("DOC1"))!;
    await a.store.put({ ...rec, path: "Home/a.pdf" }); // collides locally and remotely

    await a.sync();

    const moved = (await a.record("DOC1"))!;
    expect(moved.path).toBe("Home/a (2).pdf");
    expect(remoteText(provider, "Home/a (2).pdf")).toContain("v1");
    expect(remoteText(provider, "Home/a.pdf")).toContain("someone else's file");
  });

  it("a different file already at the upload path is never overwritten", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.sync();
    await a.create("DOC1", "a.pdf", "mine");
    await provider.write(`${ROOT}/a.pdf`, fakePdf("OTHER", "theirs")); // appears after our pull

    const pass = provider.changes.bind(provider);
    let first = true;
    provider.changes = async (c) => {
      // Hide the new file from this pass's pull to force the race into the push.
      const cs = await pass(c);
      if (first) {
        first = false;
        cs.changes = cs.changes.filter((ch) => !(ch.type === "upsert" && ch.entry.path.endsWith("/a.pdf")));
      }
      return cs;
    };
    await a.sync();

    expect(remoteText(provider, "a.pdf")).toContain("theirs");
    expect(remoteText(provider, "a (2).pdf")).toContain("mine");
    expect((await a.record("DOC1"))!.path).toBe("a (2).pdf");
  });
});

describe("limits and robustness", () => {
  it("a file over the provider limit fails alone; others still sync", async () => {
    const provider = new MemoryProvider({ maxFileBytes: 100 });
    const a = new Device(provider, new Clock());
    await a.create("BIG", "big.pdf", "z".repeat(500));
    await a.create("SMALL", "small.pdf", "ok");

    const report = await a.sync();

    expect(report.state).toBe("failed");
    expect(report.uploaded).toBe(1);
    expect((await a.record("BIG"))!.syncState).toBe("failed");
    expect((await a.record("BIG"))!.lastError).toMatch(/^too_large/);
    expect(a.eventsOf("failed")[0]).toMatchObject({ documentId: "BIG" });
    expect((await a.record("SMALL"))!.syncState).toBe("synced");
  });

  it("concurrent syncOnce calls share a single pass", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "a.pdf", "v1");
    const [r1, r2] = await Promise.all([a.sync(), a.sync()]);
    expect(r1).toBe(r2);
    expect(r1.uploaded).toBe(1);
  });

  it("tells how far it is: documents to send, then files to fetch on the next device", async () => {
    const provider = new MemoryProvider();
    const clock = new Clock();
    const a = new Device(provider, clock);
    for (const n of [1, 2, 3]) await a.create(`DOC${n}`, `inbox/${n}.pdf`, `page ${n}`);
    const seen: string[] = [];
    const onProgress = (p: SyncProgress) => void seen.push(`${p.direction} ${p.done}/${p.total}`);

    await a.sync({ onProgress });
    expect(seen).toEqual(["up 0/3", "up 1/3", "up 2/3", "up 3/3"]);
    // Nothing to do: nothing to tell.
    seen.length = 0;
    await a.sync({ onProgress });
    expect(seen).toEqual([]);

    await provider.write(`${ROOT}/inbox/.DS_Store`, new Uint8Array([1]));
    await new Device(provider, clock, "iPad").sync({
      onProgress: (p) => {
        onProgress(p);
        throw new Error("the screen is gone");
      },
    });
    expect(seen).toEqual(["down 0/3", "down 1/3", "down 2/3", "down 3/3"]);
  });

  it("a broken listener does not break sync", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    a.engine.on(() => {
      throw new Error("listener bug");
    });
    await a.create("DOC1", "a.pdf", "v1");
    expect((await a.sync()).uploaded).toBe(1);
  });

  it("stateOf reports per-document state", async () => {
    const provider = new MemoryProvider();
    const a = new Device(provider, new Clock());
    await a.create("DOC1", "a.pdf", "v1");
    expect(await a.engine.stateOf("DOC1")).toBe("local");
    await a.sync();
    expect(await a.engine.stateOf("DOC1")).toBe("synced");
    expect(await a.engine.stateOf("missing")).toBe("local");
    expect(text(await a.store.readFile("DOC1"))).toContain("v1");
  });
});
