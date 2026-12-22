import { describe, expect, it } from "vitest";
import { isSyncError } from "../src/errors.ts";
import { AliyunDriveProvider } from "../src/providers/aliyun.ts";
import { BaiduNetdiskProvider } from "../src/providers/baidu.ts";
import { createProvider } from "../src/providers/create.ts";
import { DropboxProvider } from "../src/providers/dropbox.ts";
import { FreedomscanCloudProvider, cloudDocPath } from "../src/providers/freedomscan-cloud.ts";
import { GoogleDriveProvider } from "../src/providers/google-drive.ts";
import { OneDriveProvider } from "../src/providers/onedrive.ts";
import { S3Provider } from "../src/providers/s3.ts";
import { WebDavProvider } from "../src/providers/webdav.ts";
import { type Req, bodyText, bytesRes, fast, json, mockFetch } from "./mock-fetch.ts";

const BASE = "https://cloud.example.org";
const doc = (id: string, folderPath: string, title: string, versionNumber: number, extra: object = {}) => ({
  id,
  libraryId: "L",
  folderId: folderPath ? `F-${folderPath}` : "ROOTF",
  folderPath,
  title,
  type: "other",
  documentDate: null,
  capturedAt: "2026-12-21T09:00:00.000Z",
  pages: 1,
  sensitivity: "normal",
  tags: [],
  needsReview: false,
  syncState: "synced",
  versionNumber,
  sizeBytes: 8,
  ...extra,
});

describe("Freedomscan Cloud / self-hosted", () => {
  it("maps documents to '/<folder>/<title>.pdf' and creates new documents with multipart file + meta", async () => {
    const posted: Req[] = [];
    const { fetch } = mockFetch((req) => {
      const u = new URL(req.url);
      if (u.pathname === "/v1/folders" && req.method === "GET") return json(200, [{ id: "F1", libraryId: "L", parentId: null, name: "住家", path: "住家", sensitive: false }]);
      if (u.pathname === "/v1/documents" && req.method === "GET") return json(200, { items: [doc("D1", "住家", "租約", 3)], nextCursor: null });
      if (u.pathname === "/v1/documents" && req.method === "POST") {
        posted.push(req);
        return json(201, doc("D2", "住家", "保險", 1));
      }
      return json(404, { error: { code: "not_found", message: "?" } });
    });
    const cloud = new FreedomscanCloudProvider({ baseUrl: `${BASE}/`, accessToken: "S", fetch, ...fast });
    const listed = await cloud.list("/住家");
    expect(listed).toEqual([expect.objectContaining({ id: "D1", path: "/住家/租約.pdf", etag: "3", size: 8, kind: "file" })]);
    const e = await cloud.write("/住家/保險.pdf", new TextEncoder().encode("%PDF-1.7"), { ifNoneMatch: "*" });
    const body = bodyText(posted[0]!);
    expect(posted[0]!.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
    expect(posted[0]!.headers.authorization).toBe("Bearer S");
    expect(body).toContain('name="file"; filename="保險.pdf"');
    expect(body).toContain('name="meta"');
    expect(body).toContain('{"title":"保險","folderId":"F1"}');
    expect(e).toMatchObject({ id: "D2", path: "/住家/保險.pdf", etag: "1" });
    expect(isSyncError(await cloud.write("/住家/租約.pdf", new Uint8Array(1), { ifNoneMatch: "*" }).catch((x) => x), "conflict")).toBe(true);
    expect(isSyncError(await cloud.write("/.freedomscan/README.txt", new Uint8Array(1)).catch((x) => x), "unsupported")).toBe(true);
  });

  it("new versions go to /versions with If-Match; stale version → conflict", async () => {
    const { fetch, calls } = mockFetch((req) => {
      const u = new URL(req.url);
      if (u.pathname === "/v1/documents/D1" && req.method === "GET") return json(200, doc("D1", "", "a", 3));
      if (u.pathname === "/v1/documents/D1/versions") return json(201, doc("D1", "", "a", 4, { sizeBytes: 2 }));
      return json(404, { error: { code: "not_found", message: "?" } });
    });
    const cloud = new FreedomscanCloudProvider({ baseUrl: BASE, accessToken: "S", fetch, ...fast });
    const e = await cloud.write("/a.pdf", new TextEncoder().encode("v4"), { ifMatch: "3", id: "D1" });
    const post = calls.find((c) => c.url.endsWith("/versions"))!;
    expect(post.headers["if-match"]).toBe('"3"');
    expect(bodyText(post)).toContain('name="reason"\r\n\r\nsync');
    expect(e).toMatchObject({ id: "D1", etag: "4", size: 2 });
    expect(isSyncError(await cloud.write("/a.pdf", new Uint8Array(1), { ifMatch: "2", id: "D1" }).catch((x) => x), "conflict")).toBe(true);
  });

  it("change feed maps upsert/restore → upsert and trash/purge → delete; errors map from ApiError codes", async () => {
    let fail = "";
    const { fetch, calls } = mockFetch((req) => {
      if (fail) return json(fail === "quota_exceeded" ? 402 : 401, { error: { code: fail, message: "m" } });
      if (req.url.includes("/v1/documents/D1/file")) return json(200, { url: "https://files.example/D1?sig=1", expiresAt: "2026-12-21T11:00:00Z" });
      if (req.url.startsWith("https://files.example/")) return bytesRes("%PDF");
      return json(200, {
        changes: [
          { documentId: "D1", kind: "upsert", versionNumber: 2, folderPath: "/Work/2026", title: "Invoice: May?", at: "2026-12-21T10:00:00Z" },
          { documentId: "D2", kind: "trash", versionNumber: 1, folderPath: "", title: "x", at: "2026-12-21T10:00:00Z" },
        ],
        cursor: "c2",
        hasMore: false,
      });
    });
    const cloud = new FreedomscanCloudProvider({ baseUrl: BASE, accessToken: "S", kind: "self_hosted", fetch, ...fast });
    const cs = await cloud.changes("c1");
    expect(new URL(calls[0]!.url).searchParams.get("cursor")).toBe("c1");
    expect(cs.changes).toEqual([
      { type: "upsert", entry: expect.objectContaining({ id: "D1", path: cloudDocPath("/Work/2026", "Invoice: May?"), etag: "2" }) },
      { type: "delete", id: "D2" },
    ]);
    expect(cloudDocPath("/Work/2026", "Invoice: May?")).not.toMatch(/[:?]/);
    expect(new TextDecoder().decode(await cloud.read("D1"))).toBe("%PDF");
    expect(calls.at(-1)!.headers.authorization).toBeUndefined(); // signed URL on another origin
    fail = "quota_exceeded";
    expect(isSyncError(await cloud.changes(null).catch((x) => x), "quota_exceeded")).toBe(true);
    fail = "unauthorized";
    expect(isSyncError(await cloud.changes(null).catch((x) => x), "auth_expired")).toBe(true);
    expect(cloud.capabilities.serverSideVersions).toBe(true);
  });
});

describe("createProvider", () => {
  const fetch = async () => new Response("{}");
  const t = (kind: Parameters<typeof createProvider>[0]["kind"]) => ({ kind, rootPath: "/Freedomscan" });

  it("builds the right provider per storage kind", () => {
    expect(createProvider(t("webdav"), { url: "https://dav.example/", username: "u", password: "p" }, { fetch })).toBeInstanceOf(WebDavProvider);
    const jgy = createProvider(t("jianguoyun"), { username: "u", password: "p" }, { fetch });
    expect(jgy).toBeInstanceOf(WebDavProvider);
    expect(jgy.kind).toBe("jianguoyun");
    expect(createProvider(t("s3"), { bucket: "b", accessKeyId: "a", secretAccessKey: "s" }, { fetch })).toBeInstanceOf(S3Provider);
    expect(createProvider(t("google_drive"), { accessToken: "x" }, { fetch })).toBeInstanceOf(GoogleDriveProvider);
    expect(createProvider(t("dropbox"), { accessToken: "x" }, { fetch })).toBeInstanceOf(DropboxProvider);
    expect(createProvider(t("onedrive"), { accessToken: "x" }, { fetch })).toBeInstanceOf(OneDriveProvider);
    expect(createProvider(t("baidu_netdisk"), { accessToken: "x" }, { fetch })).toBeInstanceOf(BaiduNetdiskProvider);
    expect(createProvider(t("aliyun_drive"), { accessToken: "x" }, { fetch })).toBeInstanceOf(AliyunDriveProvider);
    const sh = createProvider(t("self_hosted"), { baseUrl: "https://my.server", accessToken: "x" }, { fetch });
    expect(sh).toBeInstanceOf(FreedomscanCloudProvider);
    expect(sh.kind).toBe("self_hosted");
  });

  it("rejects missing credentials and native-only kinds", () => {
    const err = (() => {
      try {
        createProvider(t("dropbox"), {}, { fetch });
      } catch (e) {
        return e;
      }
    })();
    expect(isSyncError(err, "invalid")).toBe(true);
    for (const kind of ["device", "icloud_drive"] as const) {
      expect(() => createProvider(t(kind), {}, { fetch })).toThrow(/native file layer/);
    }
  });

  it("passes onAuthExpired through to OAuth providers", async () => {
    const { fetch: f, calls } = mockFetch((req) => (req.headers.authorization === "Bearer fresh" ? json(200, { used: 1, allocation: { allocated: 2 } }) : json(401, {})));
    const p = createProvider(t("dropbox"), { accessToken: "stale" }, { fetch: f, onAuthExpired: async () => "fresh", ...fast });
    expect(await p.quota!()).toEqual({ usedBytes: 1, totalBytes: 2 });
    expect(calls).toHaveLength(2);
  });
});
