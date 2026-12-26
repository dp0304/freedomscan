import { describe, expect, it } from "vitest";
import { DocumentMeta, type Field } from "@freedomscan/schema";
import { classifyDocument, extractFields, type OcrPage, processCapture } from "../src/index.ts";
import { COSTCO, CN_ID, JP_RECEIPT, LEASE, NOW, PASSPORT, PGE_BILL, TW_RECEIPT, W2, page } from "./fixtures.ts";

const get = (fields: Field[], key: string) => fields.find((f) => f.key === key);
const val = (fields: Field[], key: string) => get(fields, key)?.value;

describe("receipts", () => {
  it("US Costco receipt: vendor, date, total vs subtotal, tax, card", () => {
    const pages = [page(COSTCO)];
    const c = classifyDocument({ pages, locale: "en" });
    expect(c.type).toBe("receipt");
    expect(c.confidence).toBeGreaterThanOrEqual(0.85);
    const f = extractFields({ type: "receipt", pages, locale: "en", region: "intl-us", now: NOW });
    expect(val(f, "vendor")).toBe("Costco");
    expect(val(f, "date")).toBe("2026-03-14");
    expect(val(f, "total")).toBe(83.2);
    expect(get(f, "total")?.currency).toBe("USD");
    expect(val(f, "tax")).toBe(6.26);
    expect(val(f, "cardLast4")).toBe("4821");
    const total = get(f, "total")!;
    expect(total.page).toBe(1);
    expect(total.box).toHaveLength(4);
    expect(total.box![1]).toBeGreaterThan(0.3); // the TOTAL line, below the items
  });

  it("Taiwan e-invoice receipt (zh-Hant): 全家, 總計 120 TWD, cash", () => {
    const f = extractFields({ type: "receipt", pages: [page(TW_RECEIPT)], locale: "zh-Hant", region: "intl-us", now: NOW });
    expect(val(f, "vendor")).toBe("全家");
    expect(val(f, "date")).toBe("2026-03-14");
    expect(val(f, "total")).toBe(120);
    expect(get(f, "total")?.currency).toBe("TWD");
    expect(val(f, "paymentMethod")).toBe("Cash");
  });

  it("Japanese 領収書: ¥3,300- total, 消費税 300, issuer at the bottom", () => {
    const pages = [page(JP_RECEIPT)];
    expect(classifyDocument({ pages, locale: "ja" }).type).toBe("receipt");
    const f = extractFields({ type: "receipt", pages, locale: "ja", region: "intl-us", now: NOW });
    expect(val(f, "total")).toBe(3300);
    expect(get(f, "total")?.currency).toBe("JPY");
    expect(val(f, "tax")).toBe(300);
    expect(val(f, "date")).toBe("2026-03-14");
    expect(String(val(f, "vendor"))).toContain("さくら書店");
  });
});

describe("other documents", () => {
  it("W-2: form, tax year, employer, box 1 wages", () => {
    const pages = [page(W2)];
    expect(classifyDocument({ pages, locale: "en" }).type).toBe("tax_form");
    const f = extractFields({ type: "tax_form", pages, locale: "en", region: "intl-us", now: NOW });
    expect(val(f, "formType")).toBe("W-2");
    expect(val(f, "taxYear")).toBe(2025);
    expect(val(f, "payer")).toBe("Acme Inc");
    expect(val(f, "amount")).toBe(85000);
  });

  it("utility bill: period, amount due (not the previous balance), due date", () => {
    const pages = [page(PGE_BILL)];
    expect(classifyDocument({ pages, locale: "en" }).type).toBe("bill");
    const f = extractFields({ type: "bill", pages, locale: "en", region: "intl-us", now: NOW });
    expect(val(f, "institution")).toBe("PG&E");
    expect(val(f, "period")).toBe("2026-10-15/2026-11-13");
    expect(val(f, "amountDue")).toBe(117.42);
    expect(val(f, "dueDate")).toBe("2026-12-09");
  });

  it("lease: landlord, term, rent, deposit, notice deadline", () => {
    const pages = [page(LEASE)];
    expect(classifyDocument({ pages, locale: "en" }).type).toBe("lease");
    const f = extractFields({ type: "lease", pages, locale: "en", region: "intl-us", now: NOW });
    expect(val(f, "landlord")).toBe("Oak Properties LLC");
    expect(val(f, "address")).toBe("123 Main Street, Apt 4B, San Francisco, CA 94110");
    expect(val(f, "startDate")).toBe("2026-01-01");
    expect(val(f, "endDate")).toBe("2026-12-31");
    expect(val(f, "monthlyRent")).toBe(2400);
    expect(val(f, "deposit")).toBe(3600);
    expect(val(f, "noticePeriodDays")).toBe(60);
    expect(val(f, "noticeDeadline")).toBe("2026-11-01");
    expect(String(val(f, "petClause"))).toMatch(/No pets/);
  });

  it("passport with MRZ: name, number, dates from the MRZ", () => {
    const pages = [page(PASSPORT)];
    const c = classifyDocument({ pages, locale: "en" });
    expect(c.type).toBe("passport");
    expect(c.signals).toContain("mrz:TD3");
    const f = extractFields({ type: "passport", pages, locale: "en", region: "intl-us", now: NOW });
    expect(val(f, "name")).toBe("Anna Maria Eriksson");
    expect(val(f, "passportNumber")).toBe("L898902C3");
    expect(val(f, "birthDate")).toBe("1974-08-12");
    expect(val(f, "expiryDate")).toBe("2012-04-15");
    expect(val(f, "sex")).toBe("F");
  });

  it("Chinese resident ID: number validated, birth date and sex derived", () => {
    const pages = [page(CN_ID)];
    expect(classifyDocument({ pages, locale: "zh-Hans" }).type).toBe("id_card");
    const f = extractFields({ type: "id_card", pages, locale: "zh-Hans", region: "cn", now: NOW });
    expect(val(f, "name")).toBe("王小明");
    expect(val(f, "idNumber")).toBe("11010519491231002X");
    expect(val(f, "birthDate")).toBe("1949-12-31");
    expect(val(f, "sex")).toBe("M");
  });

  it("mode prior: an ambiguous page captured in receipt mode is a receipt", () => {
    const c = classifyDocument({ pages: [page("Thank you\n12.50\n")], mode: "receipt" });
    expect(c.type).toBe("receipt");
    expect(c.signals).toContain("mode:receipt");
    const none = classifyDocument({ pages: [page("lorem ipsum dolor")] });
    expect(none.type).toBe("other");
    expect(none.confidence).toBeLessThan(0.85);
  });
});

describe("invoices and statements", () => {
  /** Text recognition gives blocks that stand side by side as lines of their own. */
  const apart = (p: OcrPage): OcrPage => ({
    ...p,
    lines: p.lines!.flatMap((l) => {
      let at = 0;
      return l.text.split(/ {3,}/).filter(Boolean).map((text) => {
        const n = text.split(/\s+/).length;
        const words = l.words!.slice(at, (at += n));
        return { text, words, box: [words[0]!.box[0], l.box![1], words[n - 1]!.box[2], l.box![3]] as [number, number, number, number] };
      });
    }),
  });
  const read = (type: "invoice" | "bank_statement", text: string) => {
    const f = extractFields({ type, pages: [apart(page(text.replace(/^\n/, "")))], now: NOW });
    return Object.fromEntries(f.map((x) => [x.key, x.value]));
  };

  it("mainland VAT invoice: the buyer stands first, the total behind （小写）, the number in the corner", () => {
    expect(read("invoice", `
增值税普通发票            № 00654321
开票日期：2026年06月15日
购买方  名称：样本文化传播有限公司
纳税人识别号：91000000MA0EXAMP3U
货物或应税劳务名称   数量   单价     金额     税率   税额
*纸制品*打印纸       20   106.19   2123.80   13%   276.09
合计                              ¥2123.80         ¥276.09
价税合计（大写）贰仟叁佰玖拾玖圆捌角玖分   （小写）¥2399.89
销售方  名称：示例设备制造有限公司
纳税人识别号：91000000MA00DEM0AN
`)).toMatchObject({ invoiceNumber: "00654321", issuer: "示例设备制造有限公司", recipient: "样本文化传播有限公司", issueDate: "2026-06-15", amount: 2399.89, currency: "CNY" });
  });

  it("the place for the stamp on a paper invoice is no name; a PDF can have a whole cell in one line", () => {
    const form = (seller: string) => read("invoice", `
增值税普通发票            № 00000001
校验码：99999 99999 99999 99999   开票日期：2026年12月01日
复核：测试 开票人：样本 销售方：${seller}
收款人：样本
货物或应税劳务、服务名称   数量   单价     金额     税率   税额
*纸制品*打印纸       20   106.19   2123.80   13%   276.09
价税合计（大写）贰仟叁佰玖拾玖圆捌角玖分   （小写）¥2399.89
`);
    expect(form("（章）")).not.toHaveProperty("issuer", "（章）");
    expect(form("发票专用章")).not.toHaveProperty("issuer", "发票专用章");
    expect(form("示例设备制造有限公司发票专用章")).toMatchObject({ issuer: "示例设备制造有限公司" });
    expect(read("invoice", `
增值税普通发票            № 00000001
名 称：样本测试有限公司 纳税人识别号：99999900000000000X 地址、电话：样本市测试路1号 开户行及账号：样本银行测试支行 6200 0000 0000 0000
销售方：发票专用章
价税合计（大写）贰仟叁佰玖拾玖圆捌角玖分   （小写）¥2399.89
名 称：示例信息技术有限公司 纳税人识别号：88888800000000000Y 地址、电话：示例市演示大道99号 开户行及账号：示例银行演示支行 6200 0000 0000 0001
`)).toMatchObject({ issuer: "示例信息技术有限公司", recipient: "样本测试有限公司" });
  });

  it("the address below \"Bill To\", not the block beside it; dollars put the month first", () => {
    expect(read("invoice", `
Example Studio LLC · 1 Example Road · Springfield
INVOICE
Bill To                         Invoice # INV-10023
Demo Retail Inc                 Date 04/02/2026
99 Sample Street                Due 05/02/2026
Consulting                      $1,200.00
Total Due                       $1,200.00
`)).toMatchObject({ issuer: "Example Studio LLC", recipient: "Demo Retail Inc", issueDate: "2026-04-02", amount: 1200, currency: "USD" });
  });

  it("Chinese statement: the bank from the title, the closing balance beside its label", () => {
    expect(read("bank_statement", `
示例银行个人账户交易明细
户名：测试用户   账号：6200000012345678901
起止日期：2026-03-01 至 2026-03-31
期初结余：1,000.00
日期         摘要      金额       余额        对方户名
2026-03-01   转账     100.00   1,100.00   测试商贸有限公司
2026-03-02   消费     -50.00   1,050.00   示例超市有限公司
期末结余：1,050.00
`)).toMatchObject({ bank: "示例银行", accountLast4: "8901", openingBalance: 1000, closingBalance: 1050 });
  });
});

describe("processCapture", () => {
  it("produces a valid document.json (App. C) with name, folder and review flags", () => {
    const r = processCapture({ pages: [page(TW_RECEIPT)], mode: "receipt", locale: "zh-Hant", region: "intl-us", device: "iPhone", now: NOW, id: "01JTEST0000000000000000000", utcOffsetMinutes: 480 });
    expect(() => DocumentMeta.parse(r.meta)).not.toThrow();
    expect(r.meta.schema).toBe("freedomscan.document/1.0");
    expect(r.meta.type).toBe("receipt");
    expect(r.fileName).toBe("2026-03-14 收據 全家 120");
    expect(r.meta.title).toBe("收據 全家 120");
    expect(r.meta.folder).toBe("財務/收據/2026");
    expect(r.folderKey).toBe("finance_receipts");
    expect(r.meta.capturedAt).toBe("2026-12-21T17:00:00+08:00");
    expect(r.meta.documentDate).toBe("2026-03-14");
    expect(r.meta.version).toMatchObject({ number: 1, author: { kind: "user", device: "iPhone" } });
    expect(r.meta.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(r.meta.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.meta.sensitivity).toBe("normal");
    expect(r.needsReview).toBe(false);
  });

  it("flags low-confidence fields and missing key fields for review", () => {
    const blurry = processCapture({ pages: [page(COSTCO, 1, { confidence: 0.3 })], locale: "en", region: "intl-us", now: NOW });
    expect(blurry.needsReview).toBe(true);
    expect(blurry.meta.fields.some((f) => f.needsReview)).toBe(true);
    const bare = processCapture({ pages: [page("RECEIPT\nThank you for shopping")], mode: "receipt", locale: "en", region: "intl-us", now: NOW });
    expect(bare.meta.type).toBe("receipt");
    expect(bare.needsReview).toBe(true);
  });

  it("bill: App. B name, payment reminder, sensitive passport", () => {
    const bill = processCapture({ pages: [page(PGE_BILL)], locale: "en", region: "intl-us", now: new Date("2026-11-20T09:00:00Z") });
    expect(bill.fileName).toBe("2026-11 PG&E Bill");
    expect(bill.meta.reminders).toEqual([{ kind: "payment_due", fieldKey: "dueDate", dueDate: "2026-12-09", leadTimes: [{ days: 7 }, { days: 1 }], enabled: true }]);
    const pp = processCapture({ pages: [page(PASSPORT)], locale: "en", region: "intl-us", now: NOW });
    expect(pp.meta.sensitivity).toBe("sensitive");
    expect(pp.fileName).toBe("Passport Anna Maria Eriksson exp2012");
    expect(pp.meta.reminders).toEqual([]); // expired in 2012: nothing to remind
    const w2 = processCapture({ pages: [page(W2)], locale: "en", region: "intl-us", now: NOW });
    expect(w2.fileName).toBe("2025 W-2 Acme Inc");
    expect(w2.meta.folder).toBe("Tax/2025");
  });
});
