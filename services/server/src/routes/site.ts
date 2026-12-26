import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { getMimeType } from "hono/utils/mime";
import type { AppDeps } from "../context.ts";
import type { AppEnv } from "../http/util.ts";
import { legalLinks } from "./system.ts";

/** What programs talk to. A wrong address there is answered in JSON and never with a page. */
const FOR_PROGRAMS = /^\/(?:v1|mcp|oauth|\.well-known)(?:\/|$)/;

/**
 * What the pages may load and run: what this server gave them. They show files of other people, and from the same address
 * comes the session of whoever is signed in: a hole in what draws those files must not become a way there.
 * `alsoTo`: where else they may send something.
 */
const policy = (alsoTo = "") =>
  [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'", // (the networks, and what pdf.js unpacks pictures with)
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    `connect-src 'self' blob: data:${alsoTo}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

interface SiteFile {
  path: string;
  size: number;
  /** Made by the build: nothing is packed while somebody waits. */
  gzip: { path: string; size: number } | null;
  headers: Record<string, string>;
  /** Not as it lies on the disk. */
  text?: string;
}

/** Every file of a built site by its address. What is not in this list is not served, however somebody asks for it. */
function filesOf(dir: string, pagePolicy: string): Map<string, SiteFile> {
  const sizes = new Map<string, number>();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    sizes.set(relative(dir, path).split(sep).join("/"), statSync(path).size);
  }
  const files = new Map<string, SiteFile>();
  for (const [name, size] of sizes) {
    if (name.endsWith(".gz")) continue;
    const packed = sizes.get(`${name}.gz`);
    files.set(`/${name}`, {
      path: join(dir, name),
      size,
      gzip: packed === undefined ? null : { path: join(dir, `${name}.gz`), size: packed },
      headers: {
        "Content-Type": getMimeType(name) ?? "application/octet-stream",
        // These have their hash in their name and never change. A page is asked for every time, or nobody would get an update.
        "Cache-Control": /^(?:assets|reader|tongues)\//.test(name) ? "public, max-age=31536000, immutable" : "no-cache",
        ...(packed === undefined ? {} : { Vary: "Accept-Encoding" }),
        ...(name.endsWith(".html") ? { "Content-Security-Policy": pagePolicy } : {}),
      },
    });
  }
  return files;
}

function send(c: Context<AppEnv>, file: SiteFile): Response {
  const packed = file.gzip && /\bgzip\b/.test(c.req.header("accept-encoding") ?? "") ? file.gzip : null;
  const { path, size } = packed ?? file;
  const headers = { ...file.headers, "Content-Length": String(size), ...(packed ? { "Content-Encoding": "gzip" } : {}) };
  // (Hono would drop the body, and nobody would ever close the file)
  if (c.req.raw.method === "HEAD") return c.body(null, 200, headers);
  if (file.text !== undefined) return c.body(file.text, 200, headers);
  return c.body(Readable.toWeb(createReadStream(path)) as ReadableStream, 200, headers);
}

/**
 * The pages behind links are built once, for every server. Which privacy policy counts for what a stranger hands in
 * there, only this server knows (`PRIVACY_URL`): the page is given the address on its way (`served()` of the portal).
 */
function withPrivacy(page: SiteFile, address: string | null): SiteFile {
  if (!address) return page;
  const text = readFileSync(page.path, "utf8").replace(/(?=<\/head>)/, () => `${html`<meta name="freedomscan:privacy" content="${address}" />`}\n`);
  const { Vary: _, ...headers } = page.headers;
  return { ...page, text, size: Buffer.byteLength(text), gzip: null, headers };
}

/**
 * The web app and the pages behind links (`/s/…`, `/r/…`, `/h/…`), for a server that brings them along (`SITE_DIR`):
 * one address for everything, and no other origin that would have to be allowed. Comes after all other routes.
 */
export function siteRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const dir = deps.config.siteDir;
  if (!dir) return;
  // (the app can be told of another server, and of a drive)
  const [web, portal] = [filesOf(join(dir, "web"), policy(" http: https:")), filesOf(join(dir, "portal"), policy())];
  const pageOf = (files: Map<string, SiteFile>, name: string): SiteFile => {
    const page = files.get("/index.html");
    if (!page) throw new Error(`SITE_DIR: ${join(dir, name)} has no index.html`);
    return page;
  };
  const [webPage, portalPage] = [pageOf(web, "web"), withPrivacy(pageOf(portal, "portal"), legalLinks(deps).privacyUrl)];

  for (const link of ["/s/*", "/r/*", "/h/*"]) app.get(link, (c) => send(c, portalPage));
  app.get("/portal/*", (c, next) => {
    const file = portal.get(c.req.path.slice("/portal".length));
    return file ? send(c, file) : next();
  });
  app.get("*", async (c, next) => {
    if (FOR_PROGRAMS.test(c.req.path)) return next();
    const file = web.get(c.req.path);
    if (file) return send(c, file);
    // Every other address is a screen of the app. A script or picture that is gone must not get a page instead.
    return c.req.header("accept")?.includes("text/html") ? send(c, webPage) : next();
  });
}
