import { describe, expect, it } from "vitest";
import { type DocumentField, readDocumentFields } from "../src/index.ts";
import { docPage } from "./helpers.ts";

const now = new Date("2026-12-22");
const values = (fields: DocumentField[]) => Object.fromEntries(fields.map((f) => [f.key, f.value]));

describe("readDocumentFields", () => {
  it("gives the library's invoice fields with boxes, and the full reading", () => {
    const doc = [docPage([
      "# 电子发票（普通发票）", "发票号码：26000000000087654321\t开票日期：2026年07月02日",
      "购买方名称：样本信息咨询中心\t统一社会信用代码/纳税人识别号：91000000MA00W0RK27", "销售方名称：示例餐饮管理有限公司\t统一社会信用代码/纳税人识别号：91000000MA00DEM0AN",
      [["项目名称", "数量", "单价", "金额", "税率", "税额"], ["*餐饮服务*餐费", "1", "1132.08", "1132.08", "6%", "67.92"], ["合 计", "", "", "¥1132.08", "", "¥67.92"]],
      "价税合计（大写）\t壹仟贰佰圆整\t（小写）¥1200.00",
    ], { languages: ["zh-Hans"] })];
    const { fields, invoice, statement } = readDocumentFields({ type: "invoice", doc, now });
    expect(values(fields)).toMatchObject({ invoiceNumber: "26000000000087654321", issuer: "示例餐饮管理有限公司", recipient: "样本信息咨询中心", issueDate: "2026-07-02", amount: 1200, currency: "CNY" });
    const amount = fields.find((f) => f.key === "amount")!;
    expect(amount).toMatchObject({ currency: "CNY", page: 1 });
    expect(amount.needsReview).toBeUndefined();
    for (const v of amount.box!) expect(v).toBeGreaterThan(0), expect(v).toBeLessThan(1);
    expect(invoice?.checks.every((c) => c.ok)).toBe(true);
    expect(statement).toBeUndefined();
  });

  it("asks for a look at a total that does not add up", () => {
    const doc = [docPage(["# Example LLC", "INVOICE", "Invoice # 77", "Date: 04/02/2026", [["Description", "Qty", "Rate", "Amount"], ["Work", "3", "100.00", "300.00"], ["Travel", "1", "50.00", "50.00"]], [["Subtotal", "$350.00"], ["Tax (10%)", "$35.00"], ["Total", "$335.00"]]])];
    const { fields, invoice } = readDocumentFields({ type: "invoice", doc, now });
    expect(fields.find((f) => f.key === "amount")).toMatchObject({ value: 385, needsReview: true });
    expect(invoice!.checks.find((c) => c.id === "subtotal_plus_tax")).toMatchObject({ ok: false, expected: 335, actual: 385 });
  });

  it("reads receipts and statements", () => {
    const receipt = readDocumentFields({ type: "receipt", now, doc: [docPage(["# CITY GROCER", "1 Example Ave", "03/14/2026 17:42", [["MILK", "2.49"], ["SUBTOTAL", "2.49"], ["TAX", "0.21"], ["TOTAL", "2.70"], ["VISA ****1111", "2.70"]]], { width: 500, height: 1100 })] });
    expect(values(receipt.fields)).toMatchObject({ date: "2026-03-14", total: 2.7, tax: 0.21, currency: "USD", cardLast4: "1111" });

    const bank = readDocumentFields({ type: "bank_statement", now, doc: [docPage(["# 示例银行交易明细清单", "户名: 测试用户 账号: 6200000012345678901 币种: 人民币", "起始日期：20260301 截止日期：20260331", [["交易时间", "收入金额", "支出金额", "账户余额", "交易类型"], ["20260301", "100.00", "0.00", "1,100.00", "转账"], ["20260302", "0.00", "50.00", "1,050.00", "消费"]]], { languages: ["zh-Hans"] })] });
    expect(values(bank.fields)).toMatchObject({ bank: "示例银行", accountLast4: "8901", period: "2026-03-01/2026-03-31", openingBalance: 1000, closingBalance: 1050 });
    expect(bank.statement!.rows).toHaveLength(2);
  });

  const statement = (content: Parameters<typeof docPage>[0], languages = ["en"]) => readDocumentFields({ type: "bank_statement", now, doc: [docPage(content, { languages })] }).fields;
  const invoice = (content: Parameters<typeof docPage>[0], languages = ["en"]) => readDocumentFields({ type: "invoice", now, doc: [docPage(content, { languages })] }).fields;

  it("reads the balances of a statement that names them by their day, and the end of an IBAN", () => {
    const fields = statement(["# Musterbank eG", "Kontoauszug 11/2026", "IBAN: DE89 3704 0044 0532 0130 00", "erstellt am 30.11.2026", [["Datum", "Vorgang", "Betrag"], ["31.10.2026", "Alter Kontostand", "1.840,22"], ["03.11.2026", "Miete", "-780,00"], ["27.11.2026", "Gehalt", "2.251,40"], ["30.11.2026", "Neuer Kontostand", "3.311,62"]]], ["de"]);
    expect(values(fields)).toMatchObject({ bank: "Musterbank eG", accountLast4: "3000", openingBalance: 1840.22, closingBalance: 3311.62 });
  });

  it("finds a bank whose name stands in a picture, as a whole", () => {
    const page = docPage(["Banque Exemple", "Relevé de compte", "du 1er novembre 2026 au 30 novembre 2026", [["Date", "Nature", "Montant"], ["03/11", "Prélèvement", "58,20"]]], { languages: ["fr"] });
    const [head] = page.blocks;
    page.blocks[0] = { id: head!.id, type: "figure", kind: "picture", box: head!.box, confidence: 1, place: head!.place, text: "Banque Exemple", lines: [0] } as (typeof page.blocks)[number];
    expect(values(readDocumentFields({ type: "bank_statement", now, doc: [page] }).fields).bank).toBe("Banque Exemple");
  });

  it("tells the bank from a kind of account, and an account from a day", () => {
    const rows = [["Date", "Details", "Deposit", "Withdrawal", "Balance"], ["31 OCT", "Balance Brought Forward", "", "", "62,118.35"], ["03 NOV", "Electricity", "", "588.20", "61,530.15"]];
    const page = docPage(["# Demo Bank (Hong Kong) Limited", "# Integrated Account Statement", "Statement Date: 30 NOV 2026", "HKD Savings", rows]);
    const [head, , , kind] = page.blocks;
    // What the layout makes of it: the letterhead is no heading, the line over the table is one.
    Object.assign(head!, { role: "paragraph" });
    Object.assign(kind!, { role: "heading" });
    expect(values(readDocumentFields({ type: "bank_statement", now, doc: [page] }).fields).bank).toBe("Demo Bank (Hong Kong) Limited");
    // "Konto­auszug, erstellt am 30.11.2026" with a dot that was not read
    expect(values(statement(["# Musterbank eG", "Konto 30.11 2026", [["Datum", "Vorgang", "Betrag"], ["31.10.2026", "Alter Kontostand", "1.840,22"]]], ["de"])).accountLast4).toBeUndefined();
  });

  it("reads an invoice whose number, day and buyer stand in plain lines", () => {
    const fields = invoice(["# INVOICE", "Northwind Studio Inc", "Invoice No. NW-2026-088\tDate: December 4, 2026", "Bill to: Harbor Light Foundation", [["Description", "Hours", "Rate", "Amount"], ["Design", "10", "85.00", "850.00"]], "Total due: $850.00"]);
    expect(values(fields)).toMatchObject({ invoiceNumber: "NW-2026-088", issuer: "Northwind Studio Inc", recipient: "Harbor Light Foundation", amount: 850 });
  });

  it("knows the day of an invoice from the days of the stay it is for", () => {
    const fields = invoice(["# Lakeview Inn & Suites", "GUEST FOLIO", "Arrival: 12/09/2026\tDeparture: 12/11/2026", "Folio No. 004417\tInvoice Date: 12/11/2026", [["Date", "Description", "Amount"], ["12/09/2026", "Room", "139.00"], ["12/10/2026", "Room", "139.00"], ["12/10/2026", "Tax", "16.12"]], "Balance Due: $0.00", "Total Charges: $294.12"]);
    expect(values(fields)).toMatchObject({ issueDate: "2026-12-11", amount: 294.12 });
  });

  it("takes no title of a column for a label, and no title of the paper for the seller", () => {
    const fields = invoice(["Order Confirmation", "Atelier Exemple SARL", "Facture n° F2026-0417\tDate de facture : 05/12/2026", [["Désignation", "Qté", "Montant HT", "Montant TTC"], ["Affiche", "2", "20,00", "24,00"], ["Cadre", "1", "15,00", "18,00"]], [["Total HT", "35,00 €"], ["TVA 20 %", "7,00 €"], ["Total TTC", "42,00 €"]]], ["fr"]);
    expect(values(fields)).toMatchObject({ issuer: "Atelier Exemple SARL", amount: 42, currency: "EUR" });
  });

  it("leaves the number of a shop out of its name", () => {
    const { fields } = readDocumentFields({ type: "receipt", now, doc: [docPage(["# PRAIRIE FUEL STOP #22", "1200 Hwy 20", "12/02/2026 07:14", [["UNLEADED", "38.42"], ["TOTAL", "$38.42"], ["VISA ****4417", "38.42"]]], { width: 500, height: 1100 })] });
    expect(values(fields)).toMatchObject({ vendor: "Prairie Fuel Stop", total: 38.42 });
  });

  it("asks whether ¥ is the yen or the yuan where a paper in English does not say", () => {
    const paper = (where: string) => [docPage(["# Blue Lantern Guest House", where, "# INVOICE No. 20331", "Date: 12 March 2026", "Room charge 2 nights  ¥24,000", "Breakfast  ¥3,000", "Total  ¥27,000"], { languages: ["en"] })];
    const money = (where: string, locale: "en" | "zh-Hans") => readDocumentFields({ type: "invoice", doc: paper(where), locale, region: "intl-us", now }).fields.find((f) => f.key === "currency")!;
    for (const locale of ["en", "zh-Hans"] as const) {
      expect(money("Honmachi, Chuo-ku, Osaka 541-0053 Japan", locale)).toMatchObject({ value: "JPY" });
      expect(money("Honmachi, Chuo-ku, Osaka 541-0053 Japan", locale).needsReview).toBeUndefined();
      expect(money("Nanshan District, Shenzhen, China", locale)).toMatchObject({ value: "CNY" });
    }
    expect(money("12 Example Road", "en")).toMatchObject({ value: "JPY", needsReview: true });
    expect(money("12 Example Road", "zh-Hans")).toMatchObject({ value: "CNY", needsReview: true });
  });

  it("leaves other documents to core", () => {
    const doc = [docPage(["# Boarding pass", "Gate 12"])];
    const r = readDocumentFields({ type: "contract", doc, now } as Parameters<typeof readDocumentFields>[0]);
    expect(Object.keys(r)).toEqual(["fields"]);
  });
});
