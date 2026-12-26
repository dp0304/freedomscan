import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { notices } from "../../scripts/notices.ts";
import { pdfjsAssets } from "../../scripts/pdfjs-assets.ts";

const licences = notices();

export default defineConfig({
  plugins: [react(), pdfjsAssets(), licences],
  build: {
    // Phones in the wild (older Android WebViews, WeChat's in-app browser, iOS 14+).
    target: ["es2020", "chrome87", "safari14", "firefox78", "edge88"],
    manifest: true,
    sourcemap: false,
    // pdf.js and its worker (lazy; share viewer, page count of odd PDFs) are ~1.3 MB by nature.
    // The initial-route budget is enforced by scripts/size.mjs instead.
    chunkSizeWarningLimit: 1400,
  },
  worker: { format: "es", plugins: () => [licences.worker()] },
  server: { port: 5175 },
  preview: { port: 5175 },
});
