/** The rules and a model looked at the same page: one list out of two. */
import type { Box, Locale } from "@freedomscan/schema";
import { langOf, MESSAGES } from "./messages.ts";
import { gradePage } from "./page.ts";
import type { GradeItem, GradeResult, GradeSummary } from "./types.ts";

export function summarizeGrades(items: readonly GradeItem[]): GradeSummary {
  let right = 0;
  let wrong = 0;
  let unsure = 0;
  let blank = 0;
  for (const i of items) {
    if (i.answer === null) blank++;
    else if (i.verdict === "right") right++;
    else if (i.verdict === "wrong") wrong++;
    else unsure++;
  }
  const judged = right + wrong + blank;
  return { total: items.length, right, wrong, unsure, blank, score: judged ? right / judged : null };
}

/** Questions as they compare: no spaces, one sign for each operation, no trailing "=". */
export function questionKey(s: string): string {
  return s
    .replace(/\\times|[xX*✕✖·](?=\s*[\d(])/g, "×")
    .replace(/\\div/g, "÷")
    .replace(/[−–—]/g, "-")
    .replace(/＝/g, "=")
    .replace(/[（]/g, "(")
    .replace(/[）]/g, ")")
    .replace(/\(\s*\)|[□○_?？]+/g, "□")
    .replace(/[\s$]/g, "")
    .replace(/=?□?$/, "")
    .toLowerCase();
}

function area(b: Box): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
}

/** Shared area relative to the smaller box: a model's box is often larger or smaller than ours. */
function overlap(a: Box | undefined, b: Box | undefined): number {
  if (!a || !b) return 0;
  const inter = area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
  const small = Math.min(area(a), area(b));
  return small > 0 ? inter / small : 0;
}

const answerKey = (s: string | null | undefined): string => (s ?? "").replace(/[\s$]/g, "").replace(/…+|\.{2,}|r/gi, "…").replace(/[（(].*?[)）]$/, "").toLowerCase();

/**
 * One list. Sums that both have seen are judged by exact arithmetic; what only the model can judge
 * is added. When the two read the pupil's writing differently and that decides between right and
 * wrong, the item becomes "unsure": somebody has to look.
 */
export function mergeGrades(rules: GradeResult, ai: GradeResult, opts: { locale?: Locale } = {}): GradeResult {
  const taken = new Set<GradeItem>();
  const m = MESSAGES[langOf(opts.locale)];
  const out: GradeItem[] = rules.items.map((r) => {
    const key = questionKey(r.question);
    const same = ai.items.filter((x) => x.page === r.page && !taken.has(x));
    const twin =
      same.find((x) => questionKey(x.question) === key && (!r.box || !x.box || overlap(r.box, x.box) > 0.1 || Math.abs(r.box[1] - x.box[1]) < 0.05)) ??
      same.find((x) => overlap(r.box, x.box) > 0.6 && !!r.answerBox && answerKey(x.answer) === answerKey(r.answer) && r.answer !== null) ??
      same.find((x) => overlap(r.box, x.box) > 0.75 && digits(x.question) === digits(r.question));
    if (!twin) return r;
    taken.add(twin);
    const extra: Partial<GradeItem> = {
      ...(r.number === undefined && twin.number ? { number: twin.number } : {}),
      ...(r.explanation === undefined && twin.explanation && twin.verdict === r.verdict ? { explanation: twin.explanation } : {}),
      ...(r.box === undefined && twin.box ? { box: twin.box } : {}),
      ...(r.answerBox === undefined && twin.answerBox ? { answerBox: twin.answerBox } : {}),
    };
    // OCR often misses handwriting altogether: then the model's reading counts, judged by us.
    if (r.answer === null && twin.answer !== null) return { ...twin, id: r.id, ...(r.number ? { number: r.number } : {}), ...(r.kind ? { kind: r.kind } : {}) };
    if (twin.answer === null || r.answer === null || answerKey(twin.answer) === answerKey(r.answer) || sameValue(r.answer, twin.answer)) {
      return r.verdict === "unsure" && twin.verdict !== "unsure" && r.answer !== null ? { ...r, ...extra, verdict: twin.verdict, source: "ai", confidence: twin.confidence, ...(twin.explanation ? { explanation: twin.explanation } : {}) } : { ...r, ...extra };
    }
    if (r.verdict === twin.verdict) return { ...r, ...extra };
    return { ...r, ...extra, verdict: "unsure", confidence: 0.5, explanation: m.readings(r.answer, twin.answer) };
  });
  for (const x of ai.items) if (!taken.has(x)) out.push(x);
  const order = out.map((item, i) => ({ item, i }));
  if (out.every((x) => x.box)) order.sort((a, b) => a.item.page - b.item.page || rowOrder(a.item.box!, b.item.box!) || a.i - b.i);
  else order.sort((a, b) => a.item.page - b.item.page || a.i - b.i);
  const seen = new Map<number, number>();
  const items = order.map(({ item }) => {
    const n = (seen.get(item.page) ?? 0) + 1;
    seen.set(item.page, n);
    return { ...item, id: `p${item.page}-${n}` };
  });
  return { items, summary: summarizeGrades(items) };
}

const digits = (s: string): string => s.replace(/\D/g, "");

function rowOrder(a: Box, b: Box): number {
  const mid = Math.abs((a[1] + a[3]) / 2 - (b[1] + b[3]) / 2);
  return mid < 0.4 * Math.min(a[3] - a[1], b[3] - b[1]) ? a[0] - b[0] : a[1] - b[1];
}

/** "1/2" and "0.5", "7" and "7.0". */
function sameValue(a: string, b: string): boolean {
  const [x] = gradePage({ page: 1, text: `${a} + 0 = ${b}` }, {});
  return x?.verdict === "right";
}
