/**
 * Names of shops, firms, offices and people decide into which folder a paper goes. What a stamp, a box or the title of
 * the paper says is no name, and a field left empty is better than one with such a word in it.
 */
import { describe, expect, it } from "vitest";
import type { Field } from "@freedomscan/schema";
import { extractFields, isNobody, type OcrPage, personNames, processCapture, withoutPaperTitle, withoutStampWords } from "../src/index.ts";
import { NOW, page } from "./fixtures.ts";

type Kind = Parameters<typeof extractFields>[0]["type"];
const show = (fields: Field[]) => Object.fromEntries(fields.map((f) => [f.key, f.needsReview && typeof f.value === "string" ? `${f.value}?` : f.value]));
/** The fields of a paper; a text that is asked about ends with "?". */
const read = (type: Kind, text: string, locale: "zh-Hans" | "zh-Hant" | "ja" | "en" | "de" = "zh-Hans") => show(extractFields({ type, pages: [page(text.replace(/^\n/, ""))], locale, region: "intl-us", now: NOW }));

/** Rows of pieces "a|b@0.55|c", as the readers return a printed form; "@" says where on the page a piece begins. */
const rows = (...list: string[]): OcrPage[] => {
  const lines = list.flatMap((row, i) => {
    let x = 0.08;
    const y = 0.05 + (i * 0.85) / Math.max(list.length, 26);
    return row.split("|").map((cell) => {
      const [text, at] = cell.split("@") as [string, string?];
      if (at) x = +at;
      const wide = [...text].reduce((n, c) => n + (/[\u2e80-\uffff]/.test(c) ? 0.016 : 0.009), 0);
      const box: [number, number, number, number] = [x, y, x + wide, y + 0.018];
      x += wide + 0.03;
      return { text, box, words: [] };
    });
  });
  return [{ page: 1, text: list.map((r) => r.replace(/@[\d.]+/g, "").replace(/\|/g, "\t")).join("\n"), lines }];
};
const readRows = (type: Kind, ...list: string[]) => show(extractFields({ type, pages: rows(...list), locale: "zh-Hans", region: "cn", now: NOW }));

describe("nobody's name", () => {
  it.each([
    ["stamps", "发票专用章 發票專用章 合同专用章 合同專用章（1） 財務專用章 統一發票專用章 业务专用章 人事专用章 骑缝章 騎縫章 公章 收讫 現金收訖 (盖章) （印） 作废 副本 領収印 収入印紙 社印 직인 (인)"],
    ["rarer stamps, and where one goes", "維修專用章 採購專用章 証明專用章 繳費專用章 大小章 店章 校印 關防 郵戳 驗訖 樣本 (蓋店章處) 印花黏貼處 貼照片處 以下空白 消印 割印 公印省略 간인"],
    ["single labels", "名 姓 名称： 单位 部門 項目 日期 電話 地址 桌號 信息 有限公司 合計 金额 氏名 상호 證字號 主管 現金 謝謝惠顧 付款方式 外带 隨機碼 本店 登録番号 お釣り 거스름돈 감사합니다"],
    ["headings", "第一條 第三章 第二联 第十二条、"],
    ["what a box says", "桌號：12 桌號12 統編00021461 電話：02-0000-0417 發票號碼AB-12345678 纳税人识别号：91110000000000000X 2026年12月3日 115年12月"],
    ["sums", "¥226.00 NT$1,280 合計1,280元 新臺幣參仟壹佰伍拾元整 人民币（大写）叁仟元整 价税合计（大写）贰佰贰拾陆圆整（小写）¥226.00"],
    ["titles", "收據 初診病歷表 催繳單 委託書 准考證 保養證 会员卡 領據 簽呈 採購申請單 劳动合同书 健康申明卡 機車行車執照 停課通知 開店申請書 門診處方笺 源泉徴収票 견적서"],
    ["addresses", "臺北市示範區樣本路5號 高雄市前鎮區示範二路5號3樓 明海市示范区演示大道99号"],
  ])("%s", (_, list) => {
    expect(list.split(" ").filter((t) => !isNobody(t))).toEqual([]);
  });

  it.each([
    ["stamps", "Company stamp|COMPANY CHOP|Official Seal|PAID|Void|Received with thanks|Stempel und Unterschrift|Bezahlt|Cachet et signature|Firma y sello|Timbro e firma|ORIGINAL|For office use only|Certified true copy|Copie conforme|Sin valor"],
    ["single labels", "Terms|Payment terms|Net 30|Phone|Thank you for your business|Pay to the order of|Merchant copy|Dine in|Uhrzeit|Es bediente Sie|Vielen Dank|Conditions de paiement|Merci de votre visite|Atendido por|Gracias por su visita|Modalità di pagamento|Obrigado pela preferência"],
    ["what a box says", "Table 12|Room 305|Page 1 of 3|Guest Folio|Server: Dana|Provider|Zimmer 214|Invoice No. 0417|Facture n° F2026-0417|SSN XXX-XX-3456"],
    ["sums", "Total $25.00|TOTAL 24.50|Gesamtbetrag 250,00 €|Montant total 25,00 €|Cash $30.00"],
    ["titles", "Library Card Application|Order Confirmation|Votre facture d'électricité|Texas Liability Insurance Card|Warranty Card 保養證|After Visit Summary|Purchase Order|Proof of Insurance|Certificate of Completion|My Bill"],
    ["addresses and pieces of sentences", "12 Sample Street|Denver, CO 80202|Musterallee 17|14 bis rue de l'Exemple|75011 Paris|For|Due upon|on this 22nd day of May|d'électricité"],
  ])("in Latin letters: %s", (_, list) => {
    expect(list.split("|").filter((t) => !isNobody(t))).toEqual([]);
  });

  it("leaves names alone that are made of such words", () => {
    const names =
      "全聯|文峰印章|名創優品|號外|單車店|三聯書店|日本電信電話|電話亭KTV|電話酒吧|第一銀行|第一条鱼|印花樂|打印机专卖|復印王|明細雕刻|時刻堂|現金屋|手机之家|85度C|50嵐|7號咖啡|100元店|臺北101|統一超商|萬元戶餐廳|明細堂|一元堂|晴光診所|晴光診所 初診病歷表|示例有限公司发票专用章|Avis|Bills|Page One|Table for Two Bistro|Studio 54|Company 3|Forever 21|Paid Inc.|Golden Seal|Seal Beach Cafe|Copy General|Card Factory|Total Wine & More|La Casa|Le Pain Quotidien|On Running|The North Face|Toledo|3M|HP|Time Out|Phone House|Welcome Break|Original Penguin|Tip Top|Law & Order|Angie's List|Blue Door Records|주식회사 견본상사";
    expect(names.split("|").filter(isNobody)).toEqual([]);
  });
});

describe("stamps", () => {
  it("are cut off the name they stand behind", () => {
    const name = (text: string) => withoutStampWords(text);
    for (const stamp of ["发票专用章", "維修專用章", "診斷證明專用章", "合同专用章（2）", "大小章", "負責人章", " 收款章", "（蓋章）"]) expect(name(`示範有限公司${stamp}`)).toBe("示範有限公司");
    expect(["示範國小校印", "示範國小 關防", "示範區公所印", "示範藥局 藥師章", "示範郵局郵戳", "文峰印章", "示范图文快印", "章記麵家"].map(name)).toEqual(["示範國小", "示範國小", "示範區公所", "示範藥局", "示範郵局", "文峰印章", "示范图文快印", "章記麵家"]);
  });

  it("the stamp on a mainland invoice is not the seller, wherever it lies", () => {
    const items = "项目名称  单位  数量  金额  税额\n*办公用品*打印纸  包  10  200.00  26.00\n价税合计（大写）贰佰贰拾陆圆整 （小写）¥226.00";
    expect(read("invoice", `发票专用章\n电子发票（普通发票）\n开票日期：2026年12月03日\n${items}`)).not.toHaveProperty("issuer");
    expect(read("invoice", `电子发票（普通发票）\n开票日期：2026年12月03日\n销售方\n发票专用章\n${items}`)).not.toHaveProperty("issuer");
    expect(read("invoice", `增值税电子普通发票\n开票日期：2026年12月03日\n${items}\n样本办公用品有限公司\n91110000000000000X\n发票专用章`)).toMatchObject({ issuer: "样本办公用品有限公司", currency: "CNY" });
    // 「购买方信息 名称：…」 in one line: 信息 is no name either.
    expect(read("invoice", `电子发票（普通发票）\n购买方信息 名称：示例科技有限公司\n销售方信息 名称：样本办公用品有限公司\n${items}\n发票专用章`)).toMatchObject({ issuer: "样本办公用品有限公司", recipient: "示例科技有限公司" });
  });

  it("nor is any other: contract, receipt, slip, certificate", () => {
    expect(read("contract", "采购合同\n甲方：示例科技有限公司合同专用章\n乙方：样本办公用品有限公司（盖章）\n合同专用章\n骑缝章\n签订日期：2026年12月03日").parties).toEqual(["示例科技有限公司", "样本办公用品有限公司"]);
    expect(read("contract", "采购合同\n甲方（盖章）：合同专用章\n乙方（盖章）：合同专用章（2）\n签订日期：2026年12月03日")).not.toHaveProperty("parties");
    expect(read("receipt", "收款收据\n2026年12月03日\n交款单位：示例科技有限公司\n人民币（大写）叁仟元整 ￥3000.00\n收款单位（盖章）：样本培训中心财务专用章")).toMatchObject({ vendor: "样本培训中心?", total: 3000 });
    expect(read("receipt", "現金收訖\n收據\n中華民國115年12月3日\n合計新臺幣 參佰元整\n財務專用章\n騎縫章", "zh-Hant")).not.toHaveProperty("vendor");
    expect(read("receipt", "領収印\n領収書\n佐藤花子 様\n￥5,500-\n2026年12月3日\n収入印紙\n株式会社ミホン商事 社印", "ja").vendor).toMatch(/^株式会社ミホン商事\??$/);
    expect(read("certificate", "在职证明\n兹证明李小雨为我公司员工，任产品经理。\n特此证明。\n示例科技有限公司人事专用章\n2026年12月03日")).toMatchObject({ issuer: "示例科技有限公司?", holder: "李小雨?" });
  });

  it("in Latin letters: PAID, VOID, the place for the stamp, and a total are no shop", () => {
    expect(read("invoice", "PAID\nINVOICE\nInvoice No. 0417\nDecember 3, 2026\nTotal $250.00\nCOMPANY STAMP\nAuthorized Signature", "en")).not.toHaveProperty("issuer");
    expect(read("receipt", "VOID\nCOPY\n2026-12-03\nTotal $25.00\nCash $30.00", "en")).not.toHaveProperty("vendor");
    expect(read("invoice", "Bezahlt\nRechnung Nr. 0417\nDatum 03.12.2026\nGesamtbetrag 250,00 €\nStempel und Unterschrift", "de")).not.toHaveProperty("issuer");
  });

  it("「收款人：现金收讫」 names no person", () => {
    expect(personNames("收款收据\n交款人：李小雨\n收款人：现金收讫\n经办人：盖章处\n买受人：示範國小")).toEqual(["李小雨"]);
  });
});

describe("what the paper is, behind the name of who wrote it", () => {
  it.each(["晴光診所 初診病歷表", "晴光診所　初診病歷表", "晴光診所初診病歷表", "晴光診所 掛號單", "晴光診所病患基本資料表", "晴光診所 轉診單"])("%s: the clinic is 晴光診所", (title) => {
    expect(read("medical_record", `${title}\n姓名：林怡君　性別：女\n主訴：咳嗽三天\n診斷：急性上呼吸道感染\n醫師：陳志明\n看診日期：2026-12-03`, "zh-Hant").institution).toMatch(/^晴光診所\??$/);
    expect(read("receipt", `${title}\n掛號費 150\n部分負擔 50\n合計 200\n2026-12-03`, "zh-Hant").vendor).toMatch(/^晴光診所\??$/);
  });

  it.each([
    ["阿芳便當店收據", "阿芳便當店"],
    ["大明水電行估價單", "大明水電行"],
    ["示範醫院 門診處方笺", "示範醫院"],
    ["示范市第一人民医院医疗收费票据", "示范市第一人民医院"],
    ["清波小學 停課通知", "清波小學"],
    ["見本クリニック ご案内", "見本クリニック"],
    ["견본상사 견적서", "견본상사"],
    ["Lakeside Family Medicine New Patient Form", "Lakeside Family Medicine"],
    ["Lakeside Dental Group Invoice", "Lakeside Dental Group"],
    ["Springfield Public Library Library Card Application", "Springfield Public Library"],
    ["Sample Insurance Company Group Policy", "Sample Insurance Company"],
    ["Blue Bottle Gift Card", "Blue Bottle"],
    ["Acme Insurance Card", "Acme Insurance"],
    ["City Water Bill", "City Water"],
    ["Smith & Sons Purchase Order 4417", "Smith & Sons"],
    ["EDF Votre facture d'électricité", "EDF"],
  ])("%s: from %s", (line, name) => {
    expect(withoutPaperTitle(line)).toBe(name);
  });

  it("an empty form comes from the clinic, the club or the library in its title or over it", () => {
    const form = (...lines: string[]) => processCapture({ pages: [page(lines.join("\n"))], locale: "zh-Hant", region: "intl-us", now: NOW, utcOffsetMinutes: 480 });
    const clinic = form("晴光診所 初診病歷表", "姓名", "性別", "出生日期　　年　月　日", "身分證字號", "地址", "電話");
    expect(clinic.classification.type).toBe("form");
    expect(show(clinic.meta.fields)).toMatchObject({ formName: "晴光診所 初診病歷表", issuer: "晴光診所" });
    expect(show(form("示範社區中心 Demo Community Centre", "會員申請表 MEMBERSHIP APPLICATION FORM", "姓名 Name :", "電話 Tel. No. :", "申請人簽署 Signature :").meta.fields)).toMatchObject({ issuer: "示範社區中心 Demo Community Centre" });
    expect(show(form("Springfield Public Library", "Library Card Application", "Last Name: ______", "Phone: ______", "Signature: ______").meta.fields)).toMatchObject({ issuer: "Springfield Public Library" });
  });

  it("the department of the one who asks for leave has not issued the form", () => {
    expect(show(extractFields({ type: "form", pages: rows("員工請假單@0.4", "姓名|王小明|部門@0.6|設計部", "假別|病假|職務代理人@0.6|陳美玲", "申請日期|2026-12-02"), locale: "zh-Hant", region: "intl-us", now: NOW }))).not.toHaveProperty("issuer");
  });
});

describe("a piece of a label", () => {
  it("「名」 is nobody, however 「姓名」 was taken apart", () => {
    for (const lines of [["會員申請表", "姓|名", "性別|女", "電話|02-0000-0417"], ["申請書", "申請人|名", "地址|臺北市示範區樣本路7號"]]) {
      const [p] = rows(...lines) as [OcrPage];
      expect(personNames(p.text)).toEqual([]);
      expect(show(processCapture({ pages: [p], locale: "zh-Hant", region: "intl-us", now: NOW, utcOffsetMinutes: 480 }).meta.fields)).not.toHaveProperty("name");
    }
    expect(read("certificate", "結業證書\n姓名：名\n中華民國115年6月30日", "zh-Hant")).not.toHaveProperty("holder");
    expect(read("insurance_policy", "人壽保險單\n保險人：名稱\n被保險人：名\n保單號碼：TP-0417", "zh-Hant")).not.toMatchObject({ insurer: expect.anything() });
  });
});

describe("whose name it is", () => {
  const digital = ["电子发票（普通发票）@0.35", "发票号码：26112000000000000417@0.6", "开票日期：2026年12月03日@0.6"];
  const goods = ["项目名称|规格型号|单位|数量|单价|金额|税额", "*办公用品*打印纸|A4|包|10|20.00|200.00|26.00", "价税合计（大写）|贰佰贰拾陆圆整|（小写）|¥226.00"];
  const [buyer, seller] = ["名称：示例科技有限公司", "名称：样本办公用品有限公司"];
  const ids = "统一社会信用代码/纳税人识别号：91110000000000000X@0.08|统一社会信用代码/纳税人识别号：91110000000000001X@0.55";

  it("on a digital invoice the buyer stands on the left, also when only one of the two was read", () => {
    expect(readRows("invoice", ...digital, `${buyer}|${seller}@0.55`, ids, ...goods)).toMatchObject({ issuer: "样本办公用品有限公司", recipient: "示例科技有限公司", amount: 226 });
    const left = readRows("invoice", ...digital, buyer, ids, ...goods);
    expect(left).toMatchObject({ recipient: "示例科技有限公司" });
    expect(left).not.toHaveProperty("issuer");
    const right = readRows("invoice", ...digital, `${seller}@0.55`, ids, ...goods);
    expect(right).toMatchObject({ issuer: "样本办公用品有限公司" });
    expect(right).not.toHaveProperty("recipient");
    // A PDF can have the title and the name as two pieces.
    expect(readRows("invoice", ...digital, "名称：|示例科技有限公司|名称：@0.55|样本办公用品有限公司", ids, ...goods)).toMatchObject({ issuer: "样本办公用品有限公司", recipient: "示例科技有限公司" });
  });

  it("on a paper one the buyer stands above the goods", () => {
    const paper = ["北京增值税普通发票@0.35", "№ 00000417@0.75", "开票日期：2026年12月03日@0.6"];
    const foot = "收款人：李四|复核：王五|开票人：张三|销售方：（章）";
    const above = readRows("invoice", ...paper, "名　　称：示例科技有限公司", "纳税人识别号：91110000000000000X", ...goods, foot);
    expect(above).toMatchObject({ recipient: "示例科技有限公司", invoiceNumber: "00000417" });
    expect(above).not.toHaveProperty("issuer");
    expect(readRows("invoice", ...paper, ...goods, "名　　称：样本办公用品有限公司", "纳税人识别号：91110000000000001X", foot)).toMatchObject({ issuer: "样本办公用品有限公司", invoiceNumber: "00000417" });
  });

  it("without a place to go by the user is asked", () => {
    expect(read("invoice", "电子发票（普通发票）\n名称：示例科技有限公司\n统一社会信用代码/纳税人识别号：91110000000000000X\n价税合计（大写）贰佰贰拾陆圆整 （小写）¥226.00").issuer).toBe("示例科技有限公司?");
  });

  it("nobody out of the customer's box has sent the bill", () => {
    const box = ["INVOICE@0.8", "Bill To 客戶：|Invoice No.@0.62|GH-261127", "Yuen Tung Trading Co., Ltd.|Date@0.62|27/11/2026", "遠東示範貿易有限公司|Terms@0.62|30 days", "Brochure A4 folded|3,700.00@0.8", "Total|HK$ 3,700.00@0.8"];
    const got = readRows("invoice", ...box);
    expect(got).toMatchObject({ recipient: "Yuen Tung Trading Co., Ltd?" });
    expect(got).not.toHaveProperty("issuer");
  });

  it("a letter whose head is a picture begins with the one it goes to: that is asked about", () => {
    expect(read("bill", "John Q Public\n12 Sample Street\nDenver, CO 80202\nAccount number 4417 0021\nAmount due $84.10\nDue date 12/28/2026", "en").institution).toBe("John Q Public?");
    expect(read("bank_statement", "明海示范科技有限公司\n账号：6200 0000 0000 0417\n对账单\n期末余额 1,204.00").bank).toBe("明海示范科技有限公司?");
    expect(read("bank_statement", "示范银行\n明海示范科技有限公司\n账号：6200 0000 0000 0417\n对账单\n期末余额 1,204.00").bank).toBe("示范银行");
  });
});

describe("a slip that a small shop fills in by hand", () => {
  const slip = ["免用統一發票收據@0.35", "買受人：示範國小|中華民國115年12月3日@0.6", "品名|數量@0.3|單價@0.45|金額@0.6|備註@0.8", "排骨便當|35@0.3|90@0.45|3150@0.6", "合計新臺幣　參仟壹佰伍拾元整"];
  const slipFields = (...foot: string[]) => show(extractFields({ type: "receipt", pages: rows(...slip, ...foot), locale: "zh-Hant", region: "intl-us", now: NOW }));

  it("has the shop in the stamp at its foot, over 統一編號 and 負責人", () => {
    expect(slipFields("(蓋店章)", "阿芳便當店@0.6", "統一編號 00012343@0.6", "負責人：陳阿芳@0.6", "臺北市示範區樣本路5號@0.6")).toMatchObject({ vendor: "阿芳便當店", total: 3150, currency: "TWD", date: "2026-12-03" });
  });

  it("says its sum in words, and the number of the firm is no sum", () => {
    expect(slipFields("統一編號 00012343")).toMatchObject({ total: 3150 });
    const words = read("receipt", "收據\n茲收到\n新臺幣壹萬貳仟元整\n中華民國115年12月3日\n統一編號 00012343", "zh-Hant");
    expect(words).toMatchObject({ total: 12000, currency: "TWD" });
    expect(words).not.toHaveProperty("vendor");
  });
});
