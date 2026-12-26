/**
 * What pdf.js fetches when a page needs it: the tables for Chinese, Japanese and Korean text whose font isn't in the
 * file, the standard fonts, the decoders of fax (CCITT), JBIG2 and JPEG 2000 scans, colour profiles. Without them such
 * a page comes out white. Each app serves them itself at `<base>pdfjs/`, never somebody else's server (§9.4).
 */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";

const ROOT = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const DIRS = ["cmaps", "standard_fonts", "wasm", "iccs"];
/** Scripts inside documents are never run, so what runs them isn't shipped. */
const SKIP = /quickjs/i;

/** `cmaps/UniGB-UCS2-H.bcmap`, … */
const files = (): string[] => DIRS.flatMap((dir) => readdirSync(join(ROOT, dir)).filter((f) => !SKIP.test(f)).map((f) => `${dir}/${f}`));

export function pdfjsAssets(): Plugin {
  let base = "/";
  return {
    name: "freedomscan-pdfjs-assets",
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      const known = new Set(files());
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0] ?? "";
        const file = path.startsWith(`${base}pdfjs/`) ? path.slice(base.length + 6) : "";
        if (!known.has(file)) return next();
        res.setHeader("Content-Type", file.endsWith(".wasm") ? "application/wasm" : file.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(join(ROOT, file)));
      });
    },
    generateBundle() {
      // (a site that is rendered first has a build for that, too)
      if (this.environment.name !== "client") return;
      for (const file of files()) this.emitFile({ type: "asset", fileName: `pdfjs/${file}`, source: readFileSync(join(ROOT, file)) });
    },
  };
}
