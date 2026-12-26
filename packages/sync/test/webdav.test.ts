import { describe, expect, it } from "vitest";
import { isSyncError } from "../src/errors.ts";
import { base64Encode } from "../src/util/bytes.ts";
import { JIANGUOYUN_DAV_URL, WebDavProvider, parseMultistatus } from "../src/providers/webdav.ts";
import { bodyText, bytesRes, empty, fast, mockFetch, xml } from "./mock-fetch.ts";

const BASE = "https://cloud.example.com/remote.php/dav/files/alice/";

const multistatus = (rows: string) => `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${rows}</d:multistatus>`;
const folderRow = (href: string) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>
  <d:resourcetype><d:collection/></d:resourcetype><d:getlastmodified>Mon, 21 Dec 2026 08:00:00 GMT</d:getlastmodified>
  <d:getetag>"f1"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  <d:propstat><d:prop><d:getcontentlength/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>`;
const fileRow = (href: string, size: number, etag: string) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>
  <d:resourcetype/><d:getcontentlength>${size}</d:getcontentlength>
  <d:getlastmodified>Mon, 21 Dec 2026 09:30:00 GMT</d:getlastmodified><d:getetag>${etag}</d:getetag>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;

const P = "/remote.php/dav/files/alice";

describe("WebDAV", () => {
  it("parses multistatus (percent-encoded CJK hrefs, folders, self entry) and sends PROPFIND depth 1 with basic auth", async () => {
    const { fetch, calls } = mockFetch(() =>
      xml(
        207,
        multistatus(
          folderRow(`${P}/Freedomscan/`) +
            folderRow(`${P}/Freedomscan/%E4%BD%8F%E5%AE%B6/`) +
            fileRow(`https://cloud.example.com${P}/Freedomscan/%E7%A7%9F%E7%B4%84%20A.pdf`, 1234, '"abc"'),
        ),
      ),
    );
    const dav = new WebDavProvider({ url: BASE, username: "alice", password: "pä55", fetch, ...fast });

    const entries = await dav.list("/Freedomscan");

    expect(calls[0]!.method).toBe("PROPFIND");
    expect(calls[0]!.url).toBe(`${BASE}Freedomscan/`);
    expect(calls[0]!.headers.depth).toBe("1");
    expect(calls[0]!.headers.authorization).toBe(`Basic ${base64Encode(new TextEncoder().encode("alice:pä55"))}`);
    expect(bodyText(calls[0]!)).toContain("<d:getetag/>");
    expect(entries).toEqual([
      { id: "/Freedomscan/住家", path: "/Freedomscan/住家", name: "住家", kind: "folder", size: 0, modifiedAt: "2026-12-21T08:00:00.000Z", etag: '"f1"' },
      {
        id: "/Freedomscan/租約 A.pdf",
        path: "/Freedomscan/租約 A.pdf",
        name: "租約 A.pdf",
        kind: "file",
        size: 1234,
        modifiedAt: "2026-12-21T09:30:00.000Z",
        etag: '"abc"',
      },
    ]);
  });

  it("ignores hrefs outside the base path", () => {
    const rows = parseMultistatus(multistatus(fileRow("/other/x.pdf", 1, '"e"') + fileRow(`${P}/a.pdf`, 1, '"e"')), BASE);
    expect(rows.map((r) => r.path)).toEqual(["/a.pdf"]);
  });

  it("PUT honors If-Match and returns the new entry; 412 → conflict", async () => {
    let putCount = 0;
    const { fetch, calls } = mockFetch((req) => {
      if (req.method === "PUT") return putCount++ === 0 ? empty(204) : empty(412);
      return xml(207, multistatus(fileRow(`${P}/Freedomscan/a.pdf`, 3, '"e2"')));
    });
    const dav = new WebDavProvider({ url: BASE, fetch, ...fast });
    const entry = await dav.write("/Freedomscan/a.pdf", new TextEncoder().encode("abc"), { ifMatch: '"e1"', contentType: "application/pdf" });
    expect(calls[0]).toMatchObject({ method: "PUT", url: `${BASE}Freedomscan/a.pdf` });
    expect(calls[0]!.headers["if-match"]).toBe('"e1"');
    expect(calls[0]!.headers["content-type"]).toBe("application/pdf");
    expect(bodyText(calls[0]!)).toBe("abc");
    expect(entry).toMatchObject({ path: "/Freedomscan/a.pdf", etag: '"e2"', size: 3 });

    const err = await dav.write("/Freedomscan/a.pdf", new Uint8Array([1]), { ifMatch: '"old"' }).catch((e) => e);
    expect(isSyncError(err, "conflict")).toBe(true);
  });

  it("creates missing parents with MKCOL when PUT answers 409", async () => {
    const existing = new Set(["/"]);
    let putTried = false;
    const { fetch, calls } = mockFetch((req) => {
      const path = decodeURIComponent(new URL(req.url).pathname.slice(P.length)).replace(/\/$/, "") || "/";
      if (req.method === "PUT") {
        if (!putTried) {
          putTried = true;
          return empty(409);
        }
        existing.add(path);
        return empty(201);
      }
      if (req.method === "MKCOL") {
        const parent = path.slice(0, path.lastIndexOf("/")) || "/";
        if (!existing.has(parent)) return empty(409);
        existing.add(path);
        return empty(201);
      }
      if (req.method === "PROPFIND") {
        if (!existing.has(path)) return empty(404);
        return xml(207, multistatus(path.endsWith(".pdf") ? fileRow(`${P}${path}`, 1, '"n"') : folderRow(`${P}${path}/`)));
      }
      return empty(500);
    });
    const dav = new WebDavProvider({ url: BASE, fetch, ...fast });
    const e = await dav.write("/A/B/c.pdf", new Uint8Array([1]));
    expect(e.path).toBe("/A/B/c.pdf");
    expect(calls.filter((c) => c.method === "MKCOL").map((c) => c.url)).toEqual([`${BASE}A/B/`, `${BASE}A/`, `${BASE}A/B/`]);
  });

  it("MOVE sends an absolute Destination with Overwrite: F; 412 → conflict", async () => {
    const { fetch, calls } = mockFetch((req) => {
      if (req.method === "MOVE") return calls.filter((c) => c.method === "MOVE").length === 1 ? empty(201) : empty(412);
      return xml(207, multistatus(fileRow(`${P}/B/%E6%96%B0.pdf`, 1, '"m"')));
    });
    const dav = new WebDavProvider({ url: BASE, fetch, ...fast });
    const moved = await dav.move("/A/old.pdf", "/B/新.pdf");
    expect(calls[0]!.url).toBe(`${BASE}A/old.pdf`);
    expect(calls[0]!.headers.destination).toBe(`${BASE}B/%E6%96%B0.pdf`);
    expect(calls[0]!.headers.overwrite).toBe("F");
    expect(moved.path).toBe("/B/新.pdf");
    expect(isSyncError(await dav.move("/A/x.pdf", "/B/新.pdf").catch((e) => e), "conflict")).toBe(true);
  });

  it("knows a missing network by what every fetch says, that of the phone app, too", async () => {
    // Expo's: a plain Error, also for a request that took too long.
    class FetchError extends Error {
      constructor(message: string) {
        super(`fetch failed: ${message}`);
      }
    }
    const offline = [new TypeError("fetch failed"), new TypeError("Failed to fetch"), new TypeError("Network request failed"), new FetchError("Unable to resolve host \"dav.example\""), new FetchError("The operation was aborted.")];
    for (const e of offline) {
      const dav = new WebDavProvider({ url: BASE, username: "u", password: "p", ...fast, fetch: (() => Promise.reject(e)) as unknown as typeof fetch });
      expect(isSyncError(await dav.read("/a.pdf").catch((x) => x), "offline"), String(e)).toBe(true);
    }
    // Something else that went wrong is not the network.
    const dav = new WebDavProvider({ url: BASE, username: "u", password: "p", ...fast, fetch: (() => Promise.reject(new Error("out of memory"))) as unknown as typeof fetch });
    expect(isSyncError(await dav.read("/a.pdf").catch((x) => x), "offline")).toBe(false);
  });

  it("maps 401 → auth_expired, 507 → quota_exceeded, network failure → offline; GET reads bytes", async () => {
    let mode = 0;
    const { fetch } = mockFetch(() => {
      if (mode === 0) return empty(401);
      if (mode === 1) return empty(507);
      if (mode === 2) throw new TypeError("fetch failed");
      return bytesRes("%PDF");
    });
    const dav = new WebDavProvider({ url: JIANGUOYUN_DAV_URL, kind: "jianguoyun", username: "u", password: "p", fetch, ...fast });
    expect(isSyncError(await dav.list("/").catch((e) => e), "auth_expired")).toBe(true);
    mode = 1;
    expect(isSyncError(await dav.write("/a.pdf", new Uint8Array([1])).catch((e) => e), "quota_exceeded")).toBe(true);
    mode = 2;
    expect(isSyncError(await dav.read("/a.pdf").catch((e) => e), "offline")).toBe(true);
    mode = 3;
    expect(new TextDecoder().decode(await dav.read("/a.pdf"))).toBe("%PDF");
    expect(dav.kind).toBe("jianguoyun");
    expect(dav.capabilities).toMatchObject({ changeFeed: "poll", stableIds: false, atomicWrites: false });
  });

  it("poll change feed: full listing first, then a diff against the snapshot", async () => {
    let files = [fileRow(`${P}/F/a.pdf`, 1, '"1"'), fileRow(`${P}/F/b.pdf`, 1, '"1"')];
    const { fetch } = mockFetch(() => xml(207, multistatus(folderRow(`${P}/F/`) + files.join(""))));
    const dav = new WebDavProvider({ url: BASE, root: "/F", fetch, ...fast });
    const first = await dav.changes(null);
    expect(first.full).toBe(true);
    expect(first.changes).toHaveLength(2);
    files = [fileRow(`${P}/F/a.pdf`, 2, '"2"'), fileRow(`${P}/F/c.pdf`, 1, '"1"')];
    const next = await dav.changes(first.cursor);
    expect(next.full).toBeUndefined();
    expect(next.changes.map((c) => (c.type === "upsert" ? `+${c.entry.path}` : `-${c.path}`)).sort()).toEqual(["+/F/a.pdf", "+/F/c.pdf", "-/F/b.pdf"]);
  });

  it("quota from RFC 4331 properties", async () => {
    const { fetch } = mockFetch(() =>
      xml(
        207,
        multistatus(
          `<d:response><d:href>${P}/</d:href><d:propstat><d:prop><d:quota-used-bytes>100</d:quota-used-bytes><d:quota-available-bytes>900</d:quota-available-bytes></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`,
        ),
      ),
    );
    const dav = new WebDavProvider({ url: BASE, fetch, ...fast });
    expect(await dav.quota()).toEqual({ usedBytes: 100, totalBytes: 1000 });
  });
});
