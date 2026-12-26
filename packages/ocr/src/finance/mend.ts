/**
 * One misread number among several that belong together gives itself away: the others say what it
 * must have been. Such a value is put right; its `text` still says what was read, the failed check
 * stays in the list, and its confidence asks for a look at the paper.
 */
import type { Found, Invoice, InvoiceItem } from "./types.ts";
import { cents, near } from "./values.ts";
import { parseAmountInWords } from "./words.ts";

const MENDED = 0.75;
/** The words and the sum say the same, and of the figures only the end is missing. */
const PROVEN = 0.95;
const is = (a: number, b: number): boolean => near(a, b, 0.011);

function sum(items: readonly InvoiceItem[], key: "amount" | "tax"): number | undefined {
  return items.length && items.every((i) => i[key] !== undefined) ? cents(items.reduce((n, i) => n + i[key]!, 0)) : undefined;
}

/**
 * `plain`: subtotal + tax = total, without discounts, charges or taxes inside the prices. True when a
 * value was put right beyond doubt: the checks that failed because of it can be made again.
 */
export function mend(v: Invoice, plain: boolean): boolean {
  const fix = (f: Found<number>, value: number, confidence = MENDED): Found<number> => ({ ...f, value: cents(value), confidence, source: "computed" });
  const words = v.totalInWords ? parseAmountInWords(v.totalInWords.text) : null;
  mendLine(v.items, [v.subtotal?.value, v.total?.value]);
  const [lines, taxes] = [sum(v.items, "amount"), sum(v.items, "tax")];
  const { subtotal: s, tax: x, total: t } = v;
  if (!t) return false;
  // The digits end where a stamp or a fold begins: "¥9994" of 99940.80 in words.
  const begun = words !== null && t.value < words && String(cents(words)).replace(".", "").startsWith(String(t.value).replace(".", ""));
  if (!s || !x || !plain) {
    if (words !== null && !is(words, t.value) && (begun || (lines !== undefined && is(words, lines)))) v.total = fix(t, words);
    return false;
  }
  if (is(s.value + x.value, t.value)) return false;
  const rated = (tax: number): boolean => v.taxRate !== undefined && near(s.value * v.taxRate, tax, 0.06);
  const sure = { total: words !== null && is(words, t.value), subtotal: lines !== undefined && is(lines, s.value), tax: taxes !== undefined ? is(taxes, x.value) : rated(x.value) };
  const base = s.value + x.value;
  const [wantS, wantX] = [t.value - x.value, t.value - s.value];
  if (!sure.total && (words !== null ? is(words, base) : sure.subtotal && sure.tax)) {
    v.total = fix(t, base, begun ? PROVEN : MENDED);
    return begun;
  }
  if (!sure.subtotal && lines !== undefined && is(lines, wantS)) v.subtotal = fix(s, wantS);
  else if (!sure.tax && (sure.total || sure.subtotal) && (taxes !== undefined ? is(taxes, wantX) : rated(wantX))) v.tax = fix(x, wantX);
  return false;
}

/** The amount of a line that is neither quantity × price nor what the sum leaves for it. */
function mendLine(items: InvoiceItem[], sums: readonly (number | undefined)[]): void {
  const all = sum(items, "amount");
  if (all === undefined || items.length < 2 || sums.some((s) => s !== undefined && is(s, all))) return;
  const wrong = items.flatMap((i, k) => {
    if (i.quantity === undefined || i.unitPrice === undefined) return [];
    const want = cents(i.quantity * i.unitPrice);
    return !is(want, i.amount!) && sums.some((s) => s !== undefined && is(s - all + i.amount!, want)) ? [{ k, want }] : [];
  });
  if (wrong.length !== 1) return;
  const { k, want } = wrong[0]!;
  items[k] = { ...items[k]!, amount: want, confidence: Math.min(items[k]!.confidence, MENDED) };
}
