/**
 * Downloads models for tests and measurements into models/<pack>/, each file checked by its hash:
 *   node scripts/fetch-models.ts [en-zh zh-en …]      (default: English ⇄ Chinese)
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { filesOf, packs, type Pack } from "../src/models.ts";

const wanted = process.argv.slice(2);
for (const pack of (wanted.length > 0 ? wanted : ["en-zh", "zh-en"]) as Pack[]) {
  if (!packs.includes(pack)) throw new Error(`${pack}? There are: ${packs.join(" ")}`);
  const dir = new URL(`../models/${pack}/`, import.meta.url);
  mkdirSync(dir, { recursive: true });
  for (const f of filesOf(pack)) {
    const file = new URL(`${f.name}.zst`, dir);
    const right = (b: Uint8Array): boolean => createHash("sha256").update(b).digest("hex") === f.sha256;
    if (existsSync(file) && right(readFileSync(file))) continue;
    const r = await fetch(f.url, { signal: AbortSignal.timeout(300_000) });
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (!r.ok || !right(bytes)) throw new Error(`${pack}/${f.name}: ${r.status}, another file than expected`);
    writeFileSync(file, bytes);
    console.log(pack, f.name, `${(f.bytes / 1e6).toFixed(1)} MB`);
  }
}
