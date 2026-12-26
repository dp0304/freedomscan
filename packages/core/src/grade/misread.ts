/**
 * Signs that OCR mixes up. Measured on rendered worksheets: Apple Vision returns ÷ as −, + or =,
 * and "=" as −; PP-OCR returns a + that stands alone (between two stacked fractions) as X. From one
 * item nobody can tell a misread sign from a pupil's mistake; the page as a whole can.
 */
import { judge, type Ctx, type Judged } from "./judge.ts";
import type { Op } from "./lexer.ts";
import { lex } from "./lexer.ts";
import { Parser, type GTok, type Parsed } from "./parser.ts";
import { abs, cmp, div, isInt, isZero, ONE, rat, sub, type Rat } from "./rational.ts";

export interface Reading {
  j: Judged;
  p: Parsed;
  toks: GTok[];
}

/** One exercise out of tokens; null when something is left over. */
export function readTokens(toks: GTok[], c: Ctx): Reading | null {
  const p = new Parser(toks).next(0, toks.length);
  if (!p || p.b < toks.length || (p.number ? 0 : p.a) > 0) return null;
  const j = judge({ p, ranges: [[p.a, p.b]], steps: [] }, { ...c, t: toks });
  return j && { j, p, toks };
}

/** Which character was taken for which sign: "-/" is a ÷ read as −, "x+" a + read as X. */
export type SwapKey = "-/" | "+/" | "=/" | "x+";

export interface Alternative extends Reading {
  key: SwapKey;
  /** A remainder stands in the answer, so the question must be a division. */
  certain: boolean;
}

const sign = (x: GTok, op: Op): GTok => ({ ...x, k: "op", op, text: op === "/" ? "÷" : op === "*" ? "×" : op, rel: undefined, seen: undefined, fixed: true }) as GTok;

/** "8.6" at the end of a division may be 8……6. */
function splitAnswer(toks: GTok[]): GTok[] | null {
  const n = toks.length;
  const z = toks[n - 1];
  const whole = (x: GTok | undefined): boolean => x?.k === "num" && x.form === "int";
  if (n < 5 || z?.k !== "num" || z.form !== "dec" || toks[n - 2]!.k !== "rel" || !whole(toks[n - 3]) || toks[n - 4]!.op !== "/" || !whole(toks[n - 5])) return null;
  const cut = /^(\d+)\.(\d+)$/.exec(z.text);
  if (!cut) return null;
  const [q] = lex(cut[1]!);
  const [r] = lex(cut[2]!);
  if (!q || !r) return null;
  const at = z.s + cut[1]!.length;
  return [...toks.slice(0, n - 1), { ...q, s: z.s, e: at, gap: z.gap, row: z.row }, { k: "rem", text: "……", s: at, e: at + 1, gap: 0, row: z.row, fixed: true }, { ...r, s: at + 1, e: z.e, gap: 0, row: z.row }];
}

/** Which misreadings are possible in these tokens (for counting what speaks against them). */
export function possible(toks: readonly GTok[]): Set<SwapKey> {
  const out = new Set<SwapKey>();
  for (const k of classes(toks).keys()) out.add(k);
  return out;
}

function classes(toks: readonly GTok[]): Map<SwapKey, { to: Op; at: number[] }> {
  const out = new Map<SwapKey, { to: Op; at: number[] }>();
  const add = (k: SwapKey, to: Op, i: number): void => void (out.get(k)?.at.push(i) ?? out.set(k, { to, at: [i] }));
  const lastRel = toks.map((x) => x.k === "rel").lastIndexOf(true);
  let ops = 0;
  toks.forEach((x, i) => {
    if (x.k !== "op" || x.ratio || x.text === "±" || (lastRel >= 0 && i > lastRel)) return;
    ops++;
    if (x.op === "-" || x.op === "+") add(`${x.op}/`, "/", i);
    else if (x.op === "*" && x.seen) add("x+", "+", i);
  });
  // "64 = 6 = 10……3": two bare numbers that are not equal.
  if (ops === 0) {
    const first = toks.findIndex((x) => x.k === "rel");
    const l = toks[first - 1];
    const r = toks[first + 1];
    if (first > 0 && first < lastRel && toks[first]!.rel === "=" && toks[first + 2]?.k === "rel" && l?.k === "num" && r?.k === "num" && l.form === "int" && r.form === "int" && l.v!.n > r.v!.n) add("=/", "/", first);
  }
  return out;
}

/** The same exercise with one kind of sign read differently, as far as that makes an exercise. */
export function alternatives(toks: GTok[], c: Ctx): Alternative[] {
  const out: Alternative[] = [];
  const lastRel = toks.map((x) => x.k === "rel").lastIndexOf(true);
  const remainder = toks.slice(Math.max(0, lastRel)).some((x) => x.k === "rem");
  for (const [key, { to, at }] of classes(toks)) {
    for (const set of at.length > 1 ? [at, ...at.map((i) => [i])] : [at]) {
      const next = toks.map((x, i) => (set.includes(i) ? sign(x, to) : x));
      const split = to === "/" && !remainder ? splitAnswer(next) : null;
      const reads = [readTokens(next, c), split ? readTokens(split, c) : null].filter((r) => r !== null);
      const r = reads.find((x) => x.j.verdict === "right") ?? reads[0];
      if (r) out.push({ ...r, key, certain: remainder && to === "/" });
    }
  }
  return out;
}

/** The answer of a division read as a decimal: 78 ÷ 9 = 8.6. */
export function remainderReading(toks: GTok[], c: Ctx): Reading | null {
  const split = splitAnswer(toks);
  return split && readTokens(split, c);
}

/**
 * Could a pupil have got `got` where `want` is right? A slip by one or two, a forgotten carry, two
 * digits swapped. When not, a misread sign is the better explanation.
 */
export function explainable(want: Rat | undefined, got: Rat | undefined): boolean {
  if (!want || !got) return false;
  if (!isInt(want) || !isInt(got)) return cmp(abs(sub(want, got)), rat(1n, 10n)) <= 0;
  const d = abs(sub(want, got)).n;
  if (d <= 2n) return true;
  let m = d;
  while (m % 10n === 0n) m /= 10n;
  if (m <= 2n) return true;
  const a = want.n.toString();
  const b = got.n.toString();
  if (a.length === b.length) {
    const off = [...a].filter((x, i) => x !== b[i]).length;
    if (off === 1 || (off === 2 && [...a].sort().join("") === [...b].sort().join(""))) return a.length > 1 || d <= 3n;
  }
  return false;
}

/** How far off, relative to the right value. */
export function distance(j: Judged): Rat | null {
  if (!j.want || !j.got) return null;
  const size = abs(j.want);
  return div(abs(sub(j.want, j.got)), isZero(size) || cmp(size, ONE) < 0 ? ONE : size);
}
