import { createReadStream } from "node:fs";
import { cp } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@astrojs/react";
import { type AstroIntegration, defineConfig } from "astro/config";
import { resolveSiteConfig } from "./src/lib/site.ts";

/**
 * Static SEO tool pages (§8.19). `EDITION=cn` builds the mainland-China site (zh-Hans only, no
 * foreign services) into dist-cn/; the default build is the international site in dist/.
 * SITE_URL / APP_URL / SOURCE_URL / ICP_NUMBER override the defaults (see README).
 */
const site = resolveSiteConfig(process.env);

/** pdf.js runtime assets (CMaps, standard fonts, wasm decoders, ICC profiles), self-hosted at /pdfjs/. */
const PDFJS_ROOT = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const PDFJS_DIRS = ["cmaps", "standard_fonts", "wasm", "iccs"];

function pdfjsAssets(): AstroIntegration {
  return {
    name: "freedomscan-pdfjs-assets",
    hooks: {
      "astro:server:setup": ({ server }) => {
        server.middlewares.use((req, res, next) => {
          const url = (req.url ?? "").split("?")[0] ?? "";
          if (!url.startsWith("/pdfjs/")) return next();
          const rel = decodeURIComponent(url.slice("/pdfjs/".length));
          if (rel.includes("..") || !PDFJS_DIRS.includes(rel.split("/")[0] ?? "")) return next();
          if (rel.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
          createReadStream(path.join(PDFJS_ROOT, rel))
            .on("error", () => next())
            .pipe(res);
        });
      },
      "astro:build:done": async ({ dir }) => {
        const out = fileURLToPath(new URL("pdfjs/", dir));
        for (const d of PDFJS_DIRS) await cp(path.join(PDFJS_ROOT, d), path.join(out, d), { recursive: true });
      },
    },
  };
}

export default defineConfig({
  site: site.origin,
  output: "static",
  outDir: site.edition === "cn" ? "./dist-cn" : "./dist",
  trailingSlash: "always",
  build: { format: "directory" },
  integrations: [react(), pdfjsAssets()],
  devToolbar: { enabled: false },
});
