/** Values were corrected by hand: the same checks again, on what stands there now. */
import { checksOf, overall } from "./invoice.ts";
import { checkBalances, checkDates, type Raw } from "./statement.ts";
import { checkTaxId } from "./tax-id.ts";
import type { BankStatement, Found, Invoice, InvoiceCheck, InvoiceCheckId, StatementCheck, StatementRow } from "./types.ts";
import { cents, near } from "./values.ts";

/** What each check compares. A discount that is only printed on the paper lets some pass that look wrong from here. */
const PARTS: Record<InvoiceCheckId, (v: Invoice) => unknown[]> = {
  words_match_total: (v) => [v.totalInWords?.value, v.total?.value],
  items_match_subtotal: (v) => [v.subtotal?.value, v.total?.value, ...v.items.map((i) => i.amount)],
  items_match_tax: (v) => [v.tax?.value, ...v.items.map((i) => i.tax)],
  subtotal_plus_tax: (v) => [v.subtotal?.value, v.tax?.value, v.total?.value],
  tax_matches_rate: (v) => [v.tax?.value, v.subtotal?.value, ...v.items.map((i) => i.tax)],
  seller_tax_id: (v) => [v.seller.taxId?.value],
  buyer_tax_id: (v) => [v.buyer.taxId?.value],
  qr_matches_text: (v) => [v.number?.value, v.code?.value, v.date?.value, v.total?.value, v.subtotal?.value],
};

/** `next` is `before` with some values changed. */
export function recheckInvoice(next: Invoice, before: Invoice): Invoice {
  const v: Invoice = { ...next, seller: { ...next.seller }, buyer: { ...next.buyer } };
  for (const party of [v.seller, v.buyer]) {
    if (!party.taxId) {
      delete party.taxIdValid;
      delete party.taxIdScheme;
      continue;
    }
    const r = checkTaxId(party.taxId.value, v.country);
    party.taxIdScheme = r.scheme;
    if (r.valid === undefined) delete party.taxIdValid;
    else party.taxIdValid = r.valid;
  }
  // Prices with the tax inside: what is left of the total without it.
  const inclusive = before.subtotal?.source === "computed";
  if (inclusive && v.total && v.tax && v.subtotal?.value === before.subtotal?.value) v.subtotal = { ...(v.subtotal as Found<number>), value: cents(v.total.value - v.tax.value) };
  const old = new Map(before.checks.map((c) => [c.id, c]));
  const same = (id: InvoiceCheckId) => JSON.stringify(PARTS[id](v)) === JSON.stringify(PARTS[id](before));
  const made = checksOf(v, inclusive, { discount: [], extra: [] });
  const checks: InvoiceCheck[] = made.map((c) => (same(c.id) ? (old.get(c.id) ?? c) : c));
  const qr = old.get("qr_matches_text");
  if (qr && same("qr_matches_text")) checks.push(qr);
  v.checks = checks;
  // The sum fits now: that was all there was against its other parts.
  const fits = (list: InvoiceCheck[]) => list.some((c) => c.id === "subtotal_plus_tax" && c.ok);
  if (fits(checks) && !fits(before.checks)) for (const k of ["subtotal", "tax", "total"] as const) if (v[k] && v[k].confidence < 0.9) v[k] = { ...v[k], confidence: 0.9 };
  v.confidence = overall(v);
  return v;
}

/** Oldest and newest row that has a balance. */
function ends(s: BankStatement): [StatementRow | undefined, StatementRow | undefined] {
  const time = s.order === "newest_first" ? [...s.rows].reverse() : s.rows;
  return [time[0]?.balance !== undefined ? time[0] : undefined, [...time].reverse().find((r) => r.balance !== undefined)];
}

/** `next` is `before` with some rows changed: balances, dates and sums are compared again. */
export function recheckStatement(next: BankStatement, before: BankStatement = next): BankStatement {
  const s = { ...next };
  const [oldest, latest] = ends(s);
  // Taken from the rows, not printed on its own: it follows them.
  if (s.openingBalance?.source === "computed" && oldest && (oldest.debit ?? oldest.credit) !== undefined) s.openingBalance = { ...s.openingBalance, value: cents(oldest.balance! + (oldest.debit ?? 0) - (oldest.credit ?? 0)) };
  if (s.closingBalance && latest && s.closingBalance.value === before.closingBalance?.value && s.closingBalance.value === ends(before)[1]?.balance) s.closingBalance = { ...s.closingBalance, value: latest.balance! };
  const rows = s.rows.map((r): StatementRow => {
    const { expectedBalance: _, ...row } = r;
    return { ...row, issues: r.issues.filter((i) => i === "direction_unclear" && r.debit === undefined && r.credit === undefined) };
  });
  const raws = rows.map((row): Raw => {
    const amount = row.debit ?? row.credit;
    return { row, ...(amount !== undefined ? { amount, sign: row.debit !== undefined ? -1 : 1 } : {}) };
  });
  const newest = s.order === "newest_first";
  const opening = s.openingBalance?.source === "text" ? s.openingBalance.value : undefined;
  const compared = checkBalances(newest ? [...raws].reverse() : raws, opening);
  checkDates(rows, newest ? -1 : 1);
  const totals = { debit: 0, credit: 0, debitCount: 0, creditCount: 0 };
  for (const row of rows) {
    if (!row.date) row.issues.push("date_missing");
    if (row.debit === undefined && row.credit === undefined) row.issues.push("amount_missing");
    if (row.debit !== undefined) {
      totals.debit = cents(totals.debit + row.debit);
      totals.debitCount++;
    } else if (row.credit) {
      totals.credit = cents(totals.credit + row.credit);
      totals.creditCount++;
    }
    if (row.confidence < 0.7 && row.issues.length === 0) row.issues.push("low_confidence");
  }
  const checks: StatementCheck[] = [];
  if (compared) checks.push({ id: "running_balance", ok: !rows.some((r) => r.issues.includes("balance_mismatch")) });
  if (s.openingBalance && s.closingBalance && rows.every((r) => r.debit !== undefined || r.credit !== undefined)) {
    const want = cents(s.openingBalance.value + totals.credit - totals.debit);
    checks.push({ id: "opening_to_closing", ok: near(want, s.closingBalance.value), expected: want, actual: s.closingBalance.value });
  }
  for (const [id, actual] of [["debit_total", totals.debit], ["credit_total", totals.credit]] as const) {
    const printed = s.checks.find((c) => c.id === id)?.expected;
    if (printed !== undefined) checks.push({ id, ok: near(printed, actual), expected: printed, actual });
  }
  return { ...s, rows, totals, checks, flagged: rows.filter((r) => r.issues.length > 0).length };
}
