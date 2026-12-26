/**
 * Homework grading without a model (批改): finds the sums on a worksheet and judges them with exact
 * arithmetic. Works on OCR pages (results carry boxes) and on plain text.
 */
import type { Locale } from "@freedomscan/schema";
import type { TextPage } from "../proof/types.ts";
import { summarizeGrades } from "./merge.ts";
import { gradePage } from "./page.ts";
import { plainMath } from "./plain.ts";
import type { GradeItem, GradeResult } from "./types.ts";

export { mergeGrades, summarizeGrades } from "./merge.ts";

export interface GradeOptions {
  /** Language of the explanations; also decides between 3.5 and 3,5. */
  locale?: Locale;
}

/**
 * Judge every sum on the page: 36 + 47 = 83, fractions, decimals, units, remainders, comparisons,
 * "8 + ( ) = 15", equations with one unknown, several steps under each other, and column sums.
 * Anything else on the page is left out.
 */
export function gradeArithmetic(input: string | readonly TextPage[], opts: GradeOptions = {}): GradeResult {
  const pages: readonly TextPage[] = typeof input === "string" ? [{ page: 1, text: input }] : input;
  const items: GradeItem[] = [];
  for (const page of pages) gradePage(page, opts).forEach((x, i) => items.push({ id: `p${page.page}-${i + 1}`, ...x }));
  return { items, summary: summarizeGrades(items) };
}

/**
 * The answer to one sum: "36 ÷ 5 =" → "7……1", "x + 5 = 12" → "x = 7", "3 m = ? cm" → "300".
 * null when the text is not (just) a sum.
 */
export function solveArithmetic(text: string, opts: GradeOptions = {}): { question: string; answer: string } | null {
  const plain = plainMath(text.trim());
  const items = gradePage({ page: 1, text: plain }, { ...opts, open: true });
  if (items.length !== 1) return null;
  const x = items[0]!;
  // More words than numbers: a word problem, which needs a model.
  const words = plain.replace(/[\s\d+\-−×÷*/=<>.,()（）：:□○?？%°]/g, "").length;
  if (words > Math.max(6, plain.replace(/\D/g, "").length + 4)) return null;
  return x.correct === undefined ? null : { question: x.question, answer: x.correct };
}
