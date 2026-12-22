import type { Hono } from "hono";
import type { AppDeps } from "../context.ts";
import { fail } from "../http/errors.ts";
import { approxRegion, contentDisposition, type AppEnv } from "../http/util.ts";
import { getRow, readVersionBytes, verifyFileToken } from "../services/documents.ts";
import { tempBlobAlive } from "../services/files.ts";
import { shareFileBytes } from "../services/sharing.ts";

const fileName = (title: string, ext = ".pdf") => `${title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim().slice(0, 150) || "document"}${ext}`;

/**
 * GET /v1/files/<payload>.<sig> — the 10-minute signed links (§8.18.3, §8.11). The signature is the
 * credential, so this route is CORS-open and needs no session. `?download=1` → attachment.
 */
export function fileRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  app.get("/v1/files/:token", async (c) => {
    const grant = verifyFileToken(deps, c.req.param("token"));
    if (!grant) throw fail.gone("This file link has expired. Open the document again to get a new link.");
    const download = c.req.query("download") === "1";
    let bytes: Uint8Array;
    let name: string;
    let mime = "application/pdf";
    if (grant.k === "doc") {
      const row = getRow(deps, grant.d);
      if (!row) throw fail.notFound("File");
      bytes = (await readVersionBytes(deps, grant.d, grant.v)).bytes;
      name = fileName(row.title);
    } else if (grant.k === "share") {
      const r = await shareFileBytes(deps, grant.s, grant.d, download, approxRegion(c, deps));
      bytes = r.bytes;
      name = fileName(r.title);
    } else {
      if (!tempBlobAlive(deps, grant.b)) throw fail.gone("This download has expired.");
      const b = await deps.blobs.get(grant.b);
      if (!b) throw fail.notFound("File");
      bytes = b;
      name = grant.n;
      mime = grant.t;
    }
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": mime,
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": contentDisposition(download || grant.k === "tmp" ? "attachment" : "inline", name),
      "Cache-Control": "private, no-store",
      "X-Frame-Options": "SAMEORIGIN",
    });
  });
}
