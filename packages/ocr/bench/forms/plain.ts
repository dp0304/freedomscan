/** Papers that leave nothing open, though they have lines, boxes and empty cells: nothing may be found here. */
import { form, type FormDoc, rows, td, th, tr } from "./mark.ts";

const money = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const PLAIN: FormDoc[] = [
  // An invoice with rows left over and a column for remarks that nobody used.
  form("no-invoice", "us", "en", `<table><tr><td class="b" style="font-size:20pt">Harbor Office Supply</td><td class="r">INVOICE<br>No. 20418<br>October 2, 2026</td></tr></table><hr style="border:0;border-top:.5mm solid #222;margin:3mm 0">
<table><tr><td style="width:50%"><b>Bill to</b><br>Lakeside Cooperative<br>18 Pine Road<br>Springfield, IL 62701</td><td><b>Ship to</b><br>Lakeside Cooperative<br>Loading dock 2<br>Springfield, IL 62701</td></tr></table>
<table class="g" style="margin-top:6mm"><tr class="sh">${["Item", "Description", "Qty", "Unit price", "Discount", "Amount"].map((t) => th(t)).join("")}</tr>
${[["P-100", "Copy paper, letter, 10 reams", 4, 41.5], ["T-207", "Toner cartridge, black", 2, 78], ["F-031", "File folders, box of 100", 3, 14.25]].map((r) => tr(td(String(r[0])), td(String(r[1])), td(String(r[2]), "class='r'"), td(money(Number(r[3])), "class='r'"), td(""), td(money(Number(r[2]) * Number(r[3])), "class='r'"))).join("")}
${rows(5, () => tr(td("&nbsp;"), td(""), td(""), td(""), td(""), td("")))}
${tr(td("", "colspan='4' style='border:0'"), td("Subtotal"), td("364.75", "class='r'"))}${tr(td("", "colspan='4' style='border:0'"), td("Tax 6.25%"), td("22.80", "class='r'"))}${tr(td("", "colspan='4' style='border:0'"), td("Total", "class='b'"), td("$387.55", "class='r b'"))}</table>
<p style="margin-top:8mm">Payment is due within 30 days. Please include the invoice number with your check.</p><p class="s" style="position:absolute;bottom:10mm;left:18mm;right:18mm;border-top:.25mm solid #555;padding-top:2mm;text-align:center">Harbor Office Supply · 400 Dock Street · Springfield, IL 62703 · (217) 555-0110</p>`),

  // A bank statement: money in or money out, never both.
  form("no-statement", "tw", "zh-Hant", `<h1>星河銀行　存款帳戶交易明細</h1><p>戶名：範例客戶　　帳號：012-34-567890-1　　期間：115/10/01－115/10/31</p>
<table class="g"><tr class="sh">${["日期", "摘要", "支出", "存入", "餘額", "備註"].map((t) => th(t, "class='c'")).join("")}</tr>
${[["10/01", "上期結餘", "", "", "82,410", ""], ["10/03", "ATM提款", "3,000", "", "79,410", ""], ["10/05", "薪資轉入", "", "52,300", "131,710", "十月份"], ["10/08", "電費扣款", "1,862", "", "129,848", ""], ["10/12", "轉帳支出", "15,000", "", "114,848", "房租"], ["10/19", "利息", "", "37", "114,885", ""], ["10/22", "信用卡款", "8,421", "", "106,464", ""], ["10/28", "現金存入", "", "10,000", "116,464", ""]].map((r) => tr(...r.map((c, i) => td(c, i > 1 && i < 5 ? "class='r'" : "class='c'")))).join("")}</table>
<p class="s" style="margin-top:5mm">如對交易內容有疑問，請於收到本明細三十日內與本行聯絡。</p>`),

  // A letter with a letterhead, underlined subject, closing without a line, and a footnote.
  form("no-letter", "gb", "en", `<div style="border-bottom:.6mm solid #1c4d8c;padding-bottom:3mm;margin-bottom:8mm"><span style="font-size:18pt;font-weight:700;color:#1c4d8c">Riverside Housing Trust</span><br><span class="s">12 Canal Street, York YO1 6AB · Telephone 01904 960 200</span></div>
<p>3 November 2026</p><p>Dear tenant,</p><p><u><b>Renewal of the heating system in your building</b></u></p>
<p>From Monday 16 November we will replace the boilers in the basement of 14 to 22 Mill Lane. The work takes about two weeks. During this time the heating will be switched off between 9 a.m. and 3 p.m. on working days. Hot water stays available in the evening.¹</p>
<p>Our engineers need access to the riser cupboard in your hallway for about half an hour. They will ring your bell on the day shown below and carry identification.</p>
<table class="g" style="width:70%;margin:4mm 0"><tr class="sh">${th("Building")}${th("Date")}${th("Time")}</tr>${tr(td("14 to 16"), td("Tuesday 17 November"), td("9 a.m. to 1 p.m."))}${tr(td("18 to 22"), td("Wednesday 18 November"), td("9 a.m. to 4 p.m."))}</table>
<p>If you have any questions, please call us or write to repairs@example.org. We are sorry for the inconvenience.</p><p style="margin-top:8mm">Yours sincerely,</p><p style="margin-top:12mm">Eleanor Price<br>Head of Repairs</p>
<div style="position:absolute;bottom:22mm;left:18mm;width:50mm;border-top:.2mm solid #333"></div><p class="s" style="position:absolute;bottom:14mm;left:18mm">¹ On 24 and 25 November the hot water is off until 6 p.m. as well.</p>`, "", { serif: true }),

  // Lessons of the week: free hours are empty cells.
  form("no-timetable", "cn", "zh-Hans", `<h1>三年级（2）班课程表</h1><table class="g f"><tr class="sh">${["节次", "星期一", "星期二", "星期三", "星期四", "星期五"].map((t) => th(t, "class='c'")).join("")}</tr>
${[["1", "语文", "数学", "语文", "英语", "数学"], ["2", "数学", "语文", "英语", "数学", "语文"], ["3", "英语", "体育", "数学", "语文", "美术"], ["4", "音乐", "", "体育", "科学", "语文"], ["5", "科学", "美术", "", "语文", "体育"], ["6", "班会", "劳动", "阅读", "", ""], ["7", "", "兴趣小组", "", "兴趣小组", ""]].map((r) => tr(...r.map((c) => td(c, "class='c'")))).join("")}</table>
<p style="margin-top:5mm">上午第一节8:20开始，下午第一节14:00开始。</p>`),

  form("no-receipt", "tw", "zh-Hant", `<div style="font-size:10pt"><h1 style="font-size:14pt">日日鮮超市　青田店</h1><p style="text-align:center">統一編號 00000000<br>115/12/03 18:24　收銀 03　單號 8841</p><div style="border-top:.3mm dashed #222;margin:2mm 0"></div>
<table>${[["鮮乳 936ml", "1", "92"], ["全麥吐司", "2", "110"], ["雞蛋 10入", "1", "85"], ["香蕉", "0.84kg", "42"], ["洗衣精補充包", "1", "139"]].map((r) => tr(td(r[0]!), td(r[1]!, "class='r'"), td(r[2]!, "class='r'"))).join("")}</table><div style="border-top:.3mm dashed #222;margin:2mm 0"></div>
<table>${tr(td("小計"), td("468", "class='r'"))}${tr(td("會員折扣"), td("-20", "class='r'"))}${tr(td("合計", "class='b'"), td("448", "class='r b'"))}${tr(td("現金"), td("500", "class='r'"))}${tr(td("找零"), td("52", "class='r'"))}</table><div style="border-top:.6mm double #222;margin:2mm 0"></div><p style="text-align:center">謝謝光臨，請保留收據以便退換貨</p></div>`, "", { widthMm: 80, heightMm: 130, padding: "6mm 6mm" }),

  // A report: headings with rules under them, a boxed remark, tables with lines between the rows only.
  form("no-report", "de", "de", `<h1 style="text-align:left;border-bottom:.5mm solid #222;padding-bottom:2mm">Jahresbericht der Stadtbücherei</h1><h2 style="border-bottom:.2mm solid #888">1. Ausleihen</h2>
<p>Im Jahr 2026 wurden 184 300 Medien ausgeliehen, vier Prozent mehr als im Vorjahr. Besonders gefragt waren Kinderbücher und Hörbücher. Die Zahl der aktiven Leserinnen und Leser stieg auf 9 870.</p>
<table style="margin:3mm 0">${tr(...["Medienart", "2025", "2026", "Veränderung"].map((t) => th(t, "style='border-bottom:.4mm solid #222'")))}${[["Bücher", "121 400", "124 900", "+2,9 %"], ["Hörbücher", "21 700", "25 300", "+16,6 %"], ["Filme", "18 100", "16 200", "−10,5 %"], ["Spiele", "16 000", "17 900", "+11,9 %"]].map((r) => tr(...r.map((c) => td(c, "style='border-bottom:.2mm solid #999'")))).join("")}</table>
<h2 style="border-bottom:.2mm solid #888">2. Veranstaltungen</h2><p>Es fanden 212 Veranstaltungen mit 6 400 Gästen statt. Die Lesenächte für Schulklassen waren innerhalb weniger Tage ausgebucht.</p>
<div style="border:.3mm solid #222;padding:4mm;margin:5mm 0">Neue Öffnungszeiten ab Januar: Montag bis Freitag von 10 bis 19 Uhr, Samstag von 10 bis 15 Uhr.</div>
<h2 style="border-bottom:.2mm solid #888">3. Ausblick</h2><p>Für 2027 ist der Umbau des Lesesaals geplant. Dafür stehen 380 000 Euro bereit. Während der Arbeiten bleibt die Ausleihe im Erdgeschoss geöffnet.</p>`),

  // Everything is filled in already, printed by a program.
  form("no-filled", "tw", "zh-Hant", `<h1>設備借用單</h1><table class="g f">
${tr(td("借用人", "class='c sh'"), td("範例員工"), td("部門", "class='c sh'"), td("行政部"), td("分機", "class='c sh'"), td("2208"))}
${tr(td("設備名稱", "class='c sh'"), td("筆記型電腦（含變壓器）", "colspan='3'"), td("編號", "class='c sh'"), td("NB-0417"))}
${tr(td("借用期間", "class='c sh'"), td("115年11月3日 至 115年11月7日", "colspan='5'"))}${tr(td("用途", "class='c sh'"), td("外部會議簡報使用", "colspan='5'"))}
${tr(td("配件", "class='c sh'"), td("☑ 滑鼠　☑ 電源線　☑ 提包", "colspan='5'"))}${tr(td("歸還狀況", "class='c sh'"), td("115年11月7日歸還，外觀與功能正常。", "colspan='5'"))}</table><p style="margin-top:4mm">列印時間：115/11/09 10:12</p>`),

  // A price list with dotted leaders.
  form("no-menu", "fr", "fr", `<h1>Café du Marché</h1><h2 style="text-align:center">Carte</h2>${[["Soupe à l'oignon", "7,50 €"], ["Salade de chèvre chaud", "9,80 €"], ["Omelette aux herbes", "8,90 €"], ["Quiche du jour", "8,50 €"], ["Steak frites", "16,00 €"], ["Tarte aux pommes", "6,20 €"], ["Café", "2,10 €"]].map(([a, p]) => `<p style="display:flex;margin:0 0 5mm"><span>${a}</span><span style="flex:1;overflow:hidden;white-space:nowrap;margin:0 2mm">${" .".repeat(90)}</span><span>${p}</span></p>`).join("")}<p class="s" style="text-align:center;margin-top:8mm">Prix nets, service compris.</p>`, "", { serif: true, size: "13pt" }),
];
