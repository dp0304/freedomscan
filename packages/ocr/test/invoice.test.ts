import { describe, expect, it } from "vitest";
import { type Invoice, type InvoiceCheckId, layoutPage, readInvoice } from "../src/index.ts";
import { type Content, docPage, line } from "./helpers.ts";

const now = new Date("2026-12-22");
const read = (content: Content[], languages: string[], opts: { qr?: string | string[]; width?: number; height?: number } = {}): Invoice =>
  readInvoice([docPage(content, { languages, ...opts })], { now, ...(opts.qr ? { qr: opts.qr } : {}) });
const failed = (v: Invoice): InvoiceCheckId[] => v.checks.filter((c) => !c.ok).map((c) => c.id);
const goods = (v: Invoice) => v.items.map((i) => [i.name, i.quantity, i.unitPrice, i.amount]);

describe("readInvoice", () => {
  it("reads a bilingual Hong Kong invoice", () => {
    const v = read([
      "# Example Trading (HK) Limited 範例貿易（香港）有限公司", "Unit 5, 10/F, Example Building, Kowloon, Hong Kong", "Tel 電話: 2345 6789", "# INVOICE 發票",
      "Invoice No. 發票編號：HK-2026-0098\tDate 日期：8 Oct 2026", "Bill To 客戶：Sample Restaurant Ltd 樣本餐廳有限公司", "Payment Terms 付款條款：30 days",
      [["Item 項目", "Description 說明", "Qty 數量", "Unit Price 單價", "Amount 金額 (HK$)"], ["1", "Oak chair 橡木椅", "12", "480.00", "5,760.00"], ["2", "Delivery 送貨", "1", "300.00", "300.00"], ["", "", "", "Total 總計", "6,060.00"]],
      "SAY HONG KONG DOLLARS SIX THOUSAND AND SIXTY ONLY",
    ], ["zh-Hant", "en"]);
    expect(v).toMatchObject({ kind: "invoice", country: "HK", currency: "HKD", number: { value: "HK-2026-0098" }, date: { value: "2026-10-08" }, total: { value: 6060 } });
    expect(v.seller.name?.value).toContain("範例貿易（香港）有限公司");
    expect(v.buyer.name?.value).toBe("Sample Restaurant Ltd 樣本餐廳有限公司");
    expect(goods(v)).toEqual([["Oak chair 橡木椅", 12, 480, 5760], ["Delivery 送貨", 1, 300, 300]]);
    expect(v.checks.map((c) => c.id)).toEqual(expect.arrayContaining(["words_match_total", "items_match_subtotal"]));
    expect(failed(v)).toEqual([]);
  });

  it("mends misread digits of a mainland e-invoice with check digits and its QR code", () => {
    const v = read([
      "# 电子发票（普通发票）", "发票号码：26000000000087654321\t开票日期：2026年07月02日",
      // 27 read as Z7, 00D as OOD
      [["购买方信息", "名称：样本信息咨询中心\n统一社会信用代码/纳税人识别号：91000000MA00W0RKZ7", "销售方信息", "名称：示例餐饮管理有限公司\n统一社会信用代码/纳税人识别号：91000000MAOODEM0AN"]],
      [["项目名称", "规格型号", "单位", "数量", "单价", "金额", "税率/征收率", "税额"], ["*餐饮服务*餐费", "", "", "", "", "1132.08", "6%", "67.92"], ["合 计", "", "", "", "", "¥1132.08", "", "¥67.92"]],
      [["价税合计（大写）", "壹仟贰佰圆整（小写）¥1700.00"]], [["备注", "订单号 123"]],
    ], ["zh-Hans"], { qr: "01,32,,26000000000087654321,1200.00,20260702,,ABCD" });
    expect(v).toMatchObject({ kind: "cn_digital_normal", country: "CN", number: { value: "26000000000087654321" }, date: { value: "2026-07-02" }, subtotal: { value: 1132.08 }, tax: { value: 67.92 }, taxRate: 0.06 });
    expect(v.total).toMatchObject({ value: 1200, source: "qr" });
    expect(v.seller).toMatchObject({ name: { value: "示例餐饮管理有限公司" }, taxId: { value: "91000000MA00DEM0AN" }, taxIdValid: true });
    expect(v.buyer).toMatchObject({ name: { value: "样本信息咨询中心" }, taxId: { value: "91000000MA00W0RK27" }, taxIdValid: true });
    expect(v.remarks?.value).toBe("订单号 123");
    expect(failed(v)).toEqual(["qr_matches_text"]); // the printed total was misread
  });

  it("puts a tax number right where a character was unclear, and leaves one that was printed wrong", () => {
    // The check digit wants an 8 in the place of the first B.
    const seller = (score: number) => {
      const page = docPage(["# 电子发票（普通发票）", "发票号码：26000000000087654321\t开票日期：2026年07月02日", "销售方名称：示例餐饮管理有限公司\t纳税人识别号：91000000MA0BDEM3AE", [["项目名称", "金额", "税额"], ["餐费", "1132.08", "67.92"]], "价税合计（小写）¥1200.00"], { languages: ["zh-Hans"] });
      const line = page.lines.find((l) => l.text.includes("MA0BDEM3AE"))!;
      line.scores[line.text.indexOf("BDEM")] = score;
      return readInvoice([page], { now }).seller;
    };
    expect(seller(0.7)).toMatchObject({ taxId: { value: "91000000MA08DEM3AE" }, taxIdValid: true });
    const printed = seller(0.99);
    expect(printed).toMatchObject({ taxId: { value: "91000000MA0BDEM3AE" }, taxIdValid: false });
    expect(printed.taxId!.confidence).toBeLessThan(0.6);
  });

  it("does not take the words of a stamp for the issuer", () => {
    const page = (first: string, foot = "") => read([
      first, "# INVOICE 發票", "發票編號：HK-2026-0098\t日期：2026年7月2日",
      [["項目", "數量", "單價", "金額"], ["午餐", "1", "1132.08", "1132.08"], ["合計", "", "", "$1132.08"]], foot,
    ], ["zh-Hant"]).seller.name?.value;
    expect(page("發票專用章")).toBeUndefined();
    expect(page("（發票專用章）", "賣方：（章）")).toBeUndefined();
    // The name in the ring stays, without what stands across it.
    expect(page("範例餐飲管理有限公司發票專用章")).toBe("範例餐飲管理有限公司");
    expect(page("INVOICE", "賣方：範例餐飲管理有限公司（財務專用章）")).toBe("範例餐飲管理有限公司");
  });

  it("nor what is written across the paper, a box with its number, or a sum", () => {
    const seller = (...head: string[]) => read([...head, "# INVOICE", "Invoice No. 0417\tDecember 3, 2026", [["Description", "Qty", "Price", "Amount"], ["Repair", "1", "250.00", "250.00"]], "Total\t$250.00"], ["en"]).seller.name?.value;
    for (const head of ["VOID", "COPY", "PAID", "COMPANY STAMP", "Table 12", "Payment terms", "For office use only", "Total $250.00", "12 Sample Street"]) expect([head, seller(`# ${head}`)]).toEqual([head, undefined]);
    expect(seller("# PAID", "Studio 54")).toBe("Studio 54");
  });

  it("knows whose name it is when only one of the two on a mainland invoice was read", () => {
    const parties = (...content: Content[]) => {
      const v = read(content, ["zh-Hans"]);
      return [v.buyer.name?.value, v.seller.name?.value];
    };
    const goods: Content = [["项目名称", "单位", "数量", "单价", "金额", "税率", "税额"], ["*办公用品*打印纸", "包", "10", "20.00", "200.00", "13%", "26.00"]];
    const sum = "价税合计（大写）贰佰贰拾陆圆整\t（小写）¥226.00";
    const digital = ["# 电子发票（普通发票）", "发票号码：26000000000087654321\t开票日期：2026年07月02日"];
    expect(parties(...digital, "名称：示例科技有限公司\t名称：样本办公用品有限公司", goods, sum)).toEqual(["示例科技有限公司", "样本办公用品有限公司"]);
    expect(parties(...digital, "名称：示例科技有限公司\t", goods, sum)).toEqual(["示例科技有限公司", undefined]);
    expect(parties(...digital, "购\t名称：样本办公用品有限公司", goods, sum)).toEqual([undefined, "样本办公用品有限公司"]);
    const paper = ["# 北京增值税普通发票", "№ 00000417\t开票日期：2026年07月02日"];
    expect(parties(...paper, "名　　称：示例科技有限公司", goods, sum)).toEqual(["示例科技有限公司", undefined]);
    expect(parties(...paper, goods, sum, "名　　称：样本办公用品有限公司")).toEqual([undefined, "样本办公用品有限公司"]);
  });

  it("does not take the firm in the window of the letter for the one that wrote it", () => {
    const letter = (...head: string[]) => read([...head, "Frau Erika Mustermann", "Musterallee 17", "00000 Musterstadt", "# Rechnung Nr. 0417", "Datum 03.12.2026", [["Leistung", "Menge", "Preis", "Betrag"], ["Beratung", "1", "250,00", "250,00"]], "Gesamtbetrag\t250,00 €"], ["de"]).seller.name?.value;
    expect(letter("Beispiel & Partner KG")).toBeUndefined();
    // A letterhead is set larger than the address under it.
    expect(letter("# Muster Beratung GmbH")).toBe("Muster Beratung GmbH");
    expect(read(["# Mr. Donut", "12/03/2026 10:21", [["Donut", "2", "1.50", "3.00"]], "Total\t$3.00", "Cash\t$5.00", "Change\t$2.00"], ["en"]).seller.name?.value).toBe("Mr. Donut");
  });

  it("marks wrong check digits and corrects a total from the other sums", () => {
    const v = read([
      "# 电子发票（增值税专用发票）", "发票号码：26000000000012345678\t开票日期：2026年06月15日",
      "购买方名称：样本文化传播有限公司\t统一社会信用代码/纳税人识别号：91000000MA0EXAMP3U",
      "销售方名称：示例设备制造有限公司\t统一社会信用代码/纳税人识别号：91000000MA00FAKE74",
      [["项目名称", "规格型号", "单位", "数量", "单价", "金额", "税率/征收率", "税额"], ["*计算机外部设备*扫描仪", "DS-300", "台", "5", "1061.95", "5309.75", "13%", "690.27"], ["*纸制品*打印纸", "A4 80g", "箱", "20", "106.19", "2123.80", "13%", "276.09"], ["合计", "", "", "", "", "¥7433.55", "", "¥966.36"]],
      "价税合计（大写）\t⊗捌仟叁佰玖拾玖圆玖角壹分\t（小写）¥8389.91",
    ], ["zh-Hans"]);
    expect(v.kind).toBe("cn_digital_special");
    expect(v.buyer.taxIdValid).toBe(true);
    expect(v.seller).toMatchObject({ taxId: { value: "91000000MA00FAKE74" }, taxIdValid: false });
    expect(v.seller.taxId!.confidence).toBeLessThan(0.8);
    expect(v.total).toMatchObject({ value: 8399.91, source: "computed", confidence: 0.75 });
    expect(v.total!.text).toContain("8389.91");
    expect(failed(v)).toEqual(expect.arrayContaining(["words_match_total", "subtotal_plus_tax", "seller_tax_id"]));
    expect(v.items[0]).toMatchObject({ name: "*计算机外部设备*扫描仪", spec: "DS-300", unit: "台", quantity: 5, unitPrice: 1061.95, amount: 5309.75, taxRate: 0.13, tax: 690.27 });
  });

  it("needs no look at a total whose end is under a stamp when the words and the sums say it", () => {
    const v = read([
      "# 电子发票（普通发票）", "发票号码：26000000000012345678\t开票日期：2026年06月15日",
      [["购买方信息", "名称：样本(测试) 有限公司", "销售方信息", "名称：示例(样本）咨询中心"]],
      [["项目名称", "规格型号", "单位", "数量", "单价", "金额", "税率/征收率", "税额"], ["*咨询服务*咨询费", "", "", "", "", "92160.00", "6%", "5529.60"], ["合计", "", "", "", "", "¥92160.00", "", "¥5529.60"]],
      "价税合计（大写）\t⊗玖万柒仟陆佰捌拾玖圆陆角整\t（小写）¥9768",
    ], ["zh-Hans"]);
    expect(v.total).toMatchObject({ value: 97689.6, text: "¥9768", source: "computed", confidence: 0.95 });
    expect(failed(v)).toEqual([]);
    // One spelling of the brackets, whatever was read.
    expect([v.buyer.name?.value, v.seller.name?.value]).toEqual(["样本（测试）有限公司", "示例（样本）咨询中心"]);
  });

  it("reads an old form: the buyer above the goods, two columns run together, the total under the stamp", () => {
    const form = (sum: string): Content[] => [
      "# 增值税普通发票", "发票代码：999000000000\t发票号码：00000001\t开票日期：2026年12月01日",
      [["购买方", "名 称：样本测试有限公司\n纳税人识别号：91000000MA00W0RK27", "密码区", "8+-9+>9+><+80", "", ""], ["货物或应税劳务、服务名称", "单位", "数量", "单价", "金额 税率", "税额"], ["*信息技术服务*系统运维", "项", "1", "60000.00", "60000.00 6%", "3600.00"], ["*软件*文档识别模块", "套", "2", "15000.00", "30000.00 13%", "3900.00"], ["介 计", "", "", "", "¥90000.00", "¥7500.00"]],
      [["销售方", "名 称：示例信息技术有限公司\n纳税人识别号：91000000MA00DEM0AN", "备注", ""]], sum,
    ];
    const v = read(form("价税合计（大写）玖万柒仟伍佰圆整\t（小写）¥97500.00"), ["zh-Hans"]);
    expect(v).toMatchObject({ kind: "cn_vat_normal", buyer: { name: { value: "样本测试有限公司" } }, seller: { name: { value: "示例信息技术有限公司" } }, subtotal: { value: 90000 }, tax: { value: 7500 }, total: { value: 97500 } });
    expect(v.items.map((i) => [i.name, i.amount, i.taxRate, i.tax])).toEqual([["*信息技术服务*系统运维", 60000, 0.06, 3600], ["*软件*文档识别模块", 30000, 0.13, 3900]]);
    expect(failed(v)).toEqual([]);
    expect(read(form("价税合计（大写）玖万柒仟伍佰圆整"), ["zh-Hans"]).total).toMatchObject({ value: 97500, source: "computed" });
  });

  it("reads a Taiwan till receipt and an e-invoice slip with its left QR code", () => {
    const till = read(["# 範例超商", "統一發票 收銀機", "115年09-10月", "ZX-98765432", "2026/10/05 12:30  機01", "統編：00012343", [["美式咖啡", "1", "45"], ["御飯糰", "2", "70"]], "小計 115", "合計 115", "現金 200\t找零 85"], ["zh-Hant"], { width: 500, height: 1100 });
    expect(till).toMatchObject({ kind: "tw_invoice", currency: "TWD", number: { value: "ZX98765432" }, period: { value: "11509" }, date: { value: "2026-10-05" }, total: { value: 115 }, paymentMethod: "現金", seller: { name: { value: "範例超商" }, taxId: { value: "00012343" }, taxIdValid: true } });
    expect(goods(till).map(([n, q, , a]) => [n, q, a])).toEqual([["美式咖啡", 1, 45], ["御飯糰", 2, 70]]);

    const slip = read(["# 範例生活百貨", "# 電子發票證明聯", "115年11-12月", "AB-12345678", "2026-12-03 18:24:09", "隨機碼 4821\t總計 385", "賣方00012343"], ["zh-Hant"], {
      width: 456, height: 960,
      qr: ["AB1234567811512034821000001660000018100000000000123430123456789012345678901==:**********:2:2:1:牛奶:1:85:咖啡:2:150", "**"],
    });
    expect(slip).toMatchObject({ kind: "tw_einvoice", number: { value: "AB12345678" }, date: { value: "2026-12-03" }, period: { value: "11511" }, checkCode: { value: "4821" }, total: { value: 385 } });
    expect(goods(slip)).toEqual([["牛奶", 1, 85, 85], ["咖啡", 2, 150, 300]]);
    expect(failed(slip)).toEqual([]);
  });

  it("reads British, French and Japanese invoices", () => {
    const uk = read([
      "# Sample Joinery Ltd", "12 Example Lane, Leeds LS1 0AA", "VAT Reg No: GB 123 4567 82", "# Invoice", "Invoice number: 2026/117\tInvoice date: 3 March 2026\tDue date: 02/04/2026", "Bill to:", "Demo Cafe Ltd", "1 Test Street", "York YO1 0AA",
      [["Description", "Quantity", "Unit price", "VAT %", "Net amount"], ["Oak worktop, oiled", "2.5", "£120.00", "20%", "£300.00"], ["Fitting", "4", "£45.00", "20%", "£180.00"]],
      [["Net total", "£480.00"], ["VAT @ 20%", "£96.00"], ["Amount due", "£576.00"]], "Bank: Example Bank  Sort code 00-00-00  Account number 12345678",
    ], ["en"]);
    // 02/04 is 2 April in Britain
    expect(uk).toMatchObject({ country: "GB", currency: "GBP", number: { value: "2026/117" }, date: { value: "2026-03-03" }, dueDate: { value: "2026-04-02" }, subtotal: { value: 480 }, tax: { value: 96 }, total: { value: 576 }, buyer: { name: { value: "Demo Cafe Ltd" } }, seller: { taxId: { value: "GB123456782" }, taxIdValid: true } });

    const fr = read([
      "# Exemple Menuiserie SARL", "3 rue de l'Exemple, 00000 Testville", "# FACTURE N° F2026-031", "Date : 05/03/2026", "Facturé à : Société Test SAS",
      [["Désignation", "Qté", "P.U. HT", "Montant HT"], ["Porte en chêne", "2", "1 250,00 €", "2 500,00 €"], ["Pose", "1", "300,00 €", "300,00 €"]],
      [["Total HT", "2 800,00 €"], ["TVA 20 %", "560,00 €"], ["Total TTC", "3 360,00 €"]], "Date d'échéance : 04/04/2026",
    ], ["fr"]);
    expect(fr).toMatchObject({ currency: "EUR", number: { value: "F2026-031" }, date: { value: "2026-03-05" }, dueDate: { value: "2026-04-04" }, subtotal: { value: 2800 }, tax: { value: 560 }, total: { value: 3360 } });
    expect(goods(fr)[0]).toEqual(["Porte en chêne", 2, 1250, 2500]);

    const jp = read([
      "# 請求書", "株式会社サンプル商事 御中\t請求日：2026年6月30日", "\t請求書番号：INV-0630", "\t見本デザイン株式会社", "\t登録番号：T8000000000001", "ご請求金額 ¥110,000",
      [["品目", "数量", "単価", "金額"], ["ロゴ制作", "1", "80,000", "80,000"], ["名刺デザイン", "2", "10,000", "20,000"], ["小計", "", "", "100,000"], ["消費税（10%）", "", "", "10,000"], ["合計", "", "", "110,000"]],
      "お支払期限：2026年7月31日",
    ], ["ja"]);
    expect(jp).toMatchObject({ country: "JP", currency: "JPY", number: { value: "INV-0630" }, dueDate: { value: "2026-07-31" }, subtotal: { value: 100000 }, tax: { value: 10000 }, total: { value: 110000 }, buyer: { name: { value: "株式会社サンプル商事" } }, seller: { name: { value: "見本デザイン株式会社" }, taxIdValid: true } });
    expect(goods(jp)).toHaveLength(2);
  });

  it("reads receipts: goods on two lines, the discount, how it was paid", () => {
    const grocer = read(["# CITY GROCER", "1 Example Ave", "03/14/2026 17:42", [["BANANAS", ""], ["2 x 1.50", "3.00"], ["MILK", "2.49"], ["SUBTOTAL", "5.49"], ["TAX", "0.00"], ["BALANCE DUE", "5.49"], ["CASH", "10.00"], ["CHANGE", "4.51"]]], ["en"], { width: 500, height: 1100 });
    expect(grocer).toMatchObject({ kind: "receipt", currency: "USD", date: { value: "2026-03-14" }, total: { value: 5.49 }, paymentMethod: "CASH", seller: { name: { value: "CITY GROCER" } } });
    expect(goods(grocer)).toEqual([["BANANAS", 2, 1.5, 3], ["MILK", undefined, undefined, 2.49]]);

    const meal = read([
      "# 示例餐厅", "结账单", "桌号：A08  人数：3", "单号：CY20260418001", "下单时间：2026-04-18 18:05", "结账时间：2026-04-18 19:20",
      [["菜品", "数量", "单价", "金额"], ["宫保鸡丁", "1", "48.00", "48.00"], ["米饭", "3", "3.00", "9.00"]],
      [["消费合计", "57.00"], ["会员优惠", "-5.70"], ["实付金额", "51.30"], ["支付宝", "51.30"]], "电话：000-88880000", "地址：示例市样本路9号",
    ], ["zh-Hans"], { width: 600, height: 1400 });
    expect(meal).toMatchObject({ kind: "receipt", currency: "CNY", total: { value: 51.3 }, paymentMethod: "支付宝", seller: { name: { value: "示例餐厅" }, phone: { value: "000-88880000" } } });
    expect(failed(meal)).toEqual([]);
  });

  it("reads till slips whose goods take two lines, though the layout put amounts and the next name in one row", () => {
    const v = read([
      "# 样本超市", "SPECIMEN MART · 测试店",
      [["收银员：样本\n单号：YB000000000001日期：2026-12-01 18:30:45", "机号：01"], ["商品名称", "数量×单价 金额"], ["01 样本牛奶 1L", ""], ["2 × 12.80\n02 测试面包", "25.60"], ["1 × 9.90\n03 样本苹果(kg)", "9.90"], ["1.35 × 11.80", "15.93"], ["商品件数：", "3"], ["原价合计：", "51.43"], ["会员优惠：", "-1.43"], ["应付金额：", "50.00"]],
    ], ["zh-Hans"], { width: 560 });
    expect(goods(v)).toEqual([["样本牛奶 1L", 2, 12.8, 25.6], ["测试面包", 1, 9.9, 9.9], ["样本苹果(kg)", 1.35, 11.8, 15.93]]);
    expect(v).toMatchObject({ kind: "receipt", date: { value: "2026-12-01" }, subtotal: { value: 51.43 }, total: { value: 50 }, seller: { name: { value: "样本超市" } } });
    expect(failed(v)).toEqual([]);
  });

  /** A slip as it lies in a photo: every piece of a line at its own place. */
  const slip = (rows: readonly (readonly (readonly [x: number, text: string])[])[]) => {
    const lines = rows.flatMap((r, i) => r.map(([x, text]) => line(text, x, 60 + i * 44)));
    return readInvoice([layoutPage({ page: 1, width: 640, height: 900, rotation: 0, lines })], { now });
  };

  it("tells how much from how many", () => {
    const coffee = [[[40, "Iced Latte"], [460, "28,000"]], [[40, "Roti Bakar"], [460, "32,000"]]] as const;
    expect(slip([...coffee, [[40, "TOTAL"], [150, "(Qty 2.00"], [460, "60,000"]]]).total?.value).toBe(60000);
    expect(slip([...coffee, [[40, "Total(Qty=2"], [460, "60,000"]]]).total?.value).toBe(60000);
    expect(slip([...coffee, [[40, "Total Item:"], [300, "2"]], [[40, "Total"], [460, "60,000"]]]).total?.value).toBe(60000);
    expect(slip([...coffee, [[40, "Total"], [460, "60,000"]], [[40, "Total quantity"], [510, "2"]]]).total?.value).toBe(60000);
    // The words and the number stand apart from each other, and nothing else is a total.
    expect(slip([...coffee, [[40, "Total Item:"], [300, "2"]]]).total?.value).not.toBe(2);
  });

  it("asks about a total that was read in pieces, or does not look like the other amounts", () => {
    const goods = [[[40, "Lemon Tea"], [460, "25.000"]], [[40, "Caramel"], [460, "38.000"]]] as const;
    // "91.000" in wide type
    const apart = slip([[[40, "Baso"], [460, "46.000"]], [[40, "Sate"], [460, "45.000"]], [[40, "TOTAL"], [440, "9"], [464, "1"], [488, "000"]]]).total!;
    expect(apart.value).toBe(91000);
    expect(apart.confidence).toBeLessThan(0.85);
    // The last nought was not read; what was paid and given back says it.
    const short = slip([...goods, [[40, "TOTAL"], [460, "63.00"]], [[40, "CASH"], [460, "70.000"]], [[40, "CHANGE"], [470, "7.000"]]]).total!;
    expect(short).toMatchObject({ value: 63000, source: "computed" });
    expect(short.confidence).toBeLessThan(0.85);
    // Nothing to settle it with: as printed, to be confirmed.
    const alone = slip([...goods, [[40, "Es Teh"], [460, "9.000"]], [[40, "TOTAL"], [460, "72.00"]]]).total!;
    expect(alone.value).toBe(72);
    expect(alone.confidence).toBeLessThan(0.85);
    expect(slip([...goods, [[40, "TOTAL"], [460, "63.000"]], [[40, "CASH"], [460, "70.000"]], [[40, "CHANGE"], [470, "7.000"]]]).total!.confidence).toBeGreaterThan(0.85);
  });

  it("does not prove a total with the sums it was added up from", () => {
    const v = read(["# Kopi Senja", [["Latte", "60.00"], ["Subtotal", "60.00"], ["Tax", "5.45"]]], ["en"]);
    expect(v.total?.value).toBe(65.45);
    expect(v.total!.confidence).toBeLessThan(0.85);
    // The goods agree with the subtotal, which says nothing about what was added below it.
    const net = read(["# Kopi Senja", [["Latte", "28,000"], ["Brownie", "35,000"], ["SUBTOTAL", "63,000"]]], ["en"]);
    expect(net.total?.value).toBe(63000);
    expect(net.total!.confidence).toBeLessThan(0.85);
  });

  it("asks when the payment, or the price of one thing, says that the total cannot be right", () => {
    const paid = (total: string, cash: string, ...more: [string, string][]) => slip([[[40, "Mineral Water"], [460, "20.00"]], [[40, "Pocky Chocolate"], [460, "42.00"]], [[40, "TOTAL"], [460, total]], [[40, "CASH"], [460, cash]], ...more.map(([a, b]) => [[40, a], [460, b]] as const)]).total!;
    expect(paid("62.00", "100.00", ["CHANGE", "38.00"]).confidence).toBeGreaterThan(0.85);
    // Cash is rounded, and the line with the change may be missing.
    expect(paid("62.02", "62.00").confidence).toBeGreaterThan(0.85);
    expect(paid("62.00", "100.00").confidence).toBeGreaterThan(0.85);
    expect(paid("62.00", "100.00", ["CHANGE", "18.00"]).confidence).toBeLessThan(0.85);
    expect(paid("62.00", "82.00", ["CHANGE", "0.00"]).confidence).toBeLessThan(0.85);
    expect(paid("22.00", "22.00").confidence).toBeLessThan(0.85);
    // The goods add up to the first sum, but the paper names a larger one before tax.
    const net = slip([[[40, "Kue"], [460, "45,400"]], [[40, "TOTAL"], [460, "45,400"]], [[40, "Netto"], [460, "50,039"]], [[40, "DEBIT"], [460, "50,039"]]]).total!;
    expect(net.confidence).toBeLessThan(0.85);
  });

  it("reads the sums of slips in other ways of writing: SUB.TOTAL, DUE, Rp, a count in front", () => {
    const cafe = slip([[[40, "Kroket"], [460, "12.000"]], [[40, "Arem Arem"], [460, "24.000"]], [[40, "Sub.Total"], [430, "Rp 36.000"]], [[40, "Tax (10.0%)"], [430, "Rp. 3.600"]], [[40, "Total"], [430, "Rp 39.600"]]]);
    expect(cafe).toMatchObject({ currency: "IDR", subtotal: { value: 36000 }, total: { value: 39600 } });
    const bread = slip([[[10, "1"], [80, "RB."], [140, "COKLAT BUN"], [460, "8,000"]], [[10, "1"], [80, "RB."], [140, "CREPES TUNA"], [460, "9,000"]], [[10, "ITEM:2"], [140, "SUBTOTAL."], [460, "17,000"]], [[10, "PCS"], [80, "2"], [140, "DUE"], [460, "17,000"]], [[140, "CASH"], [460, "50,000"]], [[140, "CHANGE"], [460, "33,000"]]]);
    expect(bread.total).toMatchObject({ value: 17000 });
    // The first letter lies outside the photo.
    expect(slip([[[40, "Burger"], [460, "17,000"]], [[40, "GRAND TOTAL"], [460, "17,000"]], [[40, "CASH"], [460, "22,000"]], [[10, "HANGE DUE"], [460, "5,000"]]]).total?.value).toBe(17000);
  });

  it("gives every value its place on the page", () => {
    const v = read(["# Example LLC", "INVOICE", "Invoice # 77\tDate: 04/02/2026", [["Description", "Qty", "Rate", "Amount"], ["Work", "3", "100.00", "300.00"]], [["Total", "$300.00"]]], ["en"]);
    expect(v.number).toMatchObject({ value: "77", page: 1, source: "text" });
    const [x0, y0, x1, y1] = v.number!.box!;
    // Only "77", not the label in front of it.
    expect(x0).toBeGreaterThan(80 + 80);
    expect(x1 - x0).toBeLessThan(40);
    expect(y1 - y0).toBeCloseTo(20, 0);
  });
});
