import { describe, expect, it } from "vitest";
import { checkInvoices, csv, curveOf, doubles, doubtsOf, editInvoice, editStatement, fieldsOf, invoiceCsv, isEmpty, noteFor, parseAmount, type PilePage, pileOf, readSlip, rowKey, rowsOf, settled, sumsOf, withFiled } from "../src/finance/index.ts";
import type { BankStatement, Found, Invoice, StatementRow } from "../src/index.ts";
import { type Content, docPage } from "./helpers.ts";

const f = <T>(value: T, confidence = 0.95): Found<T> => ({ value, text: String(value), confidence, page: 1, source: "text" });
const invoice = (over: Partial<Invoice> = {}): Invoice => ({
  kind: "tw_invoice",
  country: "TW",
  currency: "TWD",
  number: f("AB12345678"),
  date: f("2026-12-01"),
  seller: { name: f("樣本文具行"), taxId: f("04595257"), taxIdScheme: "tw_ubn", taxIdValid: true },
  buyer: {},
  items: [],
  subtotal: f(1000),
  tax: f(50),
  total: f(1050),
  checks: [{ id: "subtotal_plus_tax", ok: true }],
  confidence: 0.9,
  ...over,
});
const row = (y: number, date: string, amount: number, balance: number, over: Partial<StatementRow> = {}): StatementRow => ({ page: 1, box: [0, y, 100, y + 10], confidence: 0.95, date, ...(amount < 0 ? { debit: -amount } : { credit: amount }), balance, issues: [], cells: [], ...over });
const statement = (rows: StatementRow[]): BankStatement => ({ currency: "TWD", order: "oldest_first", columns: [], rows, totals: { debit: 0, credit: 0, debitCount: 0, creditCount: 0 }, checks: [], flagged: 0, confidence: 0.9 });

describe("invoices checked by hand", () => {
  it("takes from filing what the reader didn't find: a receipt in Russian is a receipt here, too", () => {
    const nothing = invoice({ kind: "invoice", currency: "USD", number: undefined, date: undefined, seller: {}, subtotal: undefined, tax: undefined, total: undefined, checks: [] });
    expect(isEmpty(nothing)).toBe(true);
    const fields = [
      { key: "vendor", value: "ООО «Продукты у дома»", confidence: 0.85, page: 1, box: [0.2, 0.05, 0.8, 0.1] as [number, number, number, number] },
      { key: "date", value: "2026-12-24", confidence: 0.88, page: 1 },
      { key: "total", value: 536.8, currency: "RUB", confidence: 0.7, page: 1 },
      { key: "paymentMethod", value: "Cash", confidence: 0.88, page: 1 },
    ];
    const size = { width: 1000, height: 2000, rotation: 0 } as const;
    const v = withFiled(nothing, { type: "receipt", fields }, [size]);
    expect(v).toMatchObject({ kind: "receipt", currency: "RUB", date: { value: "2026-12-24" }, seller: { name: { value: "ООО «Продукты у дома»", box: [200, 100, 800, 200] } }, total: { value: 536.8 } });
    // Unsure there is unsure here.
    expect(doubtsOf(v, {})).toEqual([{ field: "total", why: "unsure" }]);
    // A page that lies on its side: the frame is where the words are once it is upright.
    expect(withFiled(nothing, { type: "receipt", fields }, [{ width: 2000, height: 1000, rotation: 90 }]).seller.name?.box).toEqual([1800, 200, 1900, 800]);
    // What the reader found stays, and other papers have nothing to say about sums.
    expect(withFiled(invoice(), { type: "invoice", fields }, [size])).toEqual(invoice());
    expect(withFiled(nothing, { type: "lease", fields }, [size])).toBe(nothing);
    expect(withFiled(nothing, undefined, [size])).toBe(nothing);
  });

  it("asks about what is missing, unclear or doesn't add up, once each", () => {
    const v = invoice({ total: f(1060), checks: [{ id: "subtotal_plus_tax", ok: false, expected: 1060, actual: 1050 }], seller: { taxId: f("04595257", 0.6) } });
    expect(doubtsOf(v, {})).toEqual([
      { field: "seller", why: "missing" },
      { field: "sellerId", why: "unsure" },
      { field: "total", why: "subtotal_plus_tax" },
    ]);
    // Looked at, or said to be missing on the paper.
    expect(doubtsOf(v, { seller: true, sellerId: true }).map((d) => d.field)).toEqual(["total"]);
  });

  it("says what stands on the page when a tax number was corrected by its check digit", () => {
    const id = { ...f("B8888800000000000Y", 0.7), text: "8888 8800 0000 0000 0Y" };
    const v = invoice({ seller: { name: f("示例公司"), taxId: id, taxIdScheme: "cn_uscc", taxIdValid: true } });
    const [doubt] = doubtsOf(v, {});
    expect(doubt).toEqual({ field: "sellerId", why: "corrected", read: "88888800000000000Y" });
    // Kept as printed: then the check digit is wrong, and nobody is asked again.
    const kept = editInvoice(v, { sellerId: doubt!.read! });
    expect(kept.seller).toMatchObject({ taxId: { value: "88888800000000000Y" }, taxIdValid: false });
    expect(doubtsOf(kept, { sellerId: doubt!.read! })).toEqual([]);
  });

  it("puts corrections on top and checks the sums again", () => {
    const read = invoice({ total: f(1060), checks: [{ id: "subtotal_plus_tax", ok: false, expected: 1060, actual: 1050 }] });
    const v = editInvoice(read, { total: 1050, number: "AB12345679", buyer: "樣本公司", tax: true });
    expect(v).toMatchObject({ total: { value: 1050, confidence: 1 }, number: { value: "AB12345679" }, buyer: { name: { value: "樣本公司" } }, tax: { value: 50 } });
    expect(v.checks.find((c) => c.id === "subtotal_plus_tax")?.ok).toBe(true);
    expect(doubtsOf(v, { total: 1050 })).toEqual([]);
    expect(read.total?.value).toBe(1060);
    expect(editInvoice(read, { tax: null }).tax).toBeUndefined();
    expect(editInvoice(read, { tax: true })).toBe(read);
  });

  it("puts the money right that the amounts are in", () => {
    const read = invoice({ kind: "receipt", currency: "USD", subtotal: undefined, tax: undefined, total: f(449) });
    const v = editInvoice(read, { currency: "TWD" });
    expect([v.currency, v.total?.value, read.currency]).toEqual(["TWD", 449, "USD"]);
    expect(editInvoice(read, { currency: "USD" })).toBe(read);
    expect(sumsOf([v, invoice()]).map((s) => s.currency)).toEqual(["TWD"]);
  });

  describe("a pile with corrections", () => {
    const blank = invoice({ kind: "invoice", currency: "USD", number: undefined, date: undefined, seller: {}, subtotal: undefined, tax: undefined, total: undefined, checks: [] });
    const yuan = invoice({ kind: "receipt", currency: "CNY", total: f(1050) });

    it("takes a page that says nothing for one in the money of the others, and asks nothing about what was typed there", () => {
      // Those without a sum have no say.
      const { invoices, currencies } = checkInvoices([{ read: invoice({ currency: "USD", total: undefined }) }, { read: invoice({ currency: "USD", total: undefined }) }, { read: yuan }, { read: blank, edit: { total: 449.1 } }], "TWD");
      expect(invoices.map((x) => [x.found, x.invoice.currency])).toEqual([[true, "USD"], [true, "USD"], [true, "CNY"], [false, "CNY"]]);
      expect(invoices[3]).toMatchObject({ doubts: [], invoice: { total: { value: 449.1 } } });
      expect(invoices[0]!.doubts).toEqual([{ field: "total", why: "missing" }]);
      expect(currencies.slice(0, 4)).toEqual(["CNY", "USD", "TWD", "HKD"]);
      expect(new Set(currencies).size).toBe(currencies.length);
    });

    it("is in the money of the place when no page says anything", () => {
      const { invoices, currencies } = checkInvoices([{ read: blank }], "TWD");
      expect([invoices[0]!.invoice.currency, currencies[0]]).toEqual(["TWD", "TWD"]);
    });

    it("leaves the money that somebody chose, whatever the others are in", () => {
      const { invoices } = checkInvoices([{ read: yuan, edit: { currency: "HKD" } }, { read: yuan, edit: { currency: "HKD" } }, { read: blank, edit: { total: 20, currency: "JPY" } }, { read: blank }], "TWD");
      expect(invoices.map((x) => x.invoice.currency)).toEqual(["HKD", "HKD", "JPY", "HKD"]);
    });

    it("keeps what somebody had typed when the field is left as it was", () => {
      const [read, typed] = checkInvoices([{ read: yuan }, { read: blank, edit: { total: 449.1 } }], "TWD").invoices;
      expect(noteFor(read!, "total", 1050)).toEqual({ total: true, currency: "CNY" });
      expect(noteFor(typed!, "total", 449.1)).toEqual({ total: 449.1, currency: "CNY" });
      expect(noteFor(typed!, "total", 20)).toEqual({ total: 20, currency: "CNY" });
      expect(noteFor(read!, "seller", null)).toEqual({ seller: null });
      expect(noteFor(typed!, "seller", null)).toEqual({ seller: null });
    });
  });

  it("asks one question about a sum that doesn't fit, and about its parts only when the total is right", () => {
    const read = invoice({ subtotal: f(1000, 0.6), tax: f(50, 0.6), total: f(1060, 0.6), checks: [{ id: "subtotal_plus_tax", ok: false, expected: 1060, actual: 1050 }] });
    expect(doubtsOf(read, {})).toEqual([{ field: "total", why: "subtotal_plus_tax" }]);
    expect(doubtsOf(read, { total: true }).map((d) => d.field)).toEqual(["subtotal", "tax"]);
    // One corrected number makes the others fit, so nobody is asked about them.
    const v = editInvoice(read, { tax: 60 });
    expect(doubtsOf(v, { tax: 60 })).toEqual([]);
    expect(v.subtotal?.confidence).toBe(0.9);
  });

  it("asks when the QR code says something else than the print", () => {
    const v = invoice({ number: { ...f("AB12345678", 0.85), text: "AB12345673", source: "qr", box: [0, 0, 10, 10] }, date: { ...f("2026-12-01", 0.99), source: "qr" }, checks: [{ id: "qr_matches_text", ok: false, expected: "AB12345678", actual: "AB12345673" }] });
    expect(doubtsOf(v, {})).toEqual([{ field: "number", why: "qr_matches_text", read: "AB12345673" }]);
    expect(doubtsOf(v, { number: true })).toEqual([]);
    expect(settled(v, { number: true }).checks).toEqual([]);
    expect(settled(v, { date: true }).checks).toEqual(v.checks);
  });

  it("marks in a file only what nobody looked at", () => {
    const read = invoice({ seller: { name: f("樣本文具行", 0.6), taxId: f("04595257", 0.6) }, total: f(1060), checks: [{ id: "subtotal_plus_tax", ok: false, expected: 1060, actual: 1050 }, { id: "tax_matches_rate", ok: true }] });
    const edit = { seller: true, total: true } as const;
    const v = settled(editInvoice(read, edit), edit);
    expect([v.seller.name?.confidence, v.seller.taxId?.confidence]).toEqual([1, 0.6]);
    expect(v.checks.map((c) => c.id)).toEqual(["tax_matches_rate"]);
    expect(settled(read, {})).toBe(read);
    // What was said about one field leaves the others marked.
    expect(settled(read, { seller: true }).checks).toHaveLength(2);
  });

  it("adds up by currency and finds the same invoice twice", () => {
    const list = [invoice(), invoice({ number: f("CD00000001") }), invoice(), invoice({ currency: "USD", number: f("X-1"), total: f(12.5), tax: undefined })];
    expect(sumsOf(list)).toEqual([
      { currency: "TWD", total: 3150, tax: 150, count: 3 },
      { currency: "USD", total: 12.5, tax: null, count: 1 },
    ]);
    // One without its tax: the sum of the others would pass for that of all.
    expect(sumsOf([invoice(), invoice({ number: f("CD00000001"), tax: undefined })])).toEqual([{ currency: "TWD", total: 2100, tax: null, count: 2 }]);
    expect([...doubles(list)]).toEqual([[2, 0]]);
  });

  it("shows the fields that belong to its kind", () => {
    expect(fieldsOf(invoice())).toEqual(["number", "date", "seller", "sellerId", "buyer", "buyerId", "subtotal", "tax", "total"]);
    expect(fieldsOf(invoice({ kind: "receipt", number: undefined, tax: undefined, subtotal: undefined, seller: {} }))).toEqual(["date", "seller", "total"]);
  });

  it("writes tables that spreadsheets read", () => {
    expect(csv([["a,b", 'say "hi"', 1.5, undefined]])).toBe('\ufeff"a,b","say ""hi""",1.5,\r\n');
    expect(invoiceCsv([invoice()], (id) => id).split("\r\n")[1]).toBe("AB12345678,2026-12-01,樣本文具行,04595257,1000,50,1050,TWD");
  });

  it("reads amounts the way people type them", () => {
    expect(["1,234.50", " 1 234 ", "1，234", "-12", "−12", "0", "0.5", "1,23,456.00"].map(parseAmount)).toEqual([1234.5, 1234, 1234, -12, -12, 0, 0.5, 123456]);
    // In half of Europe the comma stands before the cents: taken as thousands, an amount got a hundred times as large.
    expect(["8399,91", "8.399,91", "1.234.567,8", "1.234", "1.234.567", "12,5", "1 234,50", "1’234.50"].map(parseAmount)).toEqual([8399.91, 8399.91, 1234567.8, 1234, 1234567, 12.5, 1234.5, 1234.5]);
    expect(["", "12 NT$", "1.2.3", "abc", "1,2,34", "12.", ",5", "1.23456"].map(parseAmount)).toEqual([null, null, null, null, null, null, null, null]);
  });
});

describe("a pile of invoices", () => {
  const now = new Date("2026-12-22");
  const paper = (number: string, total: string): Content[] => ["# Invoice", `Invoice no.: ${number}\tDate: 2026-12-01`, "Seller: Sample Paper Ltd\tBill to: Test Client Inc", [["Description", "Quantity", "Unit price", "Amount"], ["Printing paper", "2", "50.00", "100.00"]], `Total: USD ${total}`];
  const page = (content: Content[], over: Partial<PilePage> = {}): PilePage => {
    const p = docPage(content);
    return { page: p, slip: readSlip(p, [], { now }), ...over };
  };
  const goods: Content[] = [[["Description", "Quantity", "Unit price", "Amount"], ["Envelopes", "1", "20.00", "20.00"]]];

  it("takes one page as one invoice, and goods that went on overleaf with it", () => {
    const pile = pileOf([page(paper("A-1001", "100.00")), page(paper("A-1002", "100.00")), page(goods), page(paper("A-1003", "100.00"))], { now });
    expect(pile.map((x) => x.pages)).toEqual([[0], [1, 2], [3]]);
    expect(pile.map((x) => x.invoice.number?.value)).toEqual(["A-1001", "A-1002", "A-1003"]);
    expect(pile[1]!.invoice.items.map((i) => [i.name, i.page])).toEqual([
      ["Printing paper", 1],
      ["Envelopes", 2],
    ]);
  });

  it("joins the pages of the same number", () => {
    expect(pileOf([page(paper("A-1001", "100.00")), page(paper("A-1001", "100.00"))], { now })).toHaveLength(1);
  });

  it("does not hide a photo on which nothing could be read behind the one before", () => {
    const first = page(paper("A-1001", "100.00"), { apart: true });
    expect(pileOf([first, page(["~ . ,"], { apart: true })], { now }).map((x) => x.pages)).toEqual([[0], [1]]);
    // The second photo of a long invoice belongs to it all the same, and so does the back of a page in a file.
    expect(pileOf([first, page(goods, { apart: true })], { now }).map((x) => x.pages)).toEqual([[0, 1]]);
    expect(pileOf([first, page(["Terms and conditions"])], { now }).map((x) => x.pages)).toEqual([[0, 1]]);
  });
});

describe("statements checked by hand", () => {
  const read = statement([row(0, "2026-12-01", 5000, 15000), row(20, "2026-12-02", -1200, 13900, { issues: ["balance_mismatch"], expectedBalance: 13800 }), row(40, "2026-12-02", -800, 13000), row(60, "2026-12-05", 300, 13300, { summary: "利息", counterparty: "Café Muster" })]);
  const second = rowKey(read.rows[1] as StatementRow);

  it("fits again after one correction", () => {
    const s = editStatement(read, { [second]: { balance: 13800 } });
    expect(s.flagged).toBe(0);
    expect(s.totals).toEqual({ debit: 2000, credit: 5300, debitCount: 2, creditCount: 2 });
    expect(editStatement(read, {})).toBe(read);
  });

  it("believes people who say that a row is right, and drops what isn't one", () => {
    expect(editStatement(read, { [second]: { ok: true } }).rows[1]?.issues).toEqual([]);
    expect(editStatement(read, { [second]: { gone: true } }).rows).toHaveLength(3);
    expect(editStatement(read, { [second]: { amount: 1100 } }).rows[1]).toMatchObject({ credit: 1100 });
    expect(editStatement(read, { [second]: { amount: 1100 } }).rows[1]?.debit).toBeUndefined();
  });

  it("filters, searches and draws", () => {
    expect(rowsOf(read, "in", "")).toHaveLength(2);
    expect(rowsOf(read, "all", "利息")).toHaveLength(1);
    expect(rowsOf(read, "all", "cafe  利息")).toHaveLength(1);
    expect(rowsOf(read, "all", "利息 cash")).toHaveLength(0);
    expect(rowsOf(read, "all", "1,200")).toHaveLength(1);
    const cents = statement([row(0, "2026-12-01", -12.5, 100), row(20, "2026-12-02", -125, 0)]);
    expect(["12,50", "12.5", "125"].map((q) => rowsOf(cents, "all", q).map((r) => r.debit))).toEqual([[12.5], [12.5], [125]]);
    expect(rowsOf(read, "doubt", "")).toHaveLength(1);
    expect(curveOf(read)).toEqual([
      { date: "2026-12-01", balance: 15000 },
      { date: "2026-12-02", balance: 13000 },
      { date: "2026-12-05", balance: 13300 },
    ]);
  });
});
