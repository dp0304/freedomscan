/**
 * The fields of a document as the library stores them (`extractFields` of @freedomscan/core), with the
 * values of invoices, receipts and bank statements taken from the readers of this package: those
 * see the tables and check the numbers against each other. The full reading comes along.
 */
import { extractFields, isYenOrYuanOpen, writingOf } from "@freedomscan/core";
import { asDocument, type DocInput, normalize, toFieldPages } from "../document.ts";
import type { OcrDocument } from "../types.ts";
import { readInvoice } from "./invoice.ts";
import { readStatement } from "./statement.ts";
import type { BankStatement, Found, Invoice } from "./types.ts";
import { foldText } from "./view.ts";

type Request = Parameters<typeof extractFields>[0];
export type DocumentField = ReturnType<typeof extractFields>[number];

export interface DocumentFieldsInput extends Omit<Request, "pages"> {
  doc: DocInput;
  /** Text of the QR codes on an invoice. */
  qr?: string | readonly string[];
}

export interface DocumentFieldsResult {
  /** In the order of `DOCUMENT_FIELDS[type]`, boxes 0..1. */
  fields: DocumentField[];
  /** For `invoice` and `receipt`. */
  invoice?: Invoice;
  /** For `bank_statement`. */
  statement?: BankStatement;
}

/** Below this the user is asked to look (`CONFIDENCE.high` of the schema). */
const SURE = 0.85;
/** What the readers give to a value that a sum, a check digit or a QR code has confirmed. */
const SETTLED = 0.95;
const same = (a: unknown, b: unknown): boolean => (typeof a === "string" && typeof b === "string" ? foldText(a).replace(/[\s.,·-]/g, "") === foldText(b).replace(/[\s.,·-]/g, "") : a === b);

class Merge {
  private readonly byKey: Map<string, DocumentField>;
  private readonly doc: OcrDocument;

  constructor(doc: OcrDocument, fields: readonly DocumentField[]) {
    this.doc = doc;
    this.byKey = new Map(fields.map((f) => [f.key, f]));
  }

  get(key: string): DocumentField | undefined {
    return this.byKey.get(key);
  }

  /**
   * The reader's value wins: it has seen the table and checked the sums. Only what is printed in capitals keeps
   * core's spelling ("Corner Market", "AB-12345678"), and a name its form without the number of the shop. When
   * core was sure of something else and no check settles it, the user is asked.
   */
  put(key: string, from: Found<string | number> | undefined, value: string | number | undefined = from?.value, currency?: string): void {
    if (!from || value === undefined || value === "") return;
    const before = this.byKey.get(key);
    if (before && typeof before.value === "string" && typeof value === "string" && value !== before.value && value.toLowerCase().startsWith(before.value.toLowerCase()) && /^[\s#№]*(?:no\.?\s*)?\d+$/i.test(value.slice(before.value.length))) value = before.value;
    const agreed = before !== undefined && same(before.value, value);
    const against = before !== undefined && !agreed && before.confidence >= SURE && from.confidence < SETTLED;
    const confidence = Math.round(Math.min(0.99, agreed ? Math.max(before.confidence, from.confidence) : against ? Math.min(0.8, from.confidence) : from.confidence) * 100) / 100;
    const page = this.doc.pages.find((p) => p.page === from.page);
    const { box } = from;
    const capitals = typeof value === "string" && value === value.toUpperCase();
    const field: DocumentField = { key, value: agreed && capitals ? before.value : value, confidence, page: from.page };
    if (currency) field.currency = currency;
    if (box && page) field.box = normalize(box, page);
    else if (agreed && before.box) field.box = before.box;
    if (confidence < SURE) field.needsReview = true;
    this.byKey.set(key, field);
  }

  list(order: readonly string[]): DocumentField[] {
    return order.flatMap((k) => this.byKey.get(k) ?? []);
  }
}

const ORDER = {
  receipt: ["vendor", "date", "total", "tax", "currency", "paymentMethod", "cardLast4", "category", "returnBy"],
  invoice: ["invoiceNumber", "issuer", "recipient", "issueDate", "dueDate", "amount", "currency", "status"],
  bank_statement: ["bank", "accountLast4", "period", "openingBalance", "closingBalance"],
} as const;

export function readDocumentFields(input: DocumentFieldsInput): DocumentFieldsResult {
  const { doc: given, qr, ...request } = input;
  const doc = asDocument(given);
  const pages = toFieldPages(doc);
  const base = extractFields({ ...request, pages });
  // The readers below know no words in Cyrillic, Greek, Arabic, Hindi or Thai. Core does, and it is right there.
  const text = pages.flatMap((p) => p.lines ?? []).map((l) => l.text).join("\n");
  if (writingOf(text).main) return { fields: base };
  const merge = new Merge(doc, base);
  const { type, now } = request;

  if (type === "invoice" || type === "receipt") {
    const invoice = readInvoice(doc, { ...(qr !== undefined ? { qr } : {}), ...(now ? { now } : {}) });
    const { total } = invoice;
    // "¥" on a paper that does not say whether it is the yen or the yuan: core goes by the reader's language, and asks.
    const open = isYenOrYuanOpen(text);
    const currency = open ? String(merge.get("currency")?.value ?? invoice.currency) : invoice.currency;
    if (type === "invoice") {
      merge.put("invoiceNumber", invoice.number);
      merge.put("issuer", invoice.seller.name);
      merge.put("recipient", invoice.buyer.name);
      merge.put("issueDate", invoice.date);
      merge.put("dueDate", invoice.dueDate);
      merge.put("amount", total, total?.value, currency);
    } else {
      // A category means that core knows the shop, and then also how it spells its name.
      if (!merge.get("category")) merge.put("vendor", invoice.seller.name);
      merge.put("date", invoice.date);
      merge.put("total", total, total?.value, currency);
      merge.put("tax", invoice.tax, invoice.tax?.value, currency);
    }
    if (total) merge.put("currency", { ...total, value: currency, confidence: open ? 0.8 : 0.9 }, currency);
    return { fields: merge.list(ORDER[type]), invoice };
  }

  if (type === "bank_statement") {
    const statement = readStatement(doc, now ? { now } : {});
    const { account, periodStart: start, periodEnd: end, currency } = statement;
    merge.put("bank", statement.bank);
    merge.put("accountLast4", account, account?.value.replace(/\D/g, "").slice(-4));
    // The first and the last booking only stand in for a period that is not printed.
    const printed = start?.source === "text" || end?.source === "text" || !merge.get("period");
    if (start && end && printed) merge.put("period", { ...start, confidence: Math.min(start.confidence, end.confidence) }, `${start.value}/${end.value}`);
    merge.put("openingBalance", statement.openingBalance, statement.openingBalance?.value, currency);
    merge.put("closingBalance", statement.closingBalance, statement.closingBalance?.value, currency);
    return { fields: merge.list(ORDER[type]), statement };
  }

  return { fields: base };
}
