/** Bank statements of invented banks: debit/credit columns, signed amounts, a 借/貸 mark, several pages. */
import { type BenchDoc, cents, esc, money, page, rng } from "./common.ts";

export interface StatementTruth {
  bank: string;
  /** Account number as printed (possibly masked). */
  account: string;
  currency: string;
  periodStart: string;
  periodEnd: string;
  opening?: number;
  closing: number;
  /** All pages of the group. */
  rows: { date: string; debit?: number; credit?: number; balance: number; summary: string; counterparty?: string }[];
}

interface Tx {
  date: string;
  time: string;
  summary: string;
  party: string;
  account: string;
  /** Signed. */
  amount: number;
  balance: number;
}

/** Invented movements with a running balance. */
function movements(seed: number, n: number, start: number, year: number, month: number, kinds: [summary: string, party: string, low: number, high: number, sign: 1 | -1][], digits = 2): Tx[] {
  const r = rng(seed);
  const out: Tx[] = [];
  let bal = start;
  let day = 1;
  for (let i = 0; i < n; i++) {
    day = Math.min(28, day + Math.floor(r() * ((28 - day) / Math.max(1, n - i)) * 2));
    const [summary, party, low, high, sign] = kinds[Math.floor(r() * kinds.length)]!;
    let amount = low + r() * (high - low);
    amount = digits ? cents(amount) : Math.round(amount);
    if (sign < 0 && amount > bal) amount = digits ? cents(bal * 0.3) : Math.round(bal * 0.3);
    bal = cents(bal + sign * amount);
    const p2 = (v: number) => String(v).padStart(2, "0");
    out.push({
      date: `${year}-${p2(month)}-${p2(day)}`,
      time: `${p2(8 + Math.floor(r() * 12))}:${p2(Math.floor(r() * 60))}:${p2(Math.floor(r() * 60))}`,
      summary,
      party,
      account: `6200 **** ${String(1000 + Math.floor(r() * 9000))}`,
      amount: sign * amount,
      balance: bal,
    });
  }
  return out;
}

const rowsOf = (tx: readonly Tx[], party = true): StatementTruth["rows"] =>
  tx.map((t) => ({ date: t.date, ...(t.amount < 0 ? { debit: -t.amount } : { credit: t.amount }), balance: t.balance, summary: t.summary, ...(party ? { counterparty: t.party } : {}) }));

const zhKinds: [string, string, number, number, 1 | -1][] = [
  ["消费", "示例超市连锁有限公司", 20, 400, -1],
  ["消费", "样本咖啡馆", 18, 90, -1],
  ["转账", "测试甲", 100, 3000, -1],
  ["工资", "示例科技有限公司", 9000, 15000, 1],
  ["转账", "测试乙", 200, 2500, 1],
  ["快捷支付", "示例网络支付平台", 10, 800, -1],
  ["水电费", "示例市供电公司", 80, 420, -1],
  ["结息", "", 1, 9, 1],
];

/** 借方/贷方 columns, full grid, two pages with repeated titles. */
const zhDebitCredit: BenchDoc[] = (() => {
  const tx = movements(21, 44, 18234.56, 2026, 3, zhKinds);
  const cut = 24;
  const head = `<tr>${["交易日期", "交易时间", "摘要", "对方户名", "对方账号", "借方发生额", "贷方发生额", "账户余额"].map((h) => `<th class="c">${h}</th>`).join("")}</tr>`;
  const row = (t: Tx) =>
    `<tr><td class="c">${t.date}</td><td class="c">${t.time}</td><td>${t.summary}</td><td>${t.party}</td><td>${t.party ? t.account : ""}</td><td class="r">${t.amount < 0 ? money(-t.amount) : ""}</td><td class="r">${t.amount > 0 ? money(t.amount) : ""}</td><td class="r">${money(t.balance)}</td></tr>`;
  const expect: StatementTruth = { bank: "示例商业银行", account: "6200000012345678901", currency: "CNY", periodStart: "2026-03-01", periodEnd: "2026-03-31", opening: 18234.56, closing: tx[tx.length - 1]!.balance, rows: rowsOf(tx) };
  const out = cents(-tx.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0));
  const inn = cents(tx.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0));
  return [tx.slice(0, cut), tx.slice(cut)].map((part, i) => ({
    id: `zh-bank-a-${i + 1}`,
    group: "zh-bank-a",
    script: "zh-Hans",
    kind: "statement",
    widthMm: 297,
    heightMm: 210,
    html: page(
      "zh-Hans",
      `${i === 0 ? `<h1>示例商业银行个人账户交易明细</h1><div class="m"><p>户名：测试用户</p><p>账号：6200000012345678901</p><p>币种：人民币</p><p>起止日期：2026-03-01 至 2026-03-31</p></div><p>期初余额：18,234.56</p>` : ""}
<table class="g">${head}${part.map(row).join("")}</table>
${i === 1 ? `<div class="m" style="margin-top:3mm"><p>借方合计：${money(out)}</p><p>贷方合计：${money(inn)}</p><p>期末余额：${money(expect.closing)}</p></div>` : ""}
<div class="bottom c" data-r="pageNumber">第 ${i + 1} 页 / 共 2 页</div>`,
      ".g td,.g th{padding:.75mm 1.2mm;font-size:8.5pt}.m{display:flex;justify-content:space-between}h1{font-size:15pt;margin-bottom:3mm}p{margin:0 0 1mm}",
      { serif: false, size: "9.5pt", padding: "12mm 12mm" },
    ),
    ...(i === 0 ? { expect } : {}),
  }));
})();

/** Signed amounts, only horizontal hair lines, newest first, counterparty wrapped under the summary. */
const zhSigned: BenchDoc = (() => {
  const tx = movements(77, 22, 5210.4, 2026, 5, zhKinds).reverse();
  return {
    id: "zh-bank-b",
    script: "zh-Hans",
    kind: "statement",
    widthMm: 210,
    heightMm: 297,
    html: page(
      "zh-Hans",
      `<h1 style="text-align:left;font-size:16pt">样本银行　交易流水</h1><p>客户姓名：测试用户　　卡号：6200 0000 **** 4321</p><p>查询期间：2026年05月01日－2026年05月31日　　币别：人民币CNY</p>
<table class="h">${`<tr><th>记账日期</th><th class="r">交易金额</th><th class="r">联机余额</th><th>交易摘要</th><th>对手信息</th></tr>`}
${tx.map((t) => `<tr><td>${t.date.replace(/-/g, "")}</td><td class="r">${t.amount > 0 ? "+" : "-"}${money(Math.abs(t.amount))}</td><td class="r">${money(t.balance)}</td><td>${t.summary}</td><td>${t.party}${t.party ? `<br>${t.account}` : ""}</td></tr>`).join("")}</table>`,
      ".h{margin-top:4mm}.h th{border-top:1px solid #333;border-bottom:1px solid #333;background:#f1f1f1}.h td{border-bottom:1px solid #ccc;padding:1mm 1.6mm;font-size:9pt;line-height:1.3}p{margin:0 0 1mm}",
      { serif: false, size: "10pt", padding: "14mm 14mm" },
    ),
    expect: { bank: "样本银行", account: "6200 0000 **** 4321", currency: "CNY", periodStart: "2026-05-01", periodEnd: "2026-05-31", closing: tx[0]!.balance, rows: rowsOf(tx) } satisfies StatementTruth,
  };
})();

/** Taiwan passbook-like statement: 支出 / 存入, whole dollars, ROC dates. */
const hantBank: BenchDoc = (() => {
  const tx = movements(
    9,
    20,
    63250,
    2026,
    10,
    [
      ["ATM提款", "", 1000, 9000, -1],
      ["轉帳支出", "範例社區管委會", 800, 5200, -1],
      ["薪資轉入", "樣本出版有限公司", 38000, 52000, 1],
      ["代繳電費", "示範電力公司", 600, 2400, -1],
      ["轉帳存入", "測試丙", 500, 8000, 1],
      ["信用卡款", "範例銀行信用卡", 1500, 12000, -1],
    ],
    0,
  );
  const roc = (d: string) => `${Number(d.slice(0, 4)) - 1911}/${d.slice(5, 7)}/${d.slice(8)}`;
  return {
    id: "hant-bank",
    script: "zh-Hant",
    kind: "statement",
    widthMm: 210,
    heightMm: 297,
    html: page(
      "zh-Hant",
      `<h1>範例銀行綜合存款對帳單</h1><div class="m"><p>戶名：測試客戶</p><p>帳號：000-123-456789</p></div><div class="m"><p>對帳期間：115/10/01～115/10/31</p><p>幣別：新臺幣（TWD）</p></div>
<table class="t"><tr><th>交易日</th><th>摘要</th><th class="r">支出金額</th><th class="r">存入金額</th><th class="r">餘額</th><th>備註</th></tr>
<tr><td>115/10/01</td><td>上期結餘</td><td></td><td></td><td class="r">63,250</td><td></td></tr>
${tx.map((t) => `<tr><td>${roc(t.date)}</td><td>${t.summary}</td><td class="r">${t.amount < 0 ? money(-t.amount, 0) : ""}</td><td class="r">${t.amount > 0 ? money(t.amount, 0) : ""}</td><td class="r">${money(t.balance, 0)}</td><td>${t.party}</td></tr>`).join("")}</table>
<p style="margin-top:4mm">本期結餘：${money(tx[tx.length - 1]!.balance, 0)} 元。如有疑問，請於收到對帳單後三十日內與本行聯繫。</p>`,
      ".m{display:flex;justify-content:space-between}.t{margin-top:3mm}.t th{border-top:1.5px solid #222;border-bottom:1.5px solid #222}.t td{border-bottom:1px dotted #aaa}",
      { serif: false, size: "10.5pt" },
    ),
    expect: { bank: "範例銀行", account: "000-123-456789", currency: "TWD", periodStart: "2026-10-01", periodEnd: "2026-10-31", opening: 63250, closing: tx[tx.length - 1]!.balance, rows: rowsOf(tx) } satisfies StatementTruth,
  };
})();

/** English current account: money out / money in, dates only on the first row of a day, no lines. */
const enBank: BenchDoc = (() => {
  const tx = movements(33, 26, 2410.75, 2026, 2, [
    ["Card payment", "Corner Market", 5, 60, -1],
    ["Direct debit", "Example Energy", 40, 130, -1],
    ["Salary", "Sample Office Ltd", 2200, 2900, 1],
    ["Transfer from", "T Tester", 20, 300, 1],
    ["Standing order", "Rent, Flat 2", 700, 950, -1],
    ["Contactless", "City Transport", 2, 9, -1],
  ]);
  const day = (d: string) => `${Number(d.slice(8))} ${["Jan", "Feb", "Mar"][Number(d.slice(5, 7)) - 1]}`;
  return {
    id: "en-bank",
    script: "en",
    kind: "statement",
    widthMm: 210,
    heightMm: 297,
    html: page(
      "en",
      `<h1 style="text-align:left">Example Bank</h1><h2 style="margin-top:0">Your current account statement</h2><div class="m"><p>1 February 2026 to 28 February 2026</p><p>Sort code 00-00-00 &nbsp; Account number 12345678</p></div>
<table class="t"><tr><th>Date</th><th>Description</th><th class="r">Money out (£)</th><th class="r">Money in (£)</th><th class="r">Balance (£)</th></tr>
<tr><td>1 Feb</td><td>Opening balance</td><td></td><td></td><td class="r">2,410.75</td></tr>
${tx.map((t, i) => `<tr><td>${i && tx[i - 1]!.date === t.date ? "" : day(t.date)}</td><td>${t.summary} ${esc(t.party)}</td><td class="r">${t.amount < 0 ? money(-t.amount) : ""}</td><td class="r">${t.amount > 0 ? money(t.amount) : ""}</td><td class="r">${money(t.balance)}</td></tr>`).join("")}
<tr><td>28 Feb</td><td>Closing balance</td><td></td><td></td><td class="r">${money(tx[tx.length - 1]!.balance)}</td></tr></table>
<div class="bottom" data-r="footer" style="font-size:8pt">Example Bank plc. This is an invented document for testing.</div>`,
      ".m{display:flex;justify-content:space-between}.t{margin-top:3mm}.t th{border-bottom:1.4px solid #222}.t td{padding:.9mm 1.6mm}",
      { serif: false, size: "10pt" },
    ),
    expect: { bank: "Example Bank", account: "12345678", currency: "GBP", periodStart: "2026-02-01", periodEnd: "2026-02-28", opening: 2410.75, closing: tx[tx.length - 1]!.balance, rows: rowsOf(tx, false).map((r, i) => ({ ...r, summary: `${tx[i]!.summary} ${tx[i]!.party}` })) } satisfies StatementTruth,
  };
})();

/** One amount column with a 借/贷 mark, business account, ruled. */
const zhDirection: BenchDoc = (() => {
  const tx = movements(55, 18, 250000, 2026, 4, [
    ["货款", "样本贸易有限公司", 5000, 60000, 1],
    ["付款", "示例物流有限公司", 800, 9000, -1],
    ["税费", "示例市税务局", 1000, 12000, -1],
    ["手续费", "", 5, 50, -1],
    ["代发工资", "", 30000, 60000, -1],
  ]);
  return {
    id: "zh-bank-c",
    script: "zh-Hans",
    kind: "statement",
    widthMm: 297,
    heightMm: 210,
    html: page(
      "zh-Hans",
      `<h1>测试银行股份有限公司对账单</h1><div class="m"><p>单位名称：示例设备制造有限公司</p><p>账号：1100 0000 0000 1234 567</p><p>币种：人民币</p></div><div class="m" style="margin-bottom:2mm"><p>对账期间：2026/04/01—2026/04/30</p><p>上期余额：250,000.00</p></div>
<table class="g"><tr>${["日期", "凭证号", "摘要", "对方单位", "借/贷", "发生额", "余额"].map((h) => `<th class="c">${h}</th>`).join("")}</tr>
${tx.map((t, i) => `<tr><td class="c">${t.date.replace(/-/g, "/")}</td><td class="c">${String(20260 + i * 7).padStart(8, "0")}</td><td>${t.summary}</td><td>${t.party}</td><td class="c">${t.amount < 0 ? "借" : "贷"}</td><td class="r">${money(Math.abs(t.amount))}</td><td class="r">${money(t.balance)}</td></tr>`).join("")}</table>`,
      ".m{display:flex;justify-content:space-between}.g td,.g th{padding:1mm 1.6mm}p{margin:0 0 1mm}",
      { size: "10.5pt", padding: "14mm 16mm" },
    ),
    expect: { bank: "测试银行股份有限公司", account: "1100 0000 0000 1234 567", currency: "CNY", periodStart: "2026-04-01", periodEnd: "2026-04-30", opening: 250000, closing: tx[tx.length - 1]!.balance, rows: rowsOf(tx) } satisfies StatementTruth,
  };
})();

export const STATEMENT_DOCS: BenchDoc[] = [...zhDebitCredit, zhSigned, hantBank, enBank, zhDirection];
