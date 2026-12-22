import { describe, expect, it } from "vitest";
import { isSyncError } from "../src/errors.ts";
import { BAIDU_BLOCK, BaiduNetdiskProvider } from "../src/providers/baidu.ts";
import { md5Hex } from "../src/util/hash.ts";
import { bodyText, bytesRes, fast, json, mockFetch } from "./mock-fetch.ts";

const row = (path: string, fs_id: number, isdir = 0) => ({ fs_id, path, server_filename: path.split("/").pop(), size: isdir ? 0 : 3, server_mtime: 1798448400, isdir, md5: "m" });

describe("Baidu Netdisk (xpan)", () => {
  it("lists under the app folder with access_token in the query; maps to provider paths", async () => {
    const { fetch, calls } = mockFetch(() => json(200, { errno: 0, list: [row("/apps/Freedomscan/Docs/住家", 1, 1), row("/apps/Freedomscan/Docs/a.pdf", 2)] }));
    const bd = new BaiduNetdiskProvider({ accessToken: "TOK", appRoot: "/apps/Freedomscan", fetch, ...fast });
    const entries = await bd.list("/Docs");
    const u = new URL(calls[0]!.url);
    expect(u.origin + u.pathname).toBe("https://pan.baidu.com/rest/2.0/xpan/file");
    expect(u.searchParams.get("method")).toBe("list");
    expect(u.searchParams.get("dir")).toBe("/apps/Freedomscan/Docs");
    expect(u.searchParams.get("access_token")).toBe("TOK");
    expect(entries.map((e) => [e.kind, e.path])).toEqual([
      ["folder", "/Docs/住家"],
      ["file", "/Docs/a.pdf"],
    ]);
    expect(entries[1]).toMatchObject({ id: "/Docs/a.pdf", size: 3, modifiedAt: new Date(1798448400 * 1000).toISOString() });
  });

  it("upload = precreate (4 MiB block MD5s) → superfile2 per block → create", async () => {
    const bytes = new Uint8Array(BAIDU_BLOCK + 10).fill(7);
    const { fetch, calls } = mockFetch((req) => {
      const u = new URL(req.url);
      const m = u.searchParams.get("method");
      if (m === "precreate") return json(200, { errno: 0, uploadid: "U1", return_type: 1, block_list: [0, 1] });
      if (m === "upload") return json(200, { md5: "x" });
      if (m === "create") return json(200, { errno: 0, fs_id: 9, path: "/apps/Freedomscan/Docs/a.pdf", size: bytes.length, server_mtime: 1798448400, md5: "z" });
      return json(200, { errno: 0, list: [] });
    });
    const bd = new BaiduNetdiskProvider({ accessToken: "TOK", appRoot: "/apps/Freedomscan", fetch, ...fast });
    const e = await bd.write("/Docs/a.pdf", bytes);
    const pre = calls.find((c) => c.url.includes("method=precreate"))!;
    const form = new URLSearchParams(bodyText(pre));
    expect(form.get("path")).toBe("/apps/Freedomscan/Docs/a.pdf");
    expect(form.get("size")).toBe(String(bytes.length));
    expect(form.get("rtype")).toBe("3");
    expect(JSON.parse(form.get("block_list")!)).toEqual([md5Hex(bytes.subarray(0, BAIDU_BLOCK)), md5Hex(bytes.subarray(BAIDU_BLOCK))]);
    const uploads = calls.filter((c) => c.url.startsWith("https://d.pcs.baidu.com/rest/2.0/pcs/superfile2"));
    expect(uploads.map((c) => new URL(c.url).searchParams.get("partseq"))).toEqual(["0", "1"]);
    expect(uploads[0]!.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
    expect(new URL(uploads[0]!.url).searchParams.get("uploadid")).toBe("U1");
    const create = new URLSearchParams(bodyText(calls.find((c) => c.url.includes("method=create"))!));
    expect(create.get("uploadid")).toBe("U1");
    expect(e).toMatchObject({ path: "/Docs/a.pdf", size: bytes.length, kind: "file" });
  });

  it("errno mapping: -10 quota, -9 not found (stat → null), 111 auth → asks for a new token and retries", async () => {
    let errno = -10;
    const { fetch, calls } = mockFetch((req) => {
      if (new URL(req.url).searchParams.get("access_token") === "NEW") return json(200, { errno: 0, list: [] });
      return json(200, { errno });
    });
    const bd = new BaiduNetdiskProvider({ accessToken: "OLD", appRoot: "/apps/F", fetch, onAuthExpired: async () => "NEW", ...fast });
    expect(isSyncError(await bd.mkdir("/x").catch((e) => e), "quota_exceeded")).toBe(true);
    errno = -9;
    expect(await bd.stat("/nope/a.pdf")).toBeNull();
    errno = 111;
    expect(await bd.list("/")).toEqual([]);
    expect(new URL(calls.at(-1)!.url).searchParams.get("access_token")).toBe("NEW");
  });

  it("download via filemetas dlink with the pan.baidu.com User-Agent", async () => {
    const { fetch, calls } = mockFetch((req) => {
      const u = new URL(req.url);
      if (u.searchParams.get("method") === "list") return json(200, { errno: 0, list: [row("/apps/F/a.pdf", 42)] });
      if (u.searchParams.get("method") === "filemetas") return json(200, { errno: 0, list: [{ fs_id: 42, dlink: "https://d.pcs.baidu.com/file/abc?fid=1" }] });
      return bytesRes("%PDF");
    });
    const bd = new BaiduNetdiskProvider({ accessToken: "TOK", appRoot: "/apps/F", fetch, ...fast });
    expect(new TextDecoder().decode(await bd.read("/a.pdf"))).toBe("%PDF");
    const meta = calls.find((c) => c.url.includes("filemetas"))!;
    expect(new URL(meta.url).searchParams.get("fsids")).toBe("[42]");
    const dl = calls.at(-1)!;
    expect(dl.url).toBe("https://d.pcs.baidu.com/file/abc?fid=1&access_token=TOK");
    expect(dl.headers["user-agent"]).toBe("pan.baidu.com");
  });

  it("move = filemanager with ondup fail; batch failure reports the item errno", async () => {
    let fail = false;
    const { fetch, calls } = mockFetch((req) => {
      const u = new URL(req.url);
      if (u.searchParams.get("method") === "filemanager") return json(200, fail ? { errno: 12, info: [{ errno: -8, path: "/apps/F/a.pdf" }] } : { errno: 0, info: [] });
      if (u.searchParams.get("method") === "create") return json(200, { errno: -8 });
      const dir = u.searchParams.get("dir");
      if (dir === "/apps/F") return json(200, { errno: 0, list: [row("/apps/F/B", 5, 1)] });
      return json(200, { errno: 0, list: [row("/apps/F/B/b.pdf", 6)] });
    });
    const bd = new BaiduNetdiskProvider({ accessToken: "TOK", appRoot: "/apps/F", fetch, ...fast });
    const e = await bd.move("/a.pdf", "/B/b.pdf");
    const fm = calls.find((c) => c.url.includes("filemanager"))!;
    expect(new URL(fm.url).searchParams.get("opera")).toBe("move");
    expect(JSON.parse(new URLSearchParams(bodyText(fm)).get("filelist")!)).toEqual([{ path: "/apps/F/a.pdf", dest: "/apps/F/B", newname: "b.pdf", ondup: "fail" }]);
    expect(e.path).toBe("/B/b.pdf");
    fail = true;
    expect(isSyncError(await bd.move("/a.pdf", "/B/b.pdf").catch((x) => x), "conflict")).toBe(true);
    expect(bd.capabilities.trashRetentionDays).toBe(10);
  });
});
