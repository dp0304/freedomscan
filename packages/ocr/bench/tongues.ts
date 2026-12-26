/**
 * Pages in other scripts: what the base reader makes of them, what comes out with the readers that can be
 * downloaded, and whether the page asks for the right one.
 *
 *   node bench/tongues.ts                    all languages, clean and as a photo
 *   node bench/tongues.ts --only ko,ru-form  pages whose id starts with one of these
 *   node bench/tongues.ts --take photo       one take ("clean", "photo")
 *   node bench/tongues.ts --notes            what went wrong
 *   node bench/tongues.ts --refresh          draw, photograph and read again
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { documentText } from "../src/document.ts";
import { SCRIPT_IDS, type ScriptId } from "../src/index.ts";
import type { DocPage, OcrDocument } from "../src/types.ts";
import { Chrome } from "./lib/chrome.ts";
import { loadJpeg, ocr, OUT, saveJpeg } from "./lib/pages.ts";
import { keep, photograph } from "./lib/photo.ts";
import { TAKES } from "./lib/readings.ts";
import { type Score, scorePage } from "./lib/score.ts";
import type { PageTruth } from "./lib/truth.ts";
import { TONGUE_PAGES, type TonguePage } from "./tongues/index.ts";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const list = (n: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1]!.split(",") : undefined);
const only = list("only");
const takes = list("take") ?? ["clean", "photo"];
const pages = TONGUE_PAGES.filter((p) => !only || only.some((o) => p.id.startsWith(o)));
const file = (take: string, id: string, ext: string) => `${OUT}tongues/${take}/${id}.${ext}`;
const seedOf = (id: string): number => Array.from(id).reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7);

async function draw(): Promise<void> {
  let chrome: Chrome | null = null;
  for (const take of ["clean", "photo"]) mkdirSync(`${OUT}tongues/${take}`, { recursive: true });
  for (const p of pages) {
    if (!flag("refresh") && existsSync(file("photo", p.id, "jpg"))) continue;
    chrome ??= await Chrome.launch();
    const { image, truth } = await chrome.render(p.html, p.widthMm, p.heightMm, Math.min(400, 2400 / (Math.max(p.widthMm, p.heightMm) / 25.4)));
    saveJpeg(file("clean", p.id, "jpg"), image, 92);
    writeFileSync(file("clean", p.id, "truth.json"), JSON.stringify(truth));
    const { photo, corners } = photograph(image, TAKES.photo!, seedOf(p.id));
    saveJpeg(file("photo", p.id, "jpg"), keep(photo, corners, Math.max(image.width, image.height), seedOf(p.id)), 90);
  }
  await chrome?.close();
}

/** With (`scripts`) and without the other readers. */
async function read(p: TonguePage, take: string, scripts: readonly ScriptId[]): Promise<OcrDocument> {
  const cache = file(take, p.id, scripts.length ? "read.json" : "base.json");
  if (!flag("refresh") && !flag("reread") && existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8")) as OcrDocument;
  const doc = await (await ocr()).read(loadJpeg(file(take, p.id, "jpg")), { scripts });
  writeFileSync(cache, JSON.stringify(doc));
  return doc;
}

/** The truth in the pixels of the picture that was read (a photo is trimmed a little). */
function fit(t: PageTruth, page: DocPage): PageTruth {
  const [kx, ky] = [page.width / t.width, page.height / t.height];
  const box = (b: readonly [number, number, number, number]): [number, number, number, number] => [b[0] * kx, b[1] * ky, b[2] * kx, b[3] * ky];
  return { width: page.width, height: page.height, blocks: t.blocks.map((b) => ({ ...b, box: box(b.box), ...(b.table ? { table: { ...b.table, cells: b.table.cells.map((c) => ({ ...c, box: box(c.box) })) } } : {}) })) };
}

const plain = (s: string): string[] => s.normalize("NFKC").toLowerCase().replace(/[“”„«»]/g, '"').replace(/[‘’]/g, "'").replace(/[—–]/g, "-").replace(/[•·\u200b-\u200f]/g, " ").replace(/([.,:;!?。、،؟।])(?=\S)/g, "$1").split(/\s+/).filter(Boolean);
/** Words that are not there as printed and in their order, of all words. */
function wordErrors(got: readonly string[], want: readonly string[]): number {
  let row = Array.from({ length: want.length + 1 }, (_, i) => i);
  for (let i = 1; i <= got.length; i++) {
    const next = [i];
    for (let j = 1; j <= want.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (got[i - 1] === want[j - 1] ? 0 : 1));
    row = next;
  }
  return Math.min(want.length, row[want.length]!);
}
const truthText = (t: PageTruth): string => t.blocks.map((b) => (b.table ? b.table.cells.map((c) => c.text).join(" ") : b.text)).join(" ");

interface Tally { pages: number; chars: number; before: number; after: number; words: number; wordsWrong: number; pairs: number; pairsRight: number; cells: number; cellsRight: number; paras: number; parasRight: number; right: number; wrong: number; ms: number }
const zero = (): Tally => ({ pages: 0, chars: 0, before: 0, after: 0, words: 0, wordsWrong: 0, pairs: 0, pairsRight: 0, cells: 0, cellsRight: 0, paras: 0, parasRight: 0, right: 0, wrong: 0, ms: 0 });
const tallies = new Map<string, Tally>();

await draw();
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "-");
const pad = (s: string | number, n: number) => String(s).padStart(n);
const head = `${pad("chars", 7)}${pad("before", 9)}${pad("after", 8)}${pad("words", 8)}${pad("order", 8)}${pad("cells", 8)}${pad("paras", 8)}  asks for`;
if (!flag("sum")) console.log(`${"page".padEnd(20)}${head}`);
for (const take of takes) {
  for (const p of pages) {
    const base = await read(p, take, []);
    const doc = await read(p, take, SCRIPT_IDS);
    const page = doc.pages[0]!;
    const truth = fit(JSON.parse(readFileSync(file("clean", p.id, "truth.json"), "utf8")) as PageTruth, page);
    const before = scorePage(base.pages[0]!, truth);
    const after: Score = scorePage(page, truth);
    const want = plain(truthText(truth));
    const wrong = wordErrors(plain(documentText(doc)), want);
    const wants = base.pages[0]!.wants ?? "";
    const one: Tally = {
      pages: 1, chars: after.chars, before: before.charErrors, after: after.charErrors, words: want.length, wordsWrong: wrong, pairs: after.pairs, pairsRight: after.pairsRight, cells: after.cells, cellsRight: after.cellsRight,
      paras: after.paragraphs, parasRight: after.paragraphsRight, right: wants === p.pack ? 1 : 0, wrong: wants && wants !== p.pack ? 1 : 0, ms: page.timings?.recognize ?? 0,
    };
    if (!flag("sum")) console.log(`${`${take}/${p.id}`.padEnd(20)}${row(one)}  ${wants || "-"}`);
    if (flag("notes")) for (const n of after.notes) console.log(`      ${n}`);
    for (const key of [`${take} ${p.lang}`, take]) {
      const t = tallies.get(key) ?? zero();
      for (const k of Object.keys(one) as (keyof Tally)[]) t[k] += one[k];
      tallies.set(key, t);
    }
  }
}
console.log(`\n${"".padEnd(20)}${head}`);
for (const [key, t] of tallies) console.log(`${key.padEnd(20)}${row(t)}  right ${t.right}/${t.pages}${t.wrong ? `, wrong ${t.wrong}` : ""}, ${Math.round(t.ms / t.pages)} ms`);

function row(t: Tally): string {
  return `${pad(t.chars, 7)}${pad(pct(t.before, t.chars), 9)}${pad(pct(t.after, t.chars), 8)}${pad(pct(t.wordsWrong, t.words), 8)}${pad(pct(t.pairsRight, t.pairs), 8)}${pad(pct(t.cellsRight, t.cells), 8)}${pad(pct(t.parasRight, t.paras), 8)}`;
}
process.exit(0);
