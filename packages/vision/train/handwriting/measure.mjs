// Runs the vote of the app over the pages that `measure.py` has written:
//
//   node measure.mjs <out folder>… [--worst 5]
//
// "found" and "taken" count ink that stands alone: writing at least two pixels away from print, and the other way round.
import { readFileSync } from "node:fs";
import { STROKE, voteStrokes } from "../../../imaging/src/internal/strokes.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--worst");
const worst = at < 0 ? 0 : Number(args.splice(at, 2)[1]);
const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

for (const dir of args) {
  const rows = [];
  for (const { name, width, height } of JSON.parse(readFileSync(`${dir}/index.json`, "utf8"))) {
    const bytes = new Uint8Array(readFileSync(`${dir}/${name}.bin`));
    const n = width * height;
    const [dark, wrote, printed, hand, print] = [0, 1, 2, 3, 4].map((k) => bytes.subarray(k * n, (k + 1) * n));
    const t = performance.now();
    const vote = voteStrokes({ width, height, dark, hand, print }, 18);
    const row = { name, ms: performance.now() - t, writing: 0, found: 0, print: 0, taken: 0 };
    const near = (m, i) => {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (m[i + dy * width + dx] >= 26) return true;
      return false;
    };
    for (let i = 0; i < n; i++) {
      if (dark[i] <= 20) continue;
      if (wrote[i] > 153 && !near(printed, i)) {
        row.writing++;
        if (vote[i] === STROKE.hand) row.found++;
      } else if (printed[i] > 191 && !near(wrote, i)) {
        row.print++;
        if (vote[i] === STROKE.hand) row.taken++;
      }
    }
    rows.push(row);
  }
  const all = (k) => rows.reduce((s, r) => s + r[k], 0);
  const share = (a, b) => (100 * a) / Math.max(1, b);
  console.log(
    `${dir.split("/").pop()}: ${rows.length} pages, ${share(all("found"), all("writing")).toFixed(2)} % of the writing found, ` +
      `${share(all("taken"), all("print")).toFixed(2)} % of the print taken for writing; ` +
      `mean of the pages ${mean(rows.filter((r) => r.writing > 300).map((r) => share(r.found, r.writing))).toFixed(2)} / ` +
      `${mean(rows.filter((r) => r.print > 1000).map((r) => share(r.taken, r.print))).toFixed(2)}; ${mean(rows.map((r) => r.ms)).toFixed(0)} ms a page`,
  );
  for (const [k, of] of worst ? [["found", "writing"], ["taken", "print"]] : []) {
    const bad = rows.filter((r) => r[of] > 300).sort((a, b) => (k === "found" ? share(a[k], a[of]) - share(b[k], b[of]) : share(b[k], b[of]) - share(a[k], a[of])));
    console.log(`  ${k}:`, bad.slice(0, worst).map((r) => `${r.name} ${share(r[k], r[of]).toFixed(1)} %`).join(", "));
  }
}
