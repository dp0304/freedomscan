// Reports the JavaScript each page loads up front (static import closure of its module scripts),
// gzip-compressed. Dynamic imports (pdf.js, the pdf/imaging engines) load on first use and are excluded.
// Usage: node scripts/js-report.mjs <dist-dir>
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const root = path.resolve(process.argv[2] ?? "dist");
const htmlFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith(".html")) htmlFiles.push(p);
  }
})(root);

const gz = new Map();
const size = (url) => {
  if (!gz.has(url)) {
    const buf = readFileSync(path.join(root, url));
    gz.set(url, { raw: buf.length, gzip: gzipSync(buf).length, text: buf.toString("utf8") });
  }
  return gz.get(url);
};
const STATIC_IMPORT = /(?:import|export)\s*(?:[\w*{}\s,$]*?from\s*)?["']([^"']+\.js)["']/g;
function closure(entries) {
  const seen = new Set();
  const stack = [...entries];
  while (stack.length) {
    const url = stack.pop();
    if (seen.has(url)) continue;
    seen.add(url);
    for (const m of size(url).text.matchAll(STATIC_IMPORT)) stack.push(path.posix.join(path.posix.dirname(url), m[1]));
  }
  return seen;
}

const byIsland = new Map();
let zeroJs = 0;
for (const file of htmlFiles) {
  const html = readFileSync(file, "utf8");
  const entries = new Set();
  for (const m of html.matchAll(/(?:component-url|renderer-url|before-hydration-url)="([^"]+\.js)"/g)) entries.add(m[1]);
  for (const m of html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)) entries.add(m[1]);
  const inline = [...html.matchAll(/<script(?![^>]*(?:src=|application\/ld\+json))[^>]*>([\s\S]*?)<\/script>/g)].reduce((n, m) => n + m[1].length, 0);
  if (entries.size === 0 && inline === 0) zeroJs++;
  const island = [...html.matchAll(/component-export="default"[^>]*?|component-url="\/_astro\/([A-Za-z]+)\./g)].map((m) => m[1]).filter(Boolean)[0] ?? (entries.size ? "other" : "none");
  const files = closure([...entries]);
  let raw = 0;
  let gzip = 0;
  for (const f of files) {
    raw += size(f).raw;
    gzip += size(f).gzip;
  }
  const rel = "/" + path.relative(root, file).replace(/index\.html$/, "");
  const cur = byIsland.get(island);
  if (!cur || gzip > cur.gzip) byIsland.set(island, { page: rel, raw, gzip, inline, count: (cur?.count ?? 0) + 1 });
  else cur.count++;
}

const kb = (n) => (n / 1024).toFixed(1) + " KB";
console.log(`\n${htmlFiles.length} HTML pages in ${path.relative(process.cwd(), root) || "."}; ${zeroJs} ship no JS at all.`);
console.log("JS loaded up front per page type (largest page of each type; gzip / raw):");
for (const [island, r] of [...byIsland.entries()].sort()) {
  console.log(`  ${island.padEnd(16)} ${String(r.count).padStart(4)} pages  ${kb(r.gzip).padStart(9)} / ${kb(r.raw).padStart(9)}${r.inline ? `  + ${r.inline} B inline` : ""}  e.g. ${r.page}`);
}
