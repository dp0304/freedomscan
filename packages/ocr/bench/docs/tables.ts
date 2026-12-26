/** Tables of every kind: full grids with merged cells, three-line tables, no lines at all, coloured rows, forms, timetables. */
import { type BenchDoc, esc, money, page, rng } from "./common.ts";

const A4 = { widthMm: 210, heightMm: 297 };
const td = (s: string | number, cls = "", attrs = "") => `<td${cls ? ` class="${cls}"` : ""}${attrs ? ` ${attrs}` : ""}>${esc(s)}</td>`;
const th = (s: string | number, cls = "", attrs = "") => `<th${cls ? ` class="${cls}"` : ""}${attrs ? ` ${attrs}` : ""}>${esc(s)}</th>`;
const tr = (...c: string[]) => `<tr>${c.join("")}</tr>`;

/** 课程表: merged cells in both directions. */
const timetable: BenchDoc = {
  id: "zh-timetable",
  script: "zh-Hans",
  kind: "table",
  ...A4,
  html: page(
    "zh-Hans",
    `<h1>三年级二班课程表</h1><p class="c">2026年春季学期　示例小学</p>
<table class="g t">${tr(th("时间", "c", 'colspan="2"'), ...["星期一", "星期二", "星期三", "星期四", "星期五"].map((d) => th(d, "c")))}
${tr(td("上午", "c", 'rowspan="4"'), td("第一节\n8:20-9:00".replace("\n", " "), "c"), ...["语文", "数学", "语文", "英语", "数学"].map((s) => td(s, "c")))}
${tr(td("第二节 9:10-9:50", "c"), ...["数学", "语文", "英语", "数学", "语文"].map((s) => td(s, "c")))}
${tr(td("第三节 10:20-11:00", "c"), ...["体育", "音乐", "数学", "语文", "美术"].map((s) => td(s, "c")))}
${tr(td("第四节 11:10-11:50", "c"), ...["英语", "科学", "体育", "道德与法治", "英语"].map((s) => td(s, "c")))}
${tr(td("午休 11:50-13:30", "c", 'colspan="7"'))}
${tr(td("下午", "c", 'rowspan="3"'), td("第五节 13:30-14:10", "c"), td("科学", "c"), td("语文", "c"), td("综合实践", "c", 'rowspan="2"'), td("音乐", "c"), td("班会", "c"))}
${tr(td("第六节 14:20-15:00", "c"), td("美术", "c"), td("体育", "c"), td("信息科技", "c"), td("阅读", "c"))}
${tr(td("第七节 15:10-15:50", "c"), td("课后服务", "c", 'colspan="5"'))}
</table><p style="margin-top:5mm">说明：如遇节假日调课，以班主任通知为准。请同学们提前五分钟进入教室。</p>`,
    ".t td,.t th{height:13mm}",
    { serif: false, size: "10.5pt" },
  ),
};

const hantPrices: BenchDoc = {
  id: "hant-prices",
  script: "zh-Hant",
  kind: "table",
  ...A4,
  html: page(
    "zh-Hant",
    `<h1>示範早餐店價目表</h1>
<table class="p">${tr(th("編號"), th("品名"), th("說明"), th("單價", "r"), th("會員價", "r"))}
${[
  ["A01", "原味蛋餅", "現擀餅皮，附醬油膏", "35", "32"],
  ["A02", "起司蛋餅", "加一片切達起司", "45", "41"],
  ["A03", "培根蛋餅", "煙燻培根兩片", "50", "45"],
  ["B01", "鮪魚三明治", "全麥吐司，自製鮪魚沙拉、小黃瓜與番茄", "55", "50"],
  ["B02", "火腿蛋吐司", "可換雜糧吐司 +5 元", "45", "41"],
  ["C01", "鐵板麵", "黑胡椒或蘑菇醬，附荷包蛋", "65", "59"],
  ["C02", "蘿蔔糕", "兩片，蔥花蛋另計", "40", "36"],
  ["D01", "豆漿（中杯）", "無糖、半糖、全糖", "20", "18"],
  ["D02", "鮮奶茶（大杯）", "使用小農鮮乳", "55", "50"],
  ["D03", "美式咖啡", "熱或冰", "40", "36"],
]
  .map((r) => tr(td(r[0]!), td(r[1]!), td(r[2]!), td(r[3]!, "r"), td(r[4]!, "r")))
  .join("")}
</table><p style="margin-top:6mm">營業時間：每日上午5:30至中午12:30，週三公休。電話訂購請提前二十分鐘來電 (00) 1234-0000。</p>
<p>單位為新臺幣元，本價目表自民國115年12月1日起適用。</p>`,
    ".p th{border-top:2px solid #222;border-bottom:1px solid #222}.p tr:last-child td{border-bottom:2px solid #222}",
    { serif: false },
  ),
};

/** Three-line table of a paper, with a caption and running text around it. */
const paperTable: BenchDoc = {
  id: "zh-paper-table",
  script: "zh-Hans",
  kind: "table",
  ...A4,
  html: page(
    "zh-Hans",
    `<h2>3.2 实验结果</h2>
<p class="i">为了比较不同方法在各个场景下的表现，我们在相同的条件下重复了三次实验，并取平均值作为最终结果。表2给出了四种方法在三个数据集上的准确率和平均耗时。</p>
<table class="l"><caption>表2 不同方法的准确率与耗时</caption>
<thead>${tr(th("方法", "", 'rowspan="2"'), th("准确率（%）", "c m", 'colspan="3"'), th("平均耗时（毫秒）", "c", 'rowspan="2"'))}${tr(th("数据集A", "c"), th("数据集B", "c"), th("数据集C", "c"))}</thead>
<tbody>${[
      ["基准方法", "82.4", "79.1", "75.6", "125"],
      ["方法一", "85.7", "83.0", "78.9", "98"],
      ["方法二", "88.2", "84.6", "81.3", "143"],
      ["本文方法", "91.5", "88.9", "86.2", "76"],
    ]
      .map((r) => tr(td(r[0]!), ...r.slice(1).map((v) => td(v, "c"))))
      .join("")}</tbody></table>
<p class="i" style="margin-top:5mm">从表2可以看出，本文方法在三个数据集上都取得了最高的准确率，同时平均耗时最短。与基准方法相比，准确率分别提高了9.1、9.8和10.6个百分点。在数据集C上，由于图像的光照条件变化较大，各方法的准确率都有所下降，但本文方法下降得最少。</p>
<p class="i">此外，方法二虽然准确率较高，但耗时明显增加，不适合在移动设备上使用。</p>
<h2>3.3 消融实验</h2>
<p class="i">为了验证各个模块的作用，我们依次去掉光照校正、边缘增强和后处理三个模块，其他设置保持不变。</p>
<table class="l"><caption>表3 去掉各模块后的准确率（%）</caption><thead>${tr(th("设置"), th("数据集A", "c"), th("数据集B", "c"), th("数据集C", "c"))}</thead><tbody>${[
      ["去掉光照校正", "87.3", "84.0", "77.5"],
      ["去掉边缘增强", "89.9", "87.2", "84.8"],
      ["去掉后处理", "90.6", "88.1", "85.4"],
      ["完整方法", "91.5", "88.9", "86.2"],
    ]
      .map((r) => tr(td(r[0]!), ...r.slice(1).map((v) => td(v, "c"))))
      .join("")}</tbody></table>`,
    ".i{text-indent:2em;text-align:justify}.l{margin:3mm 0}.l caption{padding-bottom:1.5mm;font-size:10pt}.l thead tr:first-child th{border-top:1.6px solid #222}.l .m{border-bottom:1px solid #222}.l thead tr:last-child th,.l thead th[rowspan]{border-bottom:1px solid #222}.l tbody tr:last-child td{border-bottom:1.6px solid #222}",
  ),
};

/** No lines at all; amounts right-aligned; a wrapped description. */
const quotation: BenchDoc = {
  id: "en-quotation",
  script: "en",
  kind: "table",
  ...A4,
  html: page(
    "en",
    `<h1 style="text-align:left">Quotation Q-2026-0417</h1>
<p>Sample Garden Studio, 12 Example Lane, Springfield</p><p style="margin-bottom:6mm">Valid until 30 April 2026</p>
<table class="n">${tr(th("Pos"), th("Description"), th("Qty", "r"), th("Unit price", "r"), th("Total", "r"))}
${[
  [1, "Raised bed, larch wood, 200 x 100 cm, height 45 cm, with weed fleece", 3, 189],
  [2, "Potting soil, peat free, 60 litre bag", 24, 11.9],
  [3, "Drip irrigation set with timer", 1, 148.5],
  [4, "Assembly on site, including removal of packaging material", 6, 58],
  [5, "Delivery", 1, 75],
]
  .map(([p, d, q, u]) => tr(td(p!), td(d!), td(q!, "r"), td(money(u as number), "r"), td(money((q as number) * (u as number)), "r")))
  .join("")}
${tr(td(""), td("Net total"), td(""), td(""), td(money(3 * 189 + 24 * 11.9 + 148.5 + 6 * 58 + 75), "r"))}
</table>
<p style="margin-top:8mm">Prices are in US dollars and do not include sales tax. Work can start two weeks after the order. Please return a signed copy of this quotation to confirm.</p>`,
    ".n td,.n th{padding:1.6mm 2mm}.n td:nth-child(2){width:80mm}",
    { serif: false },
  ),
};

/** Coloured title row with white text and zebra rows, no lines. */
const enZebra: BenchDoc = {
  id: "en-zebra",
  script: "en",
  kind: "table",
  widthMm: 297,
  heightMm: 210,
  html: page(
    "en",
    `<h1>Monthly Energy Report</h1><p class="c" style="margin-bottom:5mm">All values in kilowatt hours unless stated otherwise</p>
<table class="z">${tr(th("Month"), th("Electricity", "r"), th("Heating", "r"), th("Water (m3)", "r"), th("Solar", "r"), th("Balance", "r"), th("Change"))}
${(() => {
  const r = rng(11);
  return ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
    .map((m, i) => {
      const e = Math.round(2800 + r() * 900);
      const h = Math.round(9000 * Math.max(0.05, Math.cos((i / 12) * 2 * Math.PI) * 0.5 + 0.5) + r() * 500);
      const s = Math.round(1500 * (0.55 - Math.cos((i / 12) * 2 * Math.PI) * 0.45) + r() * 100);
      return tr(td(m), td(money(e, 0), "r"), td(money(h, 0), "r"), td((40 + r() * 20).toFixed(1), "r"), td(money(s, 0), "r"), td(money(e + h - s, 0), "r"), td(`${r() > 0.5 ? "+" : "-"}${(r() * 9).toFixed(1)}%`));
    })
    .join("");
})()}</table><p style="margin-top:4mm">Source: meter readings on the first working day of each month.</p>`,
    ".z th{background:#1f4e79;color:#fff}.z tr:nth-child(even) td{background:#dce6f1}.z td,.z th{padding:1.5mm 3mm}",
    { serif: false, size: "10.5pt", padding: "16mm 20mm" },
  ),
};

/** Ruled form with labels and values in cells, merged header cells and check boxes. */
const zhForm: BenchDoc = {
  id: "zh-form",
  script: "zh-Hans",
  kind: "form",
  ...A4,
  html: page(
    "zh-Hans",
    `<h1>志愿者报名表</h1>
<table class="g f">
${tr(td("姓名", "c b"), td("样本一"), td("性别", "c b"), td("女"), td("出生日期", "c b"), td("1998年5月12日"))}
${tr(td("联系电话", "c b"), td("000-1234-5678", "", 'colspan="2"'), td("电子邮箱", "c b"), td("volunteer@example.com", "", 'colspan="2"'))}
${tr(td("通讯地址", "c b"), td("示例市样本区测试路88号3栋1202室", "", 'colspan="5"'))}
${tr(td("学习经历", "c b", 'rowspan="3"'), td("起止时间", "c b", 'colspan="2"'), td("学校名称", "c b", 'colspan="2"'), td("专业", "c b"))}
${tr(td("2014.09-2018.06", "c", 'colspan="2"'), td("示例大学", "c", 'colspan="2"'), td("社会学", "c"))}
${tr(td("2018.09-2021.06", "c", 'colspan="2"'), td("样本师范大学", "c", 'colspan="2"'), td("应用心理学", "c"))}
${tr(td("服务意向", "c b"), td("☑ 图书整理　☐ 活动协助　☑ 儿童阅读　☐ 其他", "", 'colspan="5"'))}
${tr(td("自我介绍", "c b"), td("性格开朗，做事认真细致，曾在社区图书馆服务两年，熟悉图书编目和借阅流程。每周可以安排两个半天参加志愿服务，寒暑假时间更为充裕。", "", 'colspan="5"'))}
${tr(td("审核意见", "c b"), td("同意录用。 经办人：测试员　2026年3月8日", "", 'colspan="5"'))}
</table>`,
    ".f td{height:11mm}.f .b{font-weight:700}.f td{width:16.6%}",
    { size: "11pt" },
  ),
};

const hantForm: BenchDoc = {
  id: "hant-form",
  script: "zh-Hant",
  kind: "form",
  ...A4,
  html: page(
    "zh-Hant",
    `<h1>請假單</h1><p class="r">填表日期：115年3月2日</p>
<table class="g f">
${tr(td("申請人", "c"), td("範例員工"), td("員工編號", "c"), td("E10234"), td("部門", "c"), td("行政部"))}
${tr(td("假別", "c"), td("☐事假　☑特休　☐病假　☐公假　☐婚假　☐喪假　☐其他", "", 'colspan="5"'))}
${tr(td("請假期間", "c"), td("自 115年3月9日 上午9時 起", "", 'colspan="3"'), td("合計", "c", 'rowspan="2"'), td("3日0時", "c", 'rowspan="2"'))}
${tr(td("", "c"), td("至 115年3月11日 下午6時 止", "", 'colspan="3"'))}
${tr(td("事由", "c"), td("家庭旅遊", "", 'colspan="5"'))}
${tr(td("職務代理人", "c"), td("測試同仁", "", 'colspan="2"'), td("代理人簽名", "c"), td("", "", 'colspan="2"'))}
${tr(td("單位主管", "c", 'colspan="2"'), td("人事單位", "c", 'colspan="2"'), td("核准", "c", 'colspan="2"'))}
${tr(td("", "", 'colspan="2" style="height:22mm"'), td("", "", 'colspan="2"'), td("", "", 'colspan="2"'))}
</table>
<p style="margin-top:4mm">注意事項：</p><p data-r="list">1. 請假應於三日前提出，並經單位主管核准。</p><p data-r="list">2. 病假超過三日者，須檢附醫療院所證明。</p>`,
    ".f td{height:11mm}",
    { serif: false },
  ),
};

/** Two small tables next to each other and a bigger one below. */
const deSheet: BenchDoc = {
  id: "de-inventory",
  script: "de",
  kind: "table",
  ...A4,
  html: page(
    "de",
    `<h1>Inventurliste Lager Nord</h1>
<p>Stichtag: 31.12.2026. Alle Beträge in Euro, ohne Umsatzsteuer.</p>
<table class="g">${tr(th("Artikel-Nr."), th("Bezeichnung"), th("Menge", "r"), th("Einheit"), th("Einzelpreis", "r"), th("Wert", "r"))}
${[
  ["10-2001", "Schraube M6 x 40, verzinkt", 1250, "Stück", 0.08],
  ["10-2002", "Mutter M6, selbstsichernd", 1310, "Stück", 0.05],
  ["10-3100", "Kabelbinder 200 mm, schwarz", 40, "Beutel", 3.95],
  ["20-0007", "Akkuschrauber 18 V mit Ladegerät und zwei Akkus", 6, "Stück", 129],
  ["20-0012", "Wasserwaage 60 cm", 9, "Stück", 17.5],
  ["30-1105", "Dichtmasse, grau, 310 ml", 75, "Kartusche", 4.25],
  ["30-1200", "Übergangsstück Ø 50/40", 33, "Stück", 2.1],
]
  .map(([n, b, q, u, p]) => tr(td(n!), td(b!), td((q as number).toLocaleString("de-DE"), "r"), td(u!), td((p as number).toLocaleString("de-DE", { minimumFractionDigits: 2 }), "r"), td(((q as number) * (p as number)).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), "r")))
  .join("")}
${tr(td("Summe", "r", 'colspan="5"'), td((1250 * 0.08 + 1310 * 0.05 + 40 * 3.95 + 6 * 129 + 9 * 17.5 + 75 * 4.25 + 33 * 2.1).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), "r"))}
</table>
<p style="margin-top:6mm">Geprüft durch: Beispielperson A, Beispielperson B</p>`,
    "th{background:#e9e9e9}",
    { serif: false, size: "10pt" },
  ),
};

/** Dense grid of numbers: exam scores. */
const zhScores: BenchDoc = {
  id: "zh-scores",
  script: "zh-Hans",
  kind: "table",
  ...A4,
  html: page(
    "zh-Hans",
    `<h1 style="font-size:16pt">期末考试成绩登记表</h1><p>班级：八年级（3）班　　　考试时间：2026年1月　　　任课教师：示例老师</p>
<table class="g s">${tr(...["学号", "姓名", "语文", "数学", "英语", "物理", "历史", "总分", "名次", "备注"].map((h) => th(h, "c")))}
${(() => {
  const r = rng(5);
  const names = ["甲一", "甲二", "乙一", "乙二", "丙一", "丙二", "丁一", "丁二", "戊一", "戊二", "己一", "己二", "庚一", "庚二", "辛一", "辛二", "壬一", "壬二", "癸一", "癸二", "子一", "子二"];
  const rows = names.map((n, i) => {
    const s = Array.from({ length: 5 }, () => Math.round(60 + r() * 40));
    return { id: `2024${String(i + 1).padStart(3, "0")}`, n, s, t: s.reduce((a, b) => a + b, 0) };
  });
  const rank = rows.map((x) => x.t).sort((a, b) => b - a);
  return rows.map((x, i) => tr(td(x.id, "c"), td(x.n, "c"), ...x.s.map((v) => td(v, "c")), td(x.t, "c"), td(rank.indexOf(x.t) + 1, "c"), td(i === 6 ? "补考" : i === 15 ? "缓考一科" : "", "c"))).join("");
})()}</table>`,
    ".s td,.s th{padding:.9mm 1mm}",
    { size: "10.5pt" },
  ),
};

/** Bus timetable without lines, narrow numeric columns. */
const enBus: BenchDoc = {
  id: "en-bus",
  script: "en",
  kind: "table",
  widthMm: 148,
  heightMm: 210,
  html: page(
    "en",
    `<h1 style="font-size:15pt">Line 7: Central Station - Harbour</h1><p class="c">Monday to Friday, valid from 1 March 2026</p>
<table class="b">${tr(th("Stop"), ...["1", "3", "5", "7", "9", "11"].map((n) => th(n, "r")))}
${["Central Station", "City Hall", "Museum", "Old Bridge", "University", "Hospital", "Market Square", "Lighthouse", "Harbour"]
  .map((s, i) => tr(td(s), ...[0, 1, 2, 3, 4, 5].map((k) => {
    const m = 5 * 60 + 40 + k * 20 + i * 4;
    return td(k === 1 && i === 5 ? "-" : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`, "r");
  })))
  .join("")}</table>
<p style="margin-top:5mm;font-size:9pt">Trips marked with a dash do not stop. No service on public holidays. Bicycles can be taken along after 9:00.</p>`,
    ".b td,.b th{padding:1mm 1.5mm}",
    { serif: false, size: "10pt", padding: "14mm 12mm" },
  ),
};

/** A table without outer vertical lines and with multi-line cells. */
const jaPlan: BenchDoc = {
  id: "ja-plan",
  script: "ja",
  kind: "table",
  ...A4,
  html: page(
    "ja",
    `<h1>研修スケジュール</h1><p>対象：新入職員　　場所：第2会議室</p>
<table class="h">${tr(th("時間"), th("内容"), th("担当"), th("持ち物"))}
${[
  ["9:00～9:30", "受付・資料配布", "総務課", "筆記用具"],
  ["9:30～10:30", "オリエンテーション\n会社の沿革と組織について", "人事課", "なし"],
  ["10:45～12:00", "ビジネスマナー研修\n電話応対、名刺交換、メールの書き方", "外部講師", "配布テキスト"],
  ["12:00～13:00", "昼休み", "", ""],
  ["13:00～15:00", "情報セキュリティ講習\nパスワード管理と個人情報の取り扱い", "情報システム課", "ノートパソコン"],
  ["15:15～16:30", "施設見学", "総務課", "名札"],
]
  .map((r) => tr(td(r[0]!), `<td>${esc(r[1]!).replace("\n", "<br>")}</td>`, td(r[2]!), td(r[3]!)))
  .join("")}</table>
<p style="margin-top:6mm">欠席する場合は、前日の17時までに人事課へ連絡してください。</p>`,
    ".h td,.h th{border-top:1px solid #333;border-bottom:1px solid #333;padding:2mm}.h td+td,.h th+th{border-left:1px solid #333}",
    { serif: false },
  ),
};

export const TABLE_DOCS: BenchDoc[] = [timetable, hantPrices, paperTable, quotation, enZebra, zhForm, hantForm, deSheet, zhScores, enBus, jaPlan];
