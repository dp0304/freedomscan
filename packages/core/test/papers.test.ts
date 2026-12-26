/**
 * Papers as they come from photos: the faults found with the bench of `packages/ocr/bench/papers`
 * (157 made-up papers), one short case for each rule. All people, firms and numbers are invented.
 */
import { describe, expect, it } from "vitest";
import { classifyDocument, extractFields, isValidHkId, type OcrPage } from "../src/index.ts";
import { findMoney } from "../src/util/money.ts";
import { placeOf } from "../src/util/place.ts";
import { NOW, page } from "./fixtures.ts";

type Type = Parameters<typeof extractFields>[0]["type"];
type Locale = NonNullable<Parameters<typeof extractFields>[0]["locale"]>;

/** Lines at a place of the page, in thousandths of its width and height; `high`: of a line. */
function placed(lines: readonly (readonly [left: number, top: number, text: string, low?: number])[], high = 18): OcrPage {
  const wide = (s: string): number => Array.from(s).reduce((n, c) => n + (/[\u2e80-\uffef]/.test(c) ? 2 : 1), 0) * 9;
  const box = (x: number, y: number, s: string): [number, number, number, number] => [x / 1000, y / 1000, Math.min(1000, x + wide(s)) / 1000, (y + high) / 1000];
  return {
    page: 1,
    text: lines.map((l) => l[2]).join("\n"),
    lines: lines.map(([x, y, text, low]) => ({ text, box: box(x, y, text), words: [...text.matchAll(/\S+/g)].map((m) => ({ text: m[0], box: box(x + wide(text.slice(0, m.index)), y, m[0]), confidence: 0.98, ...(low === undefined ? {} : { low }) })) })),
  };
}

const read = (type: Type, p: string | OcrPage, locale: Locale = "en") => extractFields({ type, pages: [typeof p === "string" ? page(p) : p], locale, region: "intl-us", now: NOW });
const values = (type: Type, p: string | OcrPage, locale: Locale = "en") => Object.fromEntries(read(type, p, locale).map((f) => [f.key, f.value]));
const field = (type: Type, p: string | OcrPage, key: string, locale: Locale = "en") => read(type, p, locale).find((f) => f.key === key);
const typeOf = (text: string, locale: Locale = "en") => classifyDocument({ pages: [page(text)], locale }).type;

describe("slips from a till", () => {
  const slip = (rows: readonly (readonly [string, string])[]): OcrPage => placed(rows.flatMap(([a, b], i) => [[60, 60 + i * 40, a], [800, 60 + i * 40, b]] as const));
  const goods = [["Lemon Tea (L)", "25.000"], ["Caramel Small", "38.000"]] as const;

  it("knows one by what was paid and given back, also in money without cents", () => {
    const type = (rows: readonly (readonly [string, string])[]) => classifyDocument({ pages: [slip(rows)] }).type;
    expect(type([...goods, ["TOTAL", "63.000"], ["CASH", "70.000"], ["CHANGE", "7.000"]])).toBe("receipt");
    expect(type([["Banana Donut", "11,000"], ["Bread", "13,000"], ["Total", "24 ,000"], ["CARD", "24 ,000"]])).toBe("receipt");
    // Prices and a total, and no word that says what else it could be.
    expect(type([["SALMON PESTO", "85,500"], ["SVC CHG", "10,260"], ["TOTAL", "95,760"]])).toBe("receipt");
    expect(type([["Quotation", "No. 17"], ["Oak desk", "85,500"], ["Chair", "10,260"], ["TOTAL", "95,760"]])).toBe("other");
  });

  it("does not take a column of prices for the questions of an exam", () => {
    const { type, alternatives } = classifyDocument({ pages: [placed([[60, 60, "Kopi"], ...["25.000", "28.000", "28.000", "7.000", "9.000"].map((t, i) => [800, 100 + i * 40, t] as const)])] });
    expect([type, ...alternatives.map((a) => a.type)]).not.toContain("exam_paper");
  });

  it("knows the money of the countries around", () => {
    expect(findMoney("Rp 39.600")[0]).toMatchObject({ amount: 39600, currency: "IDR", explicit: true });
    expect(findMoney("Rp.118.000")[0]).toMatchObject({ amount: 118000, currency: "IDR" });
    expect(findMoney("RM 12.50")[0]).toMatchObject({ amount: 12.5, currency: "MYR" });
    expect(findMoney("150.000₫")[0]).toMatchObject({ amount: 150000, currency: "VND" });
    expect(findMoney("SHARP 500")[0]?.currency).toBeUndefined();
    expect(findMoney("FARM 12.50")[0]?.currency).toBeUndefined();
  });

  it("tells a licence from an ID card whose words it shares, and a form by the end of its title", () => {
    // The Chinese title was misread; number, sex, address and birth date are those of an ID card.
    const licence = "中华人民共和国机动车鹭驶证\nDriving License of the People's Republic of China\n证号 110199199006180043\n姓名 李小雨\n性别 女 国籍 中国\n住址 浙江省明海市示范区老街18号2幢301室\n出生日期 1990-06-18\n初次领证日期 2014-08-21\n准驾车型 C1\n有效期限 2020-08-21 至 2030-08-21";
    expect(typeOf(licence, "zh-Hans")).toBe("drivers_license");
    const form = "明海市图书馆读者证申请表\n填表日期：2026年12月9日\n姓名 周敏\n性别 女\n出生年月 1985年2月\n证件类型 身份证 护照 其他\n证件号码 11010519491231002X\n通讯地址 明海市示范区新桥路7号\n申请人签名：周敏";
    expect(typeOf(form, "zh-Hans")).toBe("form");
    expect(typeOf("中华人民共和国居民身份证\n姓名 李小雨\n性别 女 民族 汉\n出生 1990年6月18日\n住址 浙江省明海市示范区老街18号\n公民身份号码 110199199006180043", "zh-Hans")).toBe("id_card");
  });

  it("knows a word in which traditional and simplified characters were read side by side", () => {
    expect(typeOf("示範市政府稅捐稽徽處\n115年房屋稅缴款書\n318,500元\n3,822元", "zh-Hant")).toBe("tax_form");
    expect(typeOf("遠山設計股份有限公司\n请款單\n項次 数量 金额\n48,000", "zh-Hant")).toBe("invoice");
    expect(values("bill", "海島電力公司\n缴費期限：115年12月25日\n應缴总金額：1,284元", "zh-Hant")).toMatchObject({ dueDate: "2026-12-25", amountDue: 1284 });
    // A word counts once, however it is written.
    const [mixed, plain] = ["驾駛執照", "駕駛執照"].map((w) => classifyDocument({ pages: [page(`${w}\n林小雨`)] }));
    expect(mixed).toMatchObject({ type: plain!.type, confidence: plain!.confidence });
  });

  it("does not take the title of a policy for the insurer, nor the title of the box before the name", () => {
    const title = "机动车交通事故责任强制保险单（电子保单）";
    expect(field("insurance_policy", `${title}\n保险单号：PDZA202633010000004417\n被保险人 李小雨`, "insurer", "zh-Hans")?.value ?? "").not.toContain("保险单");
    expect(field("insurance_policy", `${title}\n保险单号：PDZA202633010000004417\n被保险人 李小雨\n保险人 公司名称：安泰示范财产保险股份有限公司明海分公司`, "insurer", "zh-Hans")?.value).toBe("安泰示范财产保险股份有限公司明海分公司");
  });

  it("does not take the number of things for the total", () => {
    expect(field("receipt", slip([["Kopi Susu", "18.00"], ["TOTAL ITMS", "1"], ["TOTAL", "18.00"]]), "total")?.value).toBe(18);
    expect(field("receipt", slip([["Kopi Susu", "18.00"], ["TOTAL (Qty", "2.00"]]), "total")?.value).not.toBe(2);
  });
});

describe("papers from abroad, in English, French and Spanish", () => {
  it.each([
    // [money, amount, language of the paper, its lines]
    ["AED", 1050, "en", "SAMPLE GENERAL TRADING LLC\nP.O. Box 0000, Dubai, U.A.E.\nTAX INVOICE\nInvoice No: 417 Date: 05/12/2026\nDescription Qty Amount (AED)\nOffice chairs 4 1,000.00\nVAT 5% 50.00\nTotal 1,050.00"],
    ["SAR", 18, "en", "SAMPLE TRADING EST.\nRiyadh, Kingdom of Saudi Arabia\nSIMPLIFIED TAX INVOICE\n05/12/2026 14:20\nCoffee 18.00\nTotal SR 18.00\nVAT 15% SR 2.35"],
    // Thousandths of a dinar, not eight thousand.
    ["KWD", 8.5, "en", "SAMPLE RESTAURANT\nReceipt No 417 05/12/2026 14:20\nGrilled fish 1 8.500\nTotal KWD 8.500\nKNET KWD 8.500"],
    ["INR", 141600, "en", "SAMPLE TECH PVT LTD\nTAX INVOICE\nInvoice No: 417 Dated: 05/12/2026\nConsulting 1,20,000.00\nIGST 18% 21,600.00\nTotal Rs. 1,41,600.00"],
    ["PKR", 2500, "en", "SAMPLE TRADERS\nMain Boulevard, Lahore\nInvoice No. 417 Date: 05/12/2026\nCloth 5m 2,500.00\nTotal Rs. 2,500.00"],
    ["MAD", 1200, "fr", "SOCIETE EXEMPLE SARL\nFacture N° 417\nDate : 05/12/2026\nPrestation 1 000,00\nTVA 20% 200,00\nTotal TTC 1 200,00 DH"],
    ["PLN", 1230, "en", "PRZYKLAD SP. Z O.O.\nINVOICE No. 417/2026\nDate: 05.12.2026\nService 1 000,00 zł\nVAT 23% 230,00 zł\nTotal 1 230,00 zł"],
    ["ARS", 3350.5, "es", "SUPERMERCADO EJEMPLO S.A.\nCUIT: 30-00000000-0\nFecha: 05/12/2026 Hora: 14:20\nLeche entera 1.250,00\nPan lactal 2.100,50\nTOTAL $ 3.350,50\nEfectivo $ 4.000,00\nSu vuelto $ 649,50"],
    ["CLP", 5990, "es", "COMERCIAL EJEMPLO SPA\nR.U.T.: 76.000.000-0\nBOLETA ELECTRONICA N° 4170\nFecha: 05-12-2026\nCAFE GRANO 250G $ 5.990\nTOTAL $ 5.990\nTARJETA DE DEBITO $ 5.990"],
    ["COP", 24900, "es", "TIENDA EJEMPLO SAS\nNIT 900.000.000-1\nCalle 10 # 4-17, Bogotá\nFactura electrónica de venta FE-417\nFecha: 05/12/2026\nArroz 5kg $ 24.900\nTotal a pagar $ 24.900"],
    ["PEN", 7.5, "es", "BODEGA EJEMPLO E.I.R.L.\nRUC: 20000000001\nBOLETA DE VENTA ELECTRÓNICA B001-417\nFecha: 05/12/2026\nGaseosa 1.5L 7.50\nIGV 18% S/ 1.14\nIMPORTE TOTAL S/ 7.50"],
  ] as const)("are in their own money: %s", (currency, amount, locale, text) => {
    const type = typeOf(text, locale);
    const sum = read(type, text, locale).find((f) => f.key === (type === "invoice" ? "amount" : "total"));
    expect([sum?.value, sum?.currency]).toEqual([amount, currency]);
    // Nobody there puts the month first.
    if (/05.12.2026/.test(text)) expect(values(type, text, locale)[type === "invoice" ? "invoiceDate" : "date"] ?? "2026-12-05").toBe("2026-12-05");
  });

  it("takes no goods on a till's slip for money or a country", () => {
    const slip = "SAMPLE FOODS\n12/05/2026 14:20\nDRY RUB 4.99\nTRY 2 SNACK 3.00\nSHOWER GEL 5.99\nPEN 1.29\nCOLOMBIA COFFEE 9.99\nSALSA DE CHILE 3.49\nMALBEC ARGENTINA 14.99\nTOTAL 43.74\nCASH 50.00\nCHANGE 6.26";
    expect(field("receipt", slip, "total")).toMatchObject({ value: 43.74, currency: "USD" });
    expect(placeOf(slip)).toBeUndefined();
    // "SAR" is also what Hong Kong calls itself, and the number behind it is a telephone's.
    const bill = "SAMPLE LIMITED\nRoom 417, 1 Sample Road, Kowloon, Hong Kong SAR\n2000 0417\nINVOICE No. 417\nConsulting 12,000.00\nTotal 12,000.00";
    expect(field("invoice", bill, "amount")).toMatchObject({ value: 12000, currency: "HKD" });
  });

  it("takes MG Road for an address and 500 mg for a dose", () => {
    expect(typeOf("SAMPLE STORES\nMG Road, Bengaluru 560001\nBill No: 417\nTotal Rs. 450.00")).not.toBe("medical_record");
    expect(classifyDocument({ pages: [page("Patient: Jane Example\nParacetamol 500mg, one tablet three times a day")] }).signals).toContain("keyword:medical_record:mg");
  });
});

describe("travellers' declarations", () => {
  it("gives name, passport, nationality, flight and date of a Taiwanese arrival card", () => {
    const card = placed([
      [220, 60, "入國登記表"], [470, 70, "ARRIVAL CARD"],
      [60, 190, "姓 Family Name"], [400, 190, "名 Given Name"], [690, 190, "護照號碼 Passport No."],
      [60, 240, "DOE"], [400, 240, "JANE"], [690, 240, "X1234567"],
      [60, 320, "出生日期 Date of Birth"], [400, 320, "國籍 Nationality"], [690, 320, "性別 Sex 男 Male 女 Female"],
      [60, 370, "1990/05/14"], [400, 370, "USA"],
      [60, 430, "航班·船名 Flight / Vessel No."], [400, 430, "職業 Occupation"],
      [60, 480, "xx 802"], [400, 480, "Engineer"],
      [60, 650, "旅客簽名 Signature"], [690, 650, "日期 Date"], [690, 700, "2026/12/19"],
    ], 40);
    expect(typeOf(card.text, "zh-Hant")).toBe("form");
    expect(values("form", card, "zh-Hant")).toMatchObject({ name: "Jane Doe", passportNumber: "X1234567", nationality: "USA", birthDate: "1990-05-14", flight: "XX 802", date: "2026-12-19" });
  });

  it("does not take the next box for the nationality", () => {
    const card = placed([[60, 60, "入國登記表 ARRIVAL CARD"], [400, 320, "國籍 Nationality"], [690, 322, "性别 Sex 男 Male 女 Female"], [60, 600, "日期 Date 2026/12/19"]]);
    expect(field("form", card, "nationality", "zh-Hant")).toBeUndefined();
  });

  it("reads a mainland Chinese declaration in one column", () => {
    const text = "中华人民共和国海关\n进境旅客行李物品申报单\n姓名  李小雨\n出生日期  1992年03月08日\n国籍（地区）  中国\n护照（进出境证件）号码  E00000417\n航班号  XX5120\n进境日期  2026年12月12日\n旅客签名  李小雨";
    expect(values("form", text, "zh-Hans")).toMatchObject({ name: "李小雨", passportNumber: "E00000417", nationality: "中国", birthDate: "1992-03-08", flight: "XX5120", date: "2026-12-12" });
  });
});

describe("what a paper is", () => {
  it("keeps bills, statements and invoices apart", () => {
    expect(typeOf("示範商業銀行\n存款對帳單\n戶名 王小明\n帳號 0123-456-7890\n對帳期間 115/11/01－115/11/30\n日期  摘要  支出  存入  餘額\n115/11/05  薪資  0  45,000  93,210\n115/11/12  電費  1,286  0  91,924\n期末餘額 91,924", "zh-Hant")).toBe("bank_statement");
    expect(typeOf("晴天文化有限公司\n統一發票（三聯式）\n買受人：遠山設計股份有限公司\n統一編號：12345675\n品名  數量  單價  金額\n設計費  1  48,000  48,000\n銷售額合計  48,000\n營業稅  2,400\n總計  50,400", "zh-Hant")).toBe("invoice");
  });
});

describe("what a heading says", () => {
  const sheet = (heading: string, ...more: string[]) => typeOf([heading, ...(more.length ? more : ["姓名：林小晴", "日期：2026年3月14日"])].join("\n"), "zh-Hant");

  it("knows the title of a clinic's form with the clinic in front of it, filled in", () => {
    const filled = "晴光診所 初診病歷表\n姓名：林小晴\n性別：女\n出生日期：1990年3月14日\n電話：02-1234-5678\n地址：臺北市示範區示範路1號\n過敏藥物：無";
    expect(typeOf(filled, "zh-Hant")).toBe("medical_record");
    expect(typeOf(filled.replace("初診病歷表", "病患基本資料表"), "zh-Hant")).toBe("form");
    expect(values("medical_record", filled, "zh-Hant").institution).toBe("晴光診所");
  });

  it.each([
    ["示範市立醫院 轉診單", "medical_record"], ["示范市妇幼保健院 化验单", "medical_record"], ["病假證明書", "medical_record"], ["診斷證明書", "medical_record"], ["金桂花园物业服务中心 缴款单", "bill"], ["糧單 Payslip", "pay_stub"],
    ["借據", "contract"], ["授权委托书", "other"], ["在學證明", "certificate"], ["食品经营许可证", "certificate"], ["納稅證明書", "tax_form"], ["清波大學 學生證", "id_card"], ["產品保證書", "warranty"],
    ["社區會議紀錄", "notes"], ["会议纪要", "notes"], ["活動簽到表", "form"], ["费用报销单", "form"], ["護照申請表", "form"], ["出生届", "form"],
  ])("%s: %s", (heading, type) => expect(sheet(heading)).toBe(type));

  it("takes no paper for what it only mentions", () => {
    expect(sheet("應備文件", "1. 照片", "2. 在學證明")).toBe("other");
    expect(sheet("附件：在學證明")).toBe("other");
    expect(sheet("請攜帶學生證", "入場時間 9:00")).toBe("other");
    expect(sheet("買車票", "寄借據", "看牙醫")).toBe("other");
    expect(sheet("本公司已收到您的在學證明，將於三日內處理", "謝謝")).toBe("other");
    expect(sheet("證明書店", "好書 3 本")).toBe("other");
    expect(sheet("安全資料表", "產品：清潔劑")).toBe("other"); // a data sheet asks nobody for anything
  });
});

describe("whose money it is, whoever reads the paper", () => {
  const readers = ["en", "zh-Hant", "zh-Hans", "ja", "ko", "de"] as const;
  const moneyOf = (type: Type, text: string) => [...new Set(readers.map((l) => { const f = field(type, text, type === "receipt" ? "total" : "amountDue", l); return `${f?.value} ${f?.currency}`; }))];

  it("a slip from Shanghai is in yuan in Taipei and Tokyo, too", () => {
    expect(moneyOf("receipt", "老街小面馆\n上海市示范路18号\n单号：0031  桌号：12\n2026-03-12 12:31\n红烧牛肉面  ¥28.00\n凉拌黄瓜  ¥12.00\n合计  ¥40.00")).toEqual(["40 CNY"]);
    expect(moneyOf("receipt", "小票\n2026-03-12 12:31\n米饭 ¥2.00\n合计 ¥1,280.00")).toEqual(["1280 CNY"]);
    expect(moneyOf("bill", "金桂花园物业服务中心\n物业费缴费通知单\n缴费期限：2026年3月31日\n应缴金额：659.70元")).toEqual(["659.7 CNY"]);
  });

  it("a bill from Taiwan that says 元 is in its dollars for somebody from the mainland", () => {
    expect(moneyOf("bill", "晴光社區管理委員會\n管理費繳費通知單\n繳費期限：115年3月31日\n應繳金額：2,980元")).toEqual(["2980 TWD"]);
  });

  it("a receipt from Tokyo is in yen, also without a single kana", () => {
    expect(moneyOf("receipt", "見本商店\n東京都新宿区見本町1-2-3\n領収書\n2026年3月12日\n金額 ¥3,300\n合計 ¥3,300")).toEqual(["3300 JPY"]);
  });

  it("in English the places say whether ¥ is the yen or the yuan, and where none does, the reader is asked", () => {
    const paper = (where: string) => `Blue Lantern Guest House\n${where}\nDate: 12 March 2026\nRoom charge 2 nights  ¥24,000\nBreakfast  ¥3,000\nTotal  ¥27,000`;
    expect(moneyOf("receipt", paper("2-1-5 Honmachi, Chuo-ku, Osaka 541-0053 Japan"))).toEqual(["27000 JPY"]);
    expect(moneyOf("receipt", paper("88 Example Road, Nanshan District, Shenzhen, China"))).toEqual(["27000 CNY"]);
    expect(field("receipt", paper("Osaka, Japan"), "currency")?.needsReview).toBeUndefined();
    expect(field("receipt", paper("12 Example Road"), "currency")).toMatchObject({ value: "JPY", needsReview: true });
    expect(field("receipt", paper("12 Example Road"), "currency", "zh-Hans")).toMatchObject({ value: "CNY", needsReview: true });
  });

  it("a paper in English without a sign is not in the money of the reader's country", () => {
    const text = "Harbor Light Community Bank\nStatement of account\nStatement period 03/01/2026 - 03/31/2026\nBeginning balance 1,204.15\nDeposits 300.00\nEnding balance 1,504.15";
    for (const l of readers) expect(field("bank_statement", text, "closingBalance", l)).toMatchObject({ value: 1504.15, currency: "USD" });
  });
});

describe("amounts", () => {
  it("joins what was read with a gap", () => {
    expect(findMoney("¥3 3,000.00").map((m) => m.amount)).toEqual([33000]);
    expect(findMoney("$74 99").map((m) => m.amount)).toEqual([74.99]);
    expect(findMoney("余额 220,483.6 6").map((m) => m.amount)).toEqual([220483.66]);
    expect(findMoney("$500 24 months").map((m) => m.amount)).toEqual([500, 24]);
  });

  it("sees a dollar sign that was read as a five", () => {
    const bill = "Cedar Valley Electric Cooperative\nAmount Due  $96.31\nPrevious Balance  $104.77\nTotal Amount Due  596.31\nDue Date 12/22/2026";
    const due = field("bill", bill, "amountDue")!;
    expect(due.value).toBe(96.31);
    // … and where the paper gives no second one, the user is asked.
    const once = field("bill", "Cedar Valley Electric Cooperative\nPrevious Balance  $104.77\nPayment  $104.77\nLate fee  $5.00\nTotal Amount Due  596.31\nDue Date 12/22/2026", "amountDue")!;
    expect(once.value).toBe(596.31);
    expect(once.needsReview).toBe(true);
  });

  it("asks about an amount that lost its cents or has a nought in front", () => {
    expect(field("bill", "brightwave\nLast bill $74.99\nPayment -$74.99\nFiber $69.90\nEquipment $10.00\nTotal due $74\nDue Date 12/24/2026", "amountDue")).toMatchObject({ value: 74, needsReview: true });
    expect(field("insurance_policy", "安泰示范财产保险股份有限公司\n保险单号 PDZA202633010000004417\n保险费 ¥065.00元", "premium", "zh-Hans")?.needsReview).toBe(true);
  });

  it("reads French thousands, also with a point for the comma", () => {
    const slip = placed([[80, 50, "BULLETIN DE PAIE"], [80, 90, "Atelier Exemple SARL"], [80, 140, "Période : du 01/11/2026 au 30/11/2026"], [80, 220, "Salaire brut"], [840, 220, "2 449.47"], [80, 270, "Net à payer"], [840, 270, "1 912.40 €"]]);
    expect(values("pay_stub", slip, "fr")).toMatchObject({ employer: "Atelier Exemple SARL", grossPay: 2449.47, netPay: 1912.4 });
  });

  it("does not take the year-to-date column when this period cannot be read", () => {
    const stub = placed([[70, 50, "HARBOR LIGHT FOUNDATION"], [350, 90, "Earnings Statement"], [640, 130, "Pay Date 12/04/2026"], [630, 250, "This Period"], [820, 250, "Year to Date"], [80, 330, "Gross Pay"], [630, 330, "82.199.50"], [840, 330, "51,516.00"]]);
    expect(field("pay_stub", stub, "grossPay")?.needsReview ?? true).toBe(true);
  });
});

describe("a doubtful character", () => {
  it("turns a sure value into a question", () => {
    const at = (low: number) => field("invoice", placed([[60, 60, "INVOICE"], [60, 120, "Northwind Studio Inc"], [60, 200, "Invoice Date: December 2, 2026", low], [60, 240, "Total $120.00"]]), "issueDate")!;
    expect(at(0.95).needsReview).toBeUndefined();
    expect(at(0.55)).toMatchObject({ value: "2026-12-02", needsReview: true });
  });
});

describe("dates", () => {
  it("takes the order of day and month from the paper", () => {
    // 27 can only be a day, so 05/12 is the fifth of December.
    expect(values("invoice", "FACTURE\nAtelier Exemple SARL\nDate de facture : 05/12/2026\nPériode du 27/11/2026 au 04/12/2026\nTotal TTC 120,00 €", "fr").issueDate).toBe("2026-12-05");
  });

  it("never dates a paper by a birthday", () => {
    expect(values("medical_record", "晴風診所\n姓名：王小明\n出生日期：70/03/12\n就診日期：115/12/08\n醫師：張雅雯", "zh-Hant").date).toBe("2026-12-08");
  });

  it("gives a period without years the one next to the day of the bill", () => {
    const bill = (text: string) => values("bill", `brightwave\nBill date: Dec 4, 2026\nAccount: 830 0417 0055\n${text}\nTotal due $74.99`).period;
    expect(bill("Dec 4 - Jan 3 charges")).toBe("2026-12-04/2027-01-03");
    expect(bill("Service from Nov 2 - Dec 1")).toBe("2026-11-02/2026-12-01");
  });

  it("reads terms in words and in months", () => {
    expect(values("warranty", "晴風家電\n保固書\n產品名稱：變頻空氣清淨機\n購買日期：115 年 11 月 11 日\n保固期間：自購買日起三年", "zh-Hant")).toMatchObject({ purchaseDate: "2026-11-11", warrantyExpiry: "2029-11-11" });
  });
});

describe("identity papers", () => {
  it("checks the letter and digits of a Hong Kong identity card", () => {
    expect(isValidHkId("A123456(3)")).toBe(true);
    expect(isValidHkId("A123456(4)")).toBe(false);
    const card = (id: string) => field("id_card", `HONG KONG PERMANENT IDENTITY CARD\n香港永久性居民身份證\nCHAN, Mei Ling\n陳美玲\n出生日期 Date of Birth\n12-03-1985  F\n${id}`, "idNumber", "zh-Hant");
    expect(card("A123456(3)")).toMatchObject({ value: "A123456(3)" });
    expect(card("A123456(3)")?.needsReview).toBeUndefined();
    expect(card("A123456(4)")?.needsReview).toBe(true);
  });

  it("finds the name behind the numbered boxes of a licence", () => {
    const card = "ILLINOIS DRIVER'S LICENSE\n4d LIC NO D400-1234-5678\n3 DOB 05/14/1990\n4b EXP 05/14/2029\n1 DOE\n2 JANE MARIE\n8 45 ORCHARD ST\nSPRINGFIELD IL 62704";
    expect(values("drivers_license", card)).toMatchObject({ name: "Jane Marie Doe", expiryDate: "2029-05-14" });
  });

  it("takes the number of a box for no day: \"3. 14.03.1990\"", () => {
    const card = "FÜHRERSCHEIN BUNDESREPUBLIK DEUTSCHLAND\n1. MUSTERMANN\n2. ERIKA\n3. 14.03.1990 BERLIN\n4a. 05.06.2021\n4b. 04.06.2036\n4c. LANDRATSAMT MUSTERKREIS\n5. B000417XY12\n9. AM/B/L";
    expect(values("drivers_license", card, "de")).toMatchObject({ name: "Erika Mustermann", birthDate: "1990-03-14", expiryDate: "2036-06-04", licenseNumber: "B000417XY12" });
  });

  it("knows a German card whose title was read \"Sumame\"", () => {
    const card = placed([[50, 80, "BUNDESREPUBLIK DEUTSCHLAND"], [50, 170, "PERSONALAUSWEIS L0044178C"], [380, 290, "Name/Sumame"], [380, 370, "MUSTERMANN"], [380, 460, "Vornamen/Given names"], [380, 540, "ERIKA"], [380, 630, "Geburtstag/Date of birth"], [380, 720, "12.08.1984"], [380, 820, "Gültig bis/Date of expiry"], [380, 900, "31.10.2031"]], 50);
    expect(values("id_card", card, "de")).toMatchObject({ name: "Erika Mustermann", idNumber: "L0044178C", birthDate: "1984-08-12", expiryDate: "2031-10-31" });
  });
});

describe("shops, hotels, firms", () => {
  it("does not cut Hotel and Atelier at \"tel\"", () => {
    expect(values("receipt", "Hotel Lakeview\n12 Shore Road\n12/11/2026\nRoom  $180.00\nTotal  $180.00\nVISA ****4417").vendor).toBe("Hotel Lakeview");
    expect(values("receipt", "Atelier Exemple\n22 avenue du Modèle\n05/12/2026\nTotal TTC  42,00 €\nCB", "fr").vendor).toBe("Atelier Exemple");
  });

  it("reads a card with the firm in two lines and a title before the name", () => {
    expect(values("business_card", "Dr. Lam Chi Man\nConsultant Physician\nHarbour View\nMedical Centre Limited\nTel 2000 0417\nchiman.lam@example.hk", "zh-Hant")).toMatchObject({ name: "Dr. Lam Chi Man", phone: "2000 0417" });
  });
});

describe("tax papers", () => {
  it("takes the payer from below his box, not from beside it", () => {
    const form = placed([[60, 60, "Form 1099-INT"], [600, 60, "2025"], [60, 120, "PAYER'S name, street address, city or town"], [600, 120, "Payer's RTN"], [60, 150, "Granite State Savings Bank"], [600, 150, "000000000"], [60, 170, "100 Example Plaza"], [600, 220, "1 Interest income"], [600, 250, "$417.22"]]);
    expect(values("tax_form", form)).toMatchObject({ formType: "1099-INT", taxYear: 2025, payer: "Granite State Savings Bank" });
  });
});

describe("agreements", () => {
  it("finds the parties by their roles, in English, German and French", () => {
    expect(values("lease", 'RESIDENTIAL LEASE AGREEMENT\nThis Lease is made on December 5, 2026 between Oak Apartments LP ("Landlord") and Jane Doe ("Tenant").\nPREMISES: 45 Orchard Street, Unit 3B, Cedar Falls, IA 50613\nTERM: The lease term begins on January 1, 2027 and ends on December 31, 2027.\nRENT: Tenant will pay $1,250.00 per month, due on the 1st. A late fee of $50.00 applies after the 5th.\nSECURITY DEPOSIT: Tenant has deposited $1,250.00 with the Landlord.')).toMatchObject({
      landlord: "Oak Apartments LP", startDate: "2027-01-01", endDate: "2027-12-31", monthlyRent: 1250, deposit: 1250,
    });
    expect(values("lease", "Wohnraummietvertrag\nZwischen Hausverwaltung Beispiel GmbH, Beispielweg 9, 12345 Musterstadt (Vermieter)\nund Erika Mustermann (Mieter) wird folgender Mietvertrag geschlossen:\n§ 2 Mietzeit: Das Mietverhältnis beginnt am 01.02.2027 und endet am 31.01.2029.\n§ 3 Miete: Die Kaltmiete beträgt monatlich 780,00 €.", "de")).toMatchObject({
      landlord: "Hausverwaltung Beispiel GmbH", startDate: "2027-02-01", endDate: "2029-01-31", monthlyRent: 780,
    });
    expect(values("lease", "CONTRAT DE LOCATION\nLe bailleur : M. Henri Modèle\nLe locataire : Mme Camille Dupont\nDate de prise d'effet : 01/02/2027\nDurée du bail : 3 ans\nLoyer mensuel : 690,00 €", "fr")).toMatchObject({ landlord: "M. Henri Modèle", startDate: "2027-02-01", monthlyRent: 690 });
    // Both parties on one line, as Chinese contracts have them.
    expect(values("lease", "房屋租賃契約書\n出租人：王大明　承租人：林怡君\n租賃期間自 2026 年 9 月 1 日起至 2027 年 8 月 31 日止。\n每月租金新臺幣 23,000 元", "zh-Hant")).toMatchObject({ landlord: "王大明", startDate: "2026-09-01", monthlyRent: 23000 });
  });

  it.each([
    ["en", "RESIDENTIAL LEASE\nLandlord: Sample Homes LLC\nRent: £14,400 per annum", 1200, true],
    ["en", "TENANCY AGREEMENT\nLandlord: Sample Homes LLC\nAnnual Rent: AED 84,000", 7000, true],
    ["zh-Hant", "房屋租賃契約書\n出租人：王小明\n年租金：新臺幣 240,000 元整", 20000, true],
    ["zh-Hans", "房屋租赁合同\n出租人：王小明\n租金：每年人民币 36,000 元", 3000, true],
    ["ja", "賃貸借契約書\n貸主：山田太郎\n年額賃料　1,200,000円", 100000, true],
    ["ko", "임대차계약서\n임대인: 김예시\n연 임대료: 12,000,000원", 1000000, true],
    ["de", "Mietvertrag\nVermieter: Max Muster\nJahresmiete: 12.000,00 €", 1000, true],
    ["fr", "CONTRAT DE LOCATION\nBailleur : Jean Exemple\nLoyer annuel : 9 600,00 €", 800, true],
    ["es", "CONTRATO DE ARRENDAMIENTO\nArrendador: Ana Ejemplo\nRenta anual: 9.600,00 €", 800, true],
    // What is said about the year here is not the rent.
    ["en", "RESIDENTIAL LEASE\nLandlord: Sample Homes LLC\nMonthly rent: $1,500, subject to annual review", 1500, false],
    ["en", "RESIDENTIAL LEASE\nLandlord: Sample Homes LLC\nRent: $1,500 (annual increase of 3%)", 1500, false],
    ["zh-Hant", "房屋租賃契約書\n出租人：王小明\n第一年租金：每月新臺幣 20,000 元整", 20000, false],
  ] as const)("counts the rent of a month from that of a year, and asks (%s)", (locale, text, rent, asked) => {
    const f = field("lease", text, "monthlyRent", locale);
    expect([f?.value, !!f?.needsReview]).toEqual([rent, asked]);
  });

  it("keeps \", Inc.\" with the name", () => {
    const parties = field("contract", 'NON-DISCLOSURE AGREEMENT\nThis Agreement is entered into as of November 16, 2026 by and between Lumenworks Robotics, Inc. ("Discloser") and Northwind Studio, Inc. ("Recipient").\nThis Agreement remains in effect for two (2) years.', "parties")?.value as string[];
    expect(parties).toEqual(["Lumenworks Robotics, Inc", "Northwind Studio, Inc"]);
  });
});
