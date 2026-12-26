import { describe, expect, it } from "vitest";
import { type BankStatement, type Invoice, readInvoice, readStatement, recheckInvoice, recheckStatement } from "../src/index.ts";
import { docPage } from "./helpers.ts";

const now = new Date("2026-12-22");
const failed = (v: Invoice | BankStatement) => v.checks.filter((c) => !c.ok).map((c) => c.id);

describe("values corrected by hand", () => {
  const statement = () =>
    readStatement(
      [
        docPage(
          [
            "# 示例银行交易明细清单", "户名: 测试用户 账号: 6200000012345678901 币种: 人民币", "起始日期：20260301 截止日期：20260331",
            [["交易时间", "收入金额", "支出金额", "账户余额", "交易类型", "对方户名"],
              ["20260301 093012", "100.00", "0.00", "1,100.00", "转账", "测试甲"],
              ["20260302 101500", "0.00", "50.00", "1,850.00", "消费", "示例超市有限公司"], // printed: 1,050.00
              ["20260303 120000", "0.00", "50.00", "1,000.00", "消费", "示例超市有限公司"],
              ["20260304 120000", "0.00", "80.00", "970.00", "消费", "示例超市有限公司"], // printed: 30.00
              ["20260305 120000", "0.00", "70.00", "900.00", "消费", "示例超市有限公司"],
              ["合计", "100.00", "200.00", "", "", ""]],
          ],
          { page: 1, languages: ["zh-Hans"] },
        ),
      ],
      { now },
    );

  it("statement: right again once both rows are right", () => {
    const s = statement();
    expect(s.flagged).toBe(2);
    const half = recheckStatement({ ...s, rows: s.rows.map((r, i) => (i === 1 ? { ...r, balance: 1050 } : r)) }, s);
    expect(half.flagged).toBe(1);
    const all = recheckStatement({ ...half, rows: half.rows.map((r, i) => (i === 3 ? { ...r, debit: 30 } : r)) }, half);
    expect(all).toMatchObject({ flagged: 0, totals: { debit: 200, credit: 100 } });
    expect(all.rows.every((r) => r.expectedBalance === undefined)).toBe(true);
    expect(failed(all)).toEqual([]);
    expect(s.flagged).toBe(2);
  });

  it("statement: says the same when nothing changed", () => {
    const s = statement();
    const again = recheckStatement(s);
    expect(again.rows.map((r) => r.issues)).toEqual(s.rows.map((r) => r.issues));
    expect(again.totals).toEqual(s.totals);
    expect(failed(again)).toEqual(failed(s));
  });

  it("invoice: a corrected number and tax id pass", () => {
    const v = readInvoice(
      [
        docPage(
          [
            "# 电子发票（增值税专用发票）", "发票号码：26000000000012345678\t开票日期：2026年06月15日",
            "购买方名称：样本文化传播有限公司\t统一社会信用代码/纳税人识别号：91000000MA0EXAMP3U",
            "销售方名称：示例设备制造有限公司\t统一社会信用代码/纳税人识别号：91000000MA00FAKE74",
            [["项目名称", "规格型号", "单位", "数量", "单价", "金额", "税率/征收率", "税额"], ["*计算机外部设备*扫描仪", "DS-300", "台", "5", "1061.95", "5309.75", "13%", "690.27"], ["*纸制品*打印纸", "A4 80g", "箱", "20", "106.19", "2123.80", "13%", "276.09"], ["合计", "", "", "", "", "¥7433.55", "", "¥966.36"]],
            "价税合计（大写）\t⊗捌仟叁佰玖拾玖圆玖角壹分\t（小写）¥8399.91",
          ],
          { languages: ["zh-Hans"] },
        ),
      ],
      { now },
    );
    expect(failed(v)).toEqual(["seller_tax_id"]);
    const wrong = recheckInvoice({ ...v, total: { ...v.total!, value: 8300 } }, v);
    expect(failed(wrong)).toEqual(expect.arrayContaining(["words_match_total", "subtotal_plus_tax", "seller_tax_id"]));
    const right = recheckInvoice({ ...wrong, total: v.total!, seller: { ...v.seller, taxId: { ...v.seller.taxId!, value: "91000000MA0EXAMP3U" } } }, wrong);
    expect(failed(right)).toEqual([]);
    expect(right.seller.taxIdValid).toBe(true);
  });
});
