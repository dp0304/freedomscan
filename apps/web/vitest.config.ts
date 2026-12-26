import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { readerFiles, tongueFiles } from "@freedomscan/ocr-web/vite";

export default defineConfig({
  // No networks here: tests that read or translate bring their own reader and translator.
  plugins: [react(), readerFiles({ models: "/none" }), tongueFiles({ url: "https://scan.test/tongues" })],
  test: {
    environment: "happy-dom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["./test/setup.ts"],
    // No styles, except where a test reads them as text.
    css: { include: [/\?raw$/] },
    testTimeout: 15000,
  },
});
