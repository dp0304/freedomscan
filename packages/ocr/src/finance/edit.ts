/** Values of invoices and statements as people check and correct them. What was read stays; corrections lie on top. */
import { searchFold } from "@freedomscan/core";
import type { DocPage } from "../types.ts";
import { recheckInvoice, recheckStatement } from "./recheck.ts";
import type { BankStatement, Found, Invoice, InvoiceCheckId, StatementRow } from "./types.ts";

// Invoices ----------------------------------------------------------------------------------------------

export type InvoiceField = "number" | "code" | "date" | "dueDate" | "seller" | "sellerId" | "buyer" | "buyerId" | "subtotal" | "tax" | "total" | "checkCode" | "remarks";
export type FieldType = "text" | "date" | "money";
export const INVOICE_FIELDS: readonly { id: InvoiceField; type: FieldType }[] = [
  { id: "number", type: "text" },
  { id: "code", type: "text" },
  { id: "date", type: "date" },
  { id: "dueDate", type: "date" },
  { id: "seller", type: "text" },
  { id: "sellerId", type: "text" },
  { id: "buyer", type: "text" },
  { id: "buyerId", type: "text" },
  { id: "subtotal", type: "money" },
  { id: "tax", type: "money" },
  { id: "total", type: "money" },
  { id: "checkCode", type: "text" },
  { id: "remarks", type: "text" },
];
export const typeOf = (id: InvoiceField): FieldType => (INVOICE_FIELDS.find((f) => f.id === id) as { type: FieldType }).type;

export function valueOf(v: Invoice, id: InvoiceField): Found<string> | Found<number> | undefined {
  switch (id) {
    case "seller":
      return v.seller.name;
    case "sellerId":
      return v.seller.taxId;
    case "buyer":
      return v.buyer.name;
    case "buyerId":
      return v.buyer.taxId;
    default:
      return v[id];
  }
}

/**
 * An amount the way people type it, wherever they are: "1,234.50", "1.234,50", "1 234,5" → 1234.5. One mark before
 * three digits separates thousands ("1.234" is no amount of money). null when it isn't a number.
 */
export function parseAmount(s: string): number | null {
  const [, sign, v] = /^([-−–]?)(\d[\d.,]*)$/.exec(s.replace(/[\s'’]/g, "").replace(/，/g, ",")) ?? [];
  if (v === undefined) return null;
  const last = Math.max(v.lastIndexOf("."), v.lastIndexOf(","));
  const after = v.length - last - 1;
  const both = v.includes(".") && v.includes(",");
  const decimal = last > 0 && v.indexOf(v[last]!) === last && (both || after !== 3 || last > 3 || v[0] === "0");
  const whole = decimal ? v.slice(0, last) : v;
  const cents = decimal ? v.slice(last + 1) : "";
  if (last > 0 && !/^\d+$/.test(whole) && !/^\d{1,3}([.,]\d{2,3})*[.,]\d{3}$/.test(whole)) return null;
  if (decimal && !/^\d{1,4}$/.test(cents)) return null;
  const n = Number(`${whole.replace(/[.,]/g, "")}.${cents || "0"}`);
  return sign && n ? -n : n;
}

/**
 * By field: the new value, `null` when it was cleared, `true` when somebody looked and said it is right.
 * `currency`: the money all its amounts are in, where "$" or "¥" was taken for that of another country.
 */
export type InvoiceEdit = Partial<Record<InvoiceField, string | number | null | true>> & { currency?: string };

const own = <T extends string | number>(value: T, old: Found<T> | undefined): Found<T> => ({ value, text: String(value), confidence: 1, page: old?.page ?? 1, ...(old?.box ? { box: old.box } : {}), source: "text" });

/** `f` in the place of a field; without it the field is empty. */
function place(v: Invoice, id: InvoiceField, f: Found<string> | Found<number> | undefined): Invoice {
  const set = <K extends string>(o: object, k: K) => {
    const next: Record<string, unknown> = { ...o };
    if (f) next[k] = f;
    else delete next[k];
    return next;
  };
  if (id === "seller" || id === "sellerId") return { ...v, seller: set(v.seller, id === "seller" ? "name" : "taxId") as Invoice["seller"] };
  if (id === "buyer" || id === "buyerId") return { ...v, buyer: set(v.buyer, id === "buyer" ? "name" : "taxId") as Invoice["buyer"] };
  return set(v, id) as unknown as Invoice;
}
function put(v: Invoice, id: InvoiceField, x: string | number | null): Invoice {
  const old = valueOf(v, id);
  return place(v, id, x === null || x === "" ? undefined : typeof x === "number" ? own(x, old as Found<number> | undefined) : own(x, old as Found<string> | undefined));
}

export function editInvoice(read: Invoice, { currency = read.currency, ...e }: InvoiceEdit): Invoice {
  let v = currency === read.currency ? read : { ...read, currency };
  for (const [id, x] of Object.entries(e) as [InvoiceField, string | number | null | true][]) if (x !== true) v = put(v, id, x);
  return v === read ? read : recheckInvoice(v, read);
}

/** What filing (`processCapture` of `@freedomscan/core`) found on a paper: `meta` of a document has these. */
export interface Filed {
  type: string;
  fields: readonly { key: string; value: unknown; currency?: string; confidence: number; confirmed?: boolean; page?: number; box?: readonly [x0: number, y0: number, x1: number, y1: number] }[];
}
/** Where its values belong here. */
const FILED: Readonly<Record<string, InvoiceField>> = {
  invoiceNumber: "number", date: "date", issueDate: "date", dueDate: "dueDate", vendor: "seller", issuer: "seller", institution: "seller", recipient: "buyer", tax: "tax", total: "total", amount: "total", amountDue: "total",
};
/** From fractions of the page as it lies to pixels of the upright one. */
function uprightBox([x0, y0, x1, y1]: readonly [number, number, number, number], { width: w, height: h, rotation }: Pick<DocPage, "width" | "height" | "rotation">): Found<string>["box"] {
  const [a, b, c, d] = rotation === 90 ? [1 - y1, x0, 1 - y0, x1] : rotation === 180 ? [1 - x1, 1 - y1, 1 - x0, 1 - y0] : rotation === 270 ? [y0, 1 - x1, y1, 1 - x0] : [x0, y0, x1, y1];
  return [a * w, b * h, c * w, d * h];
}
/**
 * Filing knows the words for "total" and "tax" in more languages than the reader of invoices: a Russian receipt lay
 * among the receipts, with its shop and its sum, and here it was said to be no invoice at all. What the reader didn't
 * find comes from there; what it found stays. `pages`: those of this invoice.
 */
export function withFiled(read: Invoice, filed: Filed | undefined, pages: readonly Pick<DocPage, "width" | "height" | "rotation">[]): Invoice {
  if (!filed || !["receipt", "invoice", "bill"].includes(filed.type)) return read;
  let v = read;
  for (const x of filed.fields) {
    const id = FILED[x.key];
    if (!id || valueOf(v, id) || (typeOf(id) === "money" ? typeof x.value !== "number" : typeof x.value !== "string" || !x.value)) continue;
    const page = x.page ?? 1;
    const size = pages[page - 1];
    const box = x.box && size ? { box: uprightBox(x.box, size) } : {};
    const f = { value: x.value, text: String(x.value), confidence: x.confirmed ? 1 : x.confidence, page, ...box, source: "text" } as Found<string> | Found<number>;
    // The currency was a guess as long as there was no amount.
    v = place(id === "total" && x.currency ? { ...v, currency: x.currency } : v, id, f);
  }
  return v !== read && isEmpty(read) && filed.type === "receipt" ? { ...v, kind: "receipt" } : v;
}

/** Fields a check is about: the ones to look at when it fails. */
const ABOUT: Record<InvoiceCheckId, readonly InvoiceField[]> = {
  words_match_total: ["total"],
  items_match_subtotal: ["subtotal"],
  items_match_tax: ["tax"],
  subtotal_plus_tax: ["total", "subtotal", "tax"],
  tax_matches_rate: ["tax"],
  seller_tax_id: ["sellerId"],
  buyer_tax_id: ["buyerId"],
  qr_matches_text: [],
};
const SURE = 0.8;
/** Without these an invoice is of little use in the books. */
const NEEDED: readonly InvoiceField[] = ["date", "seller", "total"];

export interface Doubt {
  field: InvoiceField;
  /** `corrected`: a tax number whose check digit only fits with one character read differently. */
  why: "missing" | "unsure" | "corrected" | InvoiceCheckId;
  /** `corrected`, `qr_matches_text`: what stands on the page. */
  read?: string;
}
/** Printed one way, and another way in the QR code, which was taken: it is never misread. */
const otherInCode = (v: Invoice, f: Found<unknown>): boolean => f.source === "qr" && f.box !== undefined && v.checks.some((c) => c.id === "qr_matches_text" && !c.ok);
const letters = (s: string): string => s.replace(/[^0-9a-z]/gi, "").toUpperCase();
/** What somebody should look at, each field once, in the order of the form. */
export function doubtsOf(v: Invoice, e: InvoiceEdit): Doubt[] {
  const looked = (id: InvoiceField) => e[id] !== undefined;
  const out: Doubt[] = [];
  // Amount and tax are in doubt only because of a sum that doesn't fit: one question, not three. They come up when the total is right.
  const asked = !looked("total") && v.checks.some((c) => c.id === "subtotal_plus_tax" && !c.ok);
  for (const { id } of INVOICE_FIELDS) {
    if (looked(id) || (asked && (id === "subtotal" || id === "tax") && !v.checks.some((c) => !c.ok && ABOUT[c.id][0] === id))) continue;
    const f = valueOf(v, id);
    if (!f) {
      if (NEEDED.includes(id) || (id === "number" && v.kind !== "receipt")) out.push({ field: id, why: "missing" });
      continue;
    }
    // The sum is said once, at the first field that is about it.
    const failed = v.checks.find((c) => !c.ok && ABOUT[c.id][0] === id);
    if (failed) out.push({ field: id, why: failed.id });
    else if (otherInCode(v, f)) out.push({ field: id, why: "qr_matches_text", read: f.text });
    else if (f.confidence < SURE && f.source !== "computed") {
      const read = id === "sellerId" || id === "buyerId" ? letters(f.text) : "";
      out.push(read && read !== letters(String(f.value)) ? { field: id, why: "corrected", read } : { field: id, why: "unsure" });
    }
  }
  return out;
}

/** As it goes into a file: what somebody looked at isn't marked there any more. */
export function settled(v: Invoice, e: InvoiceEdit): Invoice {
  const looked = (id: InvoiceField) => e[id] !== undefined;
  const ids = INVOICE_FIELDS.map((f) => f.id).filter(looked);
  if (ids.length === 0) return v;
  const other = INVOICE_FIELDS.map((f) => f.id).filter((id) => otherInCode(v, valueOf(v, id) ?? own("", undefined)));
  const answered = (c: Invoice["checks"][number]) => (c.id === "qr_matches_text" ? other.every(looked) : ABOUT[c.id].slice(0, 1).some(looked));
  let next: Invoice = { ...v, checks: v.checks.filter((c) => c.ok || !answered(c)) };
  for (const id of ids) {
    const f = valueOf(next, id);
    if (f) next = place(next, id, { ...f, confidence: 1 } as Found<string> | Found<number>);
  }
  return next;
}

/** Shown in the form: everything that was read, and what is missing but belongs there. */
export function fieldsOf(v: Invoice): InvoiceField[] {
  const cn = v.kind.startsWith("cn_");
  const wanted = new Set<InvoiceField>(["number", "date", "seller", "buyer", "total", ...(cn || v.kind === "tw_invoice" ? (["sellerId", "buyerId", "subtotal", "tax"] as const) : []), ...(v.kind === "cn_vat_special" || v.kind === "cn_vat_normal" ? (["code"] as const) : [])]);
  if (v.kind === "receipt") for (const id of ["number", "buyer"] as const) wanted.delete(id);
  return INVOICE_FIELDS.map((f) => f.id).filter((id) => wanted.has(id) || valueOf(v, id) !== undefined);
}

/** Nothing on the page says that it is one. */
export const isEmpty = (v: Invoice): boolean => !v.number && !v.total && !v.seller.taxId && v.items.length === 0;

export interface Sum {
  currency: string;
  total: number;
  /** null: not every one of them says how much tax is in it, and a part of it would pass for the whole. */
  tax: number | null;
  count: number;
}
const cents = (n: number): number => Math.round(n * 100) / 100;
/** By currency, the most frequent first. */
export function sumsOf(list: readonly Invoice[]): Sum[] {
  const by = new Map<string, Sum>();
  for (const v of list) {
    const s = by.get(v.currency) ?? { currency: v.currency, total: 0, tax: 0, count: 0 };
    by.set(v.currency, { ...s, total: cents(s.total + (v.total?.value ?? 0)), tax: s.tax === null || !v.tax ? null : cents(s.tax + v.tax.value), count: s.count + 1 });
  }
  return [...by.values()].sort((a, b) => b.count - a.count);
}

/** Offered when somebody says what money an invoice is in, after that of the pile. */
const MONEY = ["TWD", "CNY", "HKD", "USD", "JPY", "EUR", "GBP", "KRW", "SGD", "MYR", "THB", "VND", "IDR", "PHP", "INR", "MOP", "AUD", "NZD", "CAD", "CHF", "MXN", "BRL", "ARS", "CLP", "COP", "TRY", "PLN", "CZK", "HUF", "RON", "SEK", "NOK", "DKK", "RUB", "UAH", "KZT", "ILS", "AED", "SAR", "QAR", "KWD", "EGP", "MAD", "ZAR", "NGN", "KES"];

/** An invoice of a pile with its corrections. */
export interface CheckedInvoice {
  invoice: Invoice;
  edit: InvoiceEdit;
  doubts: Doubt[];
  /** Something was read. If not, all there is was typed by somebody who sees the page: there is nothing to ask. */
  found: boolean;
}
const UNTOUCHED: InvoiceEdit = {};
/**
 * A pile with its corrections, and what money any of it may be in, the likeliest first. A page that says nothing is in
 * the money of most others; `home`: that of a paper here, for a pile that says nothing.
 */
export function checkInvoices(list: readonly { read: Invoice; edit?: InvoiceEdit | undefined }[], home: string): { invoices: CheckedInvoice[]; currencies: string[] } {
  const sure = list.map(({ read, edit = UNTOUCHED }) => (isEmpty(read) ? null : editInvoice(read, edit)));
  const good = sure.filter((v) => v !== null);
  const usual = sumsOf(good.filter((v) => v.total))[0]?.currency ?? home;
  return {
    invoices: list.map(({ read, edit = UNTOUCHED }, i) => {
      const v = sure[i];
      return v ? { invoice: v, edit, doubts: doubtsOf(v, edit), found: true } : { invoice: editInvoice({ ...read, currency: usual }, edit), edit, doubts: [], found: false };
    }),
    currencies: [...new Set([usual, ...sumsOf(good).map((s) => s.currency), ...MONEY])],
  };
}
/** What is kept when a field is left with `value`: the one it had was looked at and is right, and if somebody had typed it, it stays theirs. */
export const noteFor = ({ invoice, edit }: Pick<CheckedInvoice, "invoice" | "edit">, field: InvoiceField, value: string | number | null): InvoiceEdit => ({
  [field]: value !== null && value === valueOf(invoice, field)?.value ? (edit[field] ?? true) : value,
  // Somebody saw the total in this money.
  ...(field === "total" ? { currency: invoice.currency } : {}),
});

/** The same invoice twice in the pile: paid once, booked once. Index → index of the first. */
export function doubles(list: readonly Invoice[]): Map<number, number> {
  const seen = new Map<string, number>();
  const out = new Map<number, number>();
  list.forEach((v, i) => {
    if (!v.number) return;
    const key = `${v.code?.value ?? ""}|${v.number.value}|${v.seller.taxId?.value ?? v.seller.name?.value ?? ""}`;
    const first = seen.get(key);
    if (first === undefined) seen.set(key, i);
    else out.set(i, first);
  });
  return out;
}

// Statements --------------------------------------------------------------------------------------------

export interface RowEdit {
  date?: string;
  summary?: string;
  counterparty?: string;
  /** Positive: money in, negative: money out. */
  amount?: number;
  balance?: number | null;
  /** Not a booking at all. */
  gone?: boolean;
  /** Looked at and right. */
  ok?: boolean;
}
export type StatementEdit = Readonly<Record<string, RowEdit>>;

/** The same row after reading the page again. */
export const rowKey = (r: Pick<StatementRow, "page" | "box">): string => `${r.page}:${Math.round((r.box[1] + r.box[3]) / 2)}`;

export const signed = (r: StatementRow): number | undefined => (r.debit !== undefined ? -r.debit : r.credit);

export function editStatement(read: BankStatement, e: StatementEdit): BankStatement {
  if (Object.keys(e).length === 0) return read;
  const rows = read.rows.flatMap((r): StatementRow[] => {
    const x = e[rowKey(r)];
    if (!x) return [r];
    if (x.gone) return [];
    const row: StatementRow = { ...r };
    if (x.date !== undefined) row.date = x.date;
    if (x.summary !== undefined) row.summary = x.summary;
    if (x.counterparty !== undefined) row.counterparty = x.counterparty;
    if (x.amount !== undefined) {
      delete row.debit;
      delete row.credit;
      if (x.amount < 0) row.debit = -x.amount;
      else row.credit = x.amount;
    }
    if (x.balance === null) delete row.balance;
    else if (x.balance !== undefined) row.balance = x.balance;
    if (x.ok || x.amount !== undefined || x.balance !== undefined) row.confidence = 1;
    return [row];
  });
  const s = recheckStatement({ ...read, rows }, read);
  const said = s.rows.map((r) => (e[rowKey(r)]?.ok ? { ...r, issues: [] } : r));
  return { ...s, rows: said, flagged: said.filter((r) => r.issues.length > 0).length };
}

export type RowFilter = "all" | "in" | "out" | "doubt";
/** `query`: words in either Chinese script, any case, with or without accents, or the first digits of an amount, "1,200" and "12,50" both. */
export function rowsOf(s: BankStatement, filter: RowFilter, query: string): StatementRow[] {
  const words = searchFold(query).split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((w) => text.includes(w));
  // The comma parts thousands or is the decimal point.
  const numbers = [query.replace(/[,\s]/g, ""), query.replace(/\s/g, "").replace(",", ".")].filter((n) => /^\d+(?:\.\d*)?$/.test(n));
  return s.rows.filter((r) => {
    if (filter === "in" && r.credit === undefined) return false;
    if (filter === "out" && r.debit === undefined) return false;
    if (filter === "doubt" && r.issues.length === 0) return false;
    if (words.length === 0) return true;
    return has(searchFold([r.date, r.summary, r.counterparty, r.memo, r.reference].filter(Boolean).join(" "))) || [r.debit, r.credit].some((n) => n !== undefined && numbers.some((x) => String(n).startsWith(x) || n.toFixed(2).startsWith(x)));
  });
}

/** Balances in order of time, one a day at most: enough for a small curve. */
export function curveOf(s: BankStatement): { date: string; balance: number }[] {
  const time = s.order === "newest_first" ? [...s.rows].reverse() : s.rows;
  const out: { date: string; balance: number }[] = [];
  for (const r of time) {
    if (r.balance === undefined || !r.date) continue;
    if (out.at(-1)?.date === r.date) (out.at(-1) as { balance: number }).balance = r.balance;
    else out.push({ date: r.date, balance: r.balance });
  }
  return out;
}

// CSV ---------------------------------------------------------------------------------------------------

const quoted = (v: string | number | undefined): string => {
  const s = v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** With a mark at the start, so that Excel reads Chinese. */
export const csv = (rows: readonly (readonly (string | number | undefined)[])[]): string => `\ufeff${rows.map((r) => r.map(quoted).join(",")).join("\r\n")}\r\n`;

export const invoiceCsv = (list: readonly Invoice[], title: (id: InvoiceField | "currency") => string): string => {
  const ids = INVOICE_FIELDS.map((f) => f.id).filter((id) => id === "number" || id === "date" || id === "seller" || id === "total" || list.some((v) => valueOf(v, id)));
  return csv([[...ids.map(title), title("currency")], ...list.map((v) => [...ids.map((id) => valueOf(v, id)?.value), v.currency])]);
};
export const statementCsv = (s: BankStatement, titles: readonly string[]): string => csv([titles, ...s.rows.map((r) => [r.date, r.time, r.summary, r.counterparty, r.debit !== undefined ? -r.debit : r.credit, r.balance, r.memo, r.reference])]);
