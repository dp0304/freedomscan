import { describe, expect, it } from "vitest";
import { isSyncError } from "../src/errors.ts";
import { type AliyunFile, AliyunDriveProvider } from "../src/providers/aliyun.ts";
import { sha1 } from "../src/util/hash.ts";
import { toHex } from "../src/util/bytes.ts";
import { type Req, bodyText, empty, fast, json, mockFetch } from "./mock-fetch.ts";

const API = "https://openapi.alipan.com";

/** Minimal alipan open-API fake keyed by path. */
function fakeAlipan() {
  const files = new Map<string, AliyunFile & { path: string }>();
  let seq = 0;
  const log: string[] = [];
  const add = (path: string, type: "file" | "folder", extra: Partial<AliyunFile> = {}) => {
    const parentPath = path.slice(0, path.lastIndexOf("/")) || "/";
    const parent = parentPath === "/" ? "root" : files.get(parentPath)!.file_id;
    const f = { file_id: `id${++seq}`, parent_file_id: parent, name: path.split("/").pop()!, type, size: 0, updated_at: "2026-12-21T09:00:00Z", path, ...extra };
    files.set(path, f);
    return f;
  };
  const byId = (id: string) => [...files.values()].find((f) => f.file_id === id);
  const uploads = new Map<string, Uint8Array[]>();
  const handler = async (req: Req) => {
    const route = req.url.startsWith(API) ? req.url.slice(API.length) : req.url;
    if (route.startsWith("https://oss.example/")) {
      log.push(`PUT ${route} auth=${req.headers.authorization ?? "-"} ct=${req.headers["content-type"] ?? "-"}`);
      uploads.get(route.split("/")[3]!)!.push(req.body as Uint8Array);
      return empty(200);
    }
    const body = req.body ? JSON.parse(bodyText(req)) : {};
    log.push(route);
    switch (route) {
      case "/adrive/v1.0/user/getDriveInfo":
        return json(200, { default_drive_id: "D0", resource_drive_id: "R1" });
      case "/adrive/v1.0/openFile/get_by_path": {
        const f = files.get(body.file_path);
        return f ? json(200, f) : json(404, { code: "NotFound.File", message: "not found" });
      }
      case "/adrive/v1.0/openFile/list":
        return json(200, { items: [...files.values()].filter((f) => f.parent_file_id === body.parent_file_id), next_marker: "" });
      case "/adrive/v1.0/openFile/create": {
        const parentPath = body.parent_file_id === "root" ? "" : byId(body.parent_file_id)!.path;
        const path = `${parentPath}/${body.name}`;
        if (files.has(path) && body.check_name_mode === "refuse") return json(200, { ...files.get(path), exist: true });
        const f = add(path, body.type);
        if (body.type === "file") {
          uploads.set(f.file_id, []);
          return json(200, { ...f, upload_id: "UP", part_info_list: body.part_info_list.map((p: { part_number: number }) => ({ part_number: p.part_number, upload_url: `https://oss.example/${f.file_id}/${p.part_number}` })) });
        }
        return json(200, f);
      }
      case "/adrive/v1.0/openFile/complete": {
        const f = byId(body.file_id)!;
        const data = uploads.get(f.file_id)!.reduce((a, b) => new Uint8Array([...a, ...b]), new Uint8Array());
        Object.assign(f, { size: data.length, content_hash: toHex(await sha1(data)).toUpperCase(), content_hash_name: "sha1" });
        return json(200, f);
      }
      case "/adrive/v1.0/openFile/recyclebin/trash": {
        const f = byId(body.file_id)!;
        files.delete(f.path);
        return json(202, { file_id: f.file_id });
      }
      case "/adrive/v1.0/openFile/update": {
        const f = byId(body.file_id)!;
        files.delete(f.path);
        f.path = `${f.path.slice(0, f.path.lastIndexOf("/"))}/${body.name}`;
        f.name = body.name;
        files.set(f.path, f);
        return json(200, f);
      }
      case "/adrive/v1.0/openFile/move": {
        const f = byId(body.file_id)!;
        const parentPath = body.to_parent_file_id === "root" ? "" : byId(body.to_parent_file_id)!.path;
        const target = `${parentPath}/${body.new_name}`;
        if (files.has(target)) return json(200, { file_id: f.file_id, exist: true });
        files.delete(f.path);
        Object.assign(f, { path: target, name: body.new_name, parent_file_id: body.to_parent_file_id });
        files.set(target, f);
        return json(200, { file_id: f.file_id });
      }
      case "/adrive/v1.0/openFile/get":
        return json(200, byId(body.file_id));
      default:
        return json(500, { code: "Unknown" });
    }
  };
  return { files, add, handler, log };
}

describe("Aliyun Drive (alipan open API)", () => {
  it("uploads: create with part list → PUT parts without auth/content-type → complete; sha1 content hash", async () => {
    const fake = fakeAlipan();
    const { fetch, calls } = mockFetch(fake.handler);
    const ali = new AliyunDriveProvider({ accessToken: "T", fetch, ...fast });
    const bytes = new TextEncoder().encode("%PDF-1.7");
    const e = await ali.write("/Freedomscan/a.pdf", bytes, { ifNoneMatch: "*" });
    expect(JSON.parse(bodyText(calls.find((c) => c.url.endsWith("/openFile/get_by_path"))!)).drive_id).toBe("R1"); // resource drive preferred
    expect(fake.log).toContain("PUT https://oss.example/id2/1 auth=- ct=-");
    expect(e).toMatchObject({ path: "/Freedomscan/a.pdf", size: 8, contentHash: `sha1:${toHex(await sha1(bytes))}` });
    expect(calls.find((c) => c.url.endsWith("/openFile/create") && bodyText(c).includes('"type":"file"'))!.headers.authorization).toBe("Bearer T");
  });

  it("replacing a file uploads beside it, recycles the old one, renames the new one (id changes)", async () => {
    const fake = fakeAlipan();
    const { fetch } = mockFetch(fake.handler);
    const ali = new AliyunDriveProvider({ accessToken: "T", fetch, ...fast });
    const v1 = await ali.write("/a.pdf", new TextEncoder().encode("v1"));
    const v2 = await ali.write("/a.pdf", new TextEncoder().encode("v2"), { ifMatch: v1.etag! });
    expect(v2.id).not.toBe(v1.id);
    expect(v2.path).toBe("/a.pdf");
    expect([...fake.files.keys()]).toEqual(["/a.pdf"]);
    expect(fake.log.filter((l) => l.startsWith("/adrive/v1.0/openFile/recyclebin/trash"))).toHaveLength(1);
    expect(isSyncError(await ali.write("/a.pdf", new Uint8Array([1]), { ifMatch: v1.etag! }).catch((x) => x), "conflict")).toBe(true);
  });

  it("move refuses to overwrite; rename keeps the id, so the poll feed reports only the new path", async () => {
    const fake = fakeAlipan();
    fake.add("/F", "folder");
    const a = fake.add("/F/a.pdf", "file", { size: 1, content_hash: "AA" });
    fake.add("/F/taken.pdf", "file", { size: 1, content_hash: "BB" });
    const { fetch } = mockFetch(fake.handler);
    const ali = new AliyunDriveProvider({ accessToken: "T", root: "/F", fetch, ...fast });
    const first = await ali.changes(null);
    expect(first.changes).toHaveLength(2);
    expect(isSyncError(await ali.move(a.file_id, "/F/taken.pdf").catch((x) => x), "conflict")).toBe(true);
    const moved = await ali.move(a.file_id, "/F/b.pdf");
    expect(moved).toMatchObject({ id: a.file_id, path: "/F/b.pdf" });
    const next = await ali.changes(first.cursor);
    expect(next.changes).toEqual([{ type: "upsert", entry: expect.objectContaining({ id: a.file_id, path: "/F/b.pdf" }) }]);
  });

  it("maps errors: expired token, quota, throttling", async () => {
    let code = "AccessTokenExpired";
    let status = 401;
    const { fetch } = mockFetch(() => json(status, { code, message: "m" }));
    const ali = new AliyunDriveProvider({ accessToken: "T", driveId: "D", fetch, ...fast });
    expect(isSyncError(await ali.read("id1").catch((e) => e), "auth_expired")).toBe(true);
    code = "QuotaExhausted.Drive";
    status = 400;
    expect(isSyncError(await ali.read("id1").catch((e) => e), "quota_exceeded")).toBe(true);
    code = "TooManyRequests";
    status = 429;
    expect(isSyncError(await ali.read("id1").catch((e) => e), "rate_limited")).toBe(true);
  });
});
