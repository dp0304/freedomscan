// Reports what a phone downloads per route (JS + CSS, raw and gzip) from dist/.vite/manifest.json.
// Usage: node scripts/size.mjs  (run after `vite build`; `pnpm build` does both).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const manifestPath = join(dist, ".vite", "manifest.json");
if (!existsSync(manifestPath)) {
  console.error("size: dist/.vite/manifest.json not found — run `vite build` first.");
  process.exit(1);
}
/** @type {Record<string, {file: string, imports?: string[], dynamicImports?: string[], css?: string[], isEntry?: boolean}>} */
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

/** Initial-route budget (gzip, JS + CSS). A warning, not a failure: it is a guide for reviewers. */
const BUDGET_GZIP_KB = 120;

const ENTRY = "index.html";
const BOOT = ["src/i18n/load.ts"];
const DEMO = "src/api/demo.ts";
const ROUTES = [
  ["/r/:token  inbox", "src/inbox/InboxPage.tsx"],
  ["/s/:token  share", "src/share/SharePage.tsx"],
  ["/h/:id     hand-off", "src/handoff/HandoffPage.tsx"],
  ["/          home", "src/pages/HomePage.tsx"],
];
const LAZY = [
  ["camera view (opened on demand)", "src/capture/CameraView.tsx", "src/inbox/InboxPage.tsx"],
  ["PDF reader (after unlock)", "src/share/Reader.tsx", "src/share/SharePage.tsx"],
  ["pdf.js (reader; PDF page count)", "../../node_modules/pdfjs-dist/legacy/build/pdf.mjs", "src/share/SharePage.tsx"],
  ["@freedomscan/imaging (no-Worker path)", "../../packages/imaging/src/index.ts", "src/inbox/InboxPage.tsx"],
  ["@freedomscan/pdf (item confirmed)", "../../packages/pdf/src/index.ts", "src/inbox/InboxPage.tsx"],
  ["@freedomscan/i18n/core (idle, after paint)", "../../packages/i18n/src/core.ts", "src/inbox/InboxPage.tsx"],
];

function chunk(key) {
  const c = manifest[key];
  if (!c) throw new Error(`size: "${key}" is not in the manifest (renamed?)`);
  return c;
}

/** The chunks a key needs before it runs: itself plus static imports, transitively. */
function closure(keys) {
  const seen = new Set();
  const visit = (k) => {
    if (seen.has(k) || !manifest[k]) return;
    seen.add(k);
    for (const i of manifest[k].imports ?? []) visit(i);
  };
  for (const k of keys) {
    chunk(k);
    visit(k);
  }
  return seen;
}

const cache = new Map();
function sizeOf(file) {
  if (!cache.has(file)) {
    const buf = readFileSync(join(dist, file));
    cache.set(file, { raw: buf.length, gz: gzipSync(buf, { level: 9 }).length, text: buf.toString("latin1") });
  }
  return cache.get(file);
}

function measure(keys, exclude = new Set()) {
  const files = new Set();
  for (const k of closure(keys)) {
    if (exclude.has(k)) continue;
    files.add(manifest[k].file);
    for (const css of manifest[k].css ?? []) files.add(css);
  }
  let js = 0, jsGz = 0, css = 0, cssGz = 0;
  for (const f of files) {
    const s = sizeOf(f);
    if (f.endsWith(".css")) { css += s.raw; cssGz += s.gz; } else { js += s.raw; jsGz += s.gz; }
  }
  return { files, js, jsGz, css, cssGz };
}

const kb = (n) => (n / 1024).toFixed(1).padStart(7) + " KB";
const row = (label, m) =>
  `${label.padEnd(36)} JS ${kb(m.js)} (gzip ${kb(m.jsGz)})   CSS ${kb(m.css)} (gzip ${kb(m.cssGz)})`;

const lines = [];
const warnings = [];
lines.push("Initial download per route (entry + i18n + page chunk, all static imports):");
for (const [label, key] of ROUTES) {
  const m = measure([ENTRY, ...BOOT, key]);
  lines.push(row(label, m));
  if ((m.jsGz + m.cssGz) / 1024 > BUDGET_GZIP_KB) warnings.push(`${label.trim()} is over the ${BUDGET_GZIP_KB} KB gzip budget`);
  for (const f of m.files) {
    if (/\bZodError\b/.test(sizeOf(f).text)) warnings.push(`${label.trim()}: zod found in initial chunk ${f}`);
    if (/pdf\.js|PDFDocumentProxy|GlobalWorkerOptions/.test(sizeOf(f).text) && key !== "src/share/SharePage.tsx")
      warnings.push(`${label.trim()}: pdf.js code found in initial chunk ${f}`);
  }
}
const demo = measure([DEMO], closure([ENTRY, ...BOOT]));
lines.push(row("+ demo fixtures (?demo=1 only)", demo));
lines.push("");
lines.push("Lazy chunks (only when used; excludes code already loaded by the route):");
for (const [label, key, owner] of LAZY) {
  if (!manifest[key]) {
    lines.push(`${label.padEnd(36)} (not in this build)`);
    continue;
  }
  lines.push(row(label, measure([key], closure([ENTRY, ...BOOT, owner]))));
}

// Workers and other emitted JS that are not manifest chunks (pdf.js worker, imaging worker).
const assetsDir = join(dist, "assets");
const WORKER_LABEL = [
  [/^detect\.worker/, "edge-detection worker (camera)"],
  [/^pdf\.worker\.min/, "pdf.js worker (reader)"],
  [/^pdf\.worker/, "pdf.js worker (inside @freedomscan/pdf)"],
];
const workers = existsSync(assetsDir) ? readdirSync(assetsDir).filter((f) => /worker.*\.m?js$/i.test(f)) : [];
for (const f of workers) {
  const s = sizeOf(join("assets", f));
  if (s.raw < 1024) continue; // `?url` stubs
  const label = WORKER_LABEL.find(([re]) => re.test(f))?.[1] ?? `worker ${f}`;
  lines.push(`${label.padEnd(36)} JS ${kb(s.raw)} (gzip ${kb(s.gz)})`);
}
let total = 0, totalGz = 0;
for (const f of existsSync(assetsDir) ? readdirSync(assetsDir) : []) {
  if (!/\.m?js$/.test(f)) continue;
  const s = sizeOf(join("assets", f));
  total += s.raw;
  totalGz += s.gz;
}
lines.push("");
lines.push(`${"all JS in dist/assets".padEnd(36)} JS ${kb(total)} (gzip ${kb(totalGz)})`);
console.log(lines.join("\n"));
for (const w of warnings) console.warn(`size: warning: ${w}`);
