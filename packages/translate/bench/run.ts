/**
 * How close translations come to those of a person: chrF (character n-grams up to 6, beta 2) in both sets of
 * `cases.ts`, for the whole pipeline and for the networks alone.
 *   node scripts/fetch-models.ts en-zh zh-en en-ja ja-en && node bench/run.ts [show en zh-Hant]
 */
import { createTranslator, mainland, route } from "../src/index.ts";
import { CASES, UNSEEN, type Case } from "./cases.ts";
import { isHere, load } from "./load.ts";

const COLUMN = { en: "en", "zh-Hant": "hant", "zh-Hans": "hans", ja: "ja" } as const;
type Tongue = keyof typeof COLUMN;
const PAIRS: readonly [Tongue, Tongue][] = [["en", "zh-Hant"], ["zh-Hant", "en"], ["en", "zh-Hans"], ["zh-Hans", "en"], ["en", "ja"], ["ja", "en"], ["ja", "zh-Hant"], ["zh-Hant", "ja"]];

const fold = (s: string): string => s.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
function chrf(said: string, wanted: string): number {
  const grams = (s: string, n: number): Map<string, number> => {
    const m = new Map<string, number>();
    for (let i = 0; i + n <= s.length; i++) m.set(s.slice(i, i + n), (m.get(s.slice(i, i + n)) ?? 0) + 1);
    return m;
  };
  const sum = (m: Map<string, number>): number => [...m.values()].reduce((a, b) => a + b, 0);
  let [precision, recall, orders] = [0, 0, 0];
  for (let n = 1; n <= 6; n++) {
    const [a, b] = [grams(fold(said), n), grams(fold(wanted), n)];
    if (a.size === 0 || b.size === 0) continue;
    const same = [...a].reduce((x, [g, c]) => x + Math.min(c, b.get(g) ?? 0), 0);
    precision += same / sum(a);
    recall += same / sum(b);
    orders++;
  }
  [precision, recall] = [precision / (orders || 1), recall / (orders || 1)];
  return precision + recall ? (100 * 5 * precision * recall) / (4 * precision + recall) : 0;
}
const mean = (list: readonly number[]): string => (list.reduce((a, b) => a + b, 0) / list.length).toFixed(1);

const [show, first, second] = process.argv.slice(2);
const translator = createTranslator(load);
for (const [name, cases] of [["written with the rules", CASES], ["unseen", UNSEEN]] as const) {
  console.log(`\n${name}: ${cases.length} lines`);
  for (const [from, to] of PAIRS) {
    const packs = route(from, to)!;
    if (!packs.every(isHere)) continue;
    const text = (c: Case, l: Tongue): string => c[COLUMN[l]];
    const blocks = cases.map((c, i) => ({ id: String(i), text: text(c, from) }));
    await translator.translate(blocks.slice(0, 1), { to });
    const at = performance.now();
    const said = await translator.translate(blocks, { to, from });
    const ms = Math.round(performance.now() - at);
    const alone: string[] = [];
    for (const c of cases) {
      let s = text(c, from);
      for (const p of packs) s = (await load(p))!.say(p.startsWith("zh") ? mainland(s) : s).text;
      alone.push(to === "zh-Hans" ? mainland(s) : s);
    }
    console.log(`${from} → ${to}`.padEnd(20), `chrF ${mean(said.map((s, i) => chrf(s.text, text(cases[i]!, to))))}`, `(networks alone ${mean(alone.map((s, i) => chrf(s, text(cases[i]!, to))))})`, `${ms} ms, left in the original: ${said.filter((s) => s.skipped).length}`);
    if (show === "show" && first === from && second === to) for (const [i, s] of said.entries()) console.log(`  ${blocks[i]!.text}\n    → ${s.text}`);
  }
}
