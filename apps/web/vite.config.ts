import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Emits `sw.js` (PWA, §8.10) with the list of built files inlined, so the service worker can
 * precache the whole shell and local mode keeps working offline.
 */
function serviceWorker(): Plugin {
  return {
    name: "freedomscan-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => !f.endsWith(".map") && f !== "index.html")
        .sort();
      const version = createHash("sha256").update(files.join("\n")).digest("hex").slice(0, 12);
      const template = readFileSync(fileURLToPath(new URL("./sw/sw.template.js", import.meta.url)), "utf8");
      const extra = ["manifest.webmanifest", "icon.svg", "icon-maskable.svg"];
      const source = template.replace("__PRECACHE__", JSON.stringify({ version, files: [...files, ...extra] }));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

// Heavy libraries (pdf.js, @freedomscan/pdf, imaging, regions, core) are only reached through
// dynamic import() so the initial bundle stays small.
export default defineConfig({
  plugins: [react(), serviceWorker()],
  build: {
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
  },
  worker: { format: "es" },
  server: { port: 5173 },
  preview: { port: 4173 },
});
