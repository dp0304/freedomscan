/** Invoices and receipts of invented companies. Tax numbers have correct check digits but use a region that does not exist. */
import { type BenchDoc, cents, esc, money, page, seal } from "./common.ts";
import { amountInWords } from "../../src/finance/words.ts";

export interface InvoiceTruth {
  kind: string;
  number?: string;
  code?: string;
  date?: string;
  currency: string;
  seller?: string;
  sellerTaxId?: string;
  buyer?: string;
  buyerTaxId?: string;
  subtotal?: number;
  tax?: number;
  total: number;
  /** Goods and services lines. */
  items: { name: string; quantity?: number; unitPrice?: number; amount?: number; tax?: number }[];
}

export const IDS = { a: "91000000MA00DEM0AN", b: "91000000MA0EXAMP3U", c: "91000000MA00FAKE73", d: "91000000MA00W0RK27", twSeller: "00012343", twBuyer: "00123452", jp: "T8000000000001", de: "DE000123452" };

interface CnItem {
  name: string;
  spec?: string;
  unit?: string;
  q?: number;
  price?: number;
  amount: number;
  rate: number;
}

const cnTotals = (items: CnItem[]) => {
  const lines = items.map((i) => ({ ...i, tax: cents(i.amount * i.rate) }));
  const subtotal = cents(lines.reduce((s, i) => s + i.amount, 0));
  const tax = cents(lines.reduce((s, i) => s + i.tax, 0));
  return { lines, subtotal, tax, total: cents(subtotal + tax) };
};

/** 数电票 as downloaded from the tax service: 210 × 140 mm. */
function digital(id: string, special: boolean, no: string, date: string, buyer: [string, string], seller: [string, string], items: CnItem[], remark: string): BenchDoc {
  const t = cnTotals(items);
  const [y, m, d] = date.split("-") as [string, string, string];
  const cols = `<tr class="h"><td style="width:23%">项目名称</td><td style="width:10%">规格型号</td><td style="width:7%">单 位</td><td class="r" style="width:9%">数 量</td><td class="r" style="width:12%">单 价</td><td class="r" style="width:13%">金 额</td><td class="c" style="width:12%">税率/征收率</td><td class="r" style="width:14%">税 额</td></tr>`;
  const html = page(
    "zh-Hans",
    `<div data-skip class="qr"><svg viewBox="0 0 29 29"><g fill="#000">${qrLike(no)}</g></svg></div>
<h1 class="red">${special ? "电子发票（增值税专用发票）" : "电子发票（普通发票）"}</h1>
<div class="no"><p>发票号码：<span>${no}</span></p><p>开票日期：<span>${y}年${m}月${d}日</span></p></div>
<div data-r="stamp" class="seal">${seal("全国统一发票监制章", 30, "示例税务局").replace("height:30mm", "height:20mm").replace("<svg ", '<svg preserveAspectRatio="none" ')}</div>
<table class="box"><tr><td class="v">购买方信息</td><td class="p"><p>名称：<b>${esc(buyer[0])}</b></p><p>统一社会信用代码/纳税人识别号：<b>${buyer[1]}</b></p></td><td class="v">销售方信息</td><td class="p"><p>名称：<b>${esc(seller[0])}</b></p><p>统一社会信用代码/纳税人识别号：<b>${seller[1]}</b></p></td></tr></table>
<table class="box items">${cols}
${t.lines.map((i) => `<tr><td>${esc(i.name)}</td><td>${esc(i.spec ?? "")}</td><td>${esc(i.unit ?? "")}</td><td class="r">${i.q ?? ""}</td><td class="r">${i.price ?? ""}</td><td class="r">${i.amount.toFixed(2)}</td><td class="c">${Math.round(i.rate * 100)}%</td><td class="r">${i.tax.toFixed(2)}</td></tr>`).join("")}
<tr class="fill"><td colspan="8"></td></tr>
<tr class="sum"><td class="c">合　　　计</td><td></td><td></td><td></td><td></td><td class="r">¥${t.subtotal.toFixed(2)}</td><td></td><td class="r">¥${t.tax.toFixed(2)}</td></tr></table>
<table class="box"><tr><td class="c" style="width:23%">价税合计（大写）</td><td>⊗ ${amountInWords(t.total, "zh-Hans")}</td><td style="width:38%">（小写） <b>¥${t.total.toFixed(2)}</b></td></tr></table>
<table class="box"><tr><td class="v">备注</td><td class="note">${esc(remark)}</td></tr></table>
<p style="margin:2mm 0 0 8mm">开票人：示例开票员</p>`,
    `h1{font-size:17pt;margin:0 0 9mm;font-weight:400}.red,.box td,.no{color:#7a1f1f}.no{position:absolute;right:10mm;top:9mm;font-size:9pt}.no p{margin:0}.no span,.box b{color:#111;font-weight:400}
.qr{position:absolute;left:10mm;top:7mm;width:18mm}.seal{position:absolute;left:90mm;top:6mm;opacity:.9;mix-blend-mode:multiply}
.box{border:1px solid #7a1f1f;margin-top:-1px;font-size:9pt}.box td{padding:.8mm 1.5mm;vertical-align:top}.box .v{width:6mm;writing-mode:vertical-rl;text-align:center;border-right:1px solid #7a1f1f;letter-spacing:.5mm;padding:1mm .5mm}.box .p{border-right:1px solid #7a1f1f;height:17mm;vertical-align:middle}.box .p:last-child{border-right:0}
.items td{color:#111}.items .h td,.items .sum td{color:#7a1f1f}.items .sum td.r{color:#111}.items .fill td{height:9mm}.note{color:#111!important;height:14mm}`,
    { size: "9pt", padding: "11mm 10mm" },
  );
  return {
    id,
    script: "zh-Hans",
    kind: "invoice",
    widthMm: 210,
    heightMm: 140,
    html,
    expect: {
      kind: special ? "cn_digital_special" : "cn_digital_normal",
      number: no,
      date,
      currency: "CNY",
      seller: seller[0],
      sellerTaxId: seller[1],
      buyer: buyer[0],
      buyerTaxId: buyer[1],
      subtotal: t.subtotal,
      tax: t.tax,
      total: t.total,
      items: t.lines.map((i) => ({ name: i.name, ...(i.q ? { quantity: i.q } : {}), ...(i.price ? { unitPrice: i.price } : {}), amount: i.amount, tax: i.tax })),
    } satisfies InvoiceTruth,
  };
}

/** A pattern with the look of a QR code (not decodable). */
function qrLike(seed: string): string {
  let h = 7;
  let s = "";
  const finder = (x: number, y: number) => `<path d="M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5z" fill-rule="evenodd"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`;
  for (let y = 0; y < 29; y++) for (let x = 0; x < 29; x++) {
    if ((x < 8 && y < 8) || (x > 20 && y < 8) || (x < 8 && y > 20)) continue;
    h = (Math.imul(h, 1103515245) + 12345 + seed.charCodeAt((x + y) % seed.length)) >>> 0;
    if ((h >>> 16) & 1) s += `<rect x="${x}" y="${y}" width="1.02" height="1.02"/>`;
  }
  return s + finder(0, 0) + finder(22, 0) + finder(0, 22);
}

/** 增值税专用发票 on paper: a full grid, printed in one colour with typed values. */
const vatPaper: BenchDoc = (() => {
  const t = cnTotals([
    { name: "*信息技术服务*系统维护费", unit: "月", q: 3, price: 4245.283019, amount: 12735.85, rate: 0.06 },
    { name: "*信息技术服务*数据处理费", unit: "次", q: 10, price: 188.679245, amount: 1886.79, rate: 0.06 },
  ]);
  return {
    id: "cn-vat-paper",
    script: "zh-Hans",
    kind: "invoice",
    widthMm: 240,
    heightMm: 140,
    html: page(
      "zh-Hans",
      `<div class="no"><p>No <b style="font-size:15pt">00654321</b></p></div><p class="code">0000211130</p>
<h1>示例市增值税专用发票</h1><p class="c" style="margin:-3mm 0 2mm">发 票 联</p><p class="date">开票日期：<b>2026年05月18日</b></p>
<table class="g v"><tr><td class="s">购买方</td><td class="w"><p>名　　　　称：<b>样本文化传播有限公司</b></p><p>纳税人识别号：<b>${IDS.b}</b></p><p>地 址、电 话：<b>示例市样本路1号 000-11112222</b></p><p>开户行及账号：<b>示例银行样本支行 0000123400005678</b></p></td><td class="s">密码区</td><td class="m">03*8/<>+-6*55-<>/7<br>29>4+*018-/*<6<77+<br>5/>-9*30<+4*811-/2</td></tr></table>
<table class="g v i"><tr class="c">${["货物或应税劳务、服务名称", "规格型号", "单位", "数量", "单价", "金额", "税率", "税额"].map((h) => `<td class="c">${h}</td>`).join("")}</tr>
${t.lines.map((i) => `<tr class="n"><td><b>${i.name}</b></td><td></td><td class="c"><b>${i.unit}</b></td><td class="r"><b>${i.q}</b></td><td class="r"><b>${i.price}</b></td><td class="r"><b>${money(i.amount).replace(/,/g, "")}</b></td><td class="r"><b>6%</b></td><td class="r"><b>${i.tax.toFixed(2)}</b></td></tr>`).join("")}
<tr class="n"><td class="c">合　　计</td><td></td><td></td><td></td><td></td><td class="r"><b>￥${t.subtotal.toFixed(2)}</b></td><td></td><td class="r"><b>￥${t.tax.toFixed(2)}</b></td></tr>
<tr><td class="c">价税合计（大写）</td><td colspan="4"><b>⊗${amountInWords(t.total, "zh-Hans")}</b></td><td colspan="3">（小写）<b>￥${t.total.toFixed(2)}</b></td></tr></table>
<table class="g v"><tr><td class="s">销售方</td><td class="w"><p>名　　　　称：<b>示例信息技术有限公司</b></p><p>纳税人识别号：<b>${IDS.a}</b></p><p>地 址、电 话：<b>示例市测试大道99号 000-33334444</b></p><p>开户行及账号：<b>样本银行示例分行 0000987600001234</b></p></td><td class="s">备注</td><td></td></tr></table>
<p class="sig"><span>收款人：<b>测试甲</b></span><span>复核：<b>测试乙</b></span><span>开票人：<b>测试丙</b></span><span>销售方：（章）</span></p>`,
      `h1{font-size:18pt;font-weight:400;margin:0 0 4mm;color:#8a4b12}body{color:#8a4b12}b{color:#1b2a6b;font-weight:400;font-family:Arial,"Songti SC"}.g td{border-color:#8a4b12!important}.no{position:absolute;right:14mm;top:8mm}.code{position:absolute;left:14mm;top:10mm;font-size:12pt;color:#1b2a6b}.date{position:absolute;right:14mm;top:22mm}
.v{font-size:9pt;margin-top:-1px}.v td{padding:.7mm 1.5mm}.v p{margin:0;line-height:1.45}.s{width:6mm;writing-mode:vertical-rl;text-align:center!important;letter-spacing:1.5mm;padding:.5mm!important}.w{width:120mm}.m{font-family:Courier New,monospace;font-size:9pt;line-height:1.3}.i td:first-child{width:58mm}.i .n td{border-top:0;border-bottom:0}.sig{display:flex;justify-content:space-between;margin:2mm 6mm 0}`,
      { size: "9.5pt", padding: "10mm 12mm" },
    ),
    expect: {
      kind: "cn_vat_special",
      code: "0000211130",
      number: "00654321",
      date: "2026-05-18",
      currency: "CNY",
      seller: "示例信息技术有限公司",
      sellerTaxId: IDS.a,
      buyer: "样本文化传播有限公司",
      buyerTaxId: IDS.b,
      subtotal: t.subtotal,
      tax: t.tax,
      total: t.total,
      items: t.lines.map((i) => ({ name: i.name, quantity: i.q!, unitPrice: i.price!, amount: i.amount, tax: i.tax })),
    } satisfies InvoiceTruth,
  };
})();

/** 電子發票證明聯: 57 mm till slip. */
const twEinvoice: BenchDoc = {
  id: "tw-einvoice",
  script: "zh-Hant",
  kind: "invoice",
  widthMm: 57,
  heightMm: 120,
  html: page(
    "zh-Hant",
    `<p class="c" style="font-size:13pt;margin:0">範例生活百貨</p><h1 style="font-size:15pt;margin:1mm 0 0">電子發票證明聯</h1><p class="big">115年11-12月</p><p class="big">AB-12345678</p>
<p>2026-12-03 18:24:09</p><p class="s"><span>隨機碼 4821</span><span>總計 385</span></p><p>賣方${IDS.twSeller}</p>
<div data-skip class="bar"></div><div data-skip class="q"><svg viewBox="0 0 29 29">${qrLike("AB12345678")}</svg><svg viewBox="0 0 29 29">${qrLike("**right")}</svg></div><p class="c" style="font-size:7pt">退貨憑電子發票證明聯正本辦理</p>`,
    ".big{font-size:17pt;font-weight:700;text-align:center;margin:0;line-height:1.25}.s{display:flex;justify-content:space-between}p{margin:.4mm 0}.bar{height:7mm;margin:1mm 0;background:repeating-linear-gradient(90deg,#000 0 1px,#fff 1px 3px,#000 3px 5px,#fff 5px 6px,#000 6px 7px,#fff 7px 9px)}.q{display:flex;justify-content:space-between}.q svg{width:21mm}",
    { serif: false, size: "8.5pt", padding: "4mm 4mm" },
  ),
  expect: { kind: "tw_einvoice", number: "AB12345678", date: "2026-12-03", currency: "TWD", sellerTaxId: IDS.twSeller, total: 385, items: [] } satisfies InvoiceTruth,
};

/** 三聯式統一發票, typed. */
const twTriple: BenchDoc = (() => {
  const items = [
    { name: "辦公椅", q: 4, p: 2850 },
    { name: "會議桌（含安裝）", q: 1, p: 12600 },
  ];
  const sub = items.reduce((s, i) => s + i.q * i.p, 0);
  const tax = Math.round(sub * 0.05);
  return {
    id: "tw-triplicate",
    script: "zh-Hant",
    kind: "invoice",
    widthMm: 190,
    heightMm: 130,
    html: page(
      "zh-Hant",
      `<p style="position:absolute;left:14mm;top:10mm;font-size:14pt;font-weight:700">CD87654321</p><h1 style="margin-bottom:1mm">統 一 發 票（三聯式）</h1><p class="c">中華民國一一五年九、十月份</p>
<p>買受人：樣本出版有限公司</p><p>統一編號：${IDS.twBuyer}　　　　　　　中華民國115年10月8日</p><p>地　址：示範市樣本區測試路二段3號</p>
<table class="g">${`<tr>${["品名", "數量", "單價", "金額", "備註"].map((h) => `<th class="c">${h}</th>`).join("")}</tr>`}
${items.map((i, k) => `<tr><td>${i.name}</td><td class="r">${i.q}</td><td class="r">${money(i.p, 0)}</td><td class="r">${money(i.q * i.p, 0)}</td>${k === 0 ? '<td rowspan="5" style="width:42mm;vertical-align:bottom">營業人蓋用統一發票專用章</td>' : ""}</tr>`).join("")}
<tr><td colspan="3" class="c">銷售額合計</td><td class="r">${money(sub, 0)}</td></tr><tr><td colspan="3" class="c">營業稅　應稅 ☑　零稅率 ☐　免稅 ☐</td><td class="r">${money(tax, 0)}</td></tr><tr><td colspan="3" class="c">總計</td><td class="r">${money(sub + tax, 0)}</td></tr>
<tr><td colspan="5">總計新臺幣（中文大寫）　${amountInWords(sub + tax, "zh-Hant")}</td></tr></table>
<div data-r="stamp" style="position:absolute;right:22mm;top:53mm;color:#1f3fae;border:.6mm solid #1f3fae;padding:1mm 2mm;font-size:8.5pt;line-height:1.35;text-align:center">範例家具行<br>統一編號<br><b style="font-size:12pt">${IDS.twSeller}</b><br>示範市範例路5號</div>`,
      "p{margin:0 0 1mm}.g{margin-top:2mm}",
      { size: "10pt", padding: "11mm 14mm" },
    ),
    expect: {
      kind: "tw_invoice",
      number: "CD87654321",
      date: "2026-10-08",
      currency: "TWD",
      buyer: "樣本出版有限公司",
      buyerTaxId: IDS.twBuyer,
      sellerTaxId: IDS.twSeller,
      subtotal: sub,
      tax,
      total: sub + tax,
      items: items.map((i) => ({ name: i.name, quantity: i.q, unitPrice: i.p, amount: i.q * i.p })),
    } satisfies InvoiceTruth,
  };
})();

const deInvoice: BenchDoc = (() => {
  const de = (v: number) => v.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const items = [
    { name: "Wartung Heizungsanlage", q: 1, u: "psch.", p: 285 },
    { name: "Umwälzpumpe Typ 25-60", q: 2, u: "Stk.", p: 214.5 },
    { name: "Arbeitszeit Monteur", q: 5.5, u: "Std.", p: 68 },
  ];
  const sub = cents(items.reduce((s, i) => s + i.q * i.p, 0));
  const tax = cents(sub * 0.19);
  return {
    id: "de-invoice",
    script: "de",
    kind: "invoice",
    widthMm: 210,
    heightMm: 297,
    html: page(
      "de",
      `<div class="top r" data-r="header" style="font-size:9pt">Beispiel Haustechnik GmbH · Musterweg 7 · 00000 Musterstadt</div>
<div style="margin-top:22mm"><p>Musterverwaltung Nord GmbH</p><p>Beispielallee 14</p><p>00001 Beispielhausen</p></div>
<table style="width:75mm;margin:8mm 0 8mm auto">${[["Rechnungsnummer", "RE-2026-0815"], ["Rechnungsdatum", "12.03.2026"], ["Leistungsdatum", "09.03.2026"], ["Kundennummer", "K-10442"]].map(([a, b]) => `<tr><td style="padding:.5mm 0">${a}:</td><td class="r" style="padding:.5mm 0">${b}</td></tr>`).join("")}</table>
<h1 style="text-align:left">Rechnung</h1><p>Sehr geehrte Damen und Herren,</p><p style="margin-bottom:5mm">für die ausgeführten Arbeiten erlauben wir uns, folgende Leistungen in Rechnung zu stellen:</p>
<table class="t"><tr><th>Pos.</th><th>Bezeichnung</th><th class="r">Menge</th><th>Einheit</th><th class="r">Einzelpreis</th><th class="r">Gesamt</th></tr>
${items.map((i, k) => `<tr><td>${k + 1}</td><td>${i.name}</td><td class="r">${i.q.toLocaleString("de-DE")}</td><td>${i.u}</td><td class="r">${de(i.p)} €</td><td class="r">${de(i.q * i.p)} €</td></tr>`).join("")}</table>
<table style="width:85mm;margin:4mm 0 8mm auto"><tr><td>Nettobetrag</td><td class="r">${de(sub)} €</td></tr><tr><td>zzgl. 19 % USt.</td><td class="r">${de(tax)} €</td></tr><tr><td><b>Rechnungsbetrag</b></td><td class="r"><b>${de(sub + tax)} €</b></td></tr></table>
<p>Bitte überweisen Sie den Betrag bis zum 26.03.2026 ohne Abzug auf das unten genannte Konto. Vielen Dank für Ihren Auftrag.</p>
<div class="bottom" data-r="footer" style="font-size:8.5pt;border-top:1px solid #888;padding-top:1.5mm">Beispiel Haustechnik GmbH · USt-IdNr.: ${IDS.de} · IBAN DE89 3704 0044 0532 0130 00 · BIC COBADEFFXXX</div>`,
      ".t th{border-bottom:1.4px solid #222}.t tr:last-child td{border-bottom:1px solid #222}p{margin:0 0 1.2mm}",
      { serif: false, size: "10.5pt" },
    ),
    expect: {
      kind: "invoice",
      number: "RE-2026-0815",
      date: "2026-03-12",
      currency: "EUR",
      seller: "Beispiel Haustechnik GmbH",
      sellerTaxId: IDS.de,
      buyer: "Musterverwaltung Nord GmbH",
      subtotal: sub,
      tax,
      total: cents(sub + tax),
      items: items.map((i) => ({ name: i.name, quantity: i.q, unitPrice: i.p, amount: cents(i.q * i.p) })),
    } satisfies InvoiceTruth,
  };
})();

const usInvoice: BenchDoc = (() => {
  const items = [
    { name: "Website maintenance, March 2026", q: 1, p: 450 },
    { name: "Photo editing, 12 product pictures", q: 12, p: 18.5 },
    { name: "Domain renewal", q: 1, p: 24.99 },
  ];
  const sub = cents(items.reduce((s, i) => s + i.q * i.p, 0));
  const tax = cents(sub * 0.0825);
  return {
    id: "us-invoice",
    script: "en",
    kind: "invoice",
    widthMm: 216,
    heightMm: 279,
    html: page(
      "en",
      `<div style="display:flex;justify-content:space-between"><div><p style="font-size:15pt;font-weight:700">Example Web Works LLC</p><p>100 Sample Street, Suite 4</p><p>Springfield, TX 00000</p></div><h1 style="font-size:24pt;color:#23527c">INVOICE</h1></div>
<div style="display:flex;justify-content:space-between;margin:10mm 0"><div><p><b>Bill To</b></p><p>Demo Bakery Inc.</p><p>55 Placeholder Avenue</p><p>Springfield, TX 00000</p></div><table style="width:70mm"><tr><td class="s">Invoice #</td><td class="r s">INV-10023</td></tr><tr><td class="s">Invoice Date</td><td class="r s">04/02/2026</td></tr><tr><td class="s">Due Date</td><td class="r s">05/02/2026</td></tr><tr><td class="s">Terms</td><td class="r s">Net 30</td></tr></table></div>
<table class="g"><tr><th>Description</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr>${items.map((i) => `<tr><td>${i.name}</td><td class="r">${i.q}</td><td class="r">$${money(i.p)}</td><td class="r">$${money(i.q * i.p)}</td></tr>`).join("")}</table>
<table style="width:70mm;margin:4mm 0 0 auto"><tr><td>Subtotal</td><td class="r">$${money(sub)}</td></tr><tr><td>Sales Tax (8.25%)</td><td class="r">$${money(tax)}</td></tr><tr><td><b>Total Due</b></td><td class="r"><b>$${money(sub + tax)}</b></td></tr></table>
<p style="margin-top:14mm"><b>Notes</b></p><p>Please make checks payable to Example Web Works LLC. Late payments are subject to a fee of 1.5% per month.</p>`,
      "th{background:#23527c;color:#fff}p{margin:0 0 1mm}.s{padding:.6mm 0}",
      { serif: false, size: "10.5pt" },
    ),
    expect: {
      kind: "invoice",
      number: "INV-10023",
      date: "2026-04-02",
      currency: "USD",
      seller: "Example Web Works LLC",
      buyer: "Demo Bakery Inc.",
      subtotal: sub,
      tax,
      total: cents(sub + tax),
      items: items.map((i) => ({ name: i.name, quantity: i.q, unitPrice: i.p, amount: cents(i.q * i.p) })),
    } satisfies InvoiceTruth,
  };
})();

const till = (id: string, script: BenchDoc["script"], h: number, body: string, expect: InvoiceTruth): BenchDoc => ({
  id,
  script,
  kind: "receipt",
  widthMm: 80,
  heightMm: h,
  html: page(script, body, "p{margin:.3mm 0}table td{padding:.3mm 0}hr{border:0;border-top:1px dashed #333;margin:1.5mm 0}h1{font-size:14pt;margin:0 0 1mm}", { serif: false, size: "9pt", padding: "6mm 6mm" }),
  expect,
});

const enReceipt = till(
  "en-receipt",
  "en",
  130,
  `<h1>CORNER MARKET</h1><p class="c">22 Example Road, Springfield</p><p class="c">Tel 000-555-0100</p><hr><p>Date: 03/14/2026 &nbsp; Time: 17:42</p><p>Receipt No: 004518</p><hr>
<table>${[["Whole milk 1L", "2.49"], ["Rye bread", "3.80"], ["Apples 1.24 kg @ 2.99/kg", "3.71"], ["Olive oil 500ml", "8.95"], ["Dish soap", "2.25"]].map(([a, b]) => `<tr><td>${a}</td><td class="r">${b}</td></tr>`).join("")}</table><hr>
<table><tr><td>Subtotal</td><td class="r">21.20</td></tr><tr><td>Tax 6.00%</td><td class="r">1.27</td></tr><tr style="font-size:12pt;font-weight:700"><td>TOTAL</td><td class="r">$22.47</td></tr><tr><td>VISA **** 0000</td><td class="r">22.47</td></tr></table><hr><p class="c">Thank you for shopping with us!</p>`,
  { kind: "receipt", number: "004518", date: "2026-03-14", currency: "USD", seller: "CORNER MARKET", subtotal: 21.2, tax: 1.27, total: 22.47, items: [{ name: "Whole milk 1L", amount: 2.49 }, { name: "Rye bread", amount: 3.8 }, { name: "Apples 1.24 kg @ 2.99/kg", amount: 3.71 }, { name: "Olive oil 500ml", amount: 8.95 }, { name: "Dish soap", amount: 2.25 }] },
);

const zhReceipt = till(
  "zh-receipt",
  "zh-Hans",
  150,
  `<h1>示例便利店</h1><p class="c">样本路店　电话：000-88880000</p><hr><p>单号：20260418-0077</p><p>时间：2026-04-18 12:36:05</p><p>收银员：08　　机号：02</p><hr>
<table><tr><td>品名</td><td class="r">数量</td><td class="r">单价</td><td class="r">金额</td></tr>${[["纯牛奶250ml", 2, 3.5], ["全麦面包", 1, 9.8], ["矿泉水550ml", 3, 2], ["关东煮套餐", 1, 15.9], ["购物袋（中）", 1, 0.3]].map(([n, q, p]) => `<tr><td>${n}</td><td class="r">${q}</td><td class="r">${(p as number).toFixed(2)}</td><td class="r">${((q as number) * (p as number)).toFixed(2)}</td></tr>`).join("")}</table><hr>
<table><tr><td>合计</td><td class="r">39.00</td></tr><tr><td>优惠</td><td class="r">-3.00</td></tr><tr style="font-size:12pt;font-weight:700"><td>应付</td><td class="r">¥36.00</td></tr><tr><td>微信支付</td><td class="r">36.00</td></tr></table><hr><p class="c">谢谢惠顾，欢迎再次光临</p><p class="c">商品如有质量问题，请凭小票七日内退换</p>`,
  { kind: "receipt", number: "20260418-0077", date: "2026-04-18", currency: "CNY", seller: "示例便利店", total: 36, items: [{ name: "纯牛奶250ml", quantity: 2, unitPrice: 3.5, amount: 7 }, { name: "全麦面包", quantity: 1, unitPrice: 9.8, amount: 9.8 }, { name: "矿泉水550ml", quantity: 3, unitPrice: 2, amount: 6 }, { name: "关东煮套餐", quantity: 1, unitPrice: 15.9, amount: 15.9 }, { name: "购物袋（中）", quantity: 1, unitPrice: 0.3, amount: 0.3 }] },
);

const jaReceipt = till(
  "ja-receipt",
  "ja",
  140,
  `<h1>見本スーパー</h1><p class="c">サンプル駅前店</p><p class="c">登録番号 ${IDS.jp}</p><hr><p>2026年5月6日(水) 14:08　レジ03</p><p>伝票番号 1289</p><hr>
<table>${[["食パン 6枚切", "158"], ["牛乳 1L", "238"], ["たまご 10個", "268"], ["洗剤", "398"]].map(([a, b]) => `<tr><td>${a}${a === "洗剤" ? "" : " ※"}</td><td class="r">¥${b}</td></tr>`).join("")}</table><hr>
<table><tr><td>小計</td><td class="r">¥1,062</td></tr><tr><td>(8%対象 ¥664 内消費税 ¥49)</td><td></td></tr><tr><td>(10%対象 ¥398 内消費税 ¥36)</td><td></td></tr><tr style="font-size:12pt;font-weight:700"><td>合計</td><td class="r">¥1,062</td></tr><tr><td>現金</td><td class="r">¥2,000</td></tr><tr><td>お釣り</td><td class="r">¥938</td></tr></table><hr><p>※は軽減税率対象商品です</p>`,
  { kind: "receipt", number: "1289", date: "2026-05-06", currency: "JPY", seller: "見本スーパー", sellerTaxId: IDS.jp, total: 1062, items: [{ name: "食パン 6枚切", amount: 158 }, { name: "牛乳 1L", amount: 238 }, { name: "たまご 10個", amount: 268 }, { name: "洗剤", amount: 398 }] },
);

export const INVOICE_DOCS: BenchDoc[] = [
  digital("cn-digital-special", true, "26000000000012345678", "2026-06-15", ["样本文化传播有限公司", IDS.b], ["示例设备制造有限公司", IDS.c], [
    { name: "*计算机外部设备*扫描仪", spec: "DS-300", unit: "台", q: 5, price: 1061.95, amount: 5309.75, rate: 0.13 },
    { name: "*纸制品*打印纸", spec: "A4 80g", unit: "箱", q: 20, price: 106.19, amount: 2123.8, rate: 0.13 },
    { name: "*物流辅助服务*运输费", amount: 188.68, rate: 0.06 },
  ], "合同编号：HT-2026-0615"),
  digital("cn-digital-normal", false, "26000000000087654321", "2026-07-02", ["样本信息咨询中心", IDS.d], ["示例餐饮管理有限公司", IDS.a], [{ name: "*餐饮服务*餐费", amount: 1132.08, rate: 0.06 }], ""),
  vatPaper,
  twEinvoice,
  twTriple,
  deInvoice,
  usInvoice,
  enReceipt,
  zhReceipt,
  jaReceipt,
];
