/**
 * Receipts (App. A): vendor, date, total, tax, currency, payment method, card last 4, category,
 * return-by. Total vs subtotal is disambiguated by label strength, position, payment-line
 * corroboration and the subtotal + tax = total check.
 */
import type { Field } from "@freedomscan/schema";
import {
  best,
  COMPANY_SUFFIX,
  dateParser,
  datesIn,
  firstDate,
  isPlausibleAmount,
  isTextual,
  labeled,
  labelRe,
  makeField,
  moneyIn,
  moneyParser,
  spanOfLine,
  type Ctx,
  type Found,
} from "./shared.ts";
import { findBrand } from "./brands.ts";
import { addDays } from "../util/dates.ts";
import { squash, titleCaseIfShouting } from "../util/text.ts";
import type { DocLine } from "../util/ocr.ts";

const TOTAL_LABELS = labelRe([
  "grand total", "total due", "total amount", "amount due", "balance due", "order total", "total sale", "sale total", "net total", "amount paid",
  "total paid", "total", "amount",
  "總計", "总计", "合計", "合计", "總額", "总额", "總金額", "总金额", "應付", "应付", "實付", "实付", "應收金額", "消費金額", "消费金额", "付款金額", "金額合計",
  "お会計", "合計金額", "ご請求額", "お支払金額", "お買上計", "総合計", "税込合計", "領収金額", "金額",
  "합계", "총액", "총합계", "합계금액", "결제금액", "받을금액", "판매총액",
  "total a pagar", "importe total", "importe", "valor total", "valor a pagar",
  "total ttc", "montant total", "net a payer", "total a payer", "montant ttc", "montant",
  "gesamtbetrag", "summe", "gesamt", "zu zahlen", "endsumme", "betrag",
  "totale", "totale complessivo", "importo totale", "totale euro", "importo pagato", "importo",
]);
const TOTAL_STRONG =
  /grand total|total due|amount due|balance due|order total|総合計|お会計|税込合計|合計金額|領収金額|total a pagar|net a payer|total ttc|gesamtbetrag|zu zahlen|totale complessivo|importo totale|결제금액|총액|實付|实付|應付|应付|總計|总计/;
const TOTAL_EXCLUDE =
  /sub\s*-?\s*total|小計|小计|zwischensumme|sous-total|subtotale|소계|total\s*(?:tax|savings|discount|items?|qty|quantity|number|units|saved)|number of items|items sold|you saved|savings|discount|tax total|vat total|点数|件数|change|お釣り|おつり|釣銭|お預り|お預かり|預り|找零|找贖|cambio|rendu|ruckgeld|gegeben|resto|troco|tendered|tip\b|gratuity|小費|税抜|税率|tax rate|%|previous|prior|last statement|消費税額|税額/;
const SUBTOTAL_LABELS = labelRe(["subtotal", "sub total", "sub-total", "小計", "小计", "zwischensumme", "sous-total", "sous total", "subtotale", "소계", "税抜金額", "税抜合計"]);
const TAX_LABELS = labelRe([
  "sales tax", "total tax", "tax", "vat", "gst", "hst", "pst", "qst", "iva", "tva", "mwst", "ust", "mehrwertsteuer", "imposta", "impuesto", "imposto",
  "消費税等", "消費税", "内消費税", "消費税額", "税額", "稅額", "税额", "營業稅", "营业税", "增值税", "税金", "부가세", "부가가치세", "세액",
]);
const TAX_EXCLUDE =
  /tax\s*(?:id|invoice|exempt|able|payer|rate|#|no\b|number)|taxable|pre-?tax|before tax|excl|税抜|税率|vat\s*(?:no|number|reg|id)|ust-?id|p\.?\s*iva\b|partita|\bnif\b|\bcif\b|\btin\b|登録番号|稅籍|纳税人|納稅人|統一編號|tax\s+year|%\s*$/;
const DATE_LABELS = labelRe([
  "date", "date/time", "transaction date", "purchase date", "日期", "交易日期", "交易時間", "交易时间", "消費日期", "开票日期", "日付", "取引日", "お買上日", "날짜", "거래일시",
  "거래일자", "fecha", "data", "datum", "kaufdatum", "data emissione",
]);
const RETURN_LABELS = labelRe([
  "return by", "returns by", "return before", "return until", "returns accepted until", "return deadline", "退貨期限", "退换货截止", "退货期限", "返品期限", "返品受付期限",
  "반품기한", "devoluciones hasta", "devolucion hasta", "retour avant le", "retour jusqu'au", "ruckgabe bis", "umtausch bis", "reso entro",
]);
const HEADER =
  /^(?:sales\s+)?(?:receipt|customer copy|merchant copy|welcome|thank you|copy|duplicate|original|invoice|tax invoice|bill|領収書|領収証|レシート|收據|收据|电子发票证明联|電子發票證明聯|統一發票|统一发票|發票|发票|小票|購物明細|영수증|recibo|ticket(?: de caisse)?|quittung|kassenbon|kassenbeleg|scontrino|ricevuta|documento commerciale|recu|cupom fiscal)(?![a-z0-9])/;
const NOT_VENDOR =
  /^(?:但し|但|上記|内訳|税抜|消費税|登録番号|〒|tel|fax|phone|電話|手机|手機|www\.|http|member|cashier|operator|op#|store #|trn|transaction|date|time|日期|時間|时间|no\.|#)|様\s*$|殿\s*$|御中\s*$|^\s*\d|@/;
const ADDRESS =
  /^\s*\d+\s+[a-z0-9.\s]+(?:st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|way|hwy|pkwy|ct|pl|plaza)\b|\b[a-z]{2}\s+\d{5}(?:-\d{4})?\s*$|〒|\d{3}-\d{4}|[市縣县區区鄉鎮]\S*[路街道段巷弄號号]|丁目|番地|\d+\s*(?:rue|avenue|bd)\b|(?:calle|via|rua|strasse|straße|str\.)\s/;
const STORE_SUFFIX = /店|商店|超市|便利商店|超商|百貨|百货|药房|藥局|食堂|餐廳|餐厅|レストラン|書店|書房|商場|商场|마트|편의점|식당/;
const PAYMENT = [
  { re: /\bvisa\b/, value: "Visa" },
  { re: /\bmaster\s*card\b|\bmc\b/, value: "Mastercard" },
  { re: /\bamex\b|american express/, value: "American Express" },
  { re: /\bdiscover\b/, value: "Discover" },
  { re: /\bjcb\b/, value: "JCB" },
  { re: /union\s*pay|銀聯|银联/, value: "UnionPay" },
  { re: /apple\s*pay/, value: "Apple Pay" },
  { re: /google\s*pay/, value: "Google Pay" },
  { re: /微信支付|wechat\s*pay/, value: "WeChat Pay" },
  { re: /支付宝|支付寶|alipay/, value: "Alipay" },
  { re: /line\s*pay/, value: "LINE Pay" },
  { re: /悠遊卡|一卡通|easycard/, value: "EasyCard" },
  { re: /paypay/, value: "PayPay" },
  { re: /suica|pasmo|交通系/, value: "IC Card" },
  { re: /\bgirocard\b|\bec-?karte\b/, value: "Girocard" },
  { re: /\bpix\b/, value: "Pix" },
  { re: /\bdebit\b|デビット|체크카드/, value: "Debit card" },
  { re: /\bcredit\b|クレジット|信用卡|신용카드/, value: "Credit card" },
  { re: /\bcash\b|現金|现金|\befectivo\b|\bespeces\b|\bbar\b|\bcontanti\b|\bdinheiro\b|お預り|お預かり|현금/, value: "Cash" },
];

function arithmeticOk(total: number, sub?: number, tax?: number): boolean {
  return sub !== undefined && tax !== undefined && Math.abs(sub + tax - total) < 0.015;
}

export function findTax(ctx: Ctx): Found<number> | undefined {
  const list = labeled(ctx, TAX_LABELS, moneyParser(ctx), { exclude: TAX_EXCLUDE, below: 0 });
  if (!list.length) return undefined;
  const totalLine = list.find((f) => /total tax|tax total|消費税等|内消費税/.test(f.spans[0]!.line.folded));
  if (totalLine) return { ...totalLine, conf: Math.min(totalLine.conf, 0.9) };
  if (list.length === 1) return { ...list[0]!, conf: 0.86 };
  // Several tax lines (state + city, 8% + 10% in Japan): sum the distinct lines.
  const distinct = new Map<number, Found<number>>();
  for (const f of list) distinct.set(f.spans[0]!.line.seq, f);
  const all = [...distinct.values()];
  const sum = Math.round(all.reduce((n, f) => n + f.value, 0) * 100) / 100;
  return { value: sum, conf: 0.7, spans: all.flatMap((f) => f.spans), currency: all[0]!.currency };
}

export function findTotal(ctx: Ctx, labels = TOTAL_LABELS): Found<number> | undefined {
  const cands = labeled(ctx, labels, moneyParser(ctx), { exclude: TOTAL_EXCLUDE, below: 1 });
  const sub = best(labeled(ctx, SUBTOTAL_LABELS, moneyParser(ctx), { below: 0 }));
  const tax = findTax(ctx);
  const allAmounts: number[] = [];
  for (const l of ctx.body) for (const m of moneyIn(ctx, l)) if (isPlausibleAmount(ctx, l, m)) allAmounts.push(m.amount);
  let bestCand: Found<number> | undefined;
  let bestScore = -Infinity;
  for (const c of cands) {
    const line = c.spans[0]!.line;
    let score = c.conf;
    if (TOTAL_STRONG.test(line.folded)) score += 0.03;
    if (arithmeticOk(c.value, sub?.value, tax?.value)) score += 0.08;
    if (sub && c.value < sub.value - 0.01) score -= 0.15;
    if (sub && line.seq > sub.spans[0]!.line.seq) score += 0.02;
    const echoes = allAmounts.filter((a) => Math.abs(a - c.value) < 0.005).length - 1;
    score += Math.min(0.05, Math.max(0, echoes) * 0.025);
    if (/^\s*(?:amount|importe|montant|betrag|importo|金額)(?![a-z0-9])/.test(line.folded) && echoes === 0) score -= 0.1;
    if (score > bestScore) {
      bestScore = score;
      bestCand = { ...c, conf: Math.min(0.98, Math.max(0.5, score)) };
    }
  }
  if (bestCand) return bestCand;
  // No labeled total: largest plausible amount that is not change / tendered / subtotal / tax.
  let fallback: { amount: number; line: DocLine; start: number; end: number; currency?: string; jp: boolean } | undefined;
  for (const l of ctx.body) {
    if (TOTAL_EXCLUDE.test(l.folded)) continue;
    TAX_LABELS.lastIndex = 0;
    if (TAX_LABELS.test(l.folded)) continue;
    for (const m of moneyIn(ctx, l)) {
      if (!isPlausibleAmount(ctx, l, m) || m.amount <= 0) continue;
      if (!fallback || m.amount > fallback.amount) {
        fallback = { amount: m.amount, line: l, start: m.start, end: m.end, currency: m.currency ?? ctx.currency, jp: /[¥￥]\s?[\d,]+-$|円-?$/.test(m.raw.trim()) };
      }
    }
  }
  if (!fallback) return undefined;
  return {
    value: fallback.amount,
    conf: fallback.jp ? 0.86 : 0.55,
    spans: [{ line: fallback.line, start: fallback.start, end: fallback.end }],
    currency: fallback.currency,
  };
}

function cleanVendor(s: string): string {
  let v = s
    .replace(/\s*(?:#|no\.?|nº|store|店號|店号|门店)\s*\d[\w-]*\s*$/i, "")
    .replace(/\s+\d{2,}\s*$/, "")
    .replace(/\s*(?:tel|phone|電話)\s*[:：]?.*$/i, "");
  v = squash(v.replace(/^[*\-=\s]+|[*\-=\s]+$/g, ""));
  return titleCaseIfShouting(v);
}

/** Merchant / issuer at the top of the first page (brand dictionary first, then layout heuristics). */
export function findVendor(ctx: Ctx, kinds: ("merchant" | "utility" | "bank" | "insurer" | "employer" | "maker")[] = ["merchant"]): Found<string> | undefined {
  const firstPage = ctx.body[0]?.page;
  const top = ctx.body.filter((l) => l.page === firstPage).slice(0, 8);
  for (const line of top) {
    const hit = findBrand(line.folded, kinds);
    if (hit) return { value: hit.brand.name, conf: 0.95, spans: [spanOfLine(line)] };
  }
  const anywhere = findBrand(ctx.folded, kinds);
  if (anywhere) {
    const line = ctx.body.find((l) => anywhere.brand.re.test(l.folded));
    if (line) return { value: anywhere.brand.name, conf: 0.85, spans: [spanOfLine(line)] };
  }
  const heights = top.map((l) => (l.box ? l.box[3] - l.box[1] : 0));
  const maxH = Math.max(0, ...heights);
  let bestLine: DocLine | undefined;
  let bestScore = -Infinity;
  let second = -Infinity;
  const consider = (line: DocLine, score: number): void => {
    if (score > bestScore) {
      second = bestScore;
      bestScore = score;
      bestLine = line;
    } else if (score > second) second = score;
  };
  top.forEach((line, i) => {
    const t = line.text.trim();
    const f = line.folded.trim();
    if (!isTextual(t) || HEADER.test(f) && f.replace(HEADER, "").trim().length < 3) return;
    if (NOT_VENDOR.test(f) || ADDRESS.test(f) || datesIn(ctx, t).length || /\d{3}[\s.-]\d{3,4}[\s.-]?\d{0,4}/.test(t)) return;
    let score = 1 - i * 0.12;
    if (/[A-Z]{3,}/.test(t) && t === t.toUpperCase()) score += 0.2;
    if (maxH > 0 && heights[i] === maxH) score += 0.3;
    if (COMPANY_SUFFIX.test(f)) score += 0.4;
    if (STORE_SUFFIX.test(t)) score += 0.2;
    if (t.length > 40) score -= 0.4;
    consider(line, score);
  });
  // Japanese/Chinese receipts often print the issuer (with 株式会社/有限公司) at the bottom.
  for (const line of ctx.body) {
    if (top.includes(line)) continue;
    const f = line.folded;
    if (/株式会社|有限会社|合同会社|\(株\)|㈱|有限公司|股份有限公司/.test(f) && !NOT_VENDOR.test(f) && line.text.trim().length <= 30) consider(line, 1.1);
  }
  if (!bestLine) return undefined;
  const value = cleanVendor(bestLine.text);
  if (!value) return undefined;
  const margin = bestScore - Math.max(second, 0);
  // A line carrying a company form (株式会社, Inc, 有限公司 …) is strong evidence on its own.
  const strong = COMPANY_SUFFIX.test((bestLine as DocLine).folded) && margin > 0.3;
  return { value, conf: strong ? 0.86 : Math.min(0.86, 0.68 + margin * 0.15), spans: [spanOfLine(bestLine)] };
}

function findPayment(ctx: Ctx): Found<string> | undefined {
  // Prefer the method on a line with an amount (the tender line), else anywhere.
  for (const pass of [true, false]) {
    for (const line of ctx.body) {
      if (pass && !moneyIn(ctx, line).some((m) => isPlausibleAmount(ctx, line, m))) continue;
      for (const p of PAYMENT) {
        const m = p.re.exec(line.folded);
        if (m) return { value: p.value, conf: pass ? 0.88 : 0.8, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
      }
    }
  }
  return undefined;
}

export function findCardLast4(ctx: Ctx): Found<string> | undefined {
  const patterns: RegExp[] = [
    /(?:[x*•●#]{2,}[\s-]?){1,4}(\d{4})(?!\d)/i,
    /(?:ending|ends)\s+(?:in|with)\s*[:#]?\s*(\d{4})(?!\d)/i,
    /(?:card|acct|account|carte|karte|tarjeta|cartao)\s*(?:no\.?|number|#|nr\.?)?\s*[:#]?\s*(?:[x*•●.]+\s*)+(\d{4})(?!\d)/i,
    /(?:末四碼|末4碼|后四位|後四位|末尾|下4桁|下四桁|끝자리)\s*[:：]?\s*(\d{4})(?!\d)/,
  ];
  for (const line of ctx.body) {
    for (const re of patterns) {
      const m = re.exec(line.text);
      if (m) {
        const start = m.index + m[0].lastIndexOf(m[1]!);
        return { value: m[1]!, conf: 0.9, spans: [{ line, start, end: start + 4 }] };
      }
    }
  }
  return undefined;
}

function findReturnBy(ctx: Ctx, date?: string): Found<string> | undefined {
  const labeledDate = labeled(ctx, RETURN_LABELS, dateParser(ctx), { below: 1 });
  if (labeledDate[0]) return labeledDate[0];
  if (!date) return undefined;
  for (const line of ctx.body) {
    const m = /(?:return|refund|exchange|devoluci|retour|umtausch|ruckgabe|reso|退|返品|반품)[^\n]{0,40}?(\d{1,3})\s*(?:days|dias|días|jours|tage|tagen|giorni|天|日|일)/.exec(line.folded);
    if (m) {
      const n = +m[1]!;
      if (n > 0 && n <= 365) return { value: addDays(date, n), conf: 0.75, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
    }
  }
  return undefined;
}

export function extractReceipt(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const vendor = findVendor(ctx);
  if (vendor) fields.push(makeField("vendor", vendor));
  const date = best(labeled(ctx, DATE_LABELS, dateParser(ctx), { below: 1 })) ?? firstDate(ctx, { notFuture: true });
  if (date) fields.push(makeField("date", date));
  const total = findTotal(ctx);
  if (total) fields.push(makeField("total", total));
  const tax = findTax(ctx);
  if (tax && (!total || tax.value < total.value)) fields.push(makeField("tax", tax));
  const currency = total?.currency ?? ctx.currency;
  if (currency) {
    const explicit = ctx.body.some((l) => moneyIn(ctx, l).some((m) => m.explicit && m.currency === currency));
    fields.push(makeField("currency", { value: currency, conf: explicit ? 0.95 : 0.86, spans: total ? total.spans.slice(-1) : [] }));
  }
  const payment = findPayment(ctx);
  if (payment) fields.push(makeField("paymentMethod", payment));
  const last4 = findCardLast4(ctx);
  if (last4) fields.push(makeField("cardLast4", last4));
  const brand = findBrand(ctx.folded, ["merchant"]);
  if (brand?.brand.category && vendor && vendor.value === brand.brand.name) {
    fields.push(makeField("category", { value: brand.brand.category, conf: 0.9, spans: [] }));
  }
  const returnBy = findReturnBy(ctx, date?.value);
  if (returnBy) fields.push(makeField("returnBy", returnBy));
  return fields;
}
