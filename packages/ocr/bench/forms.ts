/**
 * How well the blanks of a form are found, and filled in from a person's card: drawn forms from eleven
 * countries and papers that are no forms, as a PDF with and without fields, as a scan and photographed (simulated).
 *
 *   node bench/forms.ts                    all forms, all takes ("fields", "page", "scan", "photo", "poor")
 *   node bench/forms.ts --take photo       one take
 *   node --experimental-transform-types bench/forms.ts --take text      a PDF with the text that is in the file
 *   node bench/forms.ts --only tw-,us-     forms whose id contains one of these
 *   node bench/forms.ts --notes            what went wrong, form by form
 *   node bench/forms.ts --draw <folder>    pictures with what was found (green) and missed (red)
 *   node bench/forms.ts --refresh          print, photograph and read again
 */
import { mkdirSync } from "node:fs";
import { fillFromCard } from "@freedomscan/core";
import { findBlanks, type FoundBlank } from "../src/blanks/index.ts";
import { FORMS, PEOPLE, type TrueBlank } from "./forms/index.ts";
import { type Take, takenForms, TAKES } from "./forms/takes.ts";
import { saveJpeg } from "./lib/pages.ts";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const value = (n: string) => (flag(n) ? args[args.indexOf(`--${n}`) + 1] : undefined);
const only = value("only")?.split(",");
const takes = (value("take")?.split(",") ?? TAKES) as Take[];
const draw = value("draw");

interface Tally {
  forms: number;
  blanks: number;
  found: number;
  extra: number;
  kind: number;
  label: number;
  /** Blanks the card has a value for, and how many got it. */
  due: number;
  filled: number;
  wrong: number;
  /** Wrong, and the app would not say that it deserves a look. */
  sure: number;
}
const empty = (): Tally => ({ forms: 0, blanks: 0, found: 0, extra: 0, kind: 0, label: 0, due: 0, filled: 0, wrong: 0, sure: 0 });
const tallies = new Map<string, Tally>();
const ms: number[] = [];

const plain = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
const sameLabel = (a: string, b: string): boolean => {
  const [x, y] = [plain(a), plain(b)];
  return x === y || (Math.min(x.length, y.length) > 1 && (x.includes(y) || y.includes(x)));
};
const kindOf = (t: TrueBlank): string => (t.k === "signature" ? "signature" : t.k === "checkbox" ? "checkbox" : t.u ? "date" : t.n ? "cells" : t.m ? "long" : "text");
const kindFound = (f: FoundBlank): string => (f.kind === "signature" ? "signature" : f.kind === "checkbox" ? "checkbox" : f.units ? "date" : f.cells ? "cells" : f.multiline ? "long" : "text");

/** Share of the narrower one that both cover, or 0 when they stand in different rows. */
function fit(t: TrueBlank["box"], f: TrueBlank["box"], tick: boolean): number {
  const [w, h] = [Math.min(t[2], f[2]) - Math.max(t[0], f[0]), Math.min(t[3], f[3]) - Math.max(t[1], f[1])];
  if (w <= 0 || h <= 0) return 0;
  const x = w / Math.max(tick ? 1 : 0.6 * (t[2] - t[0]), Math.min(t[2] - t[0], f[2] - f[0]));
  return x < 0.5 || h < 0.35 * Math.min(t[3] - t[1], f[3] - f[1]) ? 0 : w / Math.max(t[2] - t[0], f[2] - f[0]);
}

for await (const { doc, take, image, read, truth, fields } of takenForms(FORMS.filter((f) => !only || only.some((o) => f.id.includes(o))), takes, flag("refresh"))) {
  const { card, opts } = PEOPLE[doc.who];
  const t0 = performance.now();
  const { blanks } = findBlanks({ width: read.width, height: read.height, lines: read.lines, pixels: image, ...(fields ? { fields } : {}) }, opts.region ? { region: opts.region } : {});
  ms.push(performance.now() - t0);
  const px = blanks.map((b): TrueBlank["box"] => [b.box[0] * read.width, b.box[1] * read.height, b.box[2] * read.width, b.box[3] * read.height]);
  const values = fillFromCard(blanks, card, opts);
  const pairs = truth.flatMap((t, i) => blanks.map((f, j) => ({ i, j, s: (t.k === "checkbox") === (f.kind === "checkbox") ? fit(t.box, px[j]!, t.k === "checkbox") : 0.2 * fit(t.box, px[j]!, false) }))).filter((p) => p.s > 0.12).sort((a, b) => b.s - a.s);
  const byTruth = new Map<number, number>();
  const taken = new Set<number>();
  for (const p of pairs) if (!byTruth.has(p.i) && !taken.has(p.j)) {
    byTruth.set(p.i, p.j);
    taken.add(p.j);
  }
  // Several finds inside one blank that doesn't count are no fault either.
  const excused = new Set(pairs.filter((p) => truth[p.i]!.free).map((p) => p.j));
  const t = empty();
  t.forms = 1;
  const notes: string[] = [];
  truth.forEach((b, i) => {
    const j = byTruth.get(i);
    const f = j === undefined ? undefined : blanks[j]!;
    const v = j === undefined ? undefined : values[j]!;
    if (!b.free) {
      t.blanks++;
      if (!f) notes.push(`missed: ${kindOf(b)} ${b.s ? `[${b.s}] ` : ""}${b.l ?? ""}`);
      else {
        t.found++;
        // A big box may be written full or not: both are right.
        const [want, got] = [kindOf(b), kindFound(f)];
        if (want === got || (want === "long" && got === "text") || (want === "text" && got === "long")) t.kind++;
        else notes.push(`kind: ${b.l}: ${got}, is ${want}`);
        if (sameLabel(f.label ?? "", b.l ?? "")) t.label++;
        else notes.push(`label: ${f.label ?? "-"}   <- ${b.l}`);
      }
    }
    if (b.v !== undefined) t.due++;
    if (v && v.value !== null) {
      const got = v.value === true ? "x" : v.parts ? v.parts.map((p) => String(Number(p) || p)).join("|") : String(v.value);
      const want = b.v?.split("|").map((p) => (b.u ? String(Number(p) || p) : p)).join("|");
      // "7" and "07" are the same month.
      if (want !== undefined && (plain(got) === plain(want) || (/^\d\d?$/.test(want) && Number(got) === Number(want)))) t.filled++;
      else if (!(b.free && b.v === undefined)) {
        t.wrong++;
        if (v.sure) t.sure++;
        notes.push(`${v.sure ? "!! WRONG" : "wrong"}: ${b.s ? `[${b.s}] ` : ""}${b.l}: ${got}   <- ${want ?? "nothing"}${f!.section ? `   (section ${f!.section})` : ""}`);
      }
    } else if (b.v !== undefined) notes.push(`not filled: ${b.l}: ${b.v}${f ? `   (label ${f.label ?? "-"}${f.section ? `, section ${f.section}` : ""}, ${v!.asks ?? "?"} ${v!.whose}${v!.missing ? `, card lacks ${v!.missing}` : ""})` : ""}`);
  });
  blanks.forEach((f, j) => {
    if (taken.has(j) || excused.has(j)) return;
    t.extra++;
    notes.push(`extra: ${f.look} ${f.kind} "${f.label ?? ""}"`);
    if (values[j]!.value !== null) {
      t.wrong++;
      if (values[j]!.sure) t.sure++;
      notes.push(`   and filled with ${values[j]!.value}`);
    }
  });
  for (const key of [take, `${take} ${doc.id.startsWith("no-") ? "no forms" : doc.who}`]) {
    const s = tallies.get(key) ?? empty();
    for (const n of Object.keys(t) as (keyof Tally)[]) s[n] += t[n];
    tallies.set(key, s);
  }
  if (flag("notes") && notes.length) console.log(`${take}/${doc.id}  ${t.found}/${t.blanks} found, ${t.extra} extra, ${t.filled}/${t.due} filled, ${t.wrong} wrong\n${notes.map((n) => `    ${n}`).join("\n")}`);
  if (draw) {
    mkdirSync(draw, { recursive: true });
    const k = image.width / read.width;
    const frame = (b: readonly number[], c: [number, number, number]) => {
      for (let n = 0; n < 4; n++) {
        const [x0, y0, x1, y1] = [Math.round(b[0]! * k) - n, Math.round(b[1]! * k) - n, Math.round(b[2]! * k) + n, Math.round(b[3]! * k) + n];
        const set = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < image.width && y < image.height) image.data.set(c, (y * image.width + x) * 4); };
        for (let x = x0; x <= x1; x++) { set(x, y0); set(x, y1); }
        for (let y = y0; y <= y1; y++) { set(x0, y); set(x1, y); }
      }
    };
    truth.forEach((b, i) => !b.free && !byTruth.has(i) && frame(b.box, [230, 30, 30]));
    px.forEach((b, j) => frame(b, taken.has(j) || excused.has(j) ? [20, 150, 60] : [240, 130, 0]));
    saveJpeg(`${draw}/${take}-${doc.id}.jpg`, image, 80);
  }
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "-");
const head = ["forms", "blanks", "found", "extra", "kind", "label", "to fill", "filled", "WRONG", "unasked"];
for (const take of takes) {
  console.log(`\n${take.padEnd(12)}${head.map((h) => h.padStart(9)).join("")}`);
  for (const [key, t] of [...tallies].filter(([k]) => k === take || k.startsWith(`${take} `))) {
    const cells = [t.forms, t.blanks, pct(t.found, t.blanks), t.extra, pct(t.kind, t.found), pct(t.label, t.found), t.due, pct(t.filled, t.due), t.wrong, t.sure];
    console.log((key.slice(take.length + 1) || "all").padEnd(12) + cells.map((c) => String(c).padStart(9)).join(""));
  }
}
ms.sort((a, b) => a - b);
console.log(`\nper page: median ${ms[ms.length >> 1]?.toFixed(0)} ms, longest ${ms.at(-1)?.toFixed(0)} ms`);
process.exit(0);
