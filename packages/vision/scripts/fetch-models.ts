/**
 * Download the networks with checksum verification: pnpm --filter @freedomscan/vision models
 * Files that are already there and match are kept.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_FILES } from "../src/models.ts";

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "models");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
fs.mkdirSync(out, { recursive: true });

for (const f of ALL_FILES) {
  const file = path.join(out, f.name);
  if (fs.existsSync(file) && sha(fs.readFileSync(file)) === f.sha256) {
    console.log(`ok       ${f.name}`);
    continue;
  }
  let problem: unknown;
  for (const url of f.urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (sha(bytes) !== f.sha256) throw new Error(`checksum mismatch: ${sha(bytes)}`);
      fs.writeFileSync(`${file}.part`, bytes);
      fs.renameSync(`${file}.part`, file);
      console.log(`fetched  ${f.name} (${(bytes.length / 1e6).toFixed(1)} MB, ${f.license})`);
      problem = undefined;
      break;
    } catch (e) {
      problem = new Error(`${f.name} from ${url}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (problem) throw problem;
}
fs.writeFileSync(path.join(out, "LICENSES.txt"), `Unmodified copies; revisions and hashes are in packages/vision/src/models.ts.\n\n${ALL_FILES.map((f) => `${f.name}: ${f.license}, ${f.source}`).join("\n")}\n`);
