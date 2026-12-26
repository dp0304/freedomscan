// Bundles the server into dist/: main.js (workspace libraries inlined), pdf-worker.js (the threads that work on
// PDFs, src/lib/pdf-thread.ts) and, beside them, what is loaded at run time. dist/ needs nothing else than Node: `node scripts/smoke.mjs` proves it.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { licences, NOTICES_FILE } from "../../scripts/notices.ts";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));

const { metafile } = await build({
  metafile: true,
  entryPoints: [join(here, "src/main.ts"), join(here, "src/lib/pdf-worker.ts")],
  entryNames: "[name]",
  outdir: join(here, "dist"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  legalComments: "linked",
  // Read at run time: see below. The rest is optional and not used by the server.
  external: ["pdfjs-dist", "canvas", "@napi-rs/canvas", "sharp"],
  define: { __FREEDOMSCAN_VERSION__: JSON.stringify(pkg.version) },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});

// pdf.js finds its worker, character maps and fonts by their place on disk, and draws pages (blacking out,
// §8.4) on a native canvas: both have to lie in a node_modules of their own.
const modules = join(here, "dist/node_modules");
rmSync(modules, { recursive: true, force: true });
const ship = (name, from, keep) => {
  const dir = dirname(createRequire(from).resolve(`${name}/package.json`));
  // (QuickJS is there to run the scripts inside documents. Nothing here ever does.)
  for (const part of keep ?? ["."]) cpSync(join(dir, part), join(modules, name, part), { recursive: true, filter: (f) => !/node_modules|quickjs/i.test(f.slice(dir.length)) });
  return join(dir, "package.json");
};
const pdfjs = ship("pdfjs-dist", join(here, "../../packages/pdf/package.json"), ["package.json", "LICENSE", "legacy/build/pdf.mjs", "legacy/build/pdf.worker.mjs", "cmaps", "standard_fonts", "wasm", "iccs"]);
const canvas = ship("@napi-rs/canvas", pdfjs);
// The one for this machine. Building for another needs its package installed: run the build there.
const native = Object.keys(JSON.parse(readFileSync(canvas, "utf8")).optionalDependencies).filter((name) => {
  try {
    ship(name, canvas);
    return true;
  } catch {
    return false;
  }
});
writeFileSync(join(here, "dist", NOTICES_FILE), licences([...Object.keys(metafile.inputs).map((f) => resolve(f)), pdfjs, canvas]));
if (!native.length || !existsSync(join(modules, "pdfjs-dist/legacy/build/pdf.worker.mjs"))) throw new Error("dist/ is not complete: pdf.js or its canvas is missing");
console.log(`built dist/main.js with pdfjs-dist, @napi-rs/canvas, ${native.join(", ")}`);
