/**
 * How well the app tells what paper it has, names it and reads its fields: made-up papers of all types
 * from seven countries, printed, photographed (simulated) and read by the recognizer.
 *
 *   node bench/papers.ts                      all papers, all takes ("clean", "photo", "poor")
 *   node bench/papers.ts --scripts            the papers in Cyrillic, Greek, Arabic, Devanagari and Thai instead; those that were
 *                                             held back while the rules were made are counted apart (--notes shows them with --held)
 *   node bench/papers.ts --later              56 more of those, written after the rules
 *   node bench/papers.ts --neighbours         25 in Bulgarian, Serbian, Macedonian, Belarusian, Kazakh, Kyrgyz, Mongolian, Marathi and Nepali
 *   node bench/papers.ts --tongues            those in Korean, Spanish, Portuguese and Italian; a third of them is counted apart, too
 *   node bench/papers.ts --tongues-later      147 more of those, in four lots, each written after the rules of its day
 *   node bench/papers.ts --take photo         one take; "text" is the text as it stands on the paper, not read
 *   node bench/papers.ts --only tw-,passport  papers whose id contains one of these
 *   node bench/papers.ts --notes              what went wrong, paper by paper
 *   node bench/papers.ts --sure               only the wrong values the app would not ask about
 *   node bench/papers.ts --locale zh-Hant     everybody's papers on a phone in this language
 *   node bench/papers.ts --refresh            print, photograph and read again
 *   node bench/papers.ts --take photo --save  write the readings the tests use
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { type FieldMark, gradePaper, HOME, type PaperMark } from "./lib/grade.ts";
import { preparePapers, readingOf, TAKES } from "./lib/readings.ts";
import { slim } from "./lib/slim.ts";
import { LATER_PAPERS, NEIGHBOUR_PAPERS, type Paper, PAPERS, SCRIPT_PAPERS, TONGUE_PAPERS, TONGUES_FIFTH, TONGUES_FOURTH, TONGUES_LATER, TONGUES_THIRD } from "./papers/index.ts";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const value = (n: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
const only = value("only")?.split(",");
const others = flag("scripts") || flag("later") || flag("neighbours") || flag("tongues") || flag("tongues-later");
const takes = value("take")?.split(",") ?? (others ? ["text", "clean", "photo"] : Object.keys(TAKES).filter((t) => t !== "text"));
const locale = value("locale") as (typeof HOME)[Paper["country"]] | undefined;
const papers = (flag("later") ? LATER_PAPERS : flag("neighbours") ? NEIGHBOUR_PAPERS : flag("tongues") ? TONGUE_PAPERS : flag("tongues-later") ? [...TONGUES_LATER, ...TONGUES_THIRD, ...TONGUES_FOURTH, ...TONGUES_FIFTH] : others ? SCRIPT_PAPERS : PAPERS).filter((p) => !only || only.some((o) => p.id.includes(o)));

await preparePapers(papers, takes, { refresh: flag("refresh") });

interface Tally {
  papers: number;
  type: number;
  name: number;
  nearly: number;
  right: number;
  slip: number;
  wrong: number;
  missing: number;
  extra: number;
  /** Wrong or made up, and no question asked. */
  sure: number;
  reminders: number;
}
const tallies = new Map<string, Tally>();
const add = (key: string, m: PaperMark) => {
  const t = tallies.get(key) ?? { papers: 0, type: 0, name: 0, nearly: 0, right: 0, slip: 0, wrong: 0, missing: 0, extra: 0, sure: 0, reminders: 0 };
  t.papers++;
  if (m.type.right) t.type++;
  if (m.name.mark === "right") t.name++;
  if (m.name.mark === "slip") t.nearly++;
  for (const f of m.fields) t[f.mark]++;
  t.sure += m.fields.filter(isSure).length;
  t.reminders += m.wrongReminders.length;
  tallies.set(key, t);
};
const isSure = (f: FieldMark): boolean => f.sure && (f.mark === "wrong" || f.mark === "extra");

const saved: Record<string, unknown> = {};
const ms: number[] = [];
for (const take of takes) {
  for (const p of papers) {
    const page = readingOf(p, take);
    if (flag("save") && take === "photo") saved[p.id] = slim(page);
    const t0 = performance.now();
    const m = gradePaper(p, page, locale);
    ms.push(performance.now() - t0);
    for (const key of others ? [take, `${take} ${p.held ? "held back" : "worked on"}`, `${take} ${p.id.slice(0, 2)}${p.held ? " held" : ""}`] : [take, `${take} ${p.type}`, `${take} ${p.country}`]) add(key, m);
    if ((flag("notes") || flag("sure")) && !!p.held === flag("held")) note(`${take}/${p.id}`, p, m);
  }
}

function note(id: string, p: Paper, m: PaperMark): void {
  const lines: string[] = [];
  if (!m.type.right) lines.push(`type ${m.type.got} (${m.type.confidence}), is ${p.type}`);
  if (flag("notes") && m.name.mark !== "right") lines.push(`name ${m.name.mark}: ${m.name.got}   <- ${m.name.want}`);
  if (m.wrongReminders.length) lines.push(`reminder on a wrong day: ${m.wrongReminders.join(", ")}`);
  for (const f of m.fields) {
    if (isSure(f)) lines.push(`!! ${f.key} ${f.mark} ${f.confidence}: ${f.got}${f.want === undefined ? "" : `   <- ${f.want}`}`);
    else if (flag("notes") && f.mark !== "right") lines.push(`   ${f.key} ${f.mark}${f.confidence === undefined ? "" : ` ${f.confidence}`}${f.got === undefined ? "" : `: ${f.got}`}${f.want === undefined ? "" : `   <- ${f.want}`}`);
  }
  if (lines.length) console.log(`${id}\n${lines.map((l) => `    ${l}`).join("\n")}`);
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)}%` : "-");
const head = ["papers", "type", "name", "nearly", "fields", "right", "slip", "wrong", "missing", "extra", "SURE&WRONG", "reminders"];
for (const take of takes) {
  console.log(`\n${take.padEnd(20)}${head.map((h) => h.padStart(Math.max(8, h.length + 1))).join("")}`);
  for (const [key, t] of [...tallies].filter(([k]) => k === take || k.startsWith(`${take} `))) {
    const n = t.right + t.slip + t.wrong + t.missing;
    const cells = [t.papers, pct(t.type, t.papers), pct(t.name, t.papers), pct(t.nearly, t.papers), n, pct(t.right, n), pct(t.slip, n), pct(t.wrong, n), pct(t.missing, n), t.extra, t.sure, t.reminders];
    console.log((key.slice(take.length + 1) || "all").padEnd(20) + cells.map((c, i) => String(c).padStart(Math.max(8, head[i]!.length + 1))).join(""));
  }
}
ms.sort((a, b) => a - b);
console.log(`\nper paper: median ${ms[ms.length >> 1]?.toFixed(1)} ms, longest ${ms.at(-1)?.toFixed(0)} ms (type, name and fields)`);
if (flag("save")) {
  const file = fileURLToPath(new URL("../test/papers.json.gz", import.meta.url));
  const data = gzipSync(JSON.stringify(saved), { level: 9 });
  writeFileSync(file, data);
  console.log(`${Object.keys(saved).length} readings, ${Math.round(data.length / 1024)} KB -> ${file}`);
}
process.exit(0);
