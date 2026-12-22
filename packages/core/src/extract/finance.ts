/**
 * Invoices, bills, bank statements and pay stubs (App. A). Periods are ISO 8601 intervals
 * ("2026-10-15/2026-11-13") or months ("2026-11").
 */
import type { Field } from "@freedomscan/schema";
import {
  best,
  cleanName,
  dateParser,
  datesIn,
  firstDate,
  idParser,
  labeled,
  labelRe,
  makeField,
  moneyParser,
  textParser,
  type Ctx,
  type Found,
} from "./shared.ts";
import { findTotal, findVendor } from "./receipt.ts";
import { addDays, isValidYmd, toIso } from "../util/dates.ts";
import { titleCaseIfShouting } from "../util/text.ts";
import type { DocLine } from "../util/ocr.ts";

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

const CONNECTOR = /^\s*(?:-|–|—|~|～|〜|to|through|thru|until|till|至|到|迄|から|부터|~|au|bis(?:\s+zum)?|al|hasta|a|ate|até|dal|vom|du)?\s*$/i;

/** A date range or a month inside `text` starting at `from`. */
export function parsePeriod(ctx: Ctx, text: string, from = 0): { value: string; start: number; end: number } | null {
  const seg = text.slice(from);
  // "10/15 - 11/13/2026" (first date without a year)
  const us = /(\d{1,2})\/(\d{1,2})\s*[-–~]\s*(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/.exec(seg);
  if (us) {
    const y2 = us[5]!.length === 2 ? 2000 + +us[5]! : +us[5]!;
    const [m1, d1, m2, d2] = ctx.order === "MDY" ? [+us[1]!, +us[2]!, +us[3]!, +us[4]!] : [+us[2]!, +us[1]!, +us[4]!, +us[3]!];
    const y1 = m1 > m2 ? y2 - 1 : y2;
    if (isValidYmd(y1, m1, d1) && isValidYmd(y2, m2, d2)) {
      return { value: `${toIso(y1, m1, d1)}/${toIso(y2, m2, d2)}`, start: from + us.index, end: from + us.index + us[0].length };
    }
  }
  const dates = datesIn(ctx, text).filter((d) => d.start >= from && d.precision === "day");
  for (let i = 0; i + 1 < dates.length; i++) {
    const a = dates[i]!;
    const b = dates[i + 1]!;
    if (CONNECTOR.test(text.slice(a.end, b.start).replace(/[()（）]/g, ""))) {
      const [s, e] = a.iso <= b.iso ? [a.iso, b.iso] : [b.iso, a.iso];
      return { value: `${s}/${e}`, start: a.start, end: b.end };
    }
  }
  if (dates.length >= 1) {
    const a = dates[0]!;
    // "2026年10月15日～11月13日" / "2026/10/15～11/13": the end date inherits the year.
    const tail = /^\s*(?:[-–~～〜至到]|から)\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})\s*日?/.exec(text.slice(a.end));
    if (tail) {
      const y = +a.iso.slice(0, 4);
      const m = +tail[1]!;
      const d = +tail[2]!;
      const y2 = m < +a.iso.slice(5, 7) ? y + 1 : y;
      if (isValidYmd(y2, m, d)) return { value: `${a.iso}/${toIso(y2, m, d)}`, start: a.start, end: a.end + tail[0].length };
    }
  }
  const months = datesIn(ctx, text, true).filter((d) => d.start >= from && d.precision === "month");
  if (months[0]) return { value: months[0].iso, start: months[0].start, end: months[0].end };
  return null;
}

export function findPeriod(ctx: Ctx, labels: RegExp, opts: { beginLabels?: RegExp; endLabels?: RegExp } = {}): Found<string> | undefined {
  const viaLabel = best(labeled(ctx, labels, (text, _line, from) => parsePeriod(ctx, text, from), { below: 1 }));
  if (viaLabel) return viaLabel;
  if (opts.beginLabels && opts.endLabels) {
    const b = best(labeled(ctx, opts.beginLabels, dateParser(ctx), { below: 1 }));
    const e = best(labeled(ctx, opts.endLabels, dateParser(ctx), { below: 1 }));
    if (b && e && b.value <= e.value) return { value: `${b.value}/${e.value}`, conf: Math.min(b.conf, e.conf), spans: [...b.spans, ...e.spans] };
  }
  for (const line of ctx.body) {
    const p = parsePeriod(ctx, line.text);
    if (p && p.value.includes("/")) return { value: p.value, conf: 0.72, spans: [{ line, start: p.start, end: p.end }] };
  }
  return undefined;
}

/** "YYYY-MM" of the end of a period value, for file names (§App. B "2026-11 PG&E Bill"). */
export function periodMonth(period: string): string | null {
  const end = period.includes("/") ? period.split("/")[1]! : period;
  const m = /^(\d{4})-(\d{2})/.exec(end);
  return m ? `${m[1]}-${m[2]}` : null;
}

// ---------------------------------------------------------------------------
// Shared labels
// ---------------------------------------------------------------------------

const DUE_LABELS = labelRe([
  "payment due date", "due date", "payment due", "pay by", "due by", "please pay by", "due on", "due",
  "繳費期限", "繳款期限", "缴费期限", "缴费截止日期", "缴费截止", "繳款截止日", "截止日期", "最後繳款日", "付款期限", "付款截止",
  "お支払期限", "お支払い期限", "支払期限", "支払期日", "振替日", "引落日", "お振込期限",
  "납부기한", "납기일", "납부마감일", "결제일",
  "fecha limite de pago", "fecha de vencimiento", "vencimiento", "fecha limite", "date limite de paiement", "date d'echeance", "echeance",
  "a payer avant le", "a regler avant le", "fallig am", "falligkeit", "zahlbar bis", "zahlungsziel", "scadenza", "data di scadenza", "entro il",
  "data de vencimento", "vencimento", "pagar ate",
]);

const ACCOUNT_LABELS = labelRe([
  "account number", "account no", "account #", "acct no", "acct #", "acct", "customer number", "customer no", "customer id", "service account",
  "用戶編號", "用户编号", "電號", "电号", "户号", "客戶編號", "客户编号", "帳號", "账号", "お客様番号", "契約番号", "口座番号", "고객번호", "납부자번호", "계좌번호",
  "numero de cuenta", "n de cuenta", "numero de contrato", "numero de client", "reference client", "n client", "kundennummer", "vertragskonto",
  "vertragsnummer", "kontonummer", "codice cliente", "numero cliente", "numero di conto", "numero do cliente", "codigo do cliente", "numero da conta",
]);
const ACCOUNT_VALUE = /[A-Z0-9][A-Z0-9 -]{2,26}[A-Z0-9]/i;

function accountParser(): (text: string, line: DocLine, from: number) => { value: string; start: number; end: number } | null {
  const p = idParser(ACCOUNT_VALUE);
  return (text, line, from) => {
    const r = p(text, line, from);
    if (!r) return null;
    // Stop at a double space (next column) and require ≥ 4 digits.
    const v = r.value.split(/\s{2,}/)[0]!.trim();
    if ((v.match(/\d/g) ?? []).length < 4) return null;
    return { value: v, start: r.start, end: r.start + v.length };
  };
}

// ---------------------------------------------------------------------------
// Invoice
// ---------------------------------------------------------------------------

const INVOICE_NO_LABELS = labelRe([
  "invoice number", "invoice no", "invoice #", "invoice", "inv no", "inv #", "inv", "bill number", "document number", "document no",
  "請求書番号", "請求番号", "請求書no", "伝票番号", "發票號碼", "发票号码", "發票編號", "单据号", "單號", "인보이스 번호", "송장번호", "청구번호", "문서번호",
  "numero de factura", "n de factura", "factura n", "factura no", "numero de facture", "facture n", "rechnungsnummer", "rechnung nr", "rechnungs-nr",
  "numero fattura", "fattura n", "numero da fatura", "fatura n", "nota fiscal n",
]);
const INVOICE_NO_VALUE = /(?:n[o°º]\.?\s*|#\s*|:\s*)?([A-Z0-9][A-Z0-9\-/._]{2,29})/i;
const ISSUE_LABELS = labelRe([
  "invoice date", "date of issue", "issue date", "issued on", "date issued", "billing date", "date",
  "請求日", "発行日", "請求書発行日", "開票日期", "开票日期", "發票日期", "开具日期", "日期", "작성일자", "발행일", "청구일",
  "fecha de factura", "fecha de emision", "fecha", "date de facture", "date d'emission", "date de facturation", "rechnungsdatum", "ausstellungsdatum",
  "datum", "data fattura", "data di emissione", "data documento", "data de emissao", "data da fatura", "data",
]);
const ISSUER_LABELS = labelRe([
  "from", "seller", "issued by", "vendor", "supplier", "biller", "销售方名称", "销售方", "賣方", "賣方名稱", "請求元", "発行者", "発行元", "공급자 상호", "공급자",
  "emisor", "proveedor", "vendedor", "emetteur", "fournisseur", "vendeur", "rechnungssteller", "lieferant", "verkaufer", "fornitore", "emittente", "cedente",
  "emitente", "fornecedor",
]);
const RECIPIENT_LABELS = labelRe([
  "bill to", "billed to", "invoice to", "sold to", "customer", "client", "to", "buyer", "购买方名称", "购买方", "買方", "買受人", "請求先", "宛先", "공급받는자 상호",
  "공급받는자", "cliente", "facturar a", "client", "facture a", "acheteur", "kunde", "rechnungsempfanger", "empfanger", "destinatario", "cessionario", "destinatário",
]);
const INVOICE_TOTAL_LABELS = labelRe([
  "invoice total", "total due", "amount due", "balance due", "grand total", "total amount", "total", "amount", "价税合计", "價稅合計", "合計金額", "ご請求金額",
  "請求金額", "御請求額", "合計", "合计", "總計", "总计", "總金額", "总金额", "합계금액", "청구금액", "합계", "importe total", "total factura", "total a pagar",
  "total ttc", "montant ttc", "net a payer", "montant total", "gesamtbetrag", "rechnungsbetrag", "endbetrag", "zu zahlen", "totale fattura", "totale documento",
  "totale", "valor total", "total da fatura", "total a pagar",
]);

export function extractInvoice(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const twNumber = ctx.body.map((line) => ({ line, m: /\b([A-Z]{2})-?(\d{8})\b/.exec(line.text) })).find((x) => x.m);
  const numbers = labeled(ctx, INVOICE_NO_LABELS, (text, line, from) => {
    const r = idParser(INVOICE_NO_VALUE, { group: 1 })(text, line, from);
    if (!r || !/\d/.test(r.value) || datesIn(ctx, r.value).length) return null;
    return r;
  }, { below: 1 });
  const number = best(numbers) ?? (twNumber ? { value: `${twNumber.m![1]}-${twNumber.m![2]}`, conf: 0.9, spans: [{ line: twNumber.line, start: twNumber.m!.index, end: twNumber.m!.index + twNumber.m![0].length }] } : undefined);
  if (number) fields.push(makeField("invoiceNumber", number));

  const issuerLabeled = best(labeled(ctx, ISSUER_LABELS, textParser({ max: 80 }), { below: 1 }));
  const issuer = issuerLabeled ? { ...issuerLabeled, value: titleCaseIfShouting(cleanName(issuerLabeled.value)) } : findVendor(ctx, ["merchant", "utility", "bank", "insurer", "maker", "employer"]);
  if (issuer) fields.push(makeField("issuer", issuer));

  let recipient = best(labeled(ctx, RECIPIENT_LABELS, textParser({ max: 80 }), { below: 1, exclude: /customer (?:service|care|number|no|id)|to pay|to be|due to/ }));
  if (!recipient) {
    const line = ctx.body.find((l) => /(?:御中|様|殿)\s*$/.test(l.text.trim()));
    if (line) recipient = { value: line.text.trim().replace(/\s*(?:御中|様|殿)\s*$/, ""), conf: 0.85, spans: [{ line, start: 0, end: line.text.length }] };
  }
  if (recipient) fields.push(makeField("recipient", { ...recipient, value: titleCaseIfShouting(cleanName(recipient.value)) }));

  const issue = best(labeled(ctx, ISSUE_LABELS, dateParser(ctx), { below: 1, exclude: /due|vencim|echeance|scadenza|fallig|期限|납부/ })) ?? firstDate(ctx);
  if (issue) fields.push(makeField("issueDate", issue));
  let due = best(labeled(ctx, DUE_LABELS, dateParser(ctx), { below: 1 }));
  if (!due && issue) {
    const terms = ctx.body
      .map((line) => ({ line, m: /\bnet\s*(\d{1,3})\b|(\d{1,3})\s*days?\b|(\d{1,3})\s*日以内|(\d{1,3})\s*(?:天内|天內)|(\d{1,3})\s*(?:dias|días|jours|tage|giorni)/.exec(line.folded) }))
      .find((x) => x.m && /(term|net|pay|due|以内|内|内に|支払|付款|plazo|pago|paiement|zahlbar|pagamento)/.test(x.line.folded));
    if (terms) {
      const n = +(terms.m!.slice(1).find((g) => g !== undefined) ?? 0);
      if (n > 0) due = { value: addDays(issue.value, n), conf: 0.75, spans: [{ line: terms.line, start: terms.m!.index, end: terms.m!.index + terms.m![0].length }] };
    }
  }
  if (due) fields.push(makeField("dueDate", due));
  const amount = findTotal(ctx, INVOICE_TOTAL_LABELS);
  if (amount) {
    fields.push(makeField("amount", amount));
    fields.push(makeField("currency", { value: amount.currency ?? ctx.currency, conf: amount.currency ? 0.93 : 0.85, spans: amount.spans.slice(-1) }));
  }
  const paid = ctx.body.find((l) => /\b(paid|paid in full|payment received)\b|已付款|已收款|已结清|支払済|領収済|결제완료|\bpagad[oa]\b|\bpayee\b|\bacquittee\b|\bbezahlt\b|\bpagata\b|\bquitad[oa]\b/.test(l.folded));
  const overdue = ctx.body.find((l) => /\b(overdue|past due)\b|逾期|延滞|연체|vencid[oa]|en retard|uberfallig|scadut[oa]/.test(l.folded));
  if (paid) fields.push(makeField("status", { value: "paid", conf: 0.82, spans: [{ line: paid, start: 0, end: paid.text.length }] }));
  else if (overdue) fields.push(makeField("status", { value: "overdue", conf: 0.8, spans: [{ line: overdue, start: 0, end: overdue.text.length }] }));
  return fields;
}

// ---------------------------------------------------------------------------
// Bill
// ---------------------------------------------------------------------------

const BILL_PERIOD_LABELS = labelRe([
  "billing period", "service period", "statement period", "service from", "billing cycle", "period", "for service", "計費期間", "计费周期", "用電期間", "使用期間",
  "账期", "帳單週期", "ご使用期間", "ご利用期間", "使用期間", "検針期間", "사용기간", "청구기간", "periodo de facturacion", "periodo de consumo", "periodo",
  "periode de facturation", "periode de consommation", "periode", "abrechnungszeitraum", "verbrauchszeitraum", "zeitraum", "periodo di fatturazione",
  "periodo di riferimento", "periodo de faturamento", "periodo de referencia", "referente a",
]);
const AMOUNT_DUE_LABELS = labelRe([
  "total amount due", "amount due", "total due", "please pay", "new balance", "balance due", "amount to pay", "total current charges", "total",
  "應繳總金額", "應繳金額", "应缴金额", "本期應繳", "本期应缴", "繳費金額", "缴费金额", "應繳", "应缴", "本期應繳總額", "合計", "合计",
  "ご請求金額", "請求金額", "今回請求額", "ご請求額", "お支払金額", "납부할 금액", "납부하실 금액", "청구금액", "납부금액",
  "importe a pagar", "total a pagar", "importe total", "montant a payer", "montant du", "total a payer", "montant ttc", "rechnungsbetrag",
  "zu zahlender betrag", "zahlbetrag", "gesamtbetrag", "importo da pagare", "totale da pagare", "totale bolletta", "valor a pagar", "total a pagar", "valor total",
]);
const STRONG_DUE_LABELS = labelRe([
  "total amount due", "amount due", "total due", "please pay", "應繳總金額", "應繳金額", "应缴金额", "本期應繳", "本期应缴", "ご請求金額", "請求金額", "今回請求額",
  "납부할 금액", "납부하실 금액", "청구금액", "importe a pagar", "total a pagar", "montant a payer", "rechnungsbetrag", "zu zahlender betrag", "importo da pagare",
  "totale da pagare", "valor a pagar",
]);
const PREVIOUS = /previous|prior|last (?:bill|statement|payment)|payment received|上期|前期|前回|전월|anterior|precedent|vorherig|precedente|minimum/;

function institution(ctx: Ctx, kinds: ("merchant" | "utility" | "bank" | "insurer" | "employer" | "maker")[]): Found<string> | undefined {
  return findVendor(ctx, kinds);
}

export function extractBill(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const inst = institution(ctx, ["utility", "bank", "insurer", "merchant"]);
  if (inst) fields.push(makeField("institution", inst));
  const acct = best(labeled(ctx, ACCOUNT_LABELS, accountParser(), { below: 1 }));
  if (acct) fields.push(makeField("accountNumber", acct));
  const period = findPeriod(ctx, BILL_PERIOD_LABELS);
  if (period) fields.push(makeField("period", period));
  const strongDue = labeled(ctx, STRONG_DUE_LABELS, moneyParser(ctx), { below: 1, exclude: PREVIOUS });
  const anyDue = labeled(ctx, AMOUNT_DUE_LABELS, moneyParser(ctx), { below: 1, exclude: PREVIOUS });
  const amountDue = strongDue[strongDue.length - 1] ?? (anyDue.length ? { ...anyDue[anyDue.length - 1]!, conf: 0.8 } : undefined);
  if (amountDue) fields.push(makeField("amountDue", amountDue));
  const dueDate = best(labeled(ctx, DUE_LABELS, dateParser(ctx), { below: 1, exclude: /previous|amount due on|前回|上期/ }));
  if (dueDate) fields.push(makeField("dueDate", dueDate));
  return fields;
}

// ---------------------------------------------------------------------------
// Bank statement
// ---------------------------------------------------------------------------

const STATEMENT_PERIOD_LABELS = labelRe([
  "statement period", "for the period", "period covered", "statement dates", "period", "對帳期間", "账单周期", "交易期間", "交易期间", "查询期间", "起止日期",
  "取引期間", "照会期間", "조회기간", "거래기간", "periodo", "periode du", "periode", "zeitraum", "kontoauszug vom", "periodo dal", "periodo de",
]);
const OPENING_LABELS = labelRe([
  "opening balance", "beginning balance", "previous balance", "balance forward", "starting balance", "期初餘額", "期初余额", "上期餘額", "上期余额", "前期餘額",
  "前回残高", "前月繰越", "繰越残高", "전월잔액", "이월잔액", "기초잔액", "saldo inicial", "saldo anterior", "ancien solde", "solde precedent", "solde initial",
  "solde au", "alter kontostand", "alter saldo", "anfangssaldo", "saldo iniziale", "saldo precedente",
]);
const CLOSING_LABELS = labelRe([
  "closing balance", "ending balance", "new balance", "current balance", "balance", "期末餘額", "期末余额", "本期餘額", "本期余额", "餘額", "余额", "今回残高",
  "現在残高", "残高", "기말잔액", "잔액", "saldo final", "saldo actual", "nouveau solde", "solde final", "neuer kontostand", "neuer saldo", "endsaldo",
  "kontostand", "saldo finale", "saldo attuale", "saldo disponivel",
]);

export function extractBankStatement(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  let bank = findVendor(ctx, ["bank"]);
  if (!bank) {
    const line = ctx.body.slice(0, 8).find((l) => /\bbank\b|銀行|银行|\bbanco\b|\bbanque\b|\bbanca\b|은행|sparkasse|volksbank|credit union/.test(l.folded));
    if (line) bank = { value: titleCaseIfShouting(cleanName(line.text)), conf: 0.8, spans: [{ line, start: 0, end: line.text.length }] };
  }
  if (bank) fields.push(makeField("bank", bank));
  const acct = best(labeled(ctx, ACCOUNT_LABELS, (text, line, from) => {
    const m = /(?:[x*•●.]{2,}[\s-]?)*(\d[\d\s-]{2,24}\d)/i.exec(text.slice(from));
    if (!m) return null;
    const digits = m[1]!.replace(/\D/g, "");
    if (digits.length < 4) return null;
    const end = from + m.index + m[0].length;
    return { value: digits.slice(-4), start: end - 4, end };
  }, { below: 1 }));
  const masked = ctx.body.map((line) => ({ line, m: /(?:[x*•●]{3,}[\s-]?)+(\d{4})(?!\d)/i.exec(line.text) })).find((x) => x.m);
  const last4 = acct ?? (masked ? { value: masked.m![1]!, conf: 0.85, spans: [{ line: masked.line, start: masked.m!.index, end: masked.m!.index + masked.m![0].length }] } : undefined);
  if (last4) fields.push(makeField("accountLast4", last4));
  const period = findPeriod(ctx, STATEMENT_PERIOD_LABELS);
  if (period) fields.push(makeField("period", period));
  const opening = best(labeled(ctx, OPENING_LABELS, moneyParser(ctx, { allowNegative: true }), { below: 1 }));
  if (opening) fields.push(makeField("openingBalance", opening));
  const closingAll = labeled(ctx, CLOSING_LABELS, moneyParser(ctx, { allowNegative: true }), { below: 1, exclude: /opening|beginning|previous|forward|期初|上期|前回|繰越|전월|이월|inicial|anterior|ancien|precedent|alter|anfangs|iniziale|precedente|average|minimum|available credit/ });
  const specific = closingAll.filter((f) => !/^\s*(?:balance|残高|잔액|餘額|余额|kontostand)\s*[:：]?/.test(f.spans[0]!.line.folded.trim()));
  const closing = specific[specific.length - 1] ?? closingAll[closingAll.length - 1];
  if (closing) fields.push(makeField("closingBalance", { ...closing, conf: specific.length ? closing.conf : 0.75 }));
  return fields;
}

// ---------------------------------------------------------------------------
// Pay stub
// ---------------------------------------------------------------------------

const EMPLOYER_LABELS = labelRe(["employer", "company name", "company", "雇主", "公司名稱", "公司名称", "单位名称", "用人单位", "会社名", "事業所名", "支給者", "회사명", "사업장명", "empresa", "empleador", "employeur", "societe", "arbeitgeber", "firma", "datore di lavoro", "azienda", "empregador"]);
const PAY_PERIOD_LABELS = labelRe([
  "pay period", "period", "pay cycle", "薪資期間", "薪资期间", "计薪周期", "计薪期间", "工资月份", "薪資月份", "給与計算期間", "支給対象期間", "対象期間", "計算期間",
  "급여기간", "귀속연월", "periodo de liquidacion", "periodo de pago", "periodo", "periode de paie", "periode", "abrechnungszeitraum", "zeitraum", "abrechnungsmonat",
  "periodo di paga", "periodo di retribuzione", "periodo de referencia", "competencia", "mes de referencia",
]);
const PERIOD_BEGIN = labelRe(["period beginning", "period begin", "period start", "start date", "from"]);
const PERIOD_END = labelRe(["period ending", "period end", "end date", "through", "to"]);
const PAY_DATE_LABELS = labelRe([
  "pay date", "check date", "payment date", "advice date", "deposit date", "發薪日", "发薪日", "发放日期", "發放日期", "支給日", "給与支給日", "지급일", "급여지급일",
  "fecha de pago", "date de paiement", "date de versement", "auszahlungsdatum", "zahltag", "data pagamento", "data di pagamento", "data de pagamento", "data do pagamento",
]);
const GROSS_LABELS = labelRe([
  "gross pay", "gross earnings", "total gross", "total earnings", "gross wages", "gross", "應發合計", "应发合计", "應發工資", "应发工资", "應發金額", "应发金额", "應發",
  "应发", "稅前", "税前", "総支給額", "支給合計", "支給額合計", "総支給", "지급총액", "지급합계", "total devengado", "salario bruto", "salaire brut", "brut",
  "bruttolohn", "bruttogehalt", "gesamtbrutto", "brutto", "totale competenze", "retribuzione lorda", "lordo", "total de vencimentos", "salario bruto", "bruto",
]);
const NET_LABELS = labelRe([
  "net pay", "net amount", "take home pay", "take home", "net check", "net", "實發金額", "实发金额", "實發工資", "实发工资", "實發", "实发", "實領", "实领",
  "差引支給額", "差引支給", "手取り", "振込額", "실수령액", "차인지급액", "liquido a percibir", "liquido total", "neto a pagar", "neto", "net a payer", "net paye",
  "salaire net", "auszahlungsbetrag", "nettolohn", "nettogehalt", "netto", "netto in busta", "netto a pagare", "netto del mese", "valor liquido", "salario liquido", "liquido",
]);

export function extractPayStub(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const empLabeled = best(labeled(ctx, EMPLOYER_LABELS, textParser({ max: 80 }), { below: 1, exclude: /employer (?:identification|id|ein)|employer's (?:share|contribution)|事業所番号/ }));
  const employer = empLabeled ? { ...empLabeled, value: titleCaseIfShouting(cleanName(empLabeled.value)) } : findVendor(ctx, ["employer", "merchant", "bank", "utility", "insurer", "maker"]);
  if (employer) fields.push(makeField("employer", employer));
  const period = findPeriod(ctx, PAY_PERIOD_LABELS, { beginLabels: PERIOD_BEGIN, endLabels: PERIOD_END });
  if (period) fields.push(makeField("period", period));
  const payDate = best(labeled(ctx, PAY_DATE_LABELS, dateParser(ctx), { below: 1 }));
  if (payDate) fields.push(makeField("payDate", payDate));
  // "Gross Pay 3,269.23  YTD 85,000.00": the current amount comes first; skip lines whose label is a YTD one.
  const YTD_LINE = /^\s*(?:ytd|year to date|累計|累计|年累)|(?:ytd|year to date)\s+(?:gross|net|total)/;
  const gross = labeled(ctx, GROSS_LABELS, moneyParser(ctx), { below: 1, exclude: YTD_LINE })[0];
  if (gross) fields.push(makeField("grossPay", gross));
  const net = labeled(ctx, NET_LABELS, moneyParser(ctx), { below: 1, exclude: new RegExp(`${YTD_LINE.source}|net (?:income|loss)|network`) })[0];
  if (net) fields.push(makeField("netPay", net));
  return fields;
}
