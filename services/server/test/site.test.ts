import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, SETTINGS } from "../src/config.ts";
import { makeEnv, type TestEnv } from "./helpers.ts";

/** A server that brings the web app and the pages behind links along (dist/site, `build:site`). */
describe("the server's own pages", () => {
  const dir = mkdtempSync(join(tmpdir(), "fs-site-"));
  const script = "console.log('app');".repeat(20);
  let env: TestEnv;
  const page = { accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-encoding": "gzip, deflate" };

  beforeAll(() => {
    for (const folder of ["web/assets", "portal/assets"]) mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, "web/index.html"), "<title>web app</title>");
    writeFileSync(join(dir, "web/sw.js"), "// worker");
    writeFileSync(join(dir, "web/assets/index-abc.js"), script);
    writeFileSync(join(dir, "web/assets/index-abc.js.gz"), gzipSync(script));
    writeFileSync(join(dir, "portal/index.html"), "<title>portal</title>");
    writeFileSync(join(dir, "portal/assets/share-abc.js"), "// share");
    writeFileSync(join(dir, "secret.txt"), "not a page");
    env = makeEnv({ env: { SITE_DIR: dir, SELF_HOSTED: "true", PUBLIC_BASE_URL: "https://docs.example.org", APP_BASE_URL: "", PORTAL_BASE_URL: "" } });
  });
  afterAll(() => {
    env.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("shows the web app at its own address, on every screen", async () => {
    for (const path of ["/", "/welcome?step=signin", "/d/doc_1", "/settings/storage", "/index.html"]) {
      const res = await env.call("GET", path, { headers: page });
      expect([path, res.status, res.headers.get("content-type"), await res.text()]).toEqual([path, 200, "text/html; charset=utf-8", "<title>web app</title>"]);
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
    }
  });

  it("lets its pages run and load only what came from here", async () => {
    const policy = async (path: string) => (await env.call("GET", path, { headers: page })).headers.get("content-security-policy");
    const [web, portal] = [await policy("/documents"), await policy("/s/abc")];
    for (const said of [web, portal]) {
      expect(said).toMatch(/^default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; /);
      expect(said).toMatch(/; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'$/);
    }
    // The app may be told of another server or of a drive; who opens a link sends nothing anywhere else.
    expect(web).toContain("; connect-src 'self' blob: data: http: https:; ");
    expect(portal).toContain("; connect-src 'self' blob: data:; ");
    expect(await policy("/assets/index-abc.js")).toBeNull();
  });

  it("opens links to shared documents, requests and hand-offs with the pages for them", async () => {
    const { token } = await env.login("owner@example.com");
    const folders = await env.ok<{ id: string }[]>("GET", "/v1/folders", { token });
    const inbox = await env.ok<{ url: string }>("POST", "/v1/inbox-links", {
      token,
      json: { name: "Papers", items: [{ id: "a", name: "Lease", required: true }], destinationFolderId: folders[0]!.id, expiresAt: "2027-01-01T00:00:00Z", verification: "none", notifyOnSubmission: false },
    });
    expect(inbox.url).toMatch(/^https:\/\/docs\.example\.org\/r\//);
    for (const path of [new URL(inbox.url).pathname, "/s/abc", "/h/abc"]) expect(await (await env.call("GET", path, { headers: page })).text()).toBe("<title>portal</title>");
    expect(await (await env.call("GET", "/portal/assets/share-abc.js")).text()).toBe("// share");
  });

  it("tells the pages behind links whose privacy policy counts here, without building them again", async () => {
    writeFileSync(join(dir, "portal/index.html"), "<!doctype html><head><title>portal</title></head><body></body>");
    writeFileSync(join(dir, "portal/index.html.gz"), gzipSync("packed before anybody knew"));
    const at = { SITE_DIR: dir, SELF_HOSTED: "true", PUBLIC_BASE_URL: "https://docs.example.org", APP_BASE_URL: "", PORTAL_BASE_URL: "" };
    const theirs = makeEnv({ env: { ...at, PRIVACY_URL: 'https://example.org/privacy?a=1&b="2"$&' } });
    const nobody = makeEnv({ env: at });
    try {
      const res = await theirs.call("GET", "/r/abc", { headers: page });
      const text = await res.text();
      expect(text).toContain('<meta name="freedomscan:privacy" content="https://example.org/privacy?a=1&amp;b=&quot;2&quot;$&amp;" />\n</head>');
      expect([res.headers.get("content-type"), res.headers.get("cache-control"), res.headers.get("content-encoding"), res.headers.get("content-length")]).toEqual(["text/html; charset=utf-8", "no-cache", null, String(text.length)]);
      const head = await theirs.call("HEAD", "/s/abc", { headers: page });
      expect([head.status, head.headers.get("content-length"), await head.text()]).toEqual([200, String(text.length), ""]);
      // The web app asks: it may be signed in at another server than the one it came from.
      expect(await (await theirs.call("GET", "/", { headers: page })).text()).toBe("<title>web app</title>");
      expect(await theirs.ok("GET", "/v1/config")).toMatchObject({ privacyUrl: 'https://example.org/privacy?a=1&b="2"$&', termsUrl: null });
      expect(await nobody.ok("GET", "/v1/config")).toMatchObject({ privacyUrl: null, termsUrl: null });
      expect((await nobody.call("GET", "/r/abc", { headers: page })).headers.get("content-encoding")).toBe("gzip");
    } finally {
      theirs.close();
      nobody.close();
      writeFileSync(join(dir, "portal/index.html"), "<title>portal</title>");
      rmSync(join(dir, "portal/index.html.gz"));
    }
  });

  it("sends what never changes packed and for good, and the rest anew", async () => {
    const res = await env.call("GET", "/assets/index-abc.js", { headers: { "accept-encoding": "gzip, br" } });
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(gunzipSync(Buffer.from(await res.arrayBuffer())).toString()).toBe(script);
    const plain = await env.call("GET", "/assets/index-abc.js");
    expect([plain.headers.get("content-encoding"), plain.headers.get("content-type"), await plain.text()]).toEqual([null, "text/javascript; charset=utf-8", script]);
    expect((await env.call("GET", "/sw.js")).headers.get("cache-control")).toBe("no-cache");
    const head = await env.call("HEAD", "/assets/index-abc.js");
    expect([head.status, head.headers.get("content-length"), await head.text()]).toEqual([200, String(script.length), ""]);
  });

  it("never answers a program with a page, and never gives out other files", async () => {
    for (const path of ["/v1/nothing", "/mcp/nothing", "/oauth/nothing", "/.well-known/nothing"]) {
      const res = await env.call("GET", path, { headers: page });
      expect([path, res.status, res.headers.get("content-type")]).toEqual([path, 404, "application/json"]);
    }
    // A script of a version from before an update.
    expect((await env.call("GET", "/assets/index-old.js", { headers: { accept: "*/*" } })).status).toBe(404);
    for (const path of ["/portal/../secret.txt", "/portal/..%2Fsecret.txt", "/..%2f..%2fsecret.txt", "//secret.txt", "/assets/index-abc.js.gz"]) {
      expect((await env.call("GET", path, { headers: { accept: "*/*" } })).status, path).toBe(404);
    }
  });

  it("needs no other setting than its own address", () => {
    const at = { SELF_HOSTED: "true", PUBLIC_BASE_URL: "https://docs.example.org" };
    expect(loadConfig({ ...at, SITE_DIR: dir })).toMatchObject({ appBaseUrl: "https://docs.example.org", portalBaseUrl: "https://docs.example.org", corsOrigins: ["https://docs.example.org"] });
    expect(loadConfig({ ...at, SITE_DIR: dir, PORTAL_BASE_URL: "https://links.example.org" }).portalBaseUrl).toBe("https://links.example.org");
    // Without the pages: the development servers of both apps.
    expect(loadConfig({ ...at, SITE_DIR: "none" })).toMatchObject({ siteDir: null, appBaseUrl: "http://localhost:5173", portalBaseUrl: "http://localhost:5175" });
  });
});

describe("the settings of the self-hosting guide", () => {
  const example = parseEnv(readFileSync(new URL("../../../infra/.env.example", import.meta.url), "utf8")) as Record<string, string>;

  it("name every setting there is, and no other", () => {
    expect(Object.keys(example).sort()).toEqual([...SETTINGS].sort());
  });

  it("start a server as they are, whose links lead to itself", () => {
    const config = loadConfig({ ...example, SITE_DIR: "/srv/site" });
    expect(config).toMatchObject({ env: "production", selfHosted: true, appBaseUrl: "http://localhost:8787", portalBaseUrl: "http://localhost:8787", pdfFontFiles: [], sessionTtlDays: 90 });
  });
});
