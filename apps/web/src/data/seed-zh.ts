/**
 * The sample documents in Chinese: what people in Taiwan (Traditional) and on the mainland
 * (Simplified) have at home. Names, companies, places and numbers are made up. Every character has
 * to be in the sample fonts: after changing a text, run `node scripts/sample-fonts.mjs`.
 */
import type { MiniFonts, MiniPathStep, MiniShape, MiniTextPage } from "../lib/miniPdf.ts";
import { textWidth } from "../lib/miniPdf.ts";
import { addDays, isoDate } from "../lib/dates.ts";
import { barcode, checkMark, cross, diamond, INK, issuedTenYearsBefore, passportPage, Sheet, wrap } from "./seed-kit.ts";
import type { Localized, SeedField, Spec } from "./seed.ts";

export type Script = "hant" | "hans";
type Z = (hant: string, hans: string) => string;
interface Ctx {
  z: Z;
  tw: boolean;
  fonts: MiniFonts;
}

const A4 = [595, 842] as const;
const money = (v: number, digits = 0) => v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const both = (hant: string, hans: string): { words: Localized } => ({ words: [hans, hant, hans] });

export function chineseSpecs(now: Date, script: Script, fonts: MiniFonts): Spec[] {
  const tw = script === "hant";
  const z: Z = (hant, hans) => (tw ? hant : hans);
  const c: Ctx = { z, tw, fonts };
  const d = (offset: number) => isoDate(addDays(now, offset));
  const issued = issuedTenYearsBefore(now, 255);
  const slash = (offset: number) => d(offset).replaceAll("-", "/");
  /** 2026 年 12 月 25 日 */
  const long = (offset: number) => {
    const [y, m, day] = d(offset).split("-").map(Number);
    return `${y} 年 ${m} 月 ${day} 日`;
  };
  const currency = tw ? "TWD" : "CNY";
  const year = now.getFullYear();
  const name = "王小明";
  return [
    {
      sampleKey: "receipt-costco",
      type: "receipt",
      folderKey: "finance_receipts",
      subfolder: String(year),
      title: ({ L }) => `${d(-12)} ${L.docType("receipt")} 晴光超市 ${z("1,268", "243.68")}`,
      docOffset: -12,
      capturedOffset: -12,
      tags: ["groceries"],
      typeConfidence: 0.97,
      pages: [receiptPage(c, slash(-12))],
      fields: [
        { key: "vendor", value: "晴光超市", confidence: 0.98, at: [1, "vendor"] },
        { key: "date", value: d(-12), confidence: tw ? 0.95 : 0.71, at: [1, "date"], ...(tw ? {} : { needsReview: true }) },
        { key: "total", value: tw ? 1268 : 243.68, currency, confidence: 0.96, at: [1, "total", "right"] },
        ...(tw ? [{ key: "tax", value: 60, currency, confidence: 0.71, at: [1, "tax", "right"], needsReview: true } satisfies SeedField] : []),
        { key: "currency", value: currency, confidence: 0.9 },
        { key: "paymentMethod", value: tw ? "Visa" : "银行卡", confidence: 0.9, at: [1, "card"] },
        { key: "cardLast4", value: "4821", confidence: 0.93, at: [1, "card"] },
        { key: "category", value: both("生活雜貨", "日用杂货"), confidence: 0.86 },
      ],
    },
    {
      sampleKey: "lease-oak",
      type: "lease",
      folderKey: "home",
      title: ({ L }) => `${L.docType("lease")} ${z("樣本路 12 號 3 樓", "样本路 12 号 301 室")}`,
      docOffset: -320,
      capturedOffset: -318,
      tags: ["rent"],
      typeConfidence: 0.94,
      pages: leasePages(c, { made: long(-320), start: long(-325), end: long(40) }),
      fields: [
        { key: "landlord", value: z("陳建宏", "陈建宏"), confidence: 0.97, at: [1, "landlord"] },
        { key: "address", value: z("和平市樣本路 12 號 3 樓", "和平市样本路 12 号 3 单元 301 室"), confidence: 0.93, at: [1, "address"] },
        { key: "startDate", value: d(-325), confidence: 0.95, at: [1, "term"] },
        { key: "endDate", value: d(40), confidence: 0.95, at: [1, "term"] },
        { key: "monthlyRent", value: tw ? 24000 : 4800, currency, confidence: 0.97, at: [1, "rent"] },
        { key: "deposit", value: tw ? 48000 : 9600, currency, confidence: 0.92, at: [1, "deposit"] },
        { key: "noticePeriodDays", value: 60, confidence: 0.9, at: [2, "notice"] },
        { key: "noticeDeadline", value: d(-20), confidence: 0.88, at: [2, "notice"] },
        { key: "petClause", value: z("貓或犬一隻，10 公斤以下", "猫或狗一只，10 公斤以下"), confidence: 0.91, at: [2, "pets"] },
      ],
      reminders: [{ kind: "contract_notice", fieldKey: "noticeDeadline", offset: -20, enabled: true }],
      versions: [
        { author: { kind: "ai", name: "Claude", aiClientId: "claude" }, reason: "reasonTagRent", daysAgo: 200 },
        { author: { kind: "user", device: "Web" }, reason: "reasonRotated", daysAgo: 30 },
      ],
    },
    {
      sampleKey: "passport-wang",
      type: "passport",
      folderKey: "ids",
      title: ({ L }) => `${L.docType("passport")} ${name} ${d(255).slice(0, 4)}`,
      docOffset: issued,
      capturedOffset: -60,
      sensitive: true,
      typeConfidence: 0.99,
      pages: [
        passportPage({
          issued: addDays(now, issued),
          expires: addDays(now, 255),
          font: fonts.text,
          words: {
            title: z("護照 PASSPORT", "护照 PASSPORT"),
            // The country that ICAO's own examples come from.
            code: "UTO",
            country: z("樣本國 UTOPIA", "样本国 UTOPIA"),
            nationality: "UTOPIAN",
            surname: "WANG",
            given: "XIAO MING",
            birthPlace: "ZENITH",
            authority: z("樣本國護照局", "样本国护照局"),
            labels: tw
              ? ["類型 Type", "國碼 Code", "護照號碼 Passport No.", "姓 Surname", "名 Given names", "國籍 Nationality", "出生日期 Date of birth", "性別 Sex", "出生地 Place of birth", "發照日期 Date of issue", "發照機關 Authority", "效期截止 Date of expiry", "簽名 Signature"]
              : ["类型 Type", "国码 Code", "护照号码 Passport No.", "姓 Surname", "名 Given names", "国籍 Nationality", "出生日期 Date of birth", "性别 Sex", "出生地 Place of birth", "签发日期 Date of issue", "签发机关 Authority", "有效期至 Date of expiry", "签名 Signature"],
          },
        }),
      ],
      fields: [
        { key: "name", value: "Wang Xiao Ming", confidence: 0.99, at: [1, "surname"] },
        { key: "passportNumber", value: "X12345678", confidence: 0.99, at: [1, "number"] },
        { key: "nationality", value: "UTO", confidence: 0.99, at: [1, "nationality"] },
        { key: "birthDate", value: "1990-03-14", confidence: 0.98, at: [1, "birth"] },
        { key: "sex", value: "M", confidence: 0.99, at: [1, "sex"] },
        { key: "issueDate", value: d(issued), confidence: 0.97, at: [1, "issued"] },
        { key: "expiryDate", value: d(255), confidence: 0.99, at: [1, "expires"] },
        { key: "issuingCountry", value: "UTO", confidence: 0.99, at: [1, "code"] },
      ],
      reminders: [{ kind: "passport_expiry", fieldKey: "expiryDate", offset: 255 }],
    },
    {
      sampleKey: "exam-math",
      type: "exam_paper",
      folderKey: "study",
      subfolder: "math",
      title: ({ L }) => `${d(-3)} ${z("數學", "数学")} ${L.docType("exam_paper")}`,
      docOffset: -3,
      capturedOffset: -3,
      tags: ["midterm"],
      typeConfidence: 0.93,
      pages: [examPage(c)],
      fields: [
        { key: "subject", value: both("數學", "数学"), confidence: 0.92, at: [1, "subject"] },
        { key: "date", value: d(-3), confidence: 0.92 },
        { key: "score", value: 86, confidence: 0.9, at: [1, "score"] },
        { key: "questionCount", value: 5, confidence: 0.85 },
      ],
      versions: [{ author: { kind: "device", device: "Web" }, reason: "reasonHandwriting", label: "versionBlank", daysAgo: 2 }],
    },
    {
      sampleKey: "w2-acme",
      type: "tax_form",
      folderKey: "tax_year",
      title: () => `${year} ${z("扣繳憑單 樣本科技", "个人所得税纳税明细")}`,
      docOffset: -5,
      capturedOffset: -4,
      tags: ["taxes"],
      sensitive: true,
      typeConfidence: 0.98,
      pages: [tw ? withholdingPage(c, year) : taxYearPage(c, year)],
      fields: [
        { key: "formType", value: both("扣繳憑單", "收入纳税明细"), confidence: 0.99, at: [1, "form"] },
        { key: "taxYear", value: year, confidence: 0.98, at: [1, "year"] },
        { key: "payer", value: z("樣本科技股份有限公司", "样本科技有限公司"), confidence: 0.97, at: [1, "payer"] },
        { key: "amount", value: tw ? 1020000 : 312000, currency, confidence: 0.96, at: [1, "wages"] },
        { key: "taxpayerId", value: z("A12*****89", "110***********0017"), confidence: 0.9, at: [1, "ssn"] },
      ],
    },
    {
      sampleKey: "insurance-auto",
      type: "insurance_policy",
      folderKey: "insurance",
      title: () => z("車險 安順產險", "车险 安顺财险"),
      docOffset: -340,
      capturedOffset: -330,
      sensitive: true,
      typeConfidence: 0.91,
      pages: [insurancePage(c, { from: long(-340), to: long(25) })],
      fields: [
        { key: "insurer", value: z("安順產物保險", "安顺财产保险"), confidence: 0.97, at: [1, "insurer"] },
        { key: "policyNumber", value: "AS-4471-2290-83", confidence: 0.96, at: [1, "policy"] },
        { key: "kind", value: both("汽車", "汽车"), confidence: 0.9 },
        { key: "insured", value: name, confidence: 0.95, at: [1, "insured"] },
        { key: "premium", value: tw ? 18640 : 5000, currency, confidence: 0.94, at: [1, "premium", "right"] },
        { key: "renewalDate", value: d(25), confidence: 0.95, at: [1, "renewal"] },
      ],
      reminders: [{ kind: "insurance_renewal", fieldKey: "renewalDate", offset: 25 }],
    },
    {
      sampleKey: "bill-pge",
      type: "bill",
      folderKey: "finance_bills",
      title: ({ L }) => `${d(-20).slice(0, 7)} ${z("晴川電力", "晴川电力")} ${L.docType("bill")}`,
      docOffset: -20,
      capturedOffset: -14,
      typeConfidence: 0.78,
      pages: [billPage(c, { statement: slash(-20), due: slash(7), month: addDays(now, -20).getMonth() })],
      fields: [
        { key: "institution", value: z("晴川電力", "晴川电力"), confidence: 0.82, at: [1, "institution"] },
        { key: "accountNumber", value: "4410-2290-583", confidence: 0.9, at: [1, "account"] },
        { key: "period", value: d(-50).slice(0, 7), confidence: 0.55, needsReview: true },
        { key: "amountDue", value: tw ? 1437 : 142.37, currency, confidence: 0.93, at: [1, "amountDue"] },
        { key: "dueDate", value: d(7), confidence: 0.66, at: [1, "dueDate"], needsReview: true },
      ],
      reminders: [{ kind: "payment_due", fieldKey: "dueDate", offset: 7 }],
    },
    {
      sampleKey: "inbox-unknown",
      type: "other",
      folderKey: "inbox",
      title: () => `${d(-1)} ${z("掃描文件", "扫描文件")}`,
      docOffset: null,
      capturedOffset: -1,
      typeConfidence: 0.42,
      pages: [letterPage(c, { date: long(-1), due: slash(13) })],
      fields: [
        { key: "title", value: both("圖書館借閱通知", "图书馆借阅通知"), confidence: 0.45, at: [1, "subject"] },
        { key: "sender", value: z("和平市立圖書館", "和平市图书馆"), confidence: 0.62, at: [1, "sender"] },
      ],
    },
    {
      sampleKey: "warranty-dyson",
      type: "warranty",
      folderKey: "warranties",
      title: () => z("保固 清風吸塵器", "保修 清风吸尘器"),
      docOffset: -400,
      capturedOffset: -398,
      typeConfidence: 0.9,
      pages: [warrantyPage(c, { purchased: long(-400), until: long(330) })],
      fields: [
        { key: "product", value: z("清風 V15 無線吸塵器", "清风 V15 无线吸尘器"), confidence: 0.95, at: [1, "product"] },
        { key: "brand", value: z("清風家電", "清风家电"), confidence: 0.98, at: [1, "brand"] },
        { key: "model", value: "QF-V15", confidence: 0.92, at: [1, "model"] },
        { key: "serialNumber", value: "QF15-0012345678", confidence: 0.9, at: [1, "serial"] },
        { key: "purchaseDate", value: d(-400), confidence: 0.93, at: [1, "purchased"] },
        { key: "warrantyExpiry", value: d(330), confidence: 0.94, at: [1, "until"] },
        { key: "purchasePlace", value: z("晴光電器和平店", "晴光电器和平店"), confidence: 0.9, at: [1, "retailer"] },
      ],
      reminders: [{ kind: "warranty_expiry", fieldKey: "warrantyExpiry", offset: 330 }],
    },
    {
      sampleKey: "notes-biology",
      type: "notes",
      folderKey: "notes",
      title: () => `${d(-4)} ${z("生物 上課筆記", "生物 课堂笔记")}`,
      docOffset: -4,
      capturedOffset: -4,
      tags: ["biology"],
      typeConfidence: 0.86,
      pages: [notesPage(c, `${addDays(now, -4).getMonth() + 1}/${addDays(now, -4).getDate()}`)],
      fields: [
        { key: "title", value: both("細胞呼吸", "细胞呼吸"), confidence: 0.88, at: [1, "title"] },
        { key: "date", value: d(-4), confidence: 0.9 },
        { key: "subject", value: "生物", confidence: 0.9, at: [1, "title"] },
      ],
    },
  ];
}

/** A till slip: narrow, dashed rules, bar code. */
function receiptPage({ z, tw, fonts }: Ctx, date: string): MiniTextPage {
  const ink = "#2A2A2A";
  const s = new Sheet(226, 0, 16, 12, fonts.text);
  const row = { size: 8.6, color: ink } as const;
  const small = { size: 7.4, color: ink, align: "center" } as const;
  const dashed = (gap = 8) => {
    s.space(gap);
    s.rule(s.y, { stroke: "#7A7A7A", lineWidth: 0.7, dash: [2.4, 1.8] });
    s.space(2);
  };
  s.line("晴光超市", { size: 25, bold: true, align: "center", color: ink, tracking: 2, id: "vendor" });
  s.line(z("和平店", "和平路店"), { size: 9, bold: true, align: "center", color: ink, tracking: 4, leading: 1.7 });
  s.line(z("統一編號 00012343", "会员 5550 1234"), { ...small, gap: 5 });
  s.line(z("電話 02-5555-0142", "电话 010-5555-0142"), small);
  dashed();
  s.line(`${date}  18:22`, { ...row, align: "center", id: "date" });
  s.line(z("收銀 03 · 序號 21048-0482", "收银 03 · 单号 21048-0482"), small);
  dashed();
  const items: [string, number][] = tw
    ? [["抽取式衛生紙 12 包", 239], ["香蕉 1 串", 45], ["烤雞 1 隻", 179], ["橄欖油 1 公升", 329], ["氣泡水 24 罐", 299], ["綜合堅果 500 公克", 177]]
    : [["抽纸 12 包", 39.9], ["香蕉 1.2 千克", 8.28], ["烤鸡 1 只", 29.8], ["橄榄油 1 升", 69.9], ["苏打水 24 罐", 49.9], ["混合坚果 500 克", 45.9]];
  const digits = tw ? 0 : 2;
  items.forEach(([item, price], i) => s.line(item, { ...row, right: money(price, digits), gap: i === 0 ? 3 : 1.5 }));
  dashed();
  const total = items.reduce((n, [, p]) => n + p, 0);
  if (tw) {
    s.line("銷售額", { ...row, right: money(total - 60), gap: 2 });
    s.line("營業稅 5%", { ...row, right: "60", id: "tax" });
  } else s.line("商品合计", { ...row, right: money(total, 2), gap: 2 });
  s.line(z("合計", "实付"), { ...row, size: 12.5, bold: true, right: z(`NT$${money(total)}`, `¥${money(total, 2)}`), id: "total", gap: 4 });
  s.line(z("信用卡 VISA 末四碼 4821", "银行卡 尾号 4821"), { ...row, size: 7.8, gap: 8, id: "card" });
  dashed();
  s.line(z("商品總數 6 件", "商品总数 6 件"), { ...small, gap: 2 });
  s.line(z("憑本收據 7 日內可退換貨", "凭小票 7 日内可退换"), small);
  s.line(z("謝謝光臨", "谢谢惠顾"), { ...small, size: 9, bold: true, gap: 2 });
  s.space(12);
  s.draw(...barcode(113, s.y, 150, 28, 482, ink));
  s.space(28);
  s.line("21048200912262218", { mono: true, size: 6.5, color: ink, align: "center", leading: 1.7 });
  return s.page({ height: Math.ceil(s.y + 22) });
}

/** A three-page lease: the parties and basic terms in a table, numbered clauses, signatures. */
function leasePages({ z, tw, fonts }: Ctx, dates: { made: string; start: string; end: string }): MiniTextPage[] {
  const [W, H] = A4;
  const body = { size: 11.5, color: INK.text, leading: 1.85 } as const;
  const address = z("和平市樣本路 12 號 3 樓", "和平市样本路 12 号 3 单元 301 室");
  const sheet = (n: number) => {
    const s = new Sheet(W, H, 66, 58, fonts.text);
    s.rule(790, { stroke: INK.rule, lineWidth: 0.6 });
    s.text(66, 806, z("房屋租賃契約書", "房屋租赁合同"), { size: 8, color: INK.faint });
    s.text(W / 2, 806, z(`第 ${n} 頁，共 3 頁`, `第 ${n} 页，共 3 页`), { size: 8, color: INK.faint, align: "center" });
    return s;
  };
  let no = 0;
  const numbers = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三", "十四"];
  const clause = (s: Sheet, title: string, ...text: (string | { text: string; id: string })[]) => {
    s.line(z(`第${numbers[no]}條　${title}`, `第${numbers[no]}条　${title}`), { size: 11.5, bold: true, color: INK.text, gap: 15, leading: 1.6 });
    no++;
    for (const t of text) {
      if (typeof t === "string") s.paragraph(t, { ...body, indent: 24 });
      else s.line(t.text, { ...body, indent: 24, id: t.id });
    }
  };

  const p1 = sheet(1);
  p1.line(z("房屋租賃契約書", "房屋租赁合同"), { size: 21, bold: true, align: "center", color: INK.text, tracking: 5 });
  p1.rule(p1.y + 13, { stroke: INK.text, lineWidth: 1.4 }).rule(p1.y + 16.5, { stroke: INK.text, lineWidth: 0.5 });
  p1.line(z(`出租人（甲方）：陳建宏`, `出租人（甲方）：陈建宏`), { ...body, gap: 24, id: "landlord" });
  p1.line(z("承租人（乙方）：王小明、林美", "承租人（乙方）：王小明、林美"), body);
  p1.paragraph(z("雙方就下列房屋之租賃，本於誠信訂立本契約，條款如下：", "双方就下列房屋的租赁事宜，本着诚信原则订立本合同，条款如下："), { ...body, gap: 2 });
  const terms: [string, string, string][] = [
    [z("租賃標的", "租赁房屋"), address, "address"],
    [z("租賃期間", "租赁期限"), z(`${dates.start}至 ${dates.end}止`, `${dates.start}至 ${dates.end}止`), "term"],
    [z("每月租金", "每月租金"), z("新臺幣 24,000 元，每月 5 日前支付", "人民币 4,800 元，每月 5 日前支付"), "rent"],
    [z("押金", "押金"), z("新臺幣 48,000 元（兩個月租金）", "人民币 9,600 元（两个月租金）"), "deposit"],
  ];
  const top = p1.y + 14;
  const rowH = 27;
  p1.draw({ kind: "rect", x: 66, y: top, w: 96, h: terms.length * rowH, fill: "#EEF0F3" });
  terms.forEach(([what, value, id], i) => {
    if (i > 0) p1.rule(top + i * rowH, { stroke: "#C3C8CF", lineWidth: 0.6 }, 66, W - 66);
    p1.text(114, top + i * rowH + 17.5, what, { size: 10, bold: true, color: INK.text, align: "center" });
    p1.text(176, top + i * rowH + 17.5, value, { size: 10.5, color: INK.text, id });
  });
  p1.draw({ kind: "rect", x: 66, y: top, w: W - 132, h: terms.length * rowH, stroke: "#9AA1AB", lineWidth: 0.8 });
  p1.y = top + terms.length * rowH + 8;
  clause(p1, z("使用限制", "房屋用途"), z("房屋供乙方及其同住家人居住使用，不得供營業、倉儲或其他用途，亦不得轉租、出借或以其他方式由他人使用。", "房屋供乙方及其共同居住人居住使用，不得用于经营、仓储或其他用途，也不得转租、出借或以其他方式交由他人使用。"));
  clause(p1, z("租賃期間", "租赁期限"), z("租期屆滿時，除雙方另以書面續約外，租賃關係即行終止，乙方應返還房屋。", "租期届满时，除双方另行书面续约外，租赁关系即行终止，乙方应当返还房屋。"));
  clause(p1, z("租金", "租金"), z("乙方應於每月 5 日前將當月租金匯入甲方指定帳戶。逾期 5 日仍未支付者，甲方得按日加收租金千分之二之遲延費用。", "乙方应于每月 5 日前将当月租金汇入甲方指定账户。逾期 5 日仍未支付的，甲方可按日加收租金千分之二的滞纳金。"));
  clause(p1, z("押金", "押金"), z("甲方應於租期屆滿、乙方遷出並結清費用後 14 日內，無息返還押金；如有應扣除之修繕費，應附明細及單據。", "甲方应在租期届满、乙方迁出并结清费用后 14 日内，无息返还押金；如有应扣除的维修费，应附明细及单据。"));

  const p2 = sheet(2);
  clause(
    p2,
    z("提前終止", "提前解除"),
    { text: z("任何一方擬提前終止或不再續約者，應於 60 日前以書面通知他方。", "任何一方拟提前解除或不再续约的，应提前 60 日书面通知对方。"), id: "notice" },
    z("未依前項通知者，應賠償他方相當於一個月租金之金額。", "未按前款通知的，应向对方支付相当于一个月租金的违约金。"),
  );
  clause(p2, z("飼養寵物", "饲养宠物"), { text: z("乙方得飼養貓或犬一隻（10 公斤以下），並應避免影響鄰居安寧。", "乙方可饲养猫或狗一只（10 公斤以下），并应避免影响邻居休息。"), id: "pets" }, z("因寵物造成之毀損，由乙方負責回復原狀。", "因宠物造成的损坏，由乙方负责恢复原状。"));
  clause(p2, z("修繕", "维修"), z("房屋主體、水電管線及甲方提供之設備，由甲方負責修繕。因乙方使用不當而損壞者，由乙方負責。乙方發現損壞時，應於 7 日內通知甲方。", "房屋主体、水电管线及甲方提供的设备，由甲方负责维修。因乙方使用不当造成损坏的，由乙方负责。乙方发现损坏时，应在 7 日内通知甲方。"));
  clause(p2, z("進入房屋", "进入房屋"), z("甲方為檢查、修繕或帶看房屋，應於 24 小時前通知乙方，並於合理時間進入；遇緊急情況者不在此限。", "甲方因检查、维修或带看房屋需要进入的，应提前 24 小时通知乙方，并在合理时间进入；遇紧急情况的除外。"));
  clause(p2, z("室內裝修", "室内装修"), z("乙方非經甲方書面同意，不得變更隔間或在牆面施工。經同意之裝修，於租期屆滿時依約定保留或拆除。", "未经甲方书面同意，乙方不得改变隔断或在墙面施工。经同意的装修，在租期届满时按约定保留或拆除。"));
  clause(p2, z("費用負擔", "费用承担"), z("水費、電費、瓦斯費及網路費由乙方負擔；房屋稅、地價稅及大樓管理費由甲方負擔。", "水费、电费、燃气费及网络费由乙方承担；物业管理费及取暖费由甲方承担。"));
  clause(p2, z("保險", "保险"), z("甲方已就房屋投保火災保險。乙方之個人物品不在承保範圍內，建議自行投保。", "甲方已为房屋投保火灾保险。乙方的个人物品不在承保范围内，建议自行投保。"));

  const p3 = sheet(3);
  clause(p3, z("返還房屋", "返还房屋"), z("租期屆滿或契約終止時，乙方應清空個人物品，將房屋恢復清潔後點交甲方。鑰匙應全數交還。", "租期届满或合同解除时，乙方应清空个人物品，将房屋打扫干净后交还甲方。钥匙应全部交还。"));
  clause(p3, z("其他約定", "其他约定"), z("本契約之變更，應由雙方以書面為之。未約定之事項，依有關法令及誠信原則辦理。", "本合同的变更，应由双方以书面形式作出。未约定的事项，按有关法律法规及诚信原则处理。"));
  p3.paragraph(z("本契約一式二份，由甲乙雙方各執一份為憑。", "本合同一式两份，甲乙双方各执一份。"), { ...body, gap: 16 });
  const signer = (role: string, who: string, y: number) => {
    p3.text(66, y, role, { size: 10.5, color: INK.text });
    p3.text(178, y - 3, who, { size: 21, hand: true, color: INK.pen });
    p3.rule(y + 6, { stroke: INK.text, lineWidth: 0.7 }, 166, 336);
    p3.text(366, y, z("日期", "日期"), { size: 10.5, color: INK.text });
    p3.text(400, y - 1, dates.made, { size: 12, hand: true, color: INK.pen });
    p3.rule(y + 6, { stroke: INK.text, lineWidth: 0.7 }, 396, W - 66);
  };
  signer(z("甲方（出租人）", "甲方（出租人）"), z("陳建宏", "陈建宏"), p3.y + 64);
  signer(z("乙方（承租人）", "乙方（承租人）"), "王小明", p3.y + 120);
  signer("", "林美", p3.y + 176);
  if (tw) seal(p3, 326, p3.y + 58, "陳建宏印", fonts);
  return [p1.page(), p2.page(), p3.page()];
}

/** A small red name seal, four characters read from the right. */
function seal(s: Sheet, x: number, y: number, text: string, fonts: MiniFonts): void {
  const red = "#C8322B";
  s.draw({ kind: "rect", x: x - 15, y: y - 15, w: 30, h: 30, radius: 2.5, stroke: red, lineWidth: 1.5 });
  const [a, b, c, d] = [...text] as [string, string, string, string];
  const put = (ch: string, dx: number, dy: number) => s.text(x + dx - textWidth(ch, 12, false, false, fonts.text) / 2, y + dy, ch, { size: 12, bold: true, color: red });
  put(a, 6.5, -1.5);
  put(b, 6.5, 11.5);
  put(c, -6.5, -1.5);
  put(d, -6.5, 11.5);
}

/** A marked maths test: score circled in red, handwritten answers, ticks and a cross. */
function examPage({ z, fonts }: Ctx): MiniTextPage {
  const [W, H] = A4;
  const s = new Sheet(W, H, 54, 54, fonts.text);
  const hand = { size: 15, color: INK.pen, hand: true } as const;
  s.text(54, 50, z("和平國民中學", "和平中学"), { size: 9, color: INK.muted });
  s.text(W - 54, 50, z("範圍：第四單元 二次函數", "范围：第四单元 二次函数"), { size: 9, color: INK.muted, align: "right" });
  s.rule(59, { stroke: INK.rule, lineWidth: 0.8 });
  s.text(54, 98, z("八年級數學 第二次段考", "八年级数学 期中考试"), { size: 19, bold: true, color: INK.text, id: "subject" });
  s.text(54, 131, z("班級", "班级"), { size: 10, color: INK.muted });
  s.text(86, 130, z("803", "8（3）班"), hand);
  s.rule(135, { stroke: INK.faint, lineWidth: 0.5 }, 80, 160);
  s.text(176, 131, "姓名", { size: 10, color: INK.muted });
  s.text(210, 130, z("林曉", "林晓"), hand);
  s.rule(135, { stroke: INK.faint, lineWidth: 0.5 }, 202, 310);
  s.draw({ kind: "rect", x: 428, y: 74, w: 113, h: 66, radius: 6, stroke: INK.text, lineWidth: 1 });
  s.text(438, 90, z("得分", "得分"), { size: 8.5, color: INK.muted });
  s.text(486, 126, "86", { size: 30, color: INK.red, align: "center", hand: true, id: "score" });
  s.draw({ kind: "ellipse", cx: 486, cy: 116, rx: 34, ry: 20, stroke: INK.red, lineWidth: 1.6, over: true });
  s.draw({ kind: "rect", x: 54, y: 154, w: W - 108, h: 26, radius: 4, fill: "#F1F2F4" });
  s.text(66, 171, z("請寫出計算過程，不得使用計算機。時間 45 分鐘，滿分 100 分。", "请写出计算过程，不得使用计算器。时间 45 分钟，满分 100 分。"), { size: 9.5, color: INK.muted });
  const questions: { q: string; a: string; work?: string; mark: "ok" | "wrong"; note?: string; fix?: string }[] = [
    { q: "解方程式：2x + 7 = 19。", a: "x = 6", work: "2x = 12", mark: "ok" },
    { q: "因式分解：x² - 5x + 6。", a: "(x - 2)(x - 3)", mark: "ok" },
    { q: z("求拋物線 y = x² - 4x + 1 的頂點。", "求抛物线 y = x² - 4x + 1 的顶点。"), a: "(2, 5)", work: "x = -b/2a = 2", mark: "wrong", note: "-10", fix: "(2, -3)" },
    { q: z("解聯立方程式：x + y = 10，x - y = 2。", "解方程组：x + y = 10，x - y = 2。"), a: "x = 6, y = 4", work: "2x = 12", mark: "ok" },
    { q: z("長方形的周長是 30，面積是 56，求長與寬。", "长方形的周长是 30，面积是 56，求长与宽。"), a: z("長 8，寬 7", "长 8，宽 7"), mark: "ok", note: z("-4 要寫過程", "-4 要写过程") },
  ];
  if (z("t", "s") === "s") questions[0]!.q = "解方程：2x + 7 = 19。";
  questions.forEach((item, i) => {
    const y = 218 + i * 112;
    s.text(54, y, `${i + 1}.`, { size: 12, bold: true, color: INK.text });
    s.text(76, y, item.q, { size: 12, color: INK.text });
    s.text(100, y + 34, item.a, hand);
    s.rule(y + 40, { stroke: INK.rule, lineWidth: 0.6 }, 92, 370);
    if (item.work) s.text(100, y + 62, item.work, { ...hand, size: 12.5, color: "#4A5F9E" });
    if (item.mark === "ok") s.draw(checkMark(392, y + 28));
    else s.draw(...cross(392, y + 28));
    if (item.note) s.text(424, y + 33, item.note, { size: 14, hand: true, color: INK.red });
    if (item.fix) s.text(466, y + 33, item.fix, { size: 14, hand: true, color: INK.red });
  });
  s.text(W / 2, 808, z("第 1 頁，共 1 頁", "第 1 页，共 1 页"), { size: 8, color: INK.faint, align: "center" });
  return s.page();
}

/** Taiwan's statement of income tax withheld, as a grid with typed values. */
function withholdingPage({ fonts }: Ctx, year: number): MiniTextPage {
  const [W, H] = A4;
  const s = new Sheet(W, H, 44, 44, fonts.text);
  const L = 44;
  const R = W - 44;
  const grid = { stroke: "#222222", lineWidth: 0.8 } as const;
  const label = { size: 7.6, color: "#3A3A3A" } as const;
  const typed = { size: 11, color: "#111111" } as const;
  s.text(W / 2, 76, "各類所得扣繳暨免扣繳憑單", { size: 18, bold: true, color: "#111111", align: "center", tracking: 2, id: "form" });
  s.text(W / 2, 98, `民國 ${year - 1911} 年度（西元 ${year} 年）`, { size: 10.5, color: "#222222", align: "center", id: "year" });
  s.text(R, 98, "第 2 聯：備查聯", { size: 8.5, color: "#444444", align: "right" });
  /** One row of cells: [width in parts, label, value, id]. */
  let y = 112;
  const row = (h: number, cells: [number, string, string, string?][], fill?: string) => {
    const parts = cells.reduce((n, [w]) => n + w, 0);
    let x = L;
    cells.forEach(([w, what, value, id], i) => {
      const width = ((R - L) * w) / parts;
      if (fill) s.draw({ kind: "rect", x, y, w: width, h, fill });
      if (i > 0) s.draw({ kind: "line", x1: x, y1: y, x2: x, y2: y + h, ...grid });
      s.text(x + 6, y + 12, what, label);
      if (value) s.text(x + 10, y + h - 9, value, { ...typed, ...(id ? { id } : {}) });
      x += width;
    });
    y += h;
    s.draw({ kind: "line", x1: L, y1: y, x2: R, y2: y, ...grid });
  };
  const start = y;
  row(40, [[2, "扣繳單位統一編號", "00012343"], [2, "稽徵機關", "和平分局"], [1.6, "製單編號", "A-0117"]]);
  row(40, [[2, "所得人統一編號（身分證字號）", "A12*****89", "ssn"], [2, "格式代號及所得類別", "50　薪資"], [1.6, "國內有無住所", "有"]]);
  row(40, [[2, "所得人姓名", "王小明"], [3.6, "所得人地址", "和平市樣本路 12 號 3 樓"]]);
  row(40, [[2.8, "所得所屬年月", `自 ${year - 1911} 年 1 月至 ${year - 1911} 年 12 月`], [1.4, "所得給付年度", `${year - 1911}`], [1.4, "扣繳率", "5%"]]);
  row(48, [[2, "給付總額", "1,020,000", "wages"], [2, "扣繳稅額", "51,000"], [2, "給付淨額", "969,000"]], "#F2F4F7");
  row(40, [[2, "依勞退條例自願提繳之金額", "36,000"], [3.6, "健保費（供列舉扣除參考）", "19,416"]]);
  const box = y;
  s.text(L + 6, y + 14, "扣繳單位", label);
  s.text(L + 60, y + 24, "名稱", label).text(L + 92, y + 24, "樣本科技股份有限公司", { ...typed, id: "payer" });
  s.text(L + 60, y + 44, "地址", label).text(L + 92, y + 44, "和平市示範大道 500 號 8 樓", typed);
  s.text(L + 60, y + 64, "扣繳義務人", label).text(L + 112, y + 64, "周雅文", typed);
  y += 80;
  s.draw({ kind: "rect", x: L, y: start, w: R - L, h: y - start, stroke: "#222222", lineWidth: 1.5 });
  companyStamp(s, R - 62, box + 40, "樣本科技", "發票專用", fonts);
  s.rule(y + 26, { stroke: "#8A8A8A", lineWidth: 0.7, dash: [4, 3] }, L, R);
  notes(s, y + 54, L, R, fonts, [
    ["說明", ["本憑單由扣繳單位於每年 1 月底前申報，並填發所得人，供辦理綜合所得稅結算申報使用。", "本聯由所得人保存備查，申報時免附；如採網路申報，所得資料可自行查詢下載。", "所得人姓名、統一編號或金額有誤時，請向扣繳單位申請更正。"]],
    ["格式代號", ["50　薪資所得", "5A　金融業利息", "51　租賃所得", "54　股利所得", "9A　執行業務報酬"]],
  ]);
  return s.page();
}

/** Two columns of small print. */
function notes(s: Sheet, y: number, L: number, R: number, fonts: MiniFonts, columns: [string, string[]][]): void {
  const width = (R - L - 26) / columns.length;
  columns.forEach(([title, list], i) => {
    const x = L + i * (width + 26);
    s.text(x, y, title, { size: 11.5, bold: true, color: "#111111" });
    let at = y + 20;
    for (const text of list) {
      for (const t of wrap(text, width, 8.6, false, fonts.text)) {
        s.text(x, at, t, { size: 8.6, color: "#3A3A3A" });
        at += 14.5;
      }
      at += 5;
    }
  });
}

/** A round red company stamp: two rings, a star, the name on two lines. */
function companyStamp(s: Sheet, cx: number, cy: number, a: string, b: string, fonts: MiniFonts): void {
  const red = "#CF3A32";
  s.draw({ kind: "ellipse", cx, cy, rx: 30, ry: 30, stroke: red, lineWidth: 1.6 }, { kind: "ellipse", cx, cy, rx: 26.5, ry: 26.5, stroke: red, lineWidth: 0.6 }, star(cx, cy, 5, red));
  const put = (text: string, y: number, size: number) => s.text(cx - textWidth(text, size, false, false, fonts.text) / 2, y, text, { size, bold: true, color: red });
  put(a, cy - 9, 10);
  put(b, cy + 17, 8);
}
function star(cx: number, cy: number, r: number, fill: string): MiniShape {
  const d: MiniPathStep[] = Array.from({ length: 10 }, (_, i): MiniPathStep => {
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const q = i % 2 === 0 ? r : r * 0.42;
    return [i === 0 ? "M" : "L", cx + Math.cos(a) * q, cy + Math.sin(a) * q];
  });
  return { kind: "path", d: [...d, ["Z"]], fill };
}

/** The mainland's yearly overview of income and tax: twelve rows that add up. */
function taxYearPage({ fonts }: Ctx, year: number): MiniTextPage {
  const [W, H] = A4;
  const s = new Sheet(W, H, 48, 48, fonts.text);
  const red = "#B3261E";
  s.draw({ kind: "rect", x: 0, y: 0, w: W, h: 7, fill: red });
  s.text(W / 2, 74, "个人所得税收入纳税明细", { size: 20, bold: true, color: "#1C1F24", align: "center", tracking: 2, id: "form" });
  s.text(W / 2, 96, `${year} 年度`, { size: 11, color: INK.muted, align: "center", id: "year" });
  const label = { size: 9.5, color: INK.muted } as const;
  const value = { size: 10.5, color: INK.text } as const;
  s.draw({ kind: "rect", x: 48, y: 114, w: W - 96, h: 74, radius: 6, fill: "#F7F4F3" });
  s.text(64, 138, "纳税人", label).text(122, 138, "王小明", { ...value, bold: true });
  s.text(300, 138, "证件号码", label).text(356, 138, "110***********0017", { ...value, id: "ssn" });
  s.text(64, 166, "扣缴义务人", label).text(122, 166, "样本科技有限公司", { ...value, id: "payer" });
  s.text(300, 166, "所得项目", label).text(356, 166, "工资薪金", value);
  // Tax on what has come in since January, less what was paid already.
  const due = (total: number) => {
    const [rate, off] = total <= 36000 ? [0.03, 0] : total <= 144000 ? [0.1, 2520] : [0.2, 16920];
    return total * rate - off;
  };
  const columns = [48, 128, 236, 344, 452, W - 48];
  const top = 208;
  const rowH = 27;
  s.draw({ kind: "rect", x: 48, y: top, w: W - 96, h: rowH, fill: red });
  ["月份", "收入", "专项扣除", "专项附加扣除", "已缴税额"].forEach((t, i) => s.text((columns[i]! + columns[i + 1]!) / 2, top + 17.5, t, { size: 9.5, bold: true, color: "#FFFFFF", align: "center" }));
  for (let m = 1; m <= 12; m++) {
    const y = top + m * rowH;
    if (m % 2 === 0) s.draw({ kind: "rect", x: 48, y, w: W - 96, h: rowH, fill: "#FAF8F7" });
    s.rule(y + rowH, { stroke: "#E4DEDC", lineWidth: 0.6 }, 48, W - 48);
    s.text((48 + 128) / 2, y + 17.5, `${m} 月`, { size: 10, color: INK.text, align: "center" });
    [26000, 3900, 2000, due(15100 * m) - due(15100 * (m - 1))].forEach((v, i) => s.text(columns[i + 2]! - 18, y + 17.5, money(v, 2), { size: 10, color: INK.text, align: "right" }));
  }
  const y = top + 13 * rowH;
  s.draw({ kind: "rect", x: 48, y, w: W - 96, h: rowH + 3, fill: "#F3E9E7" });
  s.rule(y, { stroke: red, lineWidth: 1 }, 48, W - 48);
  s.text((48 + 128) / 2, y + 19, "合计", { size: 10.5, bold: true, color: INK.text, align: "center" });
  [312000, 46800, 24000, due(181200)].forEach((v, i) => s.text(columns[i + 2]! - 18, y + 19, money(v, 2), { size: 10.5, bold: true, color: INK.text, align: "right", ...(i === 0 ? { id: "wages" } : {}) }));
  companyStamp(s, W - 104, y + 92, "样本税务", "业务专用", fonts);
  notes(s, y + 70, 48, W - 170, fonts, [["说明", ["本明细由纳税人自行申请开具，仅供个人留存或办理相关业务时参考。", "如对收入或已缴税额有疑问，请先向扣缴义务人核实。", "可在办理年度汇算时核对全年的收入与扣除。"]]]);
  return s.page();
}

/** A motor policy: brand band, summary panel, coverage table, renewal callout. */
function insurancePage({ z, tw, fonts }: Ctx, period: { from: string; to: string }): MiniTextPage {
  const [W, H] = A4;
  const s = new Sheet(W, H, 46, 46, fonts.text);
  const band = "#17435E";
  const gold = "#E0A526";
  s.draw({ kind: "rect", x: 0, y: 0, w: W, h: 96, fill: band }, { kind: "rect", x: 0, y: 96, w: W, h: 4, fill: gold });
  s.draw({ kind: "rect", x: 46, y: 26, w: 44, h: 44, radius: 10, fill: "#FFFFFF" });
  s.text(68, 57, "安", { size: 24, bold: true, color: band, align: "center" });
  s.text(104, 52, z("安順產物保險", "安顺财产保险"), { size: 21, bold: true, color: "#FFFFFF", tracking: 2, id: "insurer" });
  s.text(104, 70, z("汽車保險單", "机动车保险单"), { size: 11, color: "#CFE0EC", tracking: 1 });
  s.text(W - 46, 52, z("保戶收執聯", "保单正本"), { size: 9, color: "#CFE0EC", align: "right" });
  s.text(W - 46, 67, z("第 1 頁，共 1 頁", "第 1 页，共 1 页"), { size: 9, color: "#CFE0EC", align: "right" });
  s.draw({ kind: "rect", x: 46, y: 122, w: W - 92, h: 132, radius: 8, fill: "#F1F5F8" });
  const label = { size: 8.5, color: "#5B6B7A" } as const;
  const value = { size: 11, color: "#14212B" } as const;
  s.text(64, 146, z("保單號碼", "保单号"), label).text(64, 162, "AS-4471-2290-83", { ...value, bold: true, id: "policy" });
  s.text(64, 186, z("被保險人", "被保险人"), label).text(64, 202, "王小明", { ...value, id: "insured" });
  s.text(64, 226, z("地址", "地址"), label).text(64, 241, z("和平市樣本路 12 號 3 樓", "和平市样本路 12 号 3 单元 301 室"), { ...value, size: 10 });
  s.text(300, 146, z("保險期間", "保险期间"), label).text(300, 162, z(`自 ${period.from}`, `自 ${period.from}`), { ...value, size: 10.5 });
  s.text(300, 177, z(`至 ${period.to}`, `至 ${period.to}`), { ...value, size: 10.5 });
  s.text(300, 200, z("車牌號碼", "车牌号码"), label).text(300, 215, z("ABC-1234", "样A·12345"), value);
  s.text(420, 200, z("出廠年份", "初次登记"), label).text(420, 215, "2021", value);
  s.text(300, 232, z("引擎號碼 2T3P1RFV8MC123456", "发动机号 2T3P1RFV8MC123456"), { size: 8.5, color: "#5B6B7A" });
  s.text(46, 288, z("承保項目", "承保险种"), { size: 13, bold: true, color: "#14212B" });
  s.draw({ kind: "rect", x: 46, y: 300, w: W - 92, h: 25, fill: band });
  const head = { size: 9, bold: true, color: "#FFFFFF" } as const;
  s.text(58, 316.5, z("項目", "险种"), head).text(268, 316.5, z("保險金額", "保险金额"), head).text(W - 58, 316.5, z("保險費", "保险费"), { ...head, align: "right" });
  const rows: [string, string, number][] = tw
    ? [["強制汽車責任保險", "每人 220 萬元", 1310], ["第三人責任保險", "500 萬 / 1,000 萬元", 5480], ["車體損失保險乙式", "自負額 3,000 元", 8260], ["竊盜損失保險", "依車輛現值", 2390], ["駕駛人傷害保險", "200 萬元", 1200]]
    : [["交强险", "20 万元", 950], ["第三者责任险", "200 万元", 1420], ["车辆损失险", "128,000 元", 2180], ["车上人员责任险", "每座 5 万元", 260], ["驾乘人员意外险", "20 万元", 190]];
  rows.forEach(([what, limit, premium], i) => {
    const top = 325 + i * 28;
    if (i % 2 === 1) s.draw({ kind: "rect", x: 46, y: top, w: W - 92, h: 28, fill: "#F7F9FB" });
    s.rule(top + 28, { stroke: "#D6DEE5", lineWidth: 0.6 }, 46, W - 46);
    s.text(58, top + 18, what, { size: 10.5, color: "#14212B" });
    s.text(268, top + 18, limit, { size: 10.5, color: "#14212B" });
    s.text(W - 58, top + 18, money(premium, tw ? 0 : 2), { size: 10.5, color: "#14212B", align: "right" });
  });
  const total = rows.reduce((n, [, , p]) => n + p, 0);
  s.draw({ kind: "rect", x: 46, y: 465, w: W - 92, h: 32, fill: "#E6EDF2" });
  s.rule(465, { stroke: band, lineWidth: 1.2 }, 46, W - 46);
  s.text(58, 486, z("保險費合計", "保险费合计"), { size: 11.5, bold: true, color: "#14212B", right: z(`NT$${money(total)}`, `¥${money(total, 2)}`), rightEdge: W - 58, id: "premium" });
  s.draw({ kind: "rect", x: 46, y: 520, w: W - 92, h: 58, radius: 8, fill: "#FFF7E6", stroke: gold, lineWidth: 1.2 });
  s.text(64, 543, z(`到期日：${period.to}`, `到期日：${period.to}`), { size: 12, bold: true, color: "#14212B", id: "renewal" });
  s.text(64, 563, z("到期前 30 天會通知您續保；如需變更內容，請於到期前告訴我們。", "到期前 30 天会通知您续保；如需变更内容，请在到期前告诉我们。"), { size: 9.5, color: "#5B6B7A" });
  s.y = 596;
  s.paragraph(z("本保險單的承保範圍、不保事項與理賠方式，以保險單條款為準。車輛、駕駛人或地址如有變更，請於 30 日內通知本公司。發生事故時，請先報警並保留現場照片，再撥打 24 小時服務專線。", "本保险单的承保范围、责任免除与理赔方式，以保险条款为准。车辆、驾驶人或地址如有变更，请在 30 日内通知本公司。发生事故时，请先报警并保留现场照片，再拨打 24 小时服务热线。"), { size: 9, color: "#5B6B7A", leading: 1.75 });
  companyStamp(s, W - 90, 716, z("安順產險", "安顺财险"), z("保單專用", "保单专用"), fonts);
  s.rule(780, { stroke: band, lineWidth: 0.8 });
  s.text(W / 2, 798, z("安順產物保險股份有限公司 · 0800-555-019 · 24 小時報案", "安顺财产保险股份有限公司 · 400-555-0199 · 24 小时报案"), { size: 8.5, color: "#5B6B7A", align: "center" });
  return s.page();
}

/** An electricity bill: header stripes, amount-due box, usage chart, charges, payment stub. */
function billPage({ z, tw, fonts }: Ctx, o: { statement: string; due: string; month: number }): MiniTextPage {
  const [W, H] = A4;
  const s = new Sheet(W, H, 46, 46, fonts.text);
  const blue = "#1F4E96";
  const orange = "#F2A541";
  const R = W - 46;
  const sum = z("NT$1,437", "¥142.37");
  const account = "4410-2290-583";
  // A drop of light as the sign.
  s.draw({ kind: "ellipse", cx: 60, cy: 64, rx: 14, ry: 14, fill: blue }, { kind: "path", d: [["M", 62, 53], ["L", 54, 66], ["L", 60, 66], ["L", 57, 76], ["L", 67, 62], ["L", 61, 62], ["Z"]], fill: "#FFFFFF" });
  s.text(82, 73, z("晴川電力", "晴川电力"), { size: 25, bold: true, color: blue, id: "institution" });
  s.text(192, 73, z("電費通知單", "电费账单"), { size: 13, color: "#4A5568" });
  s.text(R, 54, z(`用戶編號 ${account}`, `用户编号 ${account}`), { size: 9.5, color: INK.text, align: "right", id: "account" });
  s.text(R, 69, z(`製單日期 ${o.statement}`, `出账日期 ${o.statement}`), { size: 9.5, color: INK.text, align: "right" });
  s.text(R, 84, z("用電地址 樣本路 12 號 3 樓", "用电地址 样本路 12 号 301 室"), { size: 9.5, color: INK.text, align: "right" });
  s.draw({ kind: "rect", x: 46, y: 98, w: W - 92, h: 5, fill: blue }, { kind: "rect", x: 46, y: 103, w: W - 92, h: 2.5, fill: orange });
  s.text(46, 142, z("帳單摘要", "账单摘要"), { size: 13, bold: true, color: INK.text });
  const summary: [string, string][] = tw
    ? [["上期應繳金額", "1,289"], ["上期已繳，謝謝您", "-1,289"], ["本期電費", "1,369"], ["營業稅", "68"]]
    : [["上期应缴金额", "128.90"], ["上期已缴，谢谢您", "-128.90"], ["本期电费", "144.11"], ["优惠减免", "-1.74"]];
  summary.forEach(([what, amount], i) => {
    const y = 168 + i * 21;
    s.text(46, y, what, { size: 10, color: INK.text, right: amount, rightEdge: 318 });
    s.rule(y + 7, { stroke: "#DDE3EA", lineWidth: 0.6 }, 46, 318);
  });
  s.text(46, 256, z("本期應繳總金額", "本期应缴总金额"), { size: 11, bold: true, color: INK.text, right: sum, rightEdge: 318 });
  s.draw({ kind: "rect", x: 346, y: 122, w: 203, h: 124, radius: 8, fill: "#EAF1FB", stroke: blue, lineWidth: 1 });
  s.text(364, 148, z("應繳金額", "应缴金额"), { size: 11, bold: true, color: blue });
  s.text(364, 190, sum, { size: 31, bold: true, color: "#0F2E5C", id: "amountDue" });
  s.text(364, 215, z(`繳費期限 ${o.due}`, `缴费期限 ${o.due}`), { size: 11, bold: true, color: INK.text, id: "dueDate" });
  s.text(364, 232, z("尚未設定自動扣繳", "尚未开通自动缴费"), { size: 8.8, color: INK.muted });
  s.text(46, 298, z("近一年用電（度）", "近一年用电（度）"), { size: 12, bold: true, color: INK.text });
  const usage = [310, 280, 262, 236, 244, 302, 384, 412, 356, 274, 262, 290];
  const base = 420;
  s.rule(base, { stroke: "#9AA5B1", lineWidth: 0.6 }, 46, 318);
  usage.forEach((v, i) => {
    const h = (v / 412) * 90;
    const x = 51 + i * 22.3;
    s.draw({ kind: "rect", x, y: base - h, w: 14.5, h, fill: i === 11 ? blue : "#AFC6E9" });
    s.text(x + 7.25, base + 12, String(((o.month + 1 + i) % 12) + 1), { size: 7, color: INK.muted, align: "center" });
  });
  s.text(346, 322, z("用電比較", "用电比较"), { size: 10.5, bold: true, color: INK.text });
  const compare: [string, string][] = [
    [z("本期用電", "本期用电"), "290 度"],
    [z("去年同期", "去年同期"), "305 度"],
    [z("平均每日", "平均每日"), "9.7 度"],
  ];
  compare.forEach(([what, amount], i) => s.text(346, 344 + i * 20, what, { size: 10, color: INK.text, right: amount, rightEdge: R }));
  s.text(46, 472, z("本期電費明細", "本期电费明细"), { size: 12, bold: true, color: INK.text });
  const charges: [string, string][] = tw
    ? [["流動電費（290 度）", "1,352"], ["公共設施電費", "37"], ["節電獎勵", "-20"], ["營業稅 5%", "68"]]
    : [["第一档 240 度", "117.19"], ["第二档 50 度", "26.92"], ["优惠减免", "-1.74"]];
  charges.forEach(([what, amount], i) => {
    const y = 498 + i * 21;
    s.text(46, y, what, { size: 10, color: INK.text, right: amount, rightEdge: R });
    s.rule(y + 7, { stroke: "#DDE3EA", lineWidth: 0.6 }, 46, R);
  });
  s.text(46, 498 + charges.length * 21 + 3, z("合計", "合计"), { size: 11, bold: true, color: INK.text, right: sum, rightEdge: R });
  s.text(W / 2, 634, z("請沿虛線撕下，繳費時交給收銀人員", "请沿虚线撕下，缴费时交给收银人员"), { size: 8, color: INK.muted, align: "center" });
  s.rule(644, { stroke: "#8895A7", lineWidth: 0.8, dash: [4, 3] }, 0, W);
  s.text(46, 682, z("晴川電力", "晴川电力"), { size: 17, bold: true, color: blue });
  s.text(46, 702, z(`用戶編號 ${account}`, `用户编号 ${account}`), { size: 9.5, color: INK.text });
  s.text(46, 724, z("王小明 先生", "王小明 先生"), { size: 10, color: INK.text });
  s.text(46, 739, z("和平市樣本路 12 號 3 樓", "和平市样本路 12 号 3 单元 301 室"), { size: 10, color: INK.text });
  const stub: [string, string][] = [
    [z("應繳金額", "应缴金额"), sum],
    [z("繳費期限", "缴费期限"), o.due],
  ];
  stub.forEach(([what, v], i) => {
    const y = 664 + i * 34;
    s.draw({ kind: "rect", x: 346, y, w: 203, h: 27, stroke: blue, lineWidth: 0.8 });
    s.text(356, y + 17.5, what, { size: 9, color: INK.muted, right: v, rightEdge: R - 10 });
  });
  s.draw(...barcode(447, 742, 196, 30, 441, "#1C1F24"));
  s.text(447, 784, "441022905830014237", { mono: true, size: 8.5, color: INK.text, align: "center" });
  return s.page();
}

/** A posted letter, scanned: off-white paper, letterhead, address block, a short table. */
function letterPage({ z, fonts }: Ctx, o: { date: string; due: string }): MiniTextPage {
  const [W, H] = A4;
  const s = new Sheet(W, H, 62, 62, fonts.text);
  const green = "#2F6B4F";
  const R = W - 62;
  s.draw({ kind: "rect", x: 0, y: 0, w: 7, h: H, fill: "#E9E6DE" }, { kind: "rect", x: 7, y: 0, w: 5, h: H, fill: "#F2F0EA" });
  s.draw(
    { kind: "rect", x: 62, y: 50, w: 38, h: 38, radius: 8, fill: green },
    { kind: "path", d: [["M", 69.5, 62], ["C", 74, 59, 78, 59, 81, 62], ["L", 81, 78], ["C", 78, 76, 74, 76, 69.5, 78], ["Z"]], fill: "#FFFFFF" },
    { kind: "path", d: [["M", 92.5, 62], ["C", 88, 59, 84, 59, 81, 62], ["L", 81, 78], ["C", 84, 76, 88, 76, 92.5, 78], ["Z"]], fill: "#E3EFE8" },
  );
  s.text(112, 68, z("和平市立圖書館", "和平市图书馆"), { size: 18, bold: true, color: green, tracking: 1, id: "sender" });
  s.text(112, 84, z("和平市文化路 100 號 · 02-5555-0144", "和平市文化路 100 号 · 010-5555-0144"), { size: 9, color: "#5F6F66" });
  s.rule(106, { stroke: green, lineWidth: 1.2 });
  s.text(R, 138, o.date, { size: 10.5, color: INK.text, align: "right" });
  s.y = 146;
  s.line(z("王小明 先生 收", "王小明 先生 收"), { size: 11.5, color: INK.text });
  s.line(z("借閱到期通知", "借阅到期通知"), { size: 15, bold: true, color: INK.text, gap: 20, id: "subject" });
  s.paragraph(z("您好：您以尾號 3317 的借閱證借出的下列圖書即將到期，請於到期日前歸還或辦理續借，以免產生逾期費用。", "您好：您用尾号 3317 的借阅证借出的下列图书即将到期，请在到期日前归还或办理续借，以免产生逾期费用。"), { size: 11, color: INK.text, gap: 12, leading: 1.8 });
  const top = s.y + 18;
  s.draw({ kind: "rect", x: 62, y: top, w: W - 124, h: 25, fill: "#E5EEE8" });
  const head = { size: 9.5, bold: true, color: green } as const;
  s.text(74, top + 16.5, z("書名", "书名"), head).text(300, top + 16.5, z("條碼", "条码"), head).text(R - 12, top + 16.5, z("到期日", "到期日"), { ...head, align: "right" });
  const items: [string, string][] = [
    [z("《山中的樹與鳥》", "《山中的树与鸟》"), "31122 0045 7781"],
    [z("《星空觀察入門》", "《星空观察入门》"), "31122 0039 2210"],
  ];
  items.forEach(([title, code], i) => {
    const y = top + 25 + i * 28;
    s.text(74, y + 18, title, { size: 11, color: INK.text });
    s.text(300, y + 18, code, { size: 10.5, color: INK.text });
    s.text(R - 12, y + 18, o.due, { size: 10.5, color: INK.text, align: "right" });
    s.rule(y + 28, { stroke: "#D3DCD6", lineWidth: 0.6 }, 62, R);
  });
  s.y = top + 25 + items.length * 28 + 12;
  s.paragraph(z("每本書可續借兩次；如已有其他讀者預約，則無法續借。您可以在本館網站或電話辦理。感謝您使用本館的服務。", "每本书可续借两次；如已有其他读者预约，则无法续借。您可以在本馆网站或电话办理。感谢您使用本馆的服务。"), { size: 11, color: INK.text, gap: 8, leading: 1.8 });
  s.line(z("和平市立圖書館 流通櫃檯", "和平市图书馆 借阅服务台"), { size: 11, bold: true, color: INK.text, gap: 26, align: "right" });
  s.line(z("敬上", "敬上"), { size: 11, color: INK.text, align: "right" });
  s.rule(782, { stroke: "#CFC9BC", lineWidth: 0.6 });
  s.text(W / 2, 800, z("開放時間：週二至週五 9:00–20:00 · 週六、週日 9:00–17:00 · 週一休館", "开放时间：周二至周五 9:00–20:00 · 周六、周日 9:00–17:00 · 周一闭馆"), { size: 8.5, color: "#7A7466", align: "center" });
  return s.page({ background: "#FAF8F3" });
}

/** A warranty certificate: double frame, centred title, details panel, gold seal. */
function warrantyPage({ z, fonts }: Ctx, o: { purchased: string; until: string }): MiniTextPage {
  const [W, H] = A4;
  const s = new Sheet(W, H, 70, 70, fonts.text);
  const navy = "#22304A";
  const gold = "#B48A3C";
  const cx = W / 2;
  s.draw({ kind: "rect", x: 24, y: 24, w: W - 48, h: H - 48, stroke: navy, lineWidth: 5 });
  s.draw({ kind: "rect", x: 36, y: 36, w: W - 72, h: H - 72, stroke: gold, lineWidth: 1.2 });
  for (const [x, y] of [[36, 36], [W - 36, 36], [36, H - 36], [W - 36, H - 36]] as const) s.draw(diamond(x, y, 6, gold));
  s.text(cx, 112, z("清風家電", "清风家电"), { size: 13, bold: true, color: "#9A7533", align: "center", tracking: 6, id: "brand" });
  s.text(cx, 158, z("產品保固書", "产品保修卡"), { size: 32, bold: true, color: navy, align: "center", tracking: 6 });
  s.rule(182, { stroke: gold, lineWidth: 0.8 }, cx - 110, cx - 14).rule(182, { stroke: gold, lineWidth: 0.8 }, cx + 14, cx + 110).draw(diamond(cx, 182, 5, gold));
  s.text(cx, 212, z("下列產品自購買日起享有兩年保固，", "下列产品自购买之日起享有两年保修，"), { size: 11, color: "#4A5468", align: "center" });
  s.text(cx, 230, z("期間內因材料或製造瑕疵造成的故障，由本公司免費維修。", "期间内因材料或制造瑕疵造成的故障，由本公司免费维修。"), { size: 11, color: "#4A5468", align: "center" });
  s.draw({ kind: "rect", x: 106, y: 256, w: W - 212, h: 214, radius: 6, fill: "#FBF7EE", stroke: "#E6D9B8", lineWidth: 0.8 });
  const rows: [string, string, string][] = [
    [z("產品", "产品"), z("清風 V15 無線吸塵器", "清风 V15 无线吸尘器"), "product"],
    [z("型號", "型号"), "QF-V15", "model"],
    [z("序號", "序列号"), "QF15-0012345678", "serial"],
    [z("購買日期", "购买日期"), o.purchased, "purchased"],
    [z("購買地點", "购买地点"), z("晴光電器和平店", "晴光电器和平店"), "retailer"],
    [z("保固期限", "保修期至"), o.until, "until"],
  ];
  rows.forEach(([what, v, id], i) => {
    const y = 285 + i * 33;
    s.text(128, y, what, { size: 10, color: "#7A6A45" });
    s.text(214, y, v, { size: 11.5, bold: true, color: navy, id });
    if (i < rows.length - 1) s.rule(y + 12, { stroke: "#EADFC4", lineWidth: 0.6 }, 122, W - 122);
  });
  const edge: MiniPathStep[] = [];
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    const r = i % 2 === 0 ? 54 : 47;
    edge.push([i === 0 ? "M" : "L", cx + Math.cos(a) * r, 574 + Math.sin(a) * r]);
  }
  s.draw(
    { kind: "path", d: [["M", cx - 22, 614], ["L", cx - 36, 670], ["L", cx - 22, 660], ["L", cx - 10, 674], ["L", cx - 2, 620], ["Z"]], fill: navy },
    { kind: "path", d: [["M", cx + 22, 614], ["L", cx + 36, 670], ["L", cx + 22, 660], ["L", cx + 10, 674], ["L", cx + 2, 620], ["Z"]], fill: navy },
    { kind: "path", d: [...edge, ["Z"]], fill: "#C9A548" },
    { kind: "ellipse", cx, cy: 574, rx: 40, ry: 40, fill: "#DDBF6A", stroke: "#A8842F", lineWidth: 1 },
    { kind: "ellipse", cx, cy: 574, rx: 33, ry: 33, stroke: "#A8842F", lineWidth: 0.7 },
  );
  s.text(cx, 574, z("兩年", "两年"), { size: 17, bold: true, color: navy, align: "center" });
  s.text(cx, 590, z("保固", "保修"), { size: 11, bold: true, color: navy, align: "center", tracking: 2 });
  s.text(102, 712, z("何志遠", "何志远"), { size: 22, hand: true, color: navy });
  s.text(W - 220, 712, o.purchased, { size: 14, hand: true, color: navy });
  s.rule(720, { stroke: navy, lineWidth: 0.8 }, 88, 250).rule(720, { stroke: navy, lineWidth: 0.8 }, W - 236, W - 88);
  s.text(88, 735, z("負責人簽名", "负责人签名"), { size: 9, color: INK.muted });
  s.text(W - 236, 735, z("開立日期", "开具日期"), { size: 9, color: INK.muted });
  s.text(cx, 774, z("請將本保固書與購買憑證一併妥善保存。", "请将本保修卡与购买凭证一并妥善保存。"), { size: 9.5, color: INK.muted, align: "center" });
  return s.page();
}

/** Lecture notes on lined, hole-punched paper: blue handwriting, a highlight, a cell diagram. */
function notesPage({ z, fonts }: Ctx, date: string): MiniTextPage {
  const [W, H] = A4;
  const s = new Sheet(W, H, 100, 100, fonts.text);
  const pen = INK.pen;
  const width = (t: string, size: number) => textWidth(t, size, false, false, fonts.hand);
  for (let y = 112; y <= 816; y += 27) s.draw({ kind: "line", x1: 0, y1: y, x2: W, y2: y, stroke: "#C2D6EE", lineWidth: 0.6 });
  s.draw({ kind: "line", x1: 86, y1: 0, x2: 86, y2: H, stroke: "#E59A9A", lineWidth: 0.9 });
  for (const y of [130, 421, 712]) s.draw({ kind: "ellipse", cx: 34, cy: y, rx: 9.5, ry: 9.5, fill: "#E6E7EA", stroke: "#D2D4D8", lineWidth: 0.6 });
  s.text(W - 40, 78, date, { size: 14, hand: true, color: pen, align: "right" });
  s.text(98, 105, z("生物：細胞呼吸", "生物：细胞呼吸"), { size: 23, hand: true, color: pen, id: "title" });
  s.draw({ kind: "path", d: [["M", 98, 116], ["C", 150, 114, 220, 118, 262, 115]], stroke: pen, lineWidth: 1.3, round: true });
  const hand = { size: 15.5, hand: true, color: pen } as const;
  const list = [
    z("1. 糖解作用在細胞質進行，一個葡萄糖產生 2 ATP", "1. 糖酵解在细胞质进行，一个葡萄糖产生 2 ATP"),
    z("2. 克氏循環在粒線體的基質裡進行", "2. 三羧酸循环在线粒体的基质里进行"),
    z("3. 電子傳遞鏈產生最多 ATP（約 34 個）", "3. 电子传递链产生最多 ATP（约 34 个）"),
    z("4. 氧是最後的電子接受者，缺氧時改行發酵", "4. 氧是最后的电子受体，缺氧时改为发酵"),
  ];
  list.forEach((text, i) => {
    const base = 139 + i * 27 - 6;
    if (i === 2) s.draw({ kind: "rect", x: 94, y: base - 14, w: width(text, 15.5) + 10, h: 19, fill: "#FFEFA1" });
    s.text(98, base, text, hand);
  });
  const formula = "C6H12O6 + 6 O2 → 6 CO2 + 6 H2O + ATP";
  s.text(122, 268, formula, hand);
  s.draw({ kind: "rect", x: 110, y: 250, w: width(formula, 15.5) + 24, h: 26, radius: 5, stroke: pen, lineWidth: 1 });
  s.text(98, 322, z("圖：動物細胞", "图：动物细胞"), hand);
  s.draw(
    { kind: "ellipse", cx: 316, cy: 440, rx: 142, ry: 90, stroke: pen, lineWidth: 1.5 },
    { kind: "ellipse", cx: 280, cy: 434, rx: 40, ry: 30, fill: "#E2E9F7", stroke: pen, lineWidth: 1.2 },
    { kind: "ellipse", cx: 274, cy: 430, rx: 10, ry: 8, fill: pen },
    { kind: "ellipse", cx: 382, cy: 402, rx: 30, ry: 13, stroke: pen, lineWidth: 1.1 },
    { kind: "path", d: [["M", 358, 402], ["C", 363, 392, 367, 412, 372, 402], ["C", 377, 392, 381, 412, 386, 402], ["C", 391, 392, 395, 412, 404, 402]], stroke: pen, lineWidth: 0.8 },
    { kind: "ellipse", cx: 378, cy: 480, rx: 26, ry: 11, stroke: pen, lineWidth: 1.1 },
    { kind: "path", d: [["M", 358, 480], ["C", 362, 471, 366, 489, 370, 480], ["C", 374, 471, 378, 489, 382, 480], ["C", 386, 471, 390, 489, 398, 480]], stroke: pen, lineWidth: 0.8 },
  );
  const label = { size: 14, hand: true, color: pen } as const;
  const leader = (x1: number, y1: number, x2: number, y2: number): MiniShape => ({ kind: "line", x1, y1, x2, y2, stroke: pen, lineWidth: 0.8 });
  s.text(98, 378, z("細胞核", "细胞核"), label).draw(leader(144, 376, 246, 420));
  s.text(478, 370, z("粒線體", "线粒体"), label).draw(leader(475, 368, 410, 394));
  s.text(478, 516, z("細胞膜", "细胞膜"), label).draw(leader(475, 512, 444, 486));
  s.text(98, 516, z("細胞質", "细胞质"), label).draw(leader(144, 511, 224, 474));
  const review = z("複習：有氧呼吸和無氧呼吸的比較（會考！）", "复习：有氧呼吸和无氧呼吸的比较（会考！）");
  s.text(98, 592, review, hand);
  s.draw({ kind: "rect", x: 88, y: 573, w: width(review, 15.5) + 20, h: 27, radius: 5, stroke: INK.red, lineWidth: 1.4, over: true });
  s.text(116, 619, z("有氧：需要 O2，產生約 36 到 38 ATP", "有氧：需要 O2，产生约 36 到 38 ATP"), hand);
  s.text(116, 646, z("無氧：不需要 O2，只有 2 ATP，產生乳酸或酒精", "无氧：不需要 O2，只有 2 ATP，产生乳酸或酒精"), hand);
  s.text(98, 700, z("作業：習作第 42 頁，下週一交", "作业：练习册第 42 页，下周一交"), { ...hand, color: INK.red });
  return s.page();
}
