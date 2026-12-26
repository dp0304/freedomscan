import react from "@astrojs/react";
import { readerFiles } from "@freedomscan/ocr-web/vite";
import { defineConfig } from "astro/config";
import { notices } from "../../scripts/notices.ts";
import { pdfjsAssets } from "../../scripts/pdfjs-assets.ts";
import { resolveSiteConfig } from "./src/lib/site.ts";

/**
 * Static SEO tool pages (§8.19). `EDITION=cn` builds the mainland-China site (zh-Hans only, no
 * foreign services) into dist-cn/; the default build is the international site in dist/.
 * SITE_URL / APP_URL / SOURCE_URL / ICP_NUMBER override the defaults (see README).
 */
const site = resolveSiteConfig(process.env);

const licences = notices();

export default defineConfig({
  site: site.origin,
  output: "static",
  outDir: site.edition === "cn" ? "./dist-cn" : "./dist",
  trailingSlash: "always",
  build: { format: "directory" },
  integrations: [react()],
  devToolbar: { enabled: false },
  // The network that tells writing from print, at /reader/.
  vite: { plugins: [readerFiles(), pdfjsAssets(), licences], worker: { format: "es", plugins: () => [licences.worker()] } },
});
