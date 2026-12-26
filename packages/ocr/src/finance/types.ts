/** Public types of the finance readers. CONTRACT like `../types.ts`: add optional fields only. */
import type { Bounds } from "../types.ts";

/** A value read from a document, with its place. */
export interface Found<T> {
  value: T;
  /** As printed. */
  text: string;
  /** 0..1. Below 0.8 the UI should ask the user to look at it. */
  confidence: number;
  /** 1-based. */
  page: number;
  /** px on that page (`DocPage` coordinates). Missing for values that are not printed (QR code). */
  box?: Bounds;
  /** Printed text, the invoice's QR code, or worked out from other values. */
  source: "text" | "qr" | "computed";
}

export type InvoiceKind =
  /** 增值税专用发票 / 增值税普通发票 (paper and electronic form with the 购买方 / 销售方 grid) */
  | "cn_vat_special"
  | "cn_vat_normal"
  /** 数电票: 电子发票（增值税专用发票） / 电子发票（普通发票） */
  | "cn_digital_special"
  | "cn_digital_normal"
  /** 定额发票, 卷式发票 and others with a 发票代码 */
  | "cn_other"
  /** 統一發票 (二聯式, 三聯式, 收銀機) and 電子發票證明聯 */
  | "tw_invoice"
  | "tw_einvoice"
  /** Commercial invoices of other countries (EU, US, Japan …) */
  | "invoice"
  | "receipt";

/** What kind of tax number, which decides how it is checked. */
export type TaxIdScheme = "cn_uscc" | "cn_tax15" | "tw_ubn" | "jp_invoice" | "eu_vat" | "us_ein" | "kr_brn" | "br_cnpj" | "other";

export interface InvoiceParty {
  name?: Found<string>;
  taxId?: Found<string>;
  taxIdScheme?: TaxIdScheme;
  /** Check digit of `taxId`. Undefined when the scheme has none. */
  taxIdValid?: boolean;
  address?: Found<string>;
  phone?: Found<string>;
  bank?: Found<string>;
  account?: Found<string>;
}

export interface InvoiceItem {
  name: string;
  spec?: string;
  unit?: string;
  quantity?: number;
  unitPrice?: number;
  /** Without tax on Chinese VAT invoices; as printed elsewhere. Discount lines are negative. */
  amount?: number;
  /** 0.13 for 13 %; 0 also for 免税 / 不征税 (see `taxNote`). */
  taxRate?: number;
  taxNote?: string;
  tax?: number;
  page: number;
  box?: Bounds;
  confidence: number;
}

export type InvoiceCheckId =
  /** 大寫 amount equals the total in digits */
  | "words_match_total"
  /** the lines add up to the subtotal (or total) */
  | "items_match_subtotal"
  | "items_match_tax"
  /** subtotal + tax = total */
  | "subtotal_plus_tax"
  /** tax = amount × rate */
  | "tax_matches_rate"
  | "seller_tax_id"
  | "buyer_tax_id"
  /** the QR code says the same as the print */
  | "qr_matches_text";

export interface InvoiceCheck {
  id: InvoiceCheckId;
  ok: boolean;
  /** Both sides of the comparison, for the message. */
  expected?: number | string;
  actual?: number | string;
}

export interface Invoice {
  kind: InvoiceKind;
  /** "CN", "TW", "US" … when known. */
  country?: string;
  /** Heading as printed ("上海增值税专用发票"). */
  title?: string;
  /** 發票代碼 (paper VAT invoices). */
  code?: Found<string>;
  /** 發票號碼 / invoice number. */
  number?: Found<string>;
  /** 校驗碼 (mainland), 隨機碼 (Taiwan). */
  checkCode?: Found<string>;
  /** YYYY-MM-DD */
  date?: Found<string>;
  dueDate?: Found<string>;
  /** Taiwan 期別: "11511" = Nov/Dec 2026 as printed 115年11-12月. */
  period?: Found<string>;
  /** ISO 4217 */
  currency: string;
  seller: InvoiceParty;
  buyer: InvoiceParty;
  items: InvoiceItem[];
  /** Without tax (合計金額 / 銷售額). */
  subtotal?: Found<number>;
  tax?: Found<number>;
  /** Tax rate when there is a single one. */
  taxRate?: number;
  /** With tax (價稅合計). */
  total?: Found<number>;
  totalInWords?: Found<string>;
  remarks?: Found<string>;
  payee?: Found<string>;
  reviewer?: Found<string>;
  drawer?: Found<string>;
  paymentMethod?: string;
  checks: InvoiceCheck[];
  /** 0..1 over the values that matter (number, date, parties, total). */
  confidence: number;
}

/** What an invoice QR code says. */
export interface InvoiceQr {
  format: "cn_vat" | "cn_digital" | "tw_einvoice";
  code?: string;
  number?: string;
  /** YYYY-MM-DD */
  date?: string;
  /** Without tax (paper VAT), or with tax (`amountIncludesTax`). */
  amount?: number;
  amountIncludesTax?: boolean;
  checkCode?: string;
  sellerTaxId?: string;
  buyerTaxId?: string;
  /** Taiwan left code: goods in the payload. */
  items?: { name: string; quantity: number; unitPrice: number }[];
}

// ---------------------------------------------------------------------------
// Bank statements
// ---------------------------------------------------------------------------

export type StatementIssue =
  /** the balance does not follow from the row before and the amount */
  | "balance_mismatch"
  | "date_missing"
  /** out of order compared with its neighbours */
  | "date_order"
  | "amount_missing"
  /** debit and credit both filled, or the sign contradicts the balance */
  | "direction_unclear"
  | "low_confidence";

export interface StatementRow {
  page: number;
  box: Bounds;
  confidence: number;
  /** YYYY-MM-DD */
  date?: string;
  /** HH:MM:SS or HH:MM */
  time?: string;
  /** 摘要, transaction type, description. */
  summary?: string;
  counterparty?: string;
  counterpartyAccount?: string;
  /** 附言, 備註, reference text. */
  memo?: string;
  /** 流水號, cheque number. */
  reference?: string;
  /** Money out / in, both positive. One of them is set. */
  debit?: number;
  credit?: number;
  balance?: number;
  currency?: string;
  issues: StatementIssue[];
  /** With "balance_mismatch": the balance that would follow from the row before. */
  expectedBalance?: number;
  /** The row as printed, by column (see `BankStatement.columns`). */
  cells: string[];
}

export type StatementColumn =
  | "date"
  | "time"
  | "valueDate"
  | "summary"
  | "counterparty"
  | "counterpartyAccount"
  | "memo"
  | "reference"
  | "debit"
  | "credit"
  /** signed, or with a separate 借/貸 column */
  | "amount"
  | "direction"
  | "balance"
  | "currency"
  | "branch"
  | "other";

export interface StatementCheck {
  id: "running_balance" | "opening_to_closing" | "debit_total" | "credit_total";
  ok: boolean;
  expected?: number;
  actual?: number;
}

export interface BankStatement {
  bank?: Found<string>;
  holder?: Found<string>;
  account?: Found<string>;
  /** ISO 4217 */
  currency: string;
  /** YYYY-MM-DD */
  periodStart?: Found<string>;
  periodEnd?: Found<string>;
  openingBalance?: Found<number>;
  closingBalance?: Found<number>;
  /** Oldest or newest transaction first, as printed. */
  order: "oldest_first" | "newest_first";
  columns: { key: StatementColumn; title: string }[];
  /** As printed, all pages. */
  rows: StatementRow[];
  totals: { debit: number; credit: number; debitCount: number; creditCount: number };
  checks: StatementCheck[];
  /** Rows with at least one issue. */
  flagged: number;
  /** 0..1 */
  confidence: number;
}
