import { describe, expect, it } from "vitest";
import { type BankStatement, readStatement } from "../src/index.ts";
import { type Content, docPage } from "./helpers.ts";

const now = new Date("2026-12-22");
const read = (pages: Content[][], languages: string[]): BankStatement => readStatement(pages.map((c, i) => docPage(c, { page: i + 1, languages })), { now });
const flows = (s: BankStatement) => s.rows.map((r) => [r.date, r.debit ?? 0, r.credit ?? 0, r.balance]);
const checks = (s: BankStatement) => Object.fromEntries(s.checks.map((c) => [c.id, c.ok]));

describe("readStatement", () => {
  it("reads a Hong Kong statement: opening and closing rows, dates and balances printed only once", () => {
    const s = read([[
      "# Sample Bank (Hong Kong) Limited 示例銀行（香港）有限公司", "Account Number 帳戶號碼：012-345678-833\tStatement Date 結單日期：31 Mar 2026", "HKD Savings 港元儲蓄",
      [["Date 日期", "Transaction Details 進支詳情", "Deposit 存入", "Withdrawal 提取", "Balance 結餘"], ["1 Mar", "B/F BALANCE 承前結餘", "", "", "12,345.60"], ["3 Mar", "CASH WITHDRAWAL 提款", "", "500.00", ""], ["", "ATM FEE", "", "20.00", "11,825.60"], ["5 Mar", "SALARY 薪金", "20,000.00", "", "31,825.60"], ["31 Mar", "C/F BALANCE 承後結餘", "", "", "31,825.60"]],
    ]], ["en", "zh-Hant"]);
    expect(s).toMatchObject({ currency: "HKD", account: { value: "012-345678-833" }, openingBalance: { value: 12345.6 }, closingBalance: { value: 31825.6 }, order: "oldest_first", flagged: 0 });
    expect(flows(s)).toEqual([["2026-03-03", 500, 0, undefined], ["2026-03-03", 20, 0, 11825.6], ["2026-03-05", 0, 20000, 31825.6]]);
    expect(checks(s)).toMatchObject({ running_balance: true, opening_to_closing: true });
  });

  it("finds the direction of amounts: signs, brackets, or the balance alone", () => {
    const head = ["# First Example Bank", "Account Number: XXXX-XXXX-4321\tStatement Period: 03/01/2026 - 03/31/2026"];
    const titles = ["Date", "Description", "Amount", "Balance"];
    const signed = read([[...head, "Beginning Balance: $1,500.00", [titles, ["03/02", "ACH DEPOSIT", "1,200.00", "2,700.00"], ["03/05", "CHECK #101", "-45.20", "2,654.80"], ["03/09", "DEBIT CARD", "(54.80)", "2,600.00"]], "Ending Balance: $2,600.00"]], ["en"]);
    const bare = read([[...head, [titles, ["03/02", "ACH DEPOSIT", "1,200.00", "2,700.00"], ["03/05", "CHECK #101", "45.20", "2,654.80"], ["03/09", "DEBIT CARD", "54.80", "2,600.00"]]]], ["en"]);
    for (const s of [signed, bare]) {
      expect(flows(s)).toEqual([["2026-03-02", 0, 1200, 2700], ["2026-03-05", 45.2, 0, 2654.8], ["2026-03-09", 54.8, 0, 2600]]);
      expect(s).toMatchObject({ currency: "USD", openingBalance: { value: 1500 }, closingBalance: { value: 2600 }, periodStart: { value: "2026-03-01" }, totals: { debit: 100, credit: 1200, debitCount: 2, creditCount: 1 }, flagged: 0 });
    }
    expect(bare.openingBalance?.source).toBe("computed");
  });

  it("takes no kind of account for the bank", () => {
    const rows: Content = [["Date", "Description", "Amount", "Balance"], ["03/02", "Deposit", "1,200.00", "2,700.00"], ["03/05", "Check 101", "-45.20", "2,654.80"], ["03/09", "Debit card", "-54.80", "2,600.00"]];
    const bank = (...head: string[]) => read([[...head, "Account Number: XXXX-XXXX-4321\tStatement Period: 03/01/2026 - 03/31/2026", rows]], ["en"]).bank?.value;
    for (const kind of ["Everyday Savings", "High Yield Savings", "Joint Savings", "Premier Savings"]) expect([kind, bank(`# ${kind}`)]).toEqual([kind, undefined]);
    expect(bank("# Everyday Savings", "First Example Bank")).toBe("First Example Bank");
    expect(bank("# Riverside Savings")).toBe("Riverside Savings");
  });

  it("marks exactly the rows whose digits were misread", () => {
    const s = read([[
      "# 示例银行交易明细清单", "户名: 测试用户 账号: 6200000012345678901 币种: 人民币", "起始日期：20260301 截止日期：20260331",
      [["交易时间", "收入金额", "支出金额", "账户余额", "交易类型", "对方户名"],
        ["20260301 093012", "100.00", "0.00", "1,100.00", "转账", "测试甲"],
        ["20260302 101500", "0.00", "50.00", "1,850.00", "消费", "示例超市有限公司"], // printed: 1,050.00
        ["20260303 120000", "0.00", "50.00", "1,000.00", "消费", "示例超市有限公司"],
        ["20260304 120000", "0.00", "80.00", "970.00", "消费", "示例超市有限公司"], // printed: 30.00
        ["20260305 120000", "0.00", "70.00", "900.00", "消费", "示例超市有限公司"],
        ["合计", "100.00", "200.00", "", "", ""]],
    ]], ["zh-Hans"]);
    expect(s).toMatchObject({ bank: { value: "示例银行" }, holder: { value: "测试用户" }, account: { value: "6200000012345678901" }, currency: "CNY", flagged: 2 });
    expect(s.rows).toHaveLength(5);
    expect(s.rows.map((r) => [r.issues.join(), r.expectedBalance])).toEqual([["", undefined], ["balance_mismatch", 1050], ["", undefined], ["balance_mismatch", 920], ["", undefined]]);
    expect(checks(s)).toEqual({ running_balance: false, opening_to_closing: false, debit_total: false, credit_total: true });
    expect(s.confidence).toBeLessThan(0.8);
  });

  it("carries columns over to a page without titles, and does without titles altogether", () => {
    const book = read([
      ["# 範例商業銀行 存摺明細", "戶名 測試客戶\t帳號 000123456789", [["日期", "摘要", "支出", "存入", "結餘", "備註"], ["115.09.28", "現金", "", "3,000", "13,000", ""], ["115.09.30", "轉帳", "1,000", "", "12,000", "測試丙"]]],
      [[["115.10.02", "薪資", "", "40,000", "52,000", "樣本公司"], ["115.10.05", "提款", "2,000", "", "50,000", "ATM"]]],
    ], ["zh-Hant"]);
    expect(book).toMatchObject({ bank: { value: "範例商業銀行" }, holder: { value: "測試客戶" }, account: { value: "000123456789" }, currency: "TWD", openingBalance: { value: 10000 }, closingBalance: { value: 50000 }, flagged: 0 });
    expect(flows(book)).toEqual([["2026-09-28", 0, 3000, 13000], ["2026-09-30", 1000, 0, 12000], ["2026-10-02", 0, 40000, 52000], ["2026-10-05", 2000, 0, 50000]]);
    expect(book.rows.map((r) => r.page)).toEqual([1, 1, 2, 2]);

    const bare = read([[[["2026-03-01", "消费", "20.00", "", "980.00"], ["2026-03-02", "工资", "", "5,000.00", "5,980.00"], ["2026-03-03", "消费", "80.00", "", "5,900.00"], ["2026-03-04", "转账", "900.00", "", "5,000.00"]]]], ["zh-Hans"]);
    expect(flows(bare)).toEqual([["2026-03-01", 20, 0, 980], ["2026-03-02", 0, 5000, 5980], ["2026-03-03", 80, 0, 5900], ["2026-03-04", 900, 0, 5000]]);
  });

  it("reads a cash book, where debit means money in, and German and Japanese statements", () => {
    const ledger = read([["# 示例有限公司银行存款日记账", "账户：示例银行 1100223344556677\t2026年4月", [["日期", "凭证号", "摘要", "借方", "贷方", "方向", "余额"], ["4月1日", "", "上月结转", "", "", "借", "10,000.00"], ["4月3日", "记-1", "收货款", "5,000.00", "", "借", "15,000.00"], ["4月8日", "记-2", "付运费", "", "300.00", "借", "14,700.00"]]]], ["zh-Hans"]);
    expect(flows(ledger)).toEqual([["2026-04-03", 0, 5000, 15000], ["2026-04-08", 300, 0, 14700]]);
    expect(ledger.openingBalance?.value).toBe(10000);

    const de = read([["# Kontoauszug", "Sparkasse Musterstadt", "Zeitraum: 01.03.2026 bis 31.03.2026", [["Buchungstag", "Valuta", "Verwendungszweck", "Betrag (EUR)"], ["02.03.2026", "02.03.2026", "Miete März", "-850,00"], ["15.03.2026", "15.03.2026", "Gehalt Beispiel GmbH", "2.450,00"]], "Neuer Saldo: 3.100,55 EUR"]], ["de"]);
    expect(de).toMatchObject({ currency: "EUR", closingBalance: { value: 3100.55 }, totals: { debit: 850, credit: 2450 } });

    const ja = read([["# 見本銀行 入出金明細", "口座名義：テスト タロウ\t口座番号：1234567", [["取引日", "お支払金額", "お預り金額", "取引内容", "差引残高"], ["2026年3月2日", "3,000", "", "カード", "97,000"], ["2026年3月25日", "", "250,000", "給与", "347,000"]]]], ["ja"]);
    expect(ja).toMatchObject({ currency: "JPY", bank: { value: "見本銀行" }, holder: { value: "テスト タロウ" }, account: { value: "1234567" } });
    expect(flows(ja)).toEqual([["2026-03-02", 3000, 0, 97000], ["2026-03-25", 0, 250000, 347000]]);
  });
});
