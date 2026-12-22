import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const require = createRequire(import.meta.url);
const PDFJS_DIR = dirname(require.resolve("pdfjs-dist/package.json"));
/** pdf.js loads these on demand (CJK cmaps, non-embedded standard fonts, JPX/JBIG2 decoders, ICC). */
const PDFJS_ASSET_DIRS = ["cmaps", "standard_fonts", "wasm", "iccs"] as const;
/** Scripting stays disabled in the viewer, so the QuickJS sandbox is never shipped. */
const SKIP_ASSET = /quickjs/i;

/**
 * Serves (dev) and emits (build) pdf.js support files under `<base>pdfjs/…` so the share viewer
 * never depends on a third-party CDN (also required for the CN edition, §9.4).
 */
function pdfjsAssets(): Plugin {
  let base = "/";
  return {
    name: "freedomscan:pdfjs-assets",
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0] ?? "";
        const prefix = `${base}pdfjs/`;
        if (!path.startsWith(prefix)) return next();
        const [dir, rawFile, ...rest] = path.slice(prefix.length).split("/");
        if (!dir || !rawFile || rest.length > 0 || !(PDFJS_ASSET_DIRS as readonly string[]).includes(dir)) return next();
        let file: string;
        try {
          file = decodeURIComponent(rawFile);
        } catch {
          return next();
        }
        if (!/^[\w.+-]+$/.test(file) || file.includes("..") || SKIP_ASSET.test(file)) return next();
        const full = join(PDFJS_DIR, dir, file);
        try {
          if (!statSync(full).isFile()) return next();
          res.setHeader("Content-Type", file.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
          res.end(readFileSync(full));
        } catch {
          next();
        }
      });
    },
    generateBundle() {
      for (const dir of PDFJS_ASSET_DIRS) {
        for (const file of readdirSync(join(PDFJS_DIR, dir))) {
          if (SKIP_ASSET.test(file)) continue;
          this.emitFile({ type: "asset", fileName: `pdfjs/${dir}/${file}`, source: readFileSync(join(PDFJS_DIR, dir, file)) });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsAssets()],
  build: {
    // Phones in the wild (older Android WebViews, WeChat's in-app browser, iOS 14+).
    target: ["es2020", "chrome87", "safari14", "firefox78", "edge88"],
    manifest: true,
    sourcemap: false,
    // pdf.js and its worker (lazy; share viewer / @freedomscan/pdf) are ~1.3 MB by nature.
    // The initial-route budget is enforced by scripts/size.mjs instead.
    chunkSizeWarningLimit: 1400,
  },
  worker: { format: "es" },
  server: { port: 5175 },
  preview: { port: 5175 },
});
