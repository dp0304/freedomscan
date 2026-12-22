/**
 * End-to-end: the sync engine over the real WebDAV adapter, against an in-memory WebDAV server
 * (path-only ids, poll feed, non-atomic writes → staged uploads + MOVE).
 */
import { describe, expect, it } from "vitest";
import { WebDavProvider } from "../src/providers/webdav.ts";
import { Clock, Device, fakePdf, text } from "./helpers.ts";
import { type Req, empty, fast, mockFetch, xml } from "./mock-fetch.ts";

const ORIGIN = "https://dav.test";
const BASE = "/remote.php/dav/files/me";

function fakeDavServer() {
  type Node = { folder: boolean; bytes: Uint8Array; etag: string; mtime: string };
  const nodes = new Map<string, Node>([["/", { folder: true, bytes: new Uint8Array(), etag: '"0"', mtime: new Date().toUTCString() }]]);
  let seq = 0;
  const pathOf = (url: string) => {
    const p = decodeURIComponent(new URL(url, ORIGIN).pathname.slice(BASE.length)).replace(/\/+$/, "");
    return p || "/";
  };
  const parent = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
  const under = (p: string) => [...nodes.keys()].filter((k) => k === p || k.startsWith(`${p}/`));
  const put = (p: string, bytes: Uint8Array, folder = false) =>
    nodes.set(p, { folder, bytes, etag: `"e${++seq}"`, mtime: new Date(Date.UTC(2026, 11, 21, 10, 0, seq)).toUTCString() });
  const row = (p: string, n: Node) =>
    `<d:response><d:href>${BASE}${p.split("/").map(encodeURIComponent).join("/")}${n.folder && p !== "/" ? "/" : ""}</d:href><d:propstat><d:prop>` +
    (n.folder ? "<d:resourcetype><d:collection/></d:resourcetype>" : `<d:resourcetype/><d:getcontentlength>${n.bytes.length}</d:getcontentlength>`) +
    `<d:getlastmodified>${n.mtime}</d:getlastmodified><d:getetag>${n.etag}</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;

  const handler = (req: Req): Response => {
    const p = pathOf(req.url);
    const node = nodes.get(p);
    switch (req.method) {
      case "PROPFIND": {
        if (!node) return empty(404);
        const kids = req.headers.depth === "1" && node.folder ? [...nodes.keys()].filter((k) => k !== p && parent(k) === p) : [];
        return xml(207, `<d:multistatus xmlns:d="DAV:">${[p, ...kids].map((k) => row(k, nodes.get(k)!)).join("")}</d:multistatus>`);
      }
      case "GET":
        return node && !node.folder ? new Response(node.bytes as unknown as BodyInit) : empty(404);
      case "PUT": {
        if (!nodes.get(parent(p))?.folder) return empty(409);
        if (req.headers["if-none-match"] === "*" && node) return empty(412);
        if (req.headers["if-match"] && node?.etag !== req.headers["if-match"]) return empty(412);
        put(p, req.body as Uint8Array);
        return empty(node ? 204 : 201);
      }
      case "MKCOL":
        if (node) return empty(405);
        if (!nodes.get(parent(p))?.folder) return empty(409);
        put(p, new Uint8Array(), true);
        return empty(201);
      case "MOVE":
      case "COPY": {
        if (!node) return empty(404);
        const dest = pathOf(req.headers.destination!);
        if (nodes.has(dest)) return empty(412);
        if (!nodes.get(parent(dest))?.folder) return empty(409);
        for (const k of under(p)) {
          const n = nodes.get(k)!;
          nodes.set(dest + k.slice(p.length), { ...n });
          if (req.method === "MOVE") nodes.delete(k);
        }
        return empty(201);
      }
      case "DELETE":
        if (!node) return empty(404);
        for (const k of under(p)) nodes.delete(k);
        return empty(204);
      default:
        return empty(405);
    }
  };
  return { nodes, put, handler, text: (p: string) => text(nodes.get(p)?.bytes) };
}

describe("SyncEngine × WebDAV adapter (end to end)", () => {
  it("uploads via staging, syncs a second device, follows a remote rename, archives an external edit", async () => {
    const server = fakeDavServer();
    const { fetch, calls } = mockFetch(server.handler);
    const dav = () => new WebDavProvider({ url: `${ORIGIN}${BASE}/`, username: "me", password: "pw", root: "/Freedomscan", fetch, ...fast });
    const clock = new Clock();
    const a = new Device(dav(), clock, "iPhone");
    await a.create("DOC1", "住家/租約.pdf", "lease v1");

    const r1 = await a.sync();
    expect(r1).toMatchObject({ state: "synced", uploaded: 1 });
    expect(server.text("/Freedomscan/住家/租約.pdf")).toContain("FSID:DOC1");
    expect(server.nodes.has("/Freedomscan/.freedomscan/README.txt")).toBe(true);
    expect([...server.nodes.keys()].filter((k) => k.startsWith("/Freedomscan/.freedomscan/tmp/") && !server.nodes.get(k)!.folder)).toEqual([]);
    expect(calls.some((c) => c.method === "MOVE" && c.url.includes("/.freedomscan/tmp/"))).toBe(true); // staged → moved into place

    const b = new Device(dav(), clock, "iPad");
    const r2 = await b.sync();
    expect(r2).toMatchObject({ state: "synced", downloaded: 1 });
    expect((await b.record("DOC1"))!.path).toBe("住家/租約.pdf");

    // Renamed on the server (e.g. in the Nextcloud web UI): path-only provider → matched by embedded id.
    const node = server.nodes.get("/Freedomscan/住家/租約.pdf")!;
    server.nodes.delete("/Freedomscan/住家/租約.pdf");
    server.nodes.set("/Freedomscan/住家/2026 租約.pdf", node);
    await a.sync();
    expect((await a.record("DOC1"))!.path).toBe("住家/2026 租約.pdf");
    expect(a.eventsOf("renamed").length + a.eventsOf("moved").length).toBe(1);

    // Edited on the server → new version locally; the old bytes are archived (also on the server).
    server.put("/Freedomscan/住家/2026 租約.pdf", fakePdf("DOC1", "lease v2"));
    await a.sync();
    expect(await a.content("DOC1")).toContain("lease v2");
    expect(a.eventsOf("new_version")).toHaveLength(1);
    await a.sync();
    expect(server.text("/Freedomscan/.freedomscan/versions/DOC1/1.pdf")).toContain("lease v1");
    expect(server.text("/Freedomscan/住家/2026 租約.pdf")).toContain("lease v2");
  });

  it("both sides changed → both copies kept on the server", async () => {
    const server = fakeDavServer();
    const { fetch } = mockFetch(server.handler);
    const clock = new Clock();
    const a = new Device(new WebDavProvider({ url: `${ORIGIN}${BASE}/`, root: "/Freedomscan", fetch, ...fast }), clock, "iPhone");
    await a.create("DOC1", "a.pdf", "base");
    await a.sync();
    await a.edit("DOC1", "mine");
    server.put("/Freedomscan/a.pdf", fakePdf("DOC1", "theirs"));
    const r = await a.sync();
    expect(r.conflicts).toBe(1);
    await a.sync();
    const pdfs = [...server.nodes.keys()].filter((k) => /^\/Freedomscan\/[^/]+\.pdf$/.test(k)).sort();
    expect(pdfs).toHaveLength(2);
    const contents = pdfs.map((k) => server.text(k)!);
    expect(contents.some((c) => c.includes("mine"))).toBe(true);
    expect(contents.some((c) => c.includes("theirs"))).toBe(true);
  });
});
