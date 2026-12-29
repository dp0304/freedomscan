import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readerFiles, tongueFiles } from "@freedomscan/ocr-web/vite";
import { notices, NOTICES_FILE } from "../../scripts/notices.ts";
import { pdfjsAssets } from "../../scripts/pdfjs-assets.ts";
import { firstLoad } from "./scripts/first-load.ts";

/** The networks that read text: large, and fetched when somebody wants to read. */
const READER = "reader";

/**
 * Emits `sw.js` (PWA, §8.10) with the list of built files inlined, so the service worker can
 * precache the whole shell and local mode keeps working offline.
 */
function serviceWorker(): Plugin {
  return {
    name: "freedomscan-service-worker",
    apply: "build",
    generateBundle: {
      // After the reader's files: it takes one out of the build again.
      order: "post",
      handler(_options, bundle) {
        // Fonts of the sample documents are needed once, when a library is made, and only one of them.
        const once = (f: string) => {
          const part = bundle[f];
          return part?.type === "chunk" && part.moduleIds.some((id) => id.includes("/data/sample-fonts/"));
        };
        // Of what pdf.js fetches, the decoders of scans: without them such a paper would be white offline. The other 190 files are kept once they were needed (sw.template.js).
        const forPdf = (f: string) => f.startsWith("pdfjs/") && !/^pdfjs\/wasm\/(?:jbig2|openjpeg)\.wasm$/.test(f);
        const files = Object.keys(bundle)
          // (of the fonts for formulas every browser takes the woff2)
          .filter((f) => !once(f) && !forPdf(f) && f !== NOTICES_FILE && !f.endsWith(".map") && f !== "index.html" && !f.startsWith(`${READER}/`) && !/\/KaTeX_[^/]+\.(?:woff|ttf)$/.test(f))
          .sort();
        if (!files.includes("pdfjs/wasm/jbig2.wasm")) this.error("The decoders of scans are missing (pdfjsAssets): such papers would come out white.");
        const version = createHash("sha256").update(files.join("\n")).digest("hex").slice(0, 12);
        const template = readFileSync(fileURLToPath(new URL("./sw/sw.template.js", import.meta.url)), "utf8");
        const extra = ["manifest.webmanifest", "icon.svg", "icon-maskable.svg", "apple-touch-icon.png"];
        const [before, after, ...more] = template.split("__PRECACHE__");
        if (after === undefined || more.length) throw new Error("sw.template.js: one __PRECACHE__ is expected");
        const source = before + JSON.stringify({ version, files: [...files, ...extra] }) + after;
        this.emitFile({ type: "asset", fileName: "sw.js", source });
      },
    },
  };
}

/** The library's own pdf.js: it is given the app's at the start (`connectPdfLibrary`), and nobody should download two. */
function onePdfjs(): Plugin {
  return {
    name: "freedomscan-one-pdfjs",
    apply: "build",
    enforce: "pre",
    resolveId: (id) => (id.startsWith("pdfjs-dist/legacy/build/") ? "\0own-pdfjs" : null),
    load: (id) => (id === "\0own-pdfjs" ? "export {};" : null),
  };
}

/**
 * The style sheet after the sign that the app is on its way: what stands above it is painted without it. The scripts
 * wait for it wherever it stands, so the app itself is never seen without its looks. The style sheets of parts that are
 * loaded later go behind it, as in development: Vite puts them into the head, where they would stand before it and lose.
 */
function signFirst(): Plugin {
  let behind = false;
  return {
    name: "freedomscan-sign-first",
    apply: "build",
    transform: {
      filter: { id: /\0vite\/preload-helper\.js$/ },
      handler(code) {
        const to = code.replace("document.head.appendChild(link)", "document.body.appendChild(link)");
        behind = to !== code;
        return { code: to, map: null };
      },
    },
    transformIndexHtml: {
      order: "post",
      handler(html) {
        if (!behind) throw new Error("Vite adds style sheets in another way than before (preload-helper): they have to stand behind the app's own");
        const sheets = html.match(/[ \t]*<link rel="stylesheet"[^>]*>\n?/g) ?? [];
        const app = html.indexOf('<div id="root">');
        if (!sheets.length || app < 0) throw new Error("index.html: a style sheet and #root are expected");
        return sheets.reduce((page, sheet) => page.replace(sheet, ""), html).replace('<div id="root">', () => `${sheets.join("").trim()}\n    <div id="root">`);
      },
    },
  };
}

/** The fonts of the Chinese sample documents. */
const licences = notices([{ name: "Noto Sans TC, Noto Sans SC, LXGW WenKai TC (parts of them)", licence: "OFL-1.1", text: readFileSync(fileURLToPath(new URL("./src/data/sample-fonts/OFL.txt", import.meta.url)), "utf8").trim() }]);

// Heavy libraries (pdf.js, @freedomscan/pdf, imaging, regions, core) are only reached through
// dynamic import() so the initial bundle stays small.
export default defineConfig({
  // Language packs take 22 to 34 MB each: hosts that don't take such files get the address of another server.
  plugins: [onePdfjs(), react(), readerFiles({ dir: READER }), tongueFiles({ url: process.env["FREEDOMSCAN_TONGUES_URL"] }), licences, pdfjsAssets(), serviceWorker(), signFirst(), firstLoad()],
  build: {
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
    // What every visit needs in one file: as more than thirty small ones it waited in line, six at a time.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: "start", tags: ["$initial"] }] } } },
  },
  worker: { format: "es", plugins: () => [licences.worker()] },
  server: { port: 5173 },
  preview: { port: 4173 },
});
