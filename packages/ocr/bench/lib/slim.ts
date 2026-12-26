/** A read page without what the reading of fields never looks at, so that a hundred of them fit into the repository. */
import type { DocPage } from "../../src/types.ts";

const to = (n: number, digits: number): number => Math.round(n * 10 ** digits) / 10 ** digits;

export function slim(page: DocPage): DocPage {
  // Scores need two digits, places within a line three, places on the page none.
  const round = (v: unknown, score = false): unknown => {
    if (typeof v === "number") return Number.isInteger(v) ? v : score ? to(v, 2) : Math.abs(v) < 1.5 ? to(v, 3) : to(v, 0);
    if (Array.isArray(v)) return v.map((x) => round(x, score));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x, k === "scores" || k === "confidence")]));
    return v;
  };
  const { timings: _t, rules: _r, ...rest } = page;
  return round(rest) as DocPage;
}
