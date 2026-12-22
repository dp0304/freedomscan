import { describe, expect, it } from "vitest";
import { isSyncError } from "../src/errors.ts";
import { OneDriveProvider } from "../src/providers/onedrive.ts";
import { bodyText, empty, fast, json, mockFetch } from "./mock-fetch.ts";

const ME = "https://graph.microsoft.com/v1.0/me/drive";
const item = (id: string, name: string, parent: string, extra: object = {}) => ({
  id,
  name,
  size: 3,
  lastModifiedDateTime: "2026-12-21T09:00:00Z",
  eTag: `e-${id}`,
  cTag: `c-${id}`,
  parentReference: { id: parent },
  file: { hashes: { sha1Hash: "A9993E364706816ABA3E25717850C26C9CD0D89D" } },
  ...extra,
});
const folder = (id: string, name: string, parent: string) => ({ id, name, parentReference: { id: parent }, folder: { childCount: 0 }, lastModifiedDateTime: "2026-12-21T09:00:00Z" });

describe("OneDrive", () => {
  it("simple upload by app-folder path with If-Match; parses cTag and sha1", async () => {
    const { fetch, calls } = mockFetch(() => json(200, item("I1", "租約.pdf", "P")));
    const od = new OneDriveProvider({ accessToken: "T", fetch, ...fast });
    const e = await od.write("/Freedomscan/租約.pdf", new TextEncoder().encode("abc"), { ifMatch: "c-I1", contentType: "application/pdf" });
    expect(calls[0]).toMatchObject({
      method: "PUT",
      url: `${ME}/special/approot:/Freedomscan/%E7%A7%9F%E7%B4%84.pdf:/content?@microsoft.graph.conflictBehavior=replace`,
    });
    expect(calls[0]!.headers["if-match"]).toBe("c-I1");
    expect(calls[0]!.headers.authorization).toBe("Bearer T");
    expect(e).toMatchObject({ id: "I1", path: "/Freedomscan/租約.pdf", etag: "c-I1", contentHash: "sha1:a9993e364706816aba3e25717850c26c9cd0d89d", parentId: "P" });
  });

  it("create-only uses conflictBehavior=fail; 409/412 → conflict; 507 → quota_exceeded", async () => {
    let status = 409;
    const { fetch, calls } = mockFetch(() => json(status, { error: { code: status === 409 ? "nameAlreadyExists" : status === 507 ? "insufficientStorage" : "preconditionFailed", message: "m" } }));
    const od = new OneDriveProvider({ accessToken: "T", fetch, ...fast });
    expect(isSyncError(await od.write("/a.pdf", new Uint8Array(1), { ifNoneMatch: "*" }).catch((e) => e), "conflict")).toBe(true);
    expect(calls[0]!.url).toContain("conflictBehavior=fail");
    status = 412;
    expect(isSyncError(await od.write("/a.pdf", new Uint8Array(1), { ifMatch: "x" }).catch((e) => e), "conflict")).toBe(true);
    status = 507;
    expect(isSyncError(await od.write("/a.pdf", new Uint8Array(1)).catch((e) => e), "quota_exceeded")).toBe(true);
  });

  it("large files: upload session with 320 KiB-multiple chunks and no Authorization on the upload URL", async () => {
    const total = 10 * 1024 * 1024 + 5;
    const { fetch, calls } = mockFetch((req) => {
      if (req.url.endsWith("/createUploadSession")) return json(200, { uploadUrl: "https://upload.example/session1" });
      const range = req.headers["content-range"]!;
      return range.endsWith(`${total - 1}/${total}`) ? json(201, item("BIG", "big.pdf", "P", { size: total })) : json(202, { nextExpectedRanges: [] });
    });
    const od = new OneDriveProvider({ accessToken: "T", fetch, ...fast });
    const e = await od.write("/big.pdf", new Uint8Array(total));
    expect(JSON.parse(bodyText(calls[0]!))).toEqual({ item: { "@microsoft.graph.conflictBehavior": "replace" } });
    expect(calls.slice(1).map((c) => c.headers["content-range"])).toEqual([`bytes 0-10485759/${total}`, `bytes 10485760-10485764/${total}`]);
    expect(calls[1]!.headers.authorization).toBeUndefined();
    expect(e).toMatchObject({ id: "BIG", size: total });
  });

  it("move = PATCH parentReference + name (parent resolved by path)", async () => {
    const { fetch, calls } = mockFetch((req) => {
      if (req.method === "GET") return json(200, folder("W", "Work", "ROOT"));
      return json(200, item("I1", "b.pdf", "W"));
    });
    const od = new OneDriveProvider({ accessToken: "T", fetch, ...fast });
    const e = await od.move("I1", "/Work/b.pdf");
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.url).toBe(`${ME}/items/I1`);
    expect(JSON.parse(bodyText(patch))).toEqual({ parentReference: { id: "W" }, name: "b.pdf" });
    expect(e.path).toBe("/Work/b.pdf");
  });

  it("delta feed: full listing via delta pages, then incremental with folder rename and delete; 410 → resync", async () => {
    let phase = 0;
    const { fetch, calls } = mockFetch((req) => {
      const u = req.url;
      if (u === `${ME}/special/approot:/Freedomscan:`) return json(200, folder("R", "Freedomscan", "APP"));
      if (u === `${ME}/items/R/delta`) {
        return json(200, { value: [folder("R", "Freedomscan", "APP"), folder("H", "Home", "R")], "@odata.nextLink": "https://graph.microsoft.com/v1.0/next1" });
      }
      if (u === "https://graph.microsoft.com/v1.0/next1") {
        return json(200, { value: [item("A", "a.pdf", "H"), item("B", "b.pdf", "R")], "@odata.deltaLink": "https://graph.microsoft.com/v1.0/delta?token=D1" });
      }
      if (u === "https://graph.microsoft.com/v1.0/delta?token=D1") {
        phase++;
        if (phase === 1) {
          return json(200, { value: [folder("H", "住家", "R"), { id: "B", deleted: { state: "deleted" } }], "@odata.deltaLink": "https://graph.microsoft.com/v1.0/delta?token=D2" });
        }
        return json(410, { error: { code: "resyncRequired", message: "gone" } });
      }
      return empty(404);
    });
    const od = new OneDriveProvider({ accessToken: "T", root: "/Freedomscan", fetch, ...fast });
    const first = await od.changes(null);
    expect(first.full).toBe(true);
    expect(first.cursor).toBe("https://graph.microsoft.com/v1.0/delta?token=D1");
    expect(first.changes.map((c) => (c.type === "upsert" ? c.entry.path : "")).sort()).toEqual(["/Freedomscan/Home", "/Freedomscan/Home/a.pdf", "/Freedomscan/b.pdf"]);

    const next = await od.changes(first.cursor);
    const s = next.changes.map((c) => (c.type === "upsert" ? `+${c.entry.path}` : `-${c.id}:${c.path}`));
    expect(s).toEqual(["+/Freedomscan/住家", "+/Freedomscan/住家/a.pdf", "-B:/Freedomscan/b.pdf"]);
    expect(next.cursor).toBe("https://graph.microsoft.com/v1.0/delta?token=D2");

    const resync = await od.changes("https://graph.microsoft.com/v1.0/delta?token=D1");
    expect(resync.full).toBe(true);
    expect(calls.filter((c) => c.url === `${ME}/items/R/delta`)).toHaveLength(2);
  });

  it("falls back to polling when delta is not supported on the folder", async () => {
    const { fetch } = mockFetch((req) => {
      if (req.url === `${ME}/special/approot:/F:`) return json(200, folder("R", "F", "APP"));
      if (req.url.endsWith("/items/R/delta")) return json(400, { error: { code: "invalidRequest", message: "delta not supported" } });
      if (req.url.startsWith(`${ME}/special/approot:/F:/children`)) return json(200, { value: [item("A", "a.pdf", "R")] });
      return empty(404);
    });
    const od = new OneDriveProvider({ accessToken: "T", root: "/F", fetch, ...fast });
    const cs = await od.changes(null);
    expect(cs.full).toBe(true);
    expect(cs.cursor).toMatch(/^poll:/);
    expect(cs.changes).toHaveLength(1);
  });
});
