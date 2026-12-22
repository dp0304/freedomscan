import { describe, expect, it } from "vitest";
import { isSyncError } from "../src/errors.ts";
import { DropboxProvider, dropboxApiArg } from "../src/providers/dropbox.ts";
import { dropboxContentHash } from "../src/util/hash.ts";
import { bodyText, bytesRes, fast, json, mockFetch } from "./mock-fetch.ts";

const file = (path: string, id: string, rev: string, size = 3, hash = "h") => ({
  ".tag": "file",
  id,
  name: path.split("/").pop(),
  path_display: path,
  path_lower: path.toLowerCase(),
  size,
  server_modified: "2026-12-21T09:00:00Z",
  rev,
  content_hash: hash,
});

describe("Dropbox", () => {
  it("escapes non-ASCII in Dropbox-API-Arg", () => {
    expect(dropboxApiArg({ path: "/住家/a.pdf" })).toBe('{"path":"/\\u4f4f\\u5bb6/a.pdf"}');
  });

  it("upload: update mode with rev, strict conflict, ASCII-safe header; parses metadata", async () => {
    const bytes = new TextEncoder().encode("pdf");
    const hash = await dropboxContentHash(bytes);
    const { fetch, calls } = mockFetch(() => json(200, { ...file("/Freedomscan/租約.pdf", "id:1", "r2", 3, hash), ".tag": undefined }));
    const dbx = new DropboxProvider({ accessToken: "T", fetch, ...fast });
    const e = await dbx.write("/Freedomscan/租約.pdf", bytes, { ifMatch: "r1" });
    const req = calls[0]!;
    expect(req.url).toBe("https://content.dropboxapi.com/2/files/upload");
    expect(req.headers.authorization).toBe("Bearer T");
    expect(req.headers["content-type"]).toBe("application/octet-stream");
    expect(/^[\x20-\x7e]+$/.test(req.headers["dropbox-api-arg"]!)).toBe(true);
    expect(JSON.parse(req.headers["dropbox-api-arg"]!)).toEqual({
      path: "/Freedomscan/租約.pdf",
      mode: { ".tag": "update", update: "r1" },
      autorename: false,
      mute: true,
      strict_conflict: true,
    });
    expect(e).toMatchObject({ id: "id:1", path: "/Freedomscan/租約.pdf", etag: "r2", size: 3, kind: "file", contentHash: `dropbox:${hash}` });
  });

  it("large files go through an upload session in 4 MiB-multiple chunks", async () => {
    const { fetch, calls } = mockFetch((req) => {
      if (req.url.endsWith("/start")) return json(200, { session_id: "S" });
      if (req.url.endsWith("/append_v2")) return json(200, null);
      return json(200, file("/big.pdf", "id:9", "r1", 10));
    });
    const dbx = new DropboxProvider({ accessToken: "T", fetch, uploadChunkBytes: 4, ...fast });
    await dbx.write("/big.pdf", new Uint8Array(4 * 32 + 10), { ifNoneMatch: "*" });
    expect(calls.map((c) => c.url.split("/2/files/")[1])).toEqual(["upload_session/start", ...Array(33).fill("upload_session/append_v2"), "upload_session/finish"]);
    const fin = JSON.parse(calls.at(-1)!.headers["dropbox-api-arg"]!);
    expect(fin.cursor).toEqual({ session_id: "S", offset: 136 });
    expect(fin.commit.mode).toEqual({ ".tag": "add" });
  });

  it("maps 409 error summaries and 401/429", async () => {
    let res = () => json(409, { error_summary: "path/insufficient_space/.." });
    const { fetch } = mockFetch(() => res());
    const dbx = new DropboxProvider({ accessToken: "T", fetch, ...fast });
    expect(isSyncError(await dbx.write("/a.pdf", new Uint8Array(1)).catch((e) => e), "quota_exceeded")).toBe(true);
    res = () => json(409, { error_summary: "path/conflict/file/." });
    expect(isSyncError(await dbx.write("/a.pdf", new Uint8Array(1), { ifNoneMatch: "*" }).catch((e) => e), "conflict")).toBe(true);
    res = () => json(409, { error_summary: "path/not_found/." });
    expect(await dbx.stat("/missing.pdf")).toBeNull();
    res = () => json(401, { error_summary: "expired_access_token/" });
    expect(isSyncError(await dbx.list("/").catch((e) => e), "auth_expired")).toBe(true);
    res = () => json(429, { error_summary: "too_many_requests/" }, { "retry-after": "1" });
    expect(isSyncError(await dbx.list("/").catch((e) => e), "rate_limited")).toBe(true);
  });

  it("asks the app for a fresh token once on 401 and retries", async () => {
    const { fetch, calls } = mockFetch((req) =>
      req.headers.authorization === "Bearer NEW" ? bytesRes("%PDF") : json(401, { error_summary: "expired_access_token/" }),
    );
    let asked = 0;
    const dbx = new DropboxProvider({ accessToken: "OLD", fetch, onAuthExpired: async () => (asked++, "NEW"), ...fast });
    expect(new TextDecoder().decode(await dbx.read("id:1"))).toBe("%PDF");
    expect(asked).toBe(1);
    expect(JSON.parse(calls[1]!.headers["dropbox-api-arg"]!)).toEqual({ path: "id:1" });
  });

  it("change feed: recursive listing (full), then /continue with path-only deletes; reset → full listing", async () => {
    let step = 0;
    const { fetch, calls } = mockFetch((req) => {
      if (req.url.endsWith("/list_folder")) {
        return json(200, { entries: [{ ".tag": "folder", id: "id:root", name: "Freedomscan", path_display: "/Freedomscan" }, file("/Freedomscan/a.pdf", "id:1", "r1")], cursor: "C1", has_more: false });
      }
      step++;
      if (step === 1) return json(200, { entries: [{ ".tag": "deleted", name: "Old", path_display: "/Freedomscan/Old" }, file("/Freedomscan/New/b.pdf", "id:2", "r1")], cursor: "C2", has_more: false });
      return json(409, { error_summary: "reset/.." });
    });
    const dbx = new DropboxProvider({ accessToken: "T", root: "/Freedomscan", fetch, ...fast });
    const first = await dbx.changes(null);
    expect(JSON.parse(bodyText(calls[0]!))).toEqual({ path: "/Freedomscan", recursive: true, include_deleted: false, limit: 2000 });
    expect(first).toMatchObject({ full: true, cursor: "C1", hasMore: false });
    expect(first.changes).toEqual([{ type: "upsert", entry: expect.objectContaining({ id: "id:1", path: "/Freedomscan/a.pdf" }) }]);
    const next = await dbx.changes("C1");
    expect(JSON.parse(bodyText(calls[1]!))).toEqual({ cursor: "C1" });
    expect(next.changes[0]).toEqual({ type: "delete", id: "", path: "/Freedomscan/Old" });
    expect(next.cursor).toBe("C2");
    const reset = await dbx.changes("C2");
    expect(reset.full).toBe(true);
  });

  it("move_v2 / mkdir existing / quota", async () => {
    const { fetch, calls } = mockFetch((req) => {
      if (req.url.endsWith("/move_v2")) return json(200, { metadata: file("/B/x.pdf", "id:1", "r3") });
      if (req.url.endsWith("/create_folder_v2")) return json(409, { error_summary: "path/conflict/folder/.." });
      if (req.url.endsWith("/get_metadata")) return json(200, { ".tag": "folder", id: "id:f", name: "B", path_display: "/B" });
      return json(200, { used: 10, allocation: { ".tag": "individual", allocated: 100 } });
    });
    const dbx = new DropboxProvider({ accessToken: "T", fetch, ...fast });
    expect(await dbx.move("id:1", "/B/x.pdf")).toMatchObject({ id: "id:1", path: "/B/x.pdf" });
    expect(JSON.parse(bodyText(calls[0]!))).toEqual({ from_path: "id:1", to_path: "/B/x.pdf", autorename: false, allow_ownership_transfer: false });
    expect(await dbx.mkdir("/B")).toMatchObject({ id: "id:f", kind: "folder" });
    expect(await dbx.quota()).toEqual({ usedBytes: 10, totalBytes: 100 });
    expect(calls.at(-1)!.body).toBeNull();
  });
});
