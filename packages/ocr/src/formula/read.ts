/**
 * One formula: its two pictures → LaTeX, and whether to trust it.
 *
 *   const reading = await readFormula(net, formulaSquares(picture));
 *   // { tex: "x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}", trust: "good" }
 */
import { cleanLatex, signsOnly } from "./latex.ts";
import { TOKENS } from "./tokens.ts";

/** Longer than any formula on one line; a network that repeats itself stops here. */
export const FORMULA_LIMIT = 400;
const END = 2;

/** What the joined graph gives back: a number for every token, and how sure it was, 0..1. */
export interface FormulaRun {
  ids: ArrayLike<number | bigint>;
  probs: ArrayLike<number>;
}
/** Runs the graph: `picture` = the square, brightness −1..1; `limit` = most tokens. */
export interface FormulaNet<S> {
  run(square: S, limit: number): Promise<FormulaRun>;
}

/**
 * - `good`: both pictures say the same
 * - `check`: they differ in details; more than every second one has a mistake
 * - `none`: this is no formula, or nobody can read it. `tex` is empty.
 */
export type Trust = "good" | "check" | "none";
export interface FormulaReading {
  tex: string;
  trust: Trust;
}

export async function readFormula<S>(net: FormulaNet<S>, squares: readonly [S, S] | null): Promise<FormulaReading> {
  if (!squares) return NOTHING;
  const first = understood(await net.run(squares[0], FORMULA_LIMIT));
  const second = understood(await net.run(squares[1], FORMULA_LIMIT));
  return judge(first, second);
}

export interface Look {
  tex: string;
  /** Geometric mean of the probabilities; 0 when it did not come to an end. */
  sure: number;
}
const NOTHING: FormulaReading = { tex: "", trust: "none" };

/** Tokens → LaTeX. */
export function understood({ ids, probs }: FormulaRun): Look {
  let text = "";
  let sum = 0;
  let ended = false;
  let n = 0;
  for (; n < ids.length && !ended; n++) {
    const id = Number(ids[n]);
    sum += Math.log(Math.max(1e-6, probs[n] ?? 0));
    ended = id === END;
    if (!ended) text += TOKENS[id] ?? "";
  }
  return { tex: cleanLatex(text), sure: ended ? Math.exp(sum / n) : 0 };
}

/** Below that the network was guessing. */
const SURE = 0.9;
/** So much of a formula may differ between two readings that are worth a look. */
const APART = 0.3;
/** ½ as one character looks like V₂ or γ₂ to the network, every time. Where there is a V₁ too, it is a V. */
const HALF = /(?:[VY]|\\gamma)_2(?!\d)/;
const FAMILY = /(?:[VY]|\\gamma)_(?:[013-9]|\{)/;

export function judge(a: Look, b: Look): FormulaReading {
  let best = b.sure > a.sure ? b : a;
  if (best.tex === "" || best.sure === 0) return NOTHING;
  const [p, q] = [signs(a.tex), signs(b.tex)];
  const apart = distance(p, q) / Math.max(p.length, q.length, 1);
  if (apart === 0) {
    // Only one of them saw bold letters: then they are hardly bold.
    const [m, n] = [bold(a.tex), bold(b.tex)];
    if (m !== n) best = m < n ? a : b;
    return { tex: best.tex, trust: Math.max(a.sure, b.sure) < SURE || (HALF.test(best.tex) && !FAMILY.test(best.tex)) ? "check" : "good" };
  }
  return best.sure < SURE || apart > APART ? NOTHING : { tex: best.tex, trust: "check" };
}

const bold = (tex: string): number => tex.split(/\\(?:mathbf|boldsymbol)\{/).length;

/** Commands and characters, without spaces and typefaces and with one name for signs that look the same. */
const SAME: Record<string, string> = { "\\leq": "\\le", "\\geq": "\\ge", "\\neq": "\\ne", "\\rightarrow": "\\to", "\\cdots": "\\ldots", "\\mid": "|", "\\lvert": "|", "\\rvert": "|", "\\dfrac": "\\frac", "\\tfrac": "\\frac" };
const signs = (tex: string): string[] => (signsOnly(tex).replace(/([_^])\{([a-zA-Z0-9])\}/g, "$1$2").match(/\\[a-zA-Z]+|\\[^a-zA-Z\s]|[^\s\\]/g) ?? []).filter((t) => !/^\\(?:[,;:! ]|q?quad|enspace)$/.test(t)).map((t) => SAME[t] ?? t);

/** Levenshtein. */
function distance(a: readonly string[], b: readonly string[]): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (const [i, x] of a.entries()) {
    const next = [i + 1];
    for (const [j, y] of b.entries()) next.push(Math.min(row[j]! + (x === y ? 0 : 1), row[j + 1]! + 1, next[j]! + 1));
    row = next;
  }
  return row[b.length]!;
}
