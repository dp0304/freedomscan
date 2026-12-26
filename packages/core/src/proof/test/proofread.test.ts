import { describe, expect, it } from "vitest";
import { applyEdits, proofread } from "../index.ts";
import type { ProofKind } from "../types.ts";
import { brief, page } from "./helpers.ts";

const now = new Date("2026-12-22T00:00:00Z");
const check = (text: string, locale: "en" | "zh-Hant" | "zh-Hans" | "de" | "fr" | "ja" = "zh-Hant", kinds?: ProofKind[]): string[] => brief(proofread(text, { locale, now, ...(kinds ? { kinds } : {}) }).edits);

const LEASE = `房屋租賃契約書

立契約書人：
出租人：王小明（以下簡稱甲方）
承租人：陳大文（以下簡稱乙方）

第一條 甲方願將坐落於臺北市中正區測試路一段1號之房屋出租予乙方使用。
第二條 租賃期間自民國115年3月1日起至民國116年2月28日止，共計1年。
第三條 每月租金新臺幣壹萬貳仟元整（NT$12,000），於每月5日前給付。
第四條 押金新臺幣貳萬肆仟元整（NT$24,000），於簽約時給付。
第五條 乙方應以善良管理人之注意使用房屋，不得擅自轉租（但經甲方書面同意者，不在此限）。
第六條 因該房屋老舊，可以經由雙方協議提前終止；社會義務不因此免除。
第七條 本契約一式兩份，由甲、乙雙方各執一份為憑。

甲方：王小明
乙方：陳大文
中華民國115年2月20日`;

const LETTER = `Dear Mr Smith,

Thank you for your letter of 14 March 2026. He said that that was an honest mistake, and that he had had a unique offer from a European user for an hour. The meeting is on Saturday, 14 March 2026 (see items 1) and 2) below), e.g. a one-time visit.

The contract with Example Trading Ltd starts on 1 April 2026 and ends on 31 March 2027. Example Trading Ltd will pay $1,250.00 (one thousand two hundred fifty and 00/100 dollars). The rent is for 12 months.

Yours sincerely`;

describe("text without mistakes", () => {
  it("stays silent on a lease, a letter, an invoice and a menu", () => {
    expect(check(LEASE)).toEqual([]);
    expect(check(LETTER, "en")).toEqual([]);
    expect(check("Rechnung Nr. 2026-015\nRechnungsdatum: 14.03.2026\nFällig am: 28.03.2026\nNetto 100,00 €\nMwSt. 19 % 19,00 €\nGesamtbetrag 119,00 €\nIBAN DE89 3704 0044 0532 0130 00", "de")).toEqual([]);
    expect(check("La réunion aura lieu le samedi 14 mars 2026 à 14 h : nous nous réunirons ici !\nDu 1er mars 2026 au 28 février 2027.", "fr")).toEqual([]);
    expect(check("牛肉麵 $180\n滷肉飯 $45\n（大碗加 $10）\n營業時間：11:00–20:00（週一公休）")).toEqual([]);
    expect(check("平素は格別のお引き立てを賜り、厚く御礼申し上げます。\n会議は2026年3月14日（土）午後2時から行います。", "ja")).toEqual([]);
  });

  it("knows the words that only look wrong", () => {
    expect(check("他在公司裡擔任總經理，負責以經營團隊為主。報告包含概念與摘要。本期未付款項請於年底前繳清，近年未調整。目的的說明與標的的價值。為了了解情形，除了了解之外，參與與否由您決定。")).toEqual([]);
    expect(check("既使成本下降，又使品質提升。即日起營業，三選一但不得更換。")).toEqual([]);
    expect(check("An MRI, an HTML file, a university, a used car, an honest user, a hotel and a one-way ticket.", "en")).toEqual([]);
  });
});

describe("amounts", () => {
  it("compares words with digits and proposes the words for the digits", () => {
    expect(check("每月租金新臺幣壹萬貳仟元整（NT$12,500）")).toEqual(["新臺幣壹萬貳仟元整→?[新臺幣壹萬貳仟伍佰元整]"]);
    expect(check("金额大写：人民币壹万贰仟叁佰元整 ¥12,350.00", "zh-Hans")).toEqual(["人民币壹万贰仟叁佰元整→?[人民币壹万贰仟叁佰伍拾元整]"]);
    expect(check("Pay to Example Ltd $1,250.00\nOne thousand two hundred and 00/100 dollars", "en")).toEqual(["One thousand two hundred and 00/100 dollars→?[One thousand two hundred fifty and 00/100 dollars]"]);
  });

  it("adds up a bill, but not when a discount is on it", () => {
    expect(check("Subtotal $100.00\nTax $8.00\nTotal $118.00", "en")).toEqual(["$118.00→?[$108.00]"]);
    expect(check("Subtotal $100.00\nTax $8.00\nDiscount $10.00\nTotal $98.00", "en")).toEqual([]);
    expect(check("Netto 100,00 €\nMwSt. 19 % 19,00 €\nGesamtbetrag 129,00 €", "de")).toEqual(["129,00 €→?[119,00 €]"]);
  });

  it("multiplies the rows of a table that names its columns", () => {
    const [e, ...more] = proofread("品名\t數量\t單價\t金額\n原子筆\t10\t15\t150\n筆記本\t3\t45\t125\n合計\t\t\t275", { locale: "zh-Hant" }).edits;
    expect(more).toEqual([]);
    expect(e).toMatchObject({ before: "125", after: null, options: ["135"], kind: "amount", severity: "warning", reason: "3 × 45 = 135，不是 125。" });
    expect(e!.related!.map((r) => r.text)).toEqual(["3", "45"]);
  });

  it("reads label and amount from two OCR lines side by side and gives boxes", () => {
    const pages = [page(["Subtotal\t$100.00", "Tax\t$8.00", "Total\t$118.00"])];
    const [e] = proofread(pages, { locale: "en" }).edits;
    expect(e).toMatchObject({ page: 1, before: "$118.00", options: ["$108.00"], source: "rules" });
    expect(e!.box![0]).toBeCloseTo(0.5, 2);
    expect(e!.related![0]!.box![1]).toBeCloseTo(0.1, 2);
  });
});

describe("dates", () => {
  it("finds days that do not exist and offers the days around them in the same notation", () => {
    expect(check("租期至民國116年2月30日止")).toEqual(["民國116年2月30日→?[民國116年2月28日|民國116年3月1日]"]);
    expect(check("Fällig am 31.02.2026", "de")).toEqual(["31.02.2026→?[28.02.2026|01.03.2026]"]);
  });

  it("checks the weekday in every way of writing it", () => {
    expect(check("會議時間：2026年3月14日（星期五）")).toEqual(["星期五→?[星期六]"]);
    expect(check("2026/3/14（五）下午")).toEqual(["五→?[六]"]);
    expect(check("会議は2026年3月14日（金）に行います", "ja")).toEqual(["金→?[土]"]);
    expect(check("Monday, 14 March 2026", "en")).toEqual(["Monday→?[Saturday]"]);
    expect(check("le lundi 14 mars 2026", "fr")).toEqual(["lundi→?[samedi]"]);
  });

  it("checks ranges and their length", () => {
    expect(check("租賃期間自民國115年3月1日起至民國114年2月28日止")).toEqual(["民國114年2月28日→?"]);
    expect(check("租賃期間自民國115年3月1日起至民國116年2月28日止，共計2年。")).toEqual(["2年→?[1年]"]);
    expect(check("合同期限自2026年1月1日至2026年12月31日，共11个月。", "zh-Hans")).toEqual(["11个月→?[12个月]"]);
    expect(check("Stay from 12 May 2026 to 15 May 2026, 5 nights.", "en")).toEqual(["5 nights→?[3 nights]"]);
  });

  it("checks the order of dates by their labels and says which is which", () => {
    const [e] = proofread("帳單日期 2026/03/10\n繳費期限 2026/02/25", { locale: "zh-Hant" }).edits;
    expect(e).toMatchObject({ before: "2026/02/25", severity: "error", reason: "繳費期限（2026/02/25）比帳單日期（2026/03/10）還早。" });
  });
});

describe("check digits", () => {
  it("reports numbers that fail their own check, with a fix only when there is exactly one", () => {
    const r = proofread("統一編號：12345678\n身分證字號：A123456788\nIBAN: GB82 WEST 1234 5698 7654 23\nISBN 978-957-13-1234-5", { locale: "zh-Hant" }).edits;
    expect(r.map((e) => [e.before, e.kind])).toEqual([["12345678", "checksum"], ["A123456788", "checksum"], ["GB82 WEST 1234 5698 7654 23", "checksum"], ["978-957-13-1234-5", "checksum"]]);
    expect(check("統一編號：04595257\n身分證字號：A123456789\nIBAN GB82 WEST 1234 5698 7654 32")).toEqual([]);
  });

  it("reports a damaged machine-readable zone", () => {
    const good = "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10";
    expect(check(good, "en")).toEqual([]);
    const [e] = proofread(good.replace("L898902C36", "L898962C36"), { locale: "en", now }).edits;
    expect(e).toMatchObject({ kind: "checksum", severity: "warning", after: null, start: 0 });
  });
});

describe("words", () => {
  it("corrects 錯別字 in both scripts", () => {
    expect(check("我們以經完成，因該沒問題，一但發生防礙，請立既通知辨公室。")).toEqual(["以經→已經", "一但→一旦", "防礙→妨礙", "立既→立即", "辨公→辦公"]);
    expect(check("我们以经完成，一但发生防碍，请立既通知辨公室，再接再励。", "zh-Hans")).toEqual(["以经→已经", "一但→一旦", "防碍→妨碍", "立既→立即", "辨公→办公", "再接再励→再接再厉"]);
  });

  it("corrects common English spelling, could of, and a / an, keeping capitals", () => {
    const text = "Recieved the goods. You could of sent a answer untill Monday for an user. SEPERATE pages.";
    const { edits } = proofread(text, { locale: "en" });
    expect(brief(edits)).toEqual(["Recieved→Received", "of→have", "a→an", "untill→until", "an→a", "SEPERATE→SEPARATE"]);
    expect(applyEdits(text, edits)).toBe("Received the goods. You could have sent an answer until Monday for a user. SEPARATE pages.");
  });

  it("leaves other languages alone", () => {
    expect(check("Il est responsable du personnel. La casa es posible.", "fr")).toEqual([]);
  });

  it("removes doubled words", () => {
    const text = "This is the the end of the\nthe contract. 我們我們將於於下週開會。";
    expect(applyEdits(text, proofread(text, { locale: "en" }).edits)).toBe("This is the end of the contract. 我們將於下週開會。");
  });
});

describe("signs and scripts", () => {
  it("finds brackets that never open or close, across a page break too", () => {
    expect(check("不得轉租（但經甲方同意者，不在此限。")).toEqual(["（→?"]);
    expect(check("call us 0800 123 456) today", "en")).toEqual([")→?"]);
    expect(check("（請見附件]")).toEqual(["]→）"]);
    expect(proofread([page(["第一條（但有下列情形"]), page(["者，不在此限）。"], 2)], { locale: "zh-Hant" }).edits).toEqual([]);
    expect(check("1) first\n2) second\na) third :)", "en")).toEqual([]);
  });

  it("finds doubled signs, stray half-width commas and full-width digits", () => {
    expect(check("本合約一式兩份，，雙方各執一份。")).toEqual(["，→"]);
    expect(check("甲方提供設備，乙方負責安裝，並於三日內完成,不得延誤。")).toEqual([",→，"]);
    expect(check("Room 12, floor 3, building 7 and ＡＢ１ 2026", "en")).toEqual(["ＡＢ１→AB1"]);
  });

  it("finds the odd character in the other script, with the right form for its neighbours", () => {
    expect(check("本公司與貴公司簽訂合約，双方應遵守約定，並開立发票。頭发剪短。皇后。")).toEqual(["双→雙", "发→發", "发→髮"]);
    expect(check("本公司与贵公司签订合同，雙方应当遵守约定。", "zh-Hans")).toEqual(["雙→双"]);
  });

  it("finds letters inside numbers but not in codes", () => {
    expect(check("Total 1O0.00 and 2l5, code 5I3B, 3l of milk", "en")).toEqual(["1O0.00→100.00", "2l5→215"]);
  });
});

describe("the same thing written two ways", () => {
  it("compares names with the labelled one", () => {
    const r = proofread("出租人：王小明\n承租人：陳大文\n甲方王小名同意。王小姐在場。", { locale: "zh-Hant" }).edits;
    expect(brief(r)).toEqual(["王小名→?[王小明]"]);
    expect(r[0]!.related![0]!.text).toBe("王小明");
    // Two people of one family are two people.
    expect(check("甲方：王小明\n乙方：王小華\n王小明與王小華同意。")).toEqual([]);
  });

  it("compares companies and Latin names", () => {
    expect(check("甲方：大安科技有限公司\n大安科枝有限公司同意付款。")).toEqual(["大安科枝有限公司→?[大安科技有限公司]"]);
    expect(check("Example Trading Ltd sells to John Miller. Exmaple Trading Ltd ships.", "en")).toEqual(["Exmaple Trading Ltd→?[Example Trading Ltd]"]);
    expect(check("Ihren Browser und Ihrem Browser ist das egal, und die Daten sind nicht für den Server.", "de")).toEqual([]);
  });

  it("compares labelled numbers, but not consecutive ones", () => {
    expect(check("帳號：0012-345-678901\n…\n帳號：0012-345-678901\n帳號：0012-345-687901")).toEqual(["0012-345-687901→?[0012-345-678901]"]);
    expect(check("電話：02-2345-6788\n電話：02-2345-6789")).toEqual([]);
  });

  it("hints at mixed variants and warns about 定金 and 訂金", () => {
    const r = proofread("台灣大學與臺灣銀行都在台灣。請付定金，訂金不退還。", { locale: "zh-Hant" }).edits;
    expect(r.map((e) => [e.before, e.after, e.severity])).toEqual([["臺灣", "台灣", "hint"], ["訂金", null, "warning"]]);
  });
});

describe("options", () => {
  it("filters by kind and speaks the language of the app", () => {
    expect(check("the the date 2026-02-30", "en", ["date"])).toEqual(["2026-02-30→?[2026-02-28|2026-03-01]"]);
    const reason = (locale: "en" | "zh-Hant" | "zh-Hans"): string => proofread("2026-02-30", { locale }).edits[0]!.reason;
    expect([reason("en"), reason("zh-Hant"), reason("zh-Hans")]).toEqual(["2026-02-30 does not exist in the calendar.", "日曆上沒有 2026-02-30 這一天。", "日历上没有 2026-02-30 这一天。"]);
  });

  it("gives unique ids, exact offsets and reading order", () => {
    const text = `${LEASE}\n以經 2026/02/30 （`;
    const { edits } = proofread([{ page: 1, text }, { page: 2, text: "the the" }], { locale: "zh-Hant" });
    expect(new Set(edits.map((e) => e.id)).size).toBe(edits.length);
    expect(edits.map((e) => e.page)).toEqual([1, 1, 1, 2]);
    for (const e of edits) expect((e.page === 1 ? text : "the the").slice(e.start, e.end)).toBe(e.before);
  });
});
