/** Invoices and bank statements → workbooks people can go on with: typed values, sums as formulas, doubtful cells marked. */
import type { BankStatement, Found, Invoice, InvoiceCheck, InvoiceCheckId, InvoiceKind, StatementColumn, StatementIssue, StatementRow } from "@freedomscan/ocr";
import { excelDate } from "./cell-value.ts";
import { type CellStyle, cellRef, columnName, type Sheet, type SheetCell, writeWorkbook } from "./workbook.ts";
import { type OfficeLanguage, sheetFont } from "./xlsx.ts";

export interface FinanceXlsxOptions {
  /** Titles and remarks. Default "en". */
  language?: OfficeLanguage;
  title?: string;
}

type Row3 = readonly [en: string, hant: string, hans: string];
const pick = (r: Row3, l: OfficeLanguage): string => r[l === "en" ? 0 : l === "zh-Hant" ? 1 : 2];

const T = {
  summary: ["Invoices", "發票彙總", "发票汇总"],
  lines: ["Items", "明細", "明细"],
  no: ["No.", "序號", "序号"],
  kind: ["Type", "發票類型", "发票类型"],
  code: ["Invoice code", "發票代碼", "发票代码"],
  number: ["Invoice number", "發票號碼", "发票号码"],
  date: ["Date", "開立日期", "开票日期"],
  due: ["Due date", "到期日", "到期日"],
  seller: ["Seller", "賣方名稱", "销售方名称"],
  sellerId: ["Seller tax ID", "賣方統編／稅號", "销售方税号"],
  buyer: ["Buyer", "買方名稱", "购买方名称"],
  buyerId: ["Buyer tax ID", "買方統編／稅號", "购买方税号"],
  subtotal: ["Amount excl. tax", "未稅金額", "不含税金额"],
  tax: ["Tax", "稅額", "税额"],
  total: ["Total incl. tax", "含稅總額", "价税合计"],
  currency: ["Currency", "幣別", "币种"],
  checks: ["To check", "待核對", "待核对"],
  remarks: ["Remarks", "備註", "备注"],
  sum: ["Total", "合計", "合计"],
  item: ["Description", "品名", "项目名称"],
  spec: ["Specification", "規格", "规格型号"],
  unit: ["Unit", "單位", "单位"],
  quantity: ["Quantity", "數量", "数量"],
  unitPrice: ["Unit price", "單價", "单价"],
  amount: ["Amount", "金額", "金额"],
  rate: ["Tax rate", "稅率", "税率"],
  statement: ["Statement", "對帳單", "银行流水"],
  overview: ["Overview", "總覽", "总览"],
  bank: ["Bank", "銀行", "银行"],
  holder: ["Account holder", "戶名", "户名"],
  account: ["Account number", "帳號", "账号"],
  period: ["Period", "期間", "起止日期"],
  opening: ["Opening balance", "期初餘額", "期初余额"],
  closing: ["Closing balance", "期末餘額", "期末余额"],
  debitTotal: ["Money out", "支出合計", "支出合计"],
  creditTotal: ["Money in", "存入合計", "收入合计"],
  rows: ["Transactions", "交易筆數", "交易笔数"],
  flagged: ["Rows to check", "待核對筆數", "待核对笔数"],
  difference: ["Difference", "差額", "差额"],
} satisfies Record<string, Row3>;

const KINDS: Record<InvoiceKind, Row3> = {
  cn_vat_special: ["VAT special invoice", "增值稅專用發票", "增值税专用发票"],
  cn_vat_normal: ["VAT invoice", "增值稅普通發票", "增值税普通发票"],
  cn_digital_special: ["Digital invoice (VAT special)", "數電票（增值稅專用發票）", "数电票（增值税专用发票）"],
  cn_digital_normal: ["Digital invoice", "數電票（普通發票）", "数电票（普通发票）"],
  cn_other: ["Invoice (China)", "其他發票", "其他发票"],
  tw_invoice: ["Uniform invoice", "統一發票", "统一发票"],
  tw_einvoice: ["E-invoice (Taiwan)", "電子發票", "电子发票（台湾）"],
  invoice: ["Invoice", "商業發票", "商业发票"],
  receipt: ["Receipt", "收據", "收据"],
};

const CHECKS: Record<InvoiceCheckId, Row3> = {
  words_match_total: ["Amount in words differs from the total", "大寫金額與總額不符", "大写金额与价税合计不一致"],
  items_match_subtotal: ["Lines do not add up to the amount", "明細金額加總與合計不符", "明细金额之和与合计不符"],
  items_match_tax: ["Line taxes do not add up", "明細稅額加總與合計不符", "明细税额之和与合计不符"],
  subtotal_plus_tax: ["Amount + tax is not the total", "金額加稅額不等於總額", "金额加税额不等于价税合计"],
  tax_matches_rate: ["Tax does not match the rate", "稅額與稅率不符", "税额与税率不符"],
  seller_tax_id: ["Seller tax ID fails its check digit", "賣方統編／稅號檢查碼錯誤", "销售方税号校验位有误"],
  buyer_tax_id: ["Buyer tax ID fails its check digit", "買方統編／稅號檢查碼錯誤", "购买方税号校验位有误"],
  qr_matches_text: ["QR code and print differ", "二維碼與票面不符", "二维码与票面不一致"],
};

const ISSUES: Record<StatementIssue, Row3> = {
  balance_mismatch: ["Balance does not add up", "餘額不符", "余额不符"],
  date_missing: ["No date", "缺少日期", "缺少日期"],
  date_order: ["Date out of order", "日期順序異常", "日期顺序异常"],
  amount_missing: ["No amount", "缺少金額", "缺少金额"],
  direction_unclear: ["In or out unclear", "收支方向不明", "收支方向不明"],
  low_confidence: ["Hard to read", "辨識不清", "识别不清"],
};

const COLUMNS: Record<StatementColumn, Row3> = {
  date: ["Date", "交易日期", "交易日期"],
  time: ["Time", "時間", "时间"],
  valueDate: ["Value date", "起息日", "起息日"],
  summary: ["Description", "摘要", "摘要"],
  counterparty: ["Counterparty", "對方戶名", "对方户名"],
  counterpartyAccount: ["Counterparty account", "對方帳號", "对方账号"],
  memo: ["Memo", "備註", "附言"],
  reference: ["Reference", "交易序號", "流水号"],
  debit: ["Money out", "支出", "支出"],
  credit: ["Money in", "存入", "收入"],
  amount: ["Amount", "金額", "金额"],
  direction: ["In/out", "借貸", "借贷"],
  balance: ["Balance", "餘額", "余额"],
  currency: ["Currency", "幣別", "币种"],
  branch: ["Branch", "分行", "网点"],
  other: ["Other", "其他", "其他"],
};

const MONEY = "#,##0.00";
const WHOLE = "#,##0";
/** Light yellow: read with doubt. Light red: does not add up. */
const DOUBT = "FFF2CC";
const WRONG = "F8CBAD";
const HEAD: CellStyle = { bold: true, fill: "E7EDF5", align: "center", valign: "center", wrap: true, border: { top: true, right: true, bottom: true, left: true } };
const GRID: CellStyle = { valign: "center", border: { top: true, right: true, bottom: true, left: true } };

const header = (titles: readonly string[]): SheetCell[] => titles.map((value) => ({ value, style: HEAD }));

function dateCell(iso: string | undefined, style: CellStyle): SheetCell {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? { value: excelDate(+m[1]!, +m[2]!, +m[3]!), style: { ...style, format: "yyyy-mm-dd", align: "center" } } : { value: iso ?? "", style };
}

/** Yen, won and New Taiwan dollars have no cents. */
const moneyFormat = (currency: string, ...values: (number | undefined)[]): string =>
  /^(JPY|KRW|TWD|VND)$/.test(currency) && values.every((v) => v === undefined || Number.isInteger(v)) ? WHOLE : MONEY;

export async function invoicesToXlsx(list: readonly Invoice[], opts: FinanceXlsxOptions = {}): Promise<Uint8Array> {
  const l = opts.language ?? "en";
  const t = (k: keyof typeof T) => pick(T[k], l);
  const doubt = (f: Found<unknown> | undefined): CellStyle => (f && f.confidence < 0.8 ? { ...GRID, fill: DOUBT } : GRID);
  const text = (f: Found<string> | undefined): SheetCell => ({ value: f?.value ?? "", style: { ...doubt(f), wrap: true } });
  const number = (f: Found<number> | undefined, format: string, bad: boolean): SheetCell => ({ ...(f ? { value: f.value } : {}), style: { ...doubt(f), format, align: "right", ...(bad ? { fill: WRONG } : {}) } });
  const rows: SheetCell[][] = [
    header([t("no"), t("kind"), t("code"), t("number"), t("date"), t("seller"), t("sellerId"), t("buyer"), t("buyerId"), t("subtotal"), t("tax"), t("total"), t("currency"), t("checks"), t("remarks")]),
  ];
  list.forEach((v, i) => {
    const failed = new Set(v.checks.filter((c) => !c.ok).map((c) => c.id));
    const money = moneyFormat(v.currency, v.subtotal?.value, v.tax?.value, v.total?.value);
    const bad = (...ids: InvoiceCheckId[]) => ids.some((id) => failed.has(id));
    rows.push([
      { value: i + 1, style: { ...GRID, align: "center" } },
      { value: pick(KINDS[v.kind], l), style: GRID },
      text(v.code),
      text(v.number),
      dateCell(v.date?.value, doubt(v.date)),
      text(v.seller.name),
      { ...text(v.seller.taxId), ...(bad("seller_tax_id") ? { style: { ...GRID, fill: WRONG } } : {}) },
      text(v.buyer.name),
      { ...text(v.buyer.taxId), ...(bad("buyer_tax_id") ? { style: { ...GRID, fill: WRONG } } : {}) },
      number(v.subtotal, money, bad("items_match_subtotal", "subtotal_plus_tax")),
      number(v.tax, money, bad("items_match_tax", "subtotal_plus_tax", "tax_matches_rate")),
      number(v.total, money, bad("words_match_total", "subtotal_plus_tax", "qr_matches_text")),
      { value: v.currency, style: { ...GRID, align: "center" } },
      { value: v.checks.filter((c) => !c.ok).map((c) => describe(c, l)).join("\n"), style: { ...GRID, wrap: true } },
      text(v.remarks),
    ]);
  });
  const last = rows.length;
  // One line of totals per currency: adding dollars to yuan helps nobody.
  const currencies = [...new Set(list.map((v) => v.currency))];
  const foot = (currency: string): SheetCell[] => {
    const own = list.filter((v) => v.currency === currency);
    const sum = (key: "subtotal" | "tax" | "total", c: number): SheetCell => {
      const col = columnName(c);
      const range = `${col}2:${col}${last}`;
      return {
        value: Math.round(own.reduce((s, v) => s + (v[key]?.value ?? 0), 0) * 100) / 100,
        formula: currencies.length === 1 ? `SUM(${range})` : `SUMIF(M2:M${last},"${currency}",${range})`,
        style: { ...GRID, bold: true, format: moneyFormat(currency, ...own.map((v) => v[key]?.value)), align: "right" },
      };
    };
    const blank = (): SheetCell => ({ style: { ...GRID, bold: true } });
    return [{ value: t("sum"), style: { ...GRID, bold: true, align: "center" } }, ...Array.from({ length: 8 }, blank), sum("subtotal", 9), sum("tax", 10), sum("total", 11), { value: currency, style: { ...GRID, bold: true, align: "center" } }, blank(), blank()];
  };
  if (list.length) rows.push(...currencies.map(foot));
  const summary: Sheet = {
    name: t("summary"),
    rows,
    widths: [6, 24, 15, 24, 12, 32, 22, 32, 22, 15, 13, 15, 9, 34, 26],
    freeze: { rows: 1 },
    landscape: true,
    ...(list.length ? { filter: [0, 0, last - 1, 14] as [number, number, number, number] } : {}),
  };
  const items: SheetCell[][] = [header([t("number"), t("date"), t("seller"), t("item"), t("spec"), t("unit"), t("quantity"), t("unitPrice"), t("amount"), t("rate"), t("tax"), t("currency")])];
  for (const v of list) {
    for (const it of v.items) {
      const style: CellStyle = it.confidence < 0.8 ? { ...GRID, fill: DOUBT } : GRID;
      const num = (n: number | undefined, format: string): SheetCell => ({ ...(n === undefined ? {} : { value: n }), style: { ...style, format, align: "right" } });
      const money = moneyFormat(v.currency, it.amount, it.tax);
      items.push([
        { value: v.number?.value ?? "", style },
        dateCell(v.date?.value, style),
        { value: v.seller.name?.value ?? "", style: { ...style, wrap: true } },
        { value: it.name, style: { ...style, wrap: true } },
        { value: it.spec ?? "", style },
        { value: it.unit ?? "", style: { ...style, align: "center" } },
        num(it.quantity, it.quantity !== undefined && !Number.isInteger(it.quantity) ? "0.####" : "0"),
        num(it.unitPrice, it.unitPrice !== undefined && Math.abs(it.unitPrice * 100 - Math.round(it.unitPrice * 100)) > 1e-6 ? "#,##0.00######" : money),
        num(it.amount, money),
        it.taxRate === undefined ? { value: it.taxNote ?? "", style: { ...style, align: "right" } } : it.taxNote ? { value: it.taxNote, style: { ...style, align: "right" } } : num(it.taxRate, Number.isInteger(Math.round(it.taxRate * 1e6) / 1e4) ? "0%" : "0.0#%"),
        num(it.tax, money),
        { value: v.currency, style: { ...style, align: "center" } },
      ]);
    }
  }
  const sheets = [summary, ...(items.length > 1 ? [{ name: t("lines"), rows: items, widths: [24, 12, 30, 36, 16, 8, 11, 14, 15, 9, 13, 9], freeze: { rows: 1 }, landscape: true } satisfies Sheet] : [])];
  return writeWorkbook(sheets, { font: sheetFont([l]), ...(opts.title ? { title: opts.title } : {}) });
}

function describe(c: InvoiceCheck, l: OfficeLanguage): string {
  const s = (v: number | string | undefined) => (typeof v === "number" ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v);
  const head = pick(CHECKS[c.id], l);
  return c.expected !== undefined && c.actual !== undefined && c.id !== "seller_tax_id" && c.id !== "buyer_tax_id" ? `${head} (${s(c.expected)} ≠ ${s(c.actual)})` : head;
}

/** Columns of the export in a fixed order; those that no row fills are left out. */
const ORDER: { key: StatementColumn; width: number; get: (r: StatementRow) => string | number | undefined }[] = [
  { key: "date", width: 12, get: (r) => r.date },
  { key: "time", width: 10, get: (r) => r.time },
  { key: "summary", width: 24, get: (r) => r.summary },
  { key: "counterparty", width: 26, get: (r) => r.counterparty },
  { key: "counterpartyAccount", width: 24, get: (r) => r.counterpartyAccount },
  { key: "memo", width: 26, get: (r) => r.memo },
  { key: "reference", width: 18, get: (r) => r.reference },
  { key: "currency", width: 9, get: (r) => r.currency },
  { key: "debit", width: 15, get: (r) => r.debit },
  { key: "credit", width: 15, get: (r) => r.credit },
  { key: "balance", width: 16, get: (r) => r.balance },
];

export async function statementsToXlsx(list: readonly BankStatement[], opts: FinanceXlsxOptions = {}): Promise<Uint8Array> {
  const l = opts.language ?? "en";
  const t = (k: keyof typeof T) => pick(T[k], l);
  const sheets: Sheet[] = [];
  if (list.length > 1) {
    const rows: SheetCell[][] = [header([t("no"), t("bank"), t("holder"), t("account"), t("currency"), t("period"), t("opening"), t("debitTotal"), t("creditTotal"), t("closing"), t("rows"), t("flagged")])];
    list.forEach((s, i) => {
      const money: CellStyle = { ...GRID, format: MONEY, align: "right" };
      const cell = (v: string | number | undefined, style: CellStyle = GRID): SheetCell => ({ ...(v === undefined ? {} : { value: v }), style });
      rows.push([
        cell(i + 1, { ...GRID, align: "center" }),
        cell(s.bank?.value),
        cell(s.holder?.value),
        cell(s.account?.value),
        cell(s.currency, { ...GRID, align: "center" }),
        cell(periodOf(s)),
        cell(s.openingBalance?.value, money),
        cell(s.totals.debit, money),
        cell(s.totals.credit, money),
        cell(s.closingBalance?.value, money),
        cell(s.rows.length, { ...GRID, align: "right" }),
        cell(s.flagged, { ...GRID, align: "right", ...(s.flagged ? { fill: WRONG } : {}) }),
      ]);
    });
    sheets.push({ name: t("overview"), rows, widths: [6, 22, 18, 26, 9, 26, 16, 16, 16, 16, 12, 12], freeze: { rows: 1 }, landscape: true });
  }
  list.forEach((s, i) => sheets.push(statementSheet(s, l, list.length > 1 ? `${s.bank?.value ?? t("statement")} ${s.account?.value.replace(/\s/g, "").slice(-4) ?? i + 1}` : t("statement"))));
  if (!sheets.length) sheets.push({ name: t("statement"), rows: [] });
  return writeWorkbook(sheets, { font: sheetFont([l]), ...(opts.title ? { title: opts.title } : {}) });
}

const periodOf = (s: BankStatement): string => [s.periodStart?.value, s.periodEnd?.value].filter(Boolean).join(" – ");

function statementSheet(s: BankStatement, l: OfficeLanguage, name: string): Sheet {
  const t = (k: keyof typeof T) => pick(T[k], l);
  const rows: (SheetCell | undefined)[][] = [];
  const info = (label: string, value: string | number | undefined) => {
    if (value === undefined || value === "") return;
    rows.push([{ value: label, style: { bold: true } }, undefined, { value, style: typeof value === "number" ? { format: MONEY, align: "left" } : {} }]);
  };
  info(t("bank"), s.bank?.value);
  info(t("holder"), s.holder?.value);
  info(t("account"), s.account?.value);
  info(t("currency"), s.currency);
  info(t("period"), periodOf(s));
  info(t("opening"), s.openingBalance?.value);
  info(t("closing"), s.closingBalance?.value);
  if (rows.length) rows.push([]);
  const cols = ORDER.filter((c) => c.key === "debit" || c.key === "credit" || s.rows.some((r) => c.get(r) !== undefined && c.get(r) !== ""));
  const at = (key: StatementColumn) => cols.findIndex((c) => c.key === key);
  const head = rows.length;
  const checked = at("balance") >= 0;
  rows.push(header([...cols.map((c) => pick(COLUMNS[c.key], l)), ...(checked ? [t("difference")] : []), t("checks")]));
  const [D, C, B] = [at("debit"), at("credit"), at("balance")];
  const step = s.order === "oldest_first" ? -1 : 1; // where the row before in time is
  s.rows.forEach((r, i) => {
    const y = rows.length;
    const wrong = r.issues.includes("balance_mismatch");
    const base: CellStyle = r.issues.length ? { ...GRID, fill: wrong ? WRONG : DOUBT } : GRID;
    const cells: SheetCell[] = cols.map((c) => {
      const v = c.get(r);
      if (c.key === "date") return dateCell(r.date, base);
      if (c.key === "debit" || c.key === "credit" || c.key === "balance") return { ...(typeof v === "number" ? { value: v } : {}), style: { ...base, format: MONEY, align: "right" } };
      return { value: v ?? "", style: { ...base, wrap: true } };
    });
    if (checked) {
      // balance − (balance before + in − out): stays live when the user corrects a number.
      const other = s.rows[i + step];
      const before = other?.balance ?? (other ? undefined : s.openingBalance?.value);
      const ref = other ? cellRef(y + step, B) : before !== undefined ? String(before) : "";
      const diff = r.balance !== undefined && before !== undefined ? Math.round((r.balance - before - (r.credit ?? 0) + (r.debit ?? 0)) * 100) / 100 : undefined;
      cells.push(diff === undefined || !ref ? { style: base } : { value: diff, formula: `ROUND(${cellRef(y, B)}-${ref}-${cellRef(y, C)}+${cellRef(y, D)},2)`, style: { ...base, format: `${MONEY};-${MONEY};"–"`, align: "right" } });
    }
    cells.push({ value: r.issues.map((x) => pick(ISSUES[x], l)).join(l === "en" ? ", " : "、"), style: { ...base, wrap: true } });
    rows.push(cells);
  });
  const first = head + 1;
  const end = rows.length;
  if (s.rows.length) {
    const sum = (c: number, value: number): SheetCell => ({ value: Math.round(value * 100) / 100, formula: `SUM(${columnName(c)}${first + 1}:${columnName(c)}${end})`, style: { ...GRID, bold: true, format: MONEY, align: "right" } });
    const foot: SheetCell[] = cols.map((_, i) => (i === D ? sum(i, s.totals.debit) : i === C ? sum(i, s.totals.credit) : i === 0 ? { value: t("sum"), style: { ...GRID, bold: true, align: "center" } } : { style: { ...GRID, bold: true } }));
    rows.push([...foot, ...(checked ? [{ style: GRID }] : []), { style: GRID }]);
  }
  return {
    name,
    rows,
    widths: [...cols.map((c) => c.width), ...(checked ? [13] : []), 26],
    freeze: { rows: first },
    landscape: true,
    ...(s.rows.length ? { filter: [head, 0, end - 1, cols.length - 1 + (checked ? 2 : 1)] as [number, number, number, number] } : {}),
  };
}
