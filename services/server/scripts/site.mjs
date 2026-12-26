// Builds the web app and the pages behind links into dist/site, for a server that serves them itself: everything
// under one address, nothing else to host. The pages ask the server they come from.
//   pnpm --filter @freedomscan/server build && pnpm --filter @freedomscan/server build:site
// REGION=cn builds the edition for mainland China, as the server does.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { constants, gzipSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "../dist/site");

for (const [name, base] of [["web", "/"], ["portal", "/portal/"]]) {
  const app = join(here, "../../../apps", name);
  const vite = join(dirname(createRequire(join(app, "package.json")).resolve("vite/package.json")), "bin/vite.js");
  execFileSync(process.execPath, [vite, "build", "--base", base, "--outDir", join(site, name), "--emptyOutDir", "--logLevel", "warn"], {
    cwd: app,
    stdio: "inherit",
    env: { ...process.env, VITE_API_BASE_URL: "/", VITE_REGION: process.env.REGION || "intl-us", VITE_DISABLE_DEMO: "true" },
  });
}

// Packed once and here, not for every visitor: most of what a first visit loads is scripts.
let [files, bytes, packed] = [0, 0, 0];
for (const entry of readdirSync(site, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const file = join(entry.parentPath, entry.name);
  if (file.endsWith(".map")) {
    rmSync(file);
    continue;
  }
  const raw = readFileSync(file);
  files++;
  bytes += raw.length;
  if (!/\.(?:m?js|css|html|svg|json|webmanifest|wasm|ttf)$/.test(file)) {
    packed += raw.length;
    continue;
  }
  const gz = gzipSync(raw, { level: constants.Z_BEST_COMPRESSION });
  writeFileSync(`${file}.gz`, gz);
  packed += gz.length;
}
console.log(`built dist/site: ${files} files, ${(bytes / 1e6).toFixed(1)} MB, ${(packed / 1e6).toFixed(1)} MB as they are sent`);
