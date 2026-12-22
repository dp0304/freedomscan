import { describe, expect, it } from "vitest";
import { isSyncError } from "../src/errors.ts";
import { type DriveFile, GoogleDriveProvider } from "../src/providers/google-drive.ts";
import { md5Hex } from "../src/util/hash.ts";
import { type Req, bodyText, fast, json, mockFetch } from "./mock-fetch.ts";

const FOLDER = "application/vnd.google-apps.folder";

/** A tiny Drive v3 fake: files by id, `'<id>' in parents` / `name = '…'` queries, uploads, changes. */
function fakeDrive() {
  const files = new Map<string, DriveFile>();
  let seq = 0;
  const log: string[] = [];
  let changes: { fileId: string; removed?: boolean; file?: DriveFile }[] = [];
  const add = (f: Partial<DriveFile> & { name: string; parents: string[] }) => {
    const file: DriveFile = { id: f.id ?? `f${++seq}`, mimeType: "application/pdf", modifiedTime: "2026-12-21T09:00:00.000Z", ...f };
    files.set(file.id, file);
    return file;
  };
  const handler = (req: Req) => {
    const u = new URL(req.url);
    const path = u.pathname;
    if (path === "/drive/v3/files/root") return json(200, { id: "ROOT" });
    if (path === "/drive/v3/changes/startPageToken") {
      log.push("startPageToken");
      return json(200, { startPageToken: "T1" });
    }
    if (path === "/drive/v3/changes") {
      log.push(`changes:${u.searchParams.get("pageToken")}`);
      const out = changes;
      changes = [];
      return json(200, { changes: out, newStartPageToken: "T2" });
    }
    if (path === "/drive/v3/files" && req.method === "GET") {
      const q = u.searchParams.get("q") ?? "";
      const parent = /'([^']+)' in parents/.exec(q)?.[1];
      const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1");
      log.push(`list:${parent}${name !== undefined ? `:${name}` : ""}`);
      return json(200, { files: [...files.values()].filter((f) => !f.trashed && f.parents?.includes(parent!) && (name === undefined || f.name === name)) });
    }
    if (path === "/drive/v3/files" && req.method === "POST") {
      const meta = JSON.parse(bodyText(req));
      log.push(`mkdir:${meta.name}`);
      return json(200, add({ name: meta.name, parents: meta.parents, mimeType: meta.mimeType }));
    }
    if (path === "/upload/drive/v3/files" && u.searchParams.get("uploadType") === "multipart") {
      const text = bodyText(req);
      const meta = JSON.parse(/\r\n\r\n(\{.*?\})\r\n--/s.exec(text)![1]!);
      const content = /Content-Type: application\/pdf\r\n\r\n([\s\S]*?)\r\n--/.exec(text)![1]!;
      log.push(`upload:${meta.name}`);
      return json(200, add({ name: meta.name, parents: meta.parents, size: String(content.length), md5Checksum: md5Hex(content) }));
    }
    const m = /^\/(upload\/)?drive\/v3\/files\/([^/]+)$/.exec(path);
    if (m) {
      const f = files.get(decodeURIComponent(m[2]!));
      if (!f) return json(404, { error: { code: 404, message: "File not found", errors: [{ reason: "notFound" }] } });
      if (req.method === "PATCH" && m[1]) {
        const body = typeof req.body === "string" ? req.body : new TextDecoder().decode(req.body!);
        Object.assign(f, { size: String(body.length), md5Checksum: md5Hex(body) });
        log.push(`update:${f.name}`);
      } else if (req.method === "PATCH") {
        const patch = JSON.parse(bodyText(req));
        Object.assign(f, patch);
        const add = u.searchParams.get("addParents");
        if (add) f.parents = [add];
        log.push(`patch:${f.id}:${JSON.stringify(patch)}${add ? `:${add}` : ""}`);
      }
      return json(200, f);
    }
    return json(500, {});
  };
  return { files, add, handler, log, setChanges: (c: typeof changes) => (changes = c) };
}

describe("Google Drive", () => {
  it("creates missing folders and uploads multipart/related with metadata + bytes; md5 is the content hash", async () => {
    const drive = fakeDrive();
    const { fetch, calls } = mockFetch(drive.handler);
    const gd = new GoogleDriveProvider({ accessToken: "T", fetch, ...fast });
    const e = await gd.write("/Freedomscan/住家/a'b.pdf", new TextEncoder().encode("%PDF-1"), { ifNoneMatch: "*", contentType: "application/pdf" });
    expect(drive.log).toEqual(["list:ROOT:Freedomscan", "mkdir:Freedomscan", "list:f1:住家", "mkdir:住家", "list:f2:a'b.pdf", "upload:a'b.pdf"]);
    const up = calls.find((c) => c.url.includes("uploadType=multipart"))!;
    expect(up.headers["content-type"]).toMatch(/^multipart\/related; boundary=/);
    expect(up.headers.authorization).toBe("Bearer T");
    expect(e).toMatchObject({ path: "/Freedomscan/住家/a'b.pdf", kind: "file", size: 6, contentHash: `md5:${md5Hex("%PDF-1")}`, etag: md5Hex("%PDF-1") });
    // The name query escapes the quote.
    expect(new URL(calls.find((c) => c.url.includes("a%5C'b") || decodeURIComponent(c.url).includes("a\\'b"))!.url).searchParams.get("q")).toContain("name = 'a\\'b.pdf'");
  });

  it("conditional update: checksum mismatch → conflict, match → media PATCH", async () => {
    const drive = fakeDrive();
    const folder = drive.add({ id: "F", name: "Freedomscan", parents: ["ROOT"], mimeType: FOLDER });
    drive.add({ id: "D1", name: "a.pdf", parents: [folder.id], size: "1", md5Checksum: "old" });
    const { fetch } = mockFetch(drive.handler);
    const gd = new GoogleDriveProvider({ accessToken: "T", fetch, ...fast });
    expect(isSyncError(await gd.write("/Freedomscan/a.pdf", new Uint8Array([1]), { ifMatch: "other" }).catch((e) => e), "conflict")).toBe(true);
    const e = await gd.write("/Freedomscan/a.pdf", new TextEncoder().encode("v2"), { ifMatch: "old", id: "D1" });
    expect(e).toMatchObject({ id: "D1", etag: md5Hex("v2"), size: 2 });
    expect(drive.log).toContain("update:a.pdf");
  });

  it("maps 403 reasons: storage quota vs rate limit; 401 → auth_expired", async () => {
    let reason = "storageQuotaExceeded";
    let status = 403;
    const { fetch } = mockFetch(() => json(status, { error: { code: status, message: "x", errors: [{ reason }] } }));
    const gd = new GoogleDriveProvider({ accessToken: "T", rootFolderId: "ROOT", fetch, ...fast });
    expect(isSyncError(await gd.read("D1").catch((e) => e), "quota_exceeded")).toBe(true);
    reason = "userRateLimitExceeded";
    expect(isSyncError(await gd.read("D1").catch((e) => e), "rate_limited")).toBe(true);
    reason = "insufficientFilePermissions";
    expect(isSyncError(await gd.read("D1").catch((e) => e), "forbidden")).toBe(true);
    status = 401;
    expect(isSyncError(await gd.read("D1").catch((e) => e), "auth_expired")).toBe(true);
  });

  it("change feed: start token before the full listing; moves, folder renames and trash via changes.list", async () => {
    const drive = fakeDrive();
    const root = drive.add({ id: "F", name: "Freedomscan", parents: ["ROOT"], mimeType: FOLDER });
    const home = drive.add({ id: "H", name: "Home", parents: [root.id], mimeType: FOLDER });
    drive.add({ id: "A", name: "a.pdf", parents: [home.id], size: "1", md5Checksum: "m1" });
    drive.add({ id: "B", name: "b.pdf", parents: [root.id], size: "1", md5Checksum: "m2" });
    drive.add({ id: "G", name: "Notes", parents: [root.id], mimeType: "application/vnd.google-apps.document" });
    const { fetch } = mockFetch(drive.handler);
    const gd = new GoogleDriveProvider({ accessToken: "T", root: "/Freedomscan", fetch, ...fast });

    const first = await gd.changes(null);
    expect(drive.log[0]).toBe("startPageToken");
    expect(first).toMatchObject({ full: true, cursor: "T1", hasMore: false });
    expect(first.changes.map((c) => (c.type === "upsert" ? `${c.entry.kind}:${c.entry.path}` : "?")).sort()).toEqual([
      "file:/Freedomscan/Home/a.pdf",
      "file:/Freedomscan/b.pdf",
      "folder:/Freedomscan/Home",
    ]);

    drive.setChanges([
      { fileId: "H", file: { ...home, name: "住家" } }, // folder rename
      { fileId: "B", file: { id: "B", name: "b.pdf", mimeType: "application/pdf", parents: ["H"], size: "1", md5Checksum: "m2" } }, // move into it
      { fileId: "A", file: { id: "A", name: "a.pdf", mimeType: "application/pdf", parents: ["H"], trashed: true } }, // trashed
    ]);
    const next = await gd.changes(first.cursor);
    expect(drive.log).toContain("changes:T1");
    expect(next.cursor).toBe("T2");
    const summary = next.changes.map((c) => (c.type === "upsert" ? `+${c.entry.path}` : `-${c.id}:${c.path}`));
    expect(summary).toContain("+/Freedomscan/住家");
    expect(summary).toContain("+/Freedomscan/住家/a.pdf"); // descendant of the renamed folder
    expect(summary).toContain("+/Freedomscan/住家/b.pdf");
    expect(summary).toContain("-A:/Freedomscan/住家/a.pdf");
  });

  it("a fresh provider instance with an old cursor starts with a complete listing", async () => {
    const drive = fakeDrive();
    drive.add({ id: "F", name: "Freedomscan", parents: ["ROOT"], mimeType: FOLDER });
    const { fetch } = mockFetch(drive.handler);
    const gd = new GoogleDriveProvider({ accessToken: "T", root: "/Freedomscan", fetch, ...fast });
    const cs = await gd.changes("T9");
    expect(cs.full).toBe(true);
    expect(drive.log).not.toContain("changes:T9");
  });

  it("move = PATCH name + addParents/removeParents; trash = PATCH trashed", async () => {
    const drive = fakeDrive();
    drive.add({ id: "F", name: "Freedomscan", parents: ["ROOT"], mimeType: FOLDER });
    drive.add({ id: "W", name: "Work", parents: ["F"], mimeType: FOLDER });
    drive.add({ id: "D", name: "a.pdf", parents: ["F"], size: "1", md5Checksum: "m" });
    drive.add({ id: "X", name: "taken.pdf", parents: ["W"], size: "1", md5Checksum: "m" });
    const { fetch } = mockFetch(drive.handler);
    const gd = new GoogleDriveProvider({ accessToken: "T", fetch, ...fast });
    const moved = await gd.move("D", "/Freedomscan/Work/b.pdf");
    expect(moved).toMatchObject({ id: "D", path: "/Freedomscan/Work/b.pdf" });
    expect(drive.log).toContain('patch:D:{"name":"b.pdf"}:W');
    expect(isSyncError(await gd.move("D", "/Freedomscan/Work/taken.pdf").catch((e) => e), "conflict")).toBe(true);
    await gd.remove("D");
    expect(drive.files.get("D")!.trashed).toBe(true);
  });
});
