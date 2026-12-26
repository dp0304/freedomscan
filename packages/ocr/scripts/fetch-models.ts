/**
 * Download the OCR models with checksum verification: those that read text, in `scripts/` the readers for other
 * scripts (53 MB), and in `formula/` the one that reads formulas (41 MB).
 *   pnpm --filter @freedomscan/ocr models [--out <dir>]
 * Files that are already there and match are kept. `HF_ENDPOINT` selects a mirror.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMULA_MODEL } from "../src/formula/model.ts";
import { MODELS, type ModelFile } from "../src/models.ts";
import { SCRIPT_READERS, SCRIPT_READERS_LICENCE, SCRIPT_READERS_SOURCE } from "../src/scripts/models.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const outArg = process.argv.indexOf("--out");
const out = outArg > 0 ? path.resolve(process.argv[outArg + 1] ?? "") : path.join(here, "..", "models");
const endpoint = process.env.HF_ENDPOINT?.replace(/\/$/, "");

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

async function fetchFile(f: ModelFile, out: string): Promise<void> {
  const file = path.join(out, f.name);
  if (fs.existsSync(file) && sha(fs.readFileSync(file)) === f.sha256) {
    console.log(`ok       ${f.name}`);
    return;
  }
  const url = endpoint ? f.url.replace("https://huggingface.co", endpoint) : f.url;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const got = sha(bytes);
      if (got !== f.sha256) throw new Error(`checksum mismatch: ${got}`);
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(`${file}.part`, bytes);
      fs.renameSync(`${file}.part`, file);
      console.log(`fetched  ${f.name} (${(bytes.length / 1e6).toFixed(1)} MB)`);
      return;
    } catch (e) {
      if (attempt >= 3) throw new Error(`${f.name} from ${url}: ${e instanceof Error ? e.message : String(e)}`);
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

for (const f of Object.values(MODELS.files)) await fetchFile(f, out);
fs.writeFileSync(path.join(out, "LICENSE.txt"), `${MODELS.source}\nLicense: ${MODELS.license} (https://www.apache.org/licenses/LICENSE-2.0)\nFiles are unmodified copies; see packages/ocr/src/models.ts for the pinned revisions.\n`);

const scripts = path.join(out, "scripts");
for (const { net, config } of Object.values(SCRIPT_READERS)) for (const f of [net, config]) await fetchFile(f, scripts);
fs.writeFileSync(path.join(scripts, "LICENSE.txt"), `${SCRIPT_READERS_SOURCE}\nLicense: ${SCRIPT_READERS_LICENCE} (https://www.apache.org/licenses/LICENSE-2.0)\nFiles are unmodified copies; see packages/ocr/src/scripts/models.ts for the pinned revisions.\n`);

const formula = path.join(out, "formula");
for (const { urls, ...f } of FORMULA_MODEL.files) await fetchFile({ ...f, url: urls[0]! }, formula);
fs.writeFileSync(path.join(formula, "LICENSE.txt"), `Pix2Text-MFR 1.0 by Breezedeus, ${FORMULA_MODEL.source}\nLicense: ${FORMULA_MODEL.licence}\nFiles are unmodified copies; see packages/ocr/src/formula/model.ts for the pinned revision.\n`);
