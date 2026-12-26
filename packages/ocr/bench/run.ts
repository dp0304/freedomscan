/**
 * Accuracy and speed of text recognition, layout and tables on synthetic documents with known content.
 *
 *   node bench/run.ts                     both conditions, all documents
 *   node bench/run.ts --only bank,table   documents whose id contains one of these
 *   node bench/run.ts --cond clean        one condition ("clean", "scan")
 *   node bench/run.ts --notes             what went wrong
 *   node bench/run.ts --reread            run the recognizer again (its results are cached in out/)
 *   node bench/run.ts --refresh           render the pages again
 */
import { layoutPage } from "../src/layout/index.ts";
import { CONDITIONS, pages, preparePages } from "./lib/pages.ts";
import { add, EMPTY, type Score, scorePage } from "./lib/score.ts";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const list = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1]!.split(",") : undefined;
};
const only = list("only");
const conditions = list("cond") ?? Object.keys(CONDITIONS);

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "-");
const pad = (s: string | number, n: number) => String(s).padStart(n);

await preparePages({ ...(only ? { only } : {}), conditions, refresh: flag("refresh") });

const totals = new Map<string, Score>();
const time: number[] = [];
const model: number[] = [];
console.log(`${"page".padEnd(26)}${pad("chars", 6)}${pad("CER", 8)}${pad("order", 8)}${pad("tables", 8)}${pad("cells", 8)}${pad("heads", 7)}${pad("paras", 8)}${pad("ms", 6)}`);
for await (const p of pages({ ...(only ? { only } : {}), conditions, reread: flag("reread") })) {
  const input = { page: 1, width: p.read.width, height: p.read.height, lines: p.read.lines, pixels: p.image };
  layoutPage(input); // warm up
  const t0 = performance.now();
  const page = layoutPage(input);
  const ms = performance.now() - t0;
  time.push(ms);
  if (p.read.timings) model.push(p.read.timings.detect + p.read.timings.recognize);
  const s = scorePage(page, p.truth);
  for (const key of [p.condition, `${p.condition} ${p.doc.script}`, `${p.condition} ${p.doc.kind}`]) totals.set(key, add(totals.get(key) ?? EMPTY, { ...s, notes: [] }));
  console.log(row(`${p.condition}/${p.id}`, s, ms));
  if (flag("notes")) for (const n of s.notes) console.log(`      ${n}`);
}
console.log("");
for (const [k, s] of totals) console.log(row(k, s));
const med = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1] ?? 0;
console.log(`\nlayout: median ${med(time).toFixed(0)} ms, longest ${Math.max(...time).toFixed(0)} ms; models: median ${med(model).toFixed(0)} ms per page`);

function row(name: string, s: Score, ms?: number): string {
  const extra = [
    s.falseTables ? `+${s.falseTables} false tables` : "",
    s.falseHeadings ? `+${s.falseHeadings} false headings` : "",
    s.stamps ? `stamps ${s.stampsFound}/${s.stamps}` : "",
    s.figures ? `figures ${s.figuresFound}/${s.figures}` : "",
  ].filter(Boolean).join(", ");
  return (
    name.padEnd(26) + pad(s.chars, 6) + pad(pct(s.charErrors, s.chars), 8) + pad(pct(s.pairsRight, s.pairs), 8) + pad(s.tables ? `${s.tablesExact}/${s.tables}` : "-", 8) +
    pad(pct(s.cellsRight, s.cells), 8) + pad(s.headings ? `${s.headingsFound}/${s.headings}` : "-", 7) + pad(s.paragraphs ? `${s.paragraphsRight}/${s.paragraphs}` : "-", 8) + (ms === undefined ? "" : pad(ms.toFixed(0), 6)) + (extra ? `  ${extra}` : "")
  );
}
process.exit(0);
