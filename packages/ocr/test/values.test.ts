import { describe, expect, it } from "vitest";
import { readAmounts, readCellAmount, readDate, readRate } from "../src/finance/values.ts";
import { goodsOnTheRight, readRightQr } from "../src/finance/qr.ts";
import { amountInWords, checkTaxId, parseAmountInWords, parseInvoiceQr } from "../src/index.ts";

const now = new Date("2026-12-22");
const one = (s: string) => readCellAmount(s)?.value;

describe("amounts, rates and dates", () => {
  it("reads money with the separators, signs and currencies of many countries", () => {
    expect([one("1,234.56"), one("1.234,56 €"), one("1 234,56 €"), one("CHF 1'234.50"), one("NT$1,260"), one("4245.283019")]).toEqual([1234.56, 1234.56, 1234.56, 1234.5, 1260, 4245.283019]);
    expect([one("-5.00"), one("(5.00)"), one("5.00-"), one("▲5,000")]).toEqual([-5, -5, -5, -5000]);
    expect(readCellAmount("120.00 CR")).toMatchObject({ value: 120, mark: "in" });
    expect(readCellAmount("120.00 DR")).toMatchObject({ value: 120, mark: "out" });
    expect(readCellAmount("HK$ 99.90")).toMatchObject({ value: 99.9, currency: "HKD" });
    expect(readAmounts("¥1132.08 ¥67.92").map((a) => a.value)).toEqual([1132.08, 67.92]);
    expect(one("合计")).toBeUndefined();
  });

  it("joins cents that were read with a gap, where nothing else follows", () => {
    const amounts = (t: string) => readAmounts(t).map((a) => a.value);
    expect(amounts("$74 99")).toEqual([74.99]);
    expect(amounts("220,483.6 6")).toEqual([220483.66]);
    expect(amounts("$500 24 months")).toEqual([500, 24]);
  });

  it("repairs letters that were read for digits, only inside numbers", () => {
    expect([one("1,O5O.oo"), one("l2.50")]).toEqual([1050, 12.5]);
    expect(readAmounts("Oslo Ill").length).toBe(0);
  });

  it("reads rates, also the ones in words", () => {
    expect([readRate("13%")?.rate, readRate("7.5 %")?.rate, readRate("免税")?.rate, readRate("***")]).toEqual([0.13, 0.075, 0, null]);
  });

  it("reads dates: Chinese, ROC and Japanese eras, day or month first", () => {
    const iso = (s: string, order: "DMY" | "MDY" = "DMY") => readDate(s, { order, now, roc: true })?.iso;
    expect(iso("2026年06月15日")).toBe("2026-06-15");
    expect(iso("民國115年9月3日")).toBe("2026-09-03");
    expect(iso("115.09.28")).toBe("2026-09-28");
    expect(iso("令和8年6月30日")).toBe("2026-06-30");
    expect(iso("20260301")).toBe("2026-03-01");
    expect(iso("03/04/2026")).toBe("2026-04-03");
    expect(iso("03/04/2026", "MDY")).toBe("2026-03-04");
    expect(iso("8 Oct 2026")).toBe("2026-10-08");
  });
});

describe("amounts in words", () => {
  it("writes and reads financial Chinese in both scripts, and English", () => {
    expect(amountInWords(8399.91, "zh-Hans")).toBe("捌仟叁佰玖拾玖元玖角壹分");
    expect(amountInWords(10050, "zh-Hant")).toBe("壹萬零伍拾元整");
    for (const [language, list] of Object.entries({ "zh-Hans": [0.05, 7, 10.1, 105, 1004.5, 20000, 100000001, 98765432.1], "zh-Hant": [30, 1200, 40000, 6060, 1000010], en: [7, 19.05, 1200, 6060, 1000000.5] })) {
      for (const v of list) expect(parseAmountInWords(amountInWords(v, language as "en")), `${v} ${language}`).toBe(v);
    }
    expect(parseAmountInWords("⊗壹仟贰佰圆整")).toBe(1200);
    expect(parseAmountInWords("新臺幣參仟捌佰伍拾元整")).toBe(3850);
    expect(parseAmountInWords("Thank you")).toBeNull();
  });
});

describe("checkTaxId", () => {
  it("knows the scheme and its check digit; one wrong digit is noticed", () => {
    expect(checkTaxId("91000000MA00DEM0AN")).toMatchObject({ scheme: "cn_uscc", valid: true });
    expect(checkTaxId("91000000MA00DEM0AM")).toMatchObject({ scheme: "cn_uscc", valid: false });
    expect([checkTaxId("00012343").valid, checkTaxId("00012344").valid]).toEqual([true, false]);
    expect(checkTaxId("T8000000000001")).toMatchObject({ scheme: "jp_invoice", valid: true });
    expect(checkTaxId("GB 123 4567 82")).toMatchObject({ scheme: "eu_vat", valid: true, id: "GB123456782" });
    expect([checkTaxId("DE123456788").valid, checkTaxId("DE123456789").valid]).toEqual([true, false]);
    expect(checkTaxId("123456789", "US")).toEqual({ scheme: "us_ein", id: "123456789" });
  });
});

describe("parseInvoiceQr", () => {
  it("reads mainland paper and digital invoices", () => {
    expect(parseInvoiceQr("01,04,031001900111,00654321,660.38,20260615,01234567890123456789,ABCD")).toEqual({ format: "cn_vat", code: "031001900111", number: "00654321", date: "2026-06-15", amount: 660.38, amountIncludesTax: false, checkCode: "01234567890123456789" });
    expect(parseInvoiceQr("01,32,,26000000000087654321,1200.00,20260702,,ABCD")).toMatchObject({ format: "cn_digital", amount: 1200, amountIncludesTax: true });
  });

  it("reads both codes of a Taiwanese e-invoice, also when the goods are packed as Base64", () => {
    const head = "AB1234567811512034821000001660000018100000000000123430123456789012345678901==:**********";
    const plain = parseInvoiceQr([`${head}:3:3:1:牛奶:1:85:咖啡:2:150`, "**:袋子:1:0"]);
    expect(plain).toMatchObject({ format: "tw_einvoice", number: "AB12345678", date: "2026-12-03", checkCode: "4821", amount: 385, sellerTaxId: "00012343" });
    expect(plain!.buyerTaxId).toBeUndefined();
    expect(plain!.items!.map((i) => i.name)).toEqual(["牛奶", "咖啡", "袋子"]);
    expect(parseInvoiceQr(`${head}:1:1:2:${Buffer.from("牛奶:1:85").toString("base64")}`)!.items).toEqual([{ name: "牛奶", quantity: 1, unitPrice: 85 }]);
    expect(parseInvoiceQr("https://example.com")).toBeNull();
  });

  it("knows the right-hand code by itself and how much the left one leaves to it", () => {
    const head = "AB1234567811512034821000001660000018100000000000123430123456789012345678901==:**********";
    expect(readRightQr("**:袋子:1:0")).toEqual([{ name: "袋子", quantity: 1, unitPrice: 0 }]);
    expect(readRightQr(`**${" ".repeat(60)}`)).toEqual([]);
    expect(readRightQr(`**${Buffer.from("牛奶:1:85").toString("base64")}`)).toEqual([{ name: "牛奶", quantity: 1, unitPrice: 85 }]);
    expect([readRightQr("**Important** read this"), readRightQr("https://example.com")]).toEqual([null, null]);
    expect([goodsOnTheRight(`${head}:3:3:1:牛奶:1:85:咖啡:2:150`), goodsOnTheRight(`${head}:1:4:1:牛奶:1:85`), goodsOnTheRight(`${head}:1:1:1:牛奶:1:85`), goodsOnTheRight("**:袋子:1:0")]).toEqual([1, 3, 0, null]);
  });
});
