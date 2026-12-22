// Bundles the server into dist/main.js (workspace libraries inlined; node built-ins external).
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  legalComments: "linked",
  // Optional native/heavy deps some libraries load lazily; resolved at runtime if installed.
  external: ["pdfjs-dist", "canvas", "@napi-rs/canvas", "sharp"],
  define: { __FREEDOMSCAN_VERSION__: JSON.stringify(pkg.version) },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
console.log("built dist/main.js");
