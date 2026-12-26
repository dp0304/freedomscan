/** Invoices and receipts → typed values, checked against each other. */
import { calendarOf, fold1to1, hasOtherLetters, inferCurrency, isZeroDecimalCurrency, OTHER_LETTERS, THOUSANDTHS, writingOf, yenOrYuan } from "@freedomscan/core";
import { asDocument, type DocInput } from "../document.ts";
import type { Bounds } from "../types.ts";
import { type ItemsResult, MONEY_WORDS, readItems, sumLabel, type SumKey, type Sums } from "./items.ts";
import { INVOICE_LABELS, type InvoiceLabel } from "./labels.ts";
import { mend } from "./mend.ts";
import { COMPANY, fromStamps, guessBuyer, guessSeller, type Hit, readParties } from "./parties.ts";
import { parseInvoiceQr } from "./qr.ts";
import type { Found, Invoice, InvoiceCheck, InvoiceItem, InvoiceKind, InvoiceQr } from "./types.ts";
import { cents, dateOrder, type DateStyle, decimalMark, hanNumber, namedCurrency, near, readAmounts, readCellAmount, readDate, readRate, toNumber } from "./values.ts";
import { foldText, found, lettersIn, neighbours, type Piece, printedText, scan, type Value, valueText, type View, viewOf } from "./view.ts";
import { parseAmountInWords, wordsMatch } from "./words.ts";

export interface ReadInvoiceOptions {
  /** Text of the QR codes on the invoice. */
  qr?: string | readonly string[];
  /** For dates without a century and relative terms. Default: today. */
  now?: Date;
}

const squeeze = (s: string): string => s.replace(/\s+/g, "");
const whole = (piece: Piece, trust: number): Value => ({ piece, start: 0, end: piece.text.length, trust });
const TW_NUMBER = /(?<![A-Za-z0-9])([A-Z]{2})\s?[-–]?\s?((?:[\dOI]\s?){7}[\dOI])(?![\dA-Za-z])/;

// ---------------------------------------------------------------------------
// What kind of paper it is
// ---------------------------------------------------------------------------

/** Words of other scripts, folded like the text they are looked for in. */
const own = (words: string): string => words.split("|").map((w) => `(?<![${OTHER_LETTERS}])${foldText(w)}(?![${OTHER_LETTERS}])`).join("|");
// What a till prints is a "factura simplificada" in Spain and a "فاتورة ضريبية مبسطة" in Riyadh.
const INVOICE_WORD = new RegExp(
  `\\binvoice\\b|rechnung|\\bfacture\\b|\\bfactura\\b(?! simplificada)|\\bfattura\\b|\\bfatura\\b(?! simplificada)|请求书|发票|세금계산서|계산서|청구서|거래명세|${own("счет-фактура|счет на оплату|счет №|накладная|рахунок|рахунок-фактура|накладна|фактура|τιμολόγιο|فاتورة|فاکتور|صورتحساب|चालान|बीजक|इनवॉइस|ใบแจ้งหนี้|ใบกำกับภาษี|ใบวางบิล")}`,
);
const RECEIPT_WORD = new RegExp(
  `\\breceipt\\b|\\brecibo\\b|\\bquittung\\b|kassenbon|\\brecu\\b|\\bricevuta\\b|\\bscontrino\\b|\\bticket\\b|\\bfa(?:c)?tura simplificada\\b|\\bcupom fiscal\\b|\\bdocumento commerciale\\b|收据|小票|结账单|消费单|领收书|レシート|영수증|매출전표|` +
    own("чек|квитанция|квитанція|касова бележка|фискален бон|фискални рачун|фискална сметка|разписка|түбіртек|απόδειξη|فاتورة ضريبية مبسطة|فاتورة مبسطة|إيصال|سند قبض|رسید|रसीद|कैश मेमो|पावती|ใบเสร็จรับเงิน|ใบเสร็จ|ใบกำกับภาษีอย่างย่อ"),
);

function kindOf(view: View, qr: InvoiceQr | null): InvoiceKind {
  // Chinese titles are spread out ("統 一 發 票"); the mainland's seal says 全国统一发票监制章.
  const t = squeeze(view.text).replace(/全国统一发票监制章?/g, "");
  const special = /增值税专用发票/.test(t);
  if (qr?.format === "tw_einvoice" || /电子发票证明联/.test(t)) return "tw_einvoice";
  if (/统一发票|三联式|二联式/.test(t) || (/统一编号|统编/.test(t) && view.pieces.some((p) => TW_NUMBER.test(p.text)))) return "tw_invoice";
  if (/电子发票\(?(?:增值税|普通)/.test(t) || qr?.format === "cn_digital" || (/发票号码:?\d{20}(?!\d)/.test(t) && /纳税人识别号/.test(t))) return special ? "cn_digital_special" : "cn_digital_normal";
  if (special) return "cn_vat_special";
  if (/增值税(?:电子)?普通发票/.test(t) || qr?.format === "cn_vat") return "cn_vat_normal";
  if (/发票代码|定额发票|机打发票|通用.{0,6}发票|客运发票|出租.{0,6}发票/.test(t)) return "cn_other";
  const first = (re: RegExp): number => view.pieces.findIndex((p) => re.test(p.fold) || re.test(squeeze(p.fold)));
  const receipt = first(RECEIPT_WORD);
  // "فاتورة ضريبية مبسطة", "ใบเสร็จรับเงิน/ใบกำกับภาษีอย่างย่อ": the short form of an invoice is what tills print.
  const simple = receipt >= 0 && /مبسطه|อย่างย่อ/.test(view.pieces[receipt]!.fold);
  const invoice = simple ? -1 : first(INVOICE_WORD);
  const page = view.doc.pages[0];
  const slip = !!page && page.height > page.width * 1.6;
  if (receipt >= 0 && (invoice < 0 || receipt < invoice || slip)) return "receipt";
  return invoice < 0 && slip ? "receipt" : "invoice";
}

function titleOf(view: View): string | undefined {
  const size = (p: Piece) => p.size;
  const named = view.pieces.filter((p) => p.block.type === "text" && p.text.length < 40 && (INVOICE_WORD.test(squeeze(p.fold)) || INVOICE_WORD.test(p.fold) || RECEIPT_WORD.test(p.fold)) && !/[:：]/.test(p.text));
  return named.sort((a, b) => size(b) - size(a))[0]?.text.trim();
}

function currencyOf(view: View, kind: InvoiceKind, hits: readonly Hit[]): string {
  if (kind.startsWith("cn_")) return "CNY";
  if (kind.startsWith("tw_")) return "TWD";
  // "درهم" is money in Dubai and in Casablanca: core knows whose, by the paper.
  const text = printedText(view);
  if (writingOf(text).main) return inferCurrency(text);
  for (const h of hits) if (h.key === "currency") for (const v of h.values) {
    const c = namedCurrency(valueText(v));
    if (c) return c;
  }
  const count = new Map<string, number>();
  for (const p of view.pieces) for (const a of readAmounts(p.text)) if (a.currency) count.set(a.currency, (count.get(a.currency) ?? 0) + 1);
  const top = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (top && top.length === 3) return top;
  const named = namedCurrency(view.text);
  const language = view.doc.languages[0] ?? "";
  if (top === "$") {
    // Half of America writes its pesos with this sign.
    const peso = inferCurrency(text);
    if (/^(?:MXN|COP|CLP|ARS|UYU|DOP|PEN)$/.test(peso)) return peso;
  }
  if (top === "$") return named?.endsWith("D") ? named : language === "zh-Hant" ? "TWD" : /\babn\b/.test(view.text) ? "AUD" : /\b(?:hst|qst|pst)\b/.test(view.text) ? "CAD" : /gst reg/.test(view.text) ? "SGD" : "USD";
  if (top === "¥") return (named === "JPY" || named === "CNY" ? named : yenOrYuan(text)) ?? (language === "ja" ? "JPY" : "CNY");
  if (top === "元") return named ?? (language === "zh-Hant" ? "TWD" : "CNY");
  return named ?? inferCurrency(text, language === "zh-Hant" || language === "zh-Hans" || language === "ja" ? { locale: language } : {});
}

function countryOf(kind: InvoiceKind, currency: string): string | undefined {
  if (kind.startsWith("cn_")) return "CN";
  if (kind.startsWith("tw_")) return "TW";
  return ({ USD: "US", CNY: "CN", TWD: "TW", HKD: "HK", JPY: "JP", GBP: "GB", KRW: "KR", CHF: "CH", BRL: "BR", MXN: "MX", COP: "CO", CLP: "CL", ARS: "AR", RUB: "RU", UAH: "UA", KZT: "KZ", RSD: "RS", INR: "IN", THB: "TH", SAR: "SA", AED: "AE", EGP: "EG", AUD: "AU", CAD: "CA", SGD: "SG", MOP: "MO" } as Record<string, string>)[currency];
}

// ---------------------------------------------------------------------------
// Number, code, dates
// ---------------------------------------------------------------------------

type Parsed<T> = { value: T; start: number; end: number; factor?: number } | null;

/** Values behind the labels `keys`, read with `parse`, in the order of the page. */
function collect<T>(hits: readonly Hit[], keys: readonly InvoiceLabel[], parse: (text: string, v: Value) => Parsed<T>): Found<T>[] {
  const out: Found<T>[] = [];
  for (const h of hits) {
    if (!keys.includes(h.key)) continue;
    for (const v of h.values) {
      const r = parse(valueText(v), v);
      if (!r) continue;
      out.push(found(v, r.value, v.start + r.start, v.start + r.end, r.factor ?? 1));
      break;
    }
  }
  return out;
}

const matcher = (re: RegExp, value: (m: RegExpExecArray) => string = (m) => m[0]) => (text: string): Parsed<string> => {
  const m = re.exec(text);
  return m ? { value: value(m), start: m.index, end: m.index + m[0].length } : null;
};

/** The first piece that matches, for numbers printed without a label. */
function anywhere(view: View, re: RegExp, value: (m: RegExpExecArray) => string, trust: number, ok: (p: Piece) => boolean = () => true): Found<string> | undefined {
  for (const p of view.pieces) {
    const m = ok(p) ? re.exec(p.text) : null;
    if (m) return found({ piece: p, start: m.index, end: m.index + m[0].length, trust }, value(m));
  }
  return undefined;
}

const digits = (s: string): string => fold1to1(s).replace(/o/g, "0").replace(/[il|]/g, "1").replace(/\D/g, "");

function numberOf(view: View, hits: readonly Hit[], kind: InvoiceKind, style: DateStyle): Found<string> | undefined {
  if (kind.startsWith("tw_")) return anywhere(view, TW_NUMBER, (m) => m[1]! + digits(m[2]!), 0.98);
  if (kind.startsWith("cn_digital")) {
    const twenty = /(?<!\d)(?:\d\s?){19}\d(?!\s?\d)/;
    return collect(hits, ["number"], matcher(twenty, (m) => digits(m[0])))[0] ?? anywhere(view, twenty, (m) => digits(m[0]), 0.9);
  }
  if (kind.startsWith("cn_vat") || kind === "cn_other") {
    const eight = /(?<!\d)\d{8}(?!\d)/;
    return collect(hits, ["number"], matcher(eight))[0] ?? anywhere(view, /(?:N[o0°º]\.?|№)\s*[:：]?\s*(\d{8})(?!\d)/i, (m) => m[1]!, 0.97) ?? anywhere(view, /^\s*(\d{8})\s*$/, (m) => m[1]!, 0.8, (p) => p.box[1] < p.page.height * 0.3);
  }
  const id = (text: string): Parsed<string> => {
    const m = /[A-Za-z\u0370-\u052f]{0,8}[-_/ ]?\d[\dA-Za-z\u0370-\u052f\-/._]*/.exec(text);
    if (!m || m[0].length < 2 || m.index > 12) return null;
    const day = readDate(m[0], style);
    if (day && day.end - day.start >= m[0].length - 1) return null;
    const value = m[0].replace(/[.\-_/]+$/, "").trim();
    return { value, start: m.index, end: m.index + m[0].length };
  };
  const named = collect(hits, ["number"], id);
  if (named.length) return named[0];
  // "No. NW-2026-088" on a line of its own: letters and digits, so it is no count and no phone number.
  const plain = anywhere(view, /^\s*(?:n[ro°º]|#)\s*[.:]?\s*(?=\S*[A-Z])((?=(?:\D*\d){4})[A-Z\d][A-Z\d\-/]{4,19})\s*$/i, (m) => m[1]!, 0.88, (p) => !p.table && p.box[1] < p.page.height * 0.4);
  if (plain) return plain;
  // "Nº 000.004.170" of a Brazilian nota, "Fatura FT 2026/417" of a Portuguese one: the letters say what kind it is.
  const series = anywhere(view, /(?:^|\s)n[º°o.]{0,2}\s?(\d{3}\.\d{3}\.\d{3})(?![\d.])/i, (m) => m[1]!, 0.93) ?? anywhere(view, /\bfatura(?:[- ]\p{L}+)?\s+(?:n\S{0,3}\s+)?(F[TSR]\s\S{0,8}\/\d+)/iu, (m) => m[1]!, 0.93);
  if (series) return series;
  // "Factura | A-4170"
  for (const p of view.pieces) if (p.table && /^\s*(?:factura|fattura|fatura|facture|invoice|rechnung)\s*:?\s*$/.test(p.fold)) {
    const { right } = neighbours(view, p);
    const m = right && /^\s*([A-Z]{0,5}[-/ ]?\d[\dA-Z\-/]*)\s*$/i.exec(right.text);
    if (m && !readDate(right.text, style)) return found({ piece: right, start: 0, end: right.text.length, trust: 0.93 }, m[1]!);
  }
  // "№ 0000000417" under the word "ФАКТУРА"
  const alone = anywhere(view, /^\s*№\s*(\d{3,20})\s*$/, (m) => m[1]!, 0.9, (p) => !p.table && p.box[1] < p.page.height * 0.4);
  if (alone) return alone;
  // "INVOICE 10023", "Rechnung Nr. 4711"
  return anywhere(view, /\b(?:invoice|rechnung|facture|factura|fattura|fatura|receipt)\s*(?:n[ro°º]\.?|#|:)?\s*([A-Z]{0,5}[-/]?\d[\dA-Z\-/]{2,})/i, (m) => m[1]!, 0.85, (p) => !p.table);
}

function dateOf(view: View, hits: readonly Hit[], style: DateStyle, used: ReadonlySet<unknown>): Found<string> | undefined {
  const parse = (text: string): Parsed<string> => {
    const d = readDate(text, style);
    return d ? { value: d.iso, start: d.start, end: d.end } : null;
  };
  // "Date" over a column of bookings is the title of that column, not the date of the paper.
  const column = ({ piece: { table, cell } }: Hit): boolean => !!table && !!cell && table.cells.filter((c) => c.column === cell.column && c.row > cell.row && readDate(c.text, style)).length > 1;
  const labelled = collect(hits.filter((h) => h.key !== "date" || !column(h)), ["date"], parse);
  if (labelled.length) return labelled[0];
  const later = new Set(hits.filter((h) => h.key === "dueDate" || h.key === "otherDate").flatMap((h) => [h.piece, ...h.values.map((v) => v.piece)]));
  const loose: { f: Found<string>; timed: boolean; listed: boolean; titled: boolean }[] = [];
  for (const p of view.pieces) {
    if (later.has(p) || (p.cell && used.has(p.cell))) continue;
    const d = readDate(p.text, style);
    if (d) loose.push({ f: found({ ...whole(p, 0.95), start: d.start, end: d.end }, d.iso), timed: /^\D{0,3}\d{1,2}\s?[:：]\s?\d{2}/.test(p.text.slice(d.end)), listed: !!p.table, titled: /\d/.test(p.text.slice(0, d.start)) && INVOICE_WORD.test(p.fold.slice(0, d.start)) });
  }
  // The till prints the time behind the day of the purchase, not behind the end of an offer. A list of days ends with the day of the paper.
  // "Счет № 417 от 27 ноября 2026 г." is the day of the bill, whatever contract stands above it.
  const best = loose.find((l) => l.timed) ?? loose.find((l) => l.titled) ?? loose.find((l) => !l.listed) ?? loose.reduce<(typeof loose)[number] | undefined>((a, b) => (a && a.f.value >= b.f.value ? a : b), undefined);
  // Arrival and departure, order and delivery: which day the paper is from is a guess then.
  if (best && !best.timed && !best.titled && loose.some((l) => l.f.value !== best.f.value)) best.f.confidence = Math.min(best.f.confidence, 0.75);
  return best?.f;
}

function dueDateOf(view: View, hits: readonly Hit[], style: DateStyle, date: Found<string> | undefined): Found<string> | undefined {
  const parse = (text: string): Parsed<string> => {
    const d = readDate(text, style);
    return d ? { value: d.iso, start: d.start, end: d.end } : null;
  };
  const [named] = collect(hits, ["dueDate"], parse);
  if (named) return named;
  for (const p of view.pieces) {
    // "… den Betrag bis zum 26.03.2026", "Please pay by 5 May 2026"
    const m = /\b(?:bis(?: zum| spatestens)?|by|before|no later than|avant le|antes del?|entro il|ate)\s+(?=\d|[a-z]{3,9}\s\d)/.exec(p.fold);
    if (m && /uberweis|zahl|betrag|pay|due|remit|regl|pag/.test(p.fold)) {
      const d = readDate(p.text.slice(m.index + m[0].length), style);
      if (d && d.start < 3) return found({ ...whole(p, 0.92), start: m.index + m[0].length + d.start, end: m.index + m[0].length + d.end }, d.iso);
    }
    const net = /\bnet\s*(\d{1,3})\b(?!\s*(?:wt|weight|kg|g\b))/.exec(p.fold);
    if (net && date && /term|due|pay|^\s*net\s*\d+(?:\s*days)?\s*$/.test(p.fold)) {
      const due = new Date(Date.parse(`${date.value}T00:00:00Z`) + Number(net[1]) * 86_400_000).toISOString().slice(0, 10);
      return { ...found({ ...whole(p, 0.85), start: net.index, end: net.index + net[0].length }, due), source: "computed" };
    }
  }
  return undefined;
}

/** 115年11-12月, 中華民國一一五年九、十月份 → "11511", "11509" */
function periodOf(view: View): Found<string> | undefined {
  const n = "[〇零一二三四五六七八九十\\d]";
  const re = new RegExp(`(${n}{2,3})\\s*年\\s*(${n}{1,2})\\s*[-~、,至]\\s*(${n}{1,2})\\s*月`);
  for (const p of view.pieces) {
    const m = re.exec(p.fold);
    const [y, a] = [hanNumber(m?.[1] ?? ""), hanNumber(m?.[2] ?? "")];
    if (m && y && a) return found({ ...whole(p, 1), start: m.index, end: m.index + m[0].length }, `${y}${String(a).padStart(2, "0")}`);
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Sums
// ---------------------------------------------------------------------------

const SUM_KEYS: readonly SumKey[] = ["payable", "total", "subtotal", "tax", "discount", "extra", "paid", "change"];
/** "TOTAL (Qty 2.00": how many, not how much. */
const COUNTED = /(?:qty|quantity|items?|itms?|pcs|pieces|数量|件数|点数)[\s.:：=(]*$/i;

function sumsOf(hits: readonly Hit[], items: ItemsResult, currency: string): Sums {
  // "7.550 د.ك" is seven dinars and a half.
  const exact = THOUSANDTHS.has(currency);
  const amount = (text: string, v: Value): Parsed<number> => {
    // "1 EUR = 1,95583 BGN", "ҚҚС Серия 60001 № 0000417", and the address of the shop below the number it has for the tax office.
    const line = v.piece.fold;
    if (/\d[^=]*=\s*\d/.test(text) || /^[\s:]*(?:серия|№|св-во|свидетельство)/.test(foldText(text)) || (v.start === 0 && v.end === v.piece.text.length && hasOtherLetters(line) && lettersIn(line.replace(MONEY_WORDS, "")) > 10)) return null;
    // "9 1 000", "54 ,000": one number in wide type.
    const wide = /^[\s\d.,]*\d\s+(?:000|[.,]\s?\d{3})\s*$/.test(text) ? toNumber(text) : null;
    if (wide) return { value: wide.value, start: 0, end: text.length, factor: 0.6 };
    // Bulgarian tills print the sum in euros and in leva.
    const all = readAmounts(text, exact ? "." : undefined).filter((a) => !COUNTED.test(text.slice(0, a.start)) && !(a.currency === "BGN" && currency !== "BGN"));
    const a = all[all.length - 1];
    return a ? { value: a.value, start: a.start, end: a.end } : null;
  };
  const out = {} as Sums;
  for (const k of SUM_KEYS) {
    out[k] = [...(items.sums[k] ?? []), ...collect(hits, [k], amount)];
    if (k === "total") out.total.push(...collect(hits, ["wordsOrTotal"], amount));
  }
  return out;
}

/** That something was paid or handed over, not how: "Entregado 5,00". */
const PAID_SOMEHOW = new RegExp(`^(?:${foldText("实收|收款|收您|已付|付现|amount|paid|payment|tendered|deposit|gegeben|entregado|importe pagado|pagado|importo pagato|pagato|valor pago|recebido|お預|받은|받으신|낸|입금|καταβλη|εισπρα|πληρωθηκε|получено|принято|внесено|оплачено|отримано|сплачено|المدفوع|مدفوع|پرداخت شده|دریافتی|مبلغ|प्राप्त|अग्रिम|भुगतान किया|รับมา|รับเงิน|รับชำระ|ชำระ")})`);

/** "Item | Qty | Price" without a column for the sum of a line: whether that is the price of one or of all of them, only the total tells. */
function pricedLines(items: InvoiceItem[], sums: Sums): InvoiceItem[] {
  if (!items.length || items.some((i) => i.amount !== undefined || i.unitPrice === undefined)) return items;
  // The cover charge of an Italian restaurant is a sum of its own.
  const more = total(distinct(sums.extra));
  const aims = [...sums.total, ...sums.payable, ...sums.subtotal].flatMap((f) => [f.value, f.value - more]);
  const fits = (of: (i: InvoiceItem) => number): boolean => aims.some((a) => near(a, cents(items.reduce((s, i) => s + of(i), 0)), 0.011));
  if (fits((i) => i.unitPrice!)) return items.map(({ unitPrice, ...i }) => ({ ...i, ...((i.quantity ?? 1) === 1 ? { unitPrice } : {}), amount: unitPrice! }));
  return fits((i) => (i.quantity ?? 1) * i.unitPrice!) ? items.map((i) => ({ ...i, amount: cents((i.quantity ?? 1) * i.unitPrice!) })) : items;
}

interface Settled {
  subtotal?: Found<number>;
  tax?: Found<number>;
  total?: Found<number>;
  words?: Found<string>;
  /** The prices contain the tax. */
  inclusive: boolean;
  /** Something else on the paper speaks against the total. */
  doubt?: boolean;
}

/** "¥5,500- (税込)", 「金額：¥1,200元整」 alone on a line, in large type: receipts written by hand print their sum like that. */
function headlines(view: View): Found<number>[] {
  const out: { f: Found<number>; size: number }[] = [];
  for (const p of view.pieces) {
    if (p.table || p.block.type !== "text") continue;
    const [a, more] = readAmounts(p.text);
    if (!a || more || !(a.currency || a.decimals === 2) || !(a.value > 0)) continue;
    const rest = (p.text.slice(0, a.start) + p.text.slice(a.end)).replace(/税込み?|稅込|税込|含税|含稅|incl(?:\.|uding)? (?:tax|vat)|ttc|inkl\.? mwst\.?|元整?|円|也|원정?|부가세\s?포함|[#/]/gi, "").replace(MONEY_WORDS, "");
    if (/[\p{L}\d]/u.test(rest)) continue;
    out.push({ f: found({ ...whole(p, 0.93), start: a.start, end: a.end }, a.value), size: p.size });
  }
  return out.sort((a, b) => b.size - a.size).map((x) => x.f);
}

/** Below `CONFIDENCE.high` of the schema: the user is asked to look. */
const TO_CONFIRM = 0.8;

const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];
const total = (list: readonly Found<number>[]): number => cents(list.reduce((s, f) => s + f.value, 0));

/** Different lines only: a sum repeated in a summary counts once. */
const distinct = (list: readonly Found<number>[]): Found<number>[] => list.filter((f, i) => list.findIndex((g) => g.page === f.page && g.box?.[1] === f.box?.[1] && g.value === f.value) === i);

function joined(list: readonly Found<number>[]): Found<number> | undefined {
  const [first] = list;
  if (!first || list.length === 1) return first;
  return { value: total(list), text: list.map((f) => f.text).join(" + "), confidence: Math.min(...list.map((f) => f.confidence)), page: first.page, ...(first.box ? { box: first.box } : {}), source: "computed" };
}

/**
 * Whether an amount looks like the others of its paper. "63.00" among 25.000 and 38.000, or "3" among 12.50 and
 * 8.99 have lost something on the way, however clearly the rest is printed.
 */
function styleOf(view: View): (f: Found<number>) => boolean {
  const kind = (text: string, a: { decimals: number; value: number }): "cents" | "thousands" | "small" | "other" =>
    a.decimals === 2 ? "cents" : /\d[.,]\s?\d{3}(?!\d)/.test(text) ? "thousands" : a.value !== 0 && Math.abs(a.value) < 1000 ? "small" : "other";
  const count = { cents: 0, thousands: 0, small: 0, other: 0 };
  for (const p of view.pieces) for (const a of readAmounts(p.text)) count[kind(p.text.slice(a.start, a.end), a)]++;
  const [usual, often, seldom] = count.cents > count.thousands ? (["cents", count.cents, count.thousands] as const) : (["thousands", count.thousands, count.cents] as const);
  if (often < 3 || often < 3 * seldom) return () => true;
  return (f) => {
    const [a] = f.source === "text" ? readAmounts(f.text) : [];
    const own = a ? kind(f.text, a) : usual;
    return own === usual || own === "other";
  };
}

/** The pieces of a number that was read in several: "9", "1" and "000" close behind each other are 91.000. */
function restOf(view: View, f: Found<number>): string {
  let out = "";
  let box = f.box;
  while (box && out.length < 12) {
    const [, top, right, bottom]: Bounds = box;
    box = undefined;
    for (const p of view.pieces) {
      if (p.page.page !== f.page || !/^\s*[.,]?\d[\d.,\s]*$/.test(p.text) || p.box[2] <= right || Math.min(p.box[3], bottom) - Math.max(p.box[1], top) < 0.5 * (bottom - top)) continue;
      // Where the ink is: the next cell of a table begins right here, its number does not.
      const ink = found(whole(p, 1), 0).box!;
      if (ink[0] < right - 2 || ink[0] - right > bottom - top) continue;
      out += p.text.replace(/\s/g, "");
      box = ink;
      break;
    }
  }
  return out;
}

/** "CASH 70.000, CHANGE 7.000" says what a total comes to that was not read, or read in part: "63.00", "TOTAL 6 3.000". */
function handedOver(sums: Sums, part: Found<number> | undefined): Found<number> | undefined {
  const [paid, change] = [last(sums.paid), last(sums.change)];
  if (!paid || !(paid.value > (change?.value ?? 0)) || (!part && !change)) return undefined;
  const value = cents(paid.value - Math.abs(change?.value ?? 0));
  if (part && !String(value).startsWith(String(readAmounts(part.text)[0]?.value ?? part.value))) return undefined;
  return { ...(part ?? paid), value, text: change ? `${paid.text} - ${change.text}` : paid.text, confidence: Math.min(TO_CONFIRM, 0.9 * paid.confidence), source: "computed" };
}

/** Another sum was paid ("TOTAL 161.00, CASH 161.000"), or one thing alone cost more: a line was missed or a nought was. */
function unlikely(view: View, sum: Found<number>, sums: Sums, more: number, off: number): boolean {
  const { box } = sum;
  const dearer = (p: Piece): boolean => {
    if (!box || p.page.page !== sum.page || p.box[1] >= box[1] || /\p{L}{2}/u.test(p.text)) return false;
    const a = readCellAmount(p.text);
    if (!a || !(a.value > sum.value) || a.signed) return false;
    const ink = found(whole(p, 1), 0).box!;
    return ink[3] <= box[1] + 2 && Math.abs(ink[2] - box[2]) < 1.5 * (box[3] - box[1]);
  };
  if (!off && (view.pieces.some(dearer) || sums.subtotal.some((s) => s.value > sum.value + 0.011))) return true;
  const paid = distinct(sums.paid);
  if (paid.length !== 1 || !(paid[0]!.value > 0)) return false;
  const change = last(sums.change);
  const handed = paid[0]!.value - Math.abs(change?.value ?? 0);
  // Cash is rounded, a tip comes on top, and the change may not have been read.
  const by = Math.max(0.1, 0.01 * sum.value);
  if ([sum.value, sum.value + more, sum.value - off].some((v) => near(handed, v, by) || near(paid[0]!.value, v, by))) return false;
  return !!change || handed < sum.value || handed > 5 * sum.value;
}

/** Chooses the values that agree with each other and with the amount in words. */
function settle(view: View, all: Sums, words: Found<string> | undefined, items: ItemsResult["items"], alone: readonly Found<number>[]): Settled {
  const usual = styleOf(view);
  const odd = new Set<Found<number>>();
  const look = (f: Found<number>): Found<number> => {
    const rest = restOf(view, f);
    if (!rest && usual(f)) return f;
    const joined = rest ? toNumber(f.text.replace(/[^\d.,]/g, "") + rest) : null;
    const out = { ...f, ...(joined ? { value: joined.value } : {}), confidence: Math.min(rest ? 0.6 : TO_CONFIRM, f.confidence) };
    odd.add(out);
    return out;
  };
  const fits = (f: Found<number>): boolean => !odd.has(f);
  const sums: Sums = { ...all, total: all.total.map(look), payable: all.payable.map(look), paid: all.paid.map(look), change: all.change.map(look) };
  const named = [...sums.payable].reverse().concat([...sums.total].reverse());
  // "Balance due 0.00" on a bill that is paid says nothing about what it came to.
  const some = named.filter((f) => f.value !== 0);
  const totals = (some.length ? some : named).sort((a, b) => Number(!fits(a)) - Number(!fits(b)));
  // The figures are under the stamp, the words are not.
  const spelled = words && !totals.length ? parseAmountInWords(words.text) : null;
  if (words && spelled) totals.push({ ...words, value: spelled, confidence: Math.min(0.7, words.confidence), source: "computed" });
  // "IVA incluido. Base 31,32 Cuota 6,58": what the tax was reckoned on stands behind the word for it, too, and the two make up the total.
  const [net, share, third] = distinct(sums.tax).sort((a, b) => b.value - a.value);
  const reckoned = net && share && !third && share.value < 0.35 * net.value && totals.some((t) => near(t.value, net.value + share.value, 0.011));
  if (reckoned) sums.subtotal = [...sums.subtotal, net];
  const taxes = reckoned ? [share] : distinct(sums.tax);
  const taxWays = [...taxes.map((t) => [t]).reverse(), ...(taxes.length > 1 ? [taxes] : [])];
  const off = Math.abs(total(distinct(sums.discount)));
  const more = total(distinct(sums.extra));
  let sum: Found<number> | undefined = words ? totals.find((t) => wordsMatch(words.text, t.value) === "yes") : undefined;
  let tax: Found<number> | undefined;
  let subtotal: Found<number> | undefined;
  search: for (const t of sum ? [sum] : totals) {
    for (const s of [...sums.subtotal].reverse()) {
      for (const way of taxWays) {
        const base = s.value + total(way);
        if (![base, base - off, base + more, base - off + more].some((v) => near(v, t.value, 0.011))) continue;
        [sum, tax, subtotal] = [t, joined(way), s];
        break search;
      }
    }
  }
  if (!totals.some(fits)) sum ??= handedOver(sums, totals[0]);
  sum ??= totals[0];
  // "应收 82.64, 优惠 -2.64, 实收 80.00": it cost what was paid after the discount.
  const less = sum && off ? [...sums.paid, ...totals].find((p) => near(p.value, cents(sum!.value - off))) : undefined;
  if (less && !tax) sum = less;
  if (!sum) {
    const goods = items.every((i) => i.amount !== undefined) && items.length ? cents(items.reduce((s, i) => s + i.amount!, 0)) : undefined;
    // A slip without the word "total": what was paid is what the goods cost.
    sum = sums.paid.find((p) => p.value === goods);
    const net = last(sums.subtotal);
    const due = net && taxes.length ? net.value + total(taxes.length > 1 ? taxes : taxes.slice(0, 1)) : undefined;
    sum ??= due !== undefined ? alone.find((a) => near(a.value, due, 0.011)) : undefined;
    // The largest of several says less than one that stands for itself.
    sum ??= alone[0] && alone.some((a) => a.value !== alone[0]!.value) ? { ...alone[0], confidence: Math.min(TO_CONFIRM, alone[0].confidence) } : alone[0];
    // Only the amount before tax is named: that is not what was paid.
    if (!sum && net) sum = due !== undefined ? { ...net, value: cents(due), text: "", confidence: Math.min(net.confidence, 0.75), source: "computed" } : { ...net, text: "", confidence: Math.min(net.confidence, 0.7), source: "computed" };
  }
  if (!sum) return { inclusive: false, ...(words ? { words } : {}) };
  const doubt = unlikely(view, sum, sums, more, off);
  if (doubt) sum = { ...sum, confidence: Math.min(TO_CONFIRM, sum.confidence) };
  subtotal ??= last(sums.subtotal);
  // Several rates inside the prices: the taxes are added up, unless one of them is already the sum.
  tax ??= taxes.length > 2 ? (taxes.find((t) => near(t.value * 2, total(taxes), 0.011)) ?? joined(taxes)) : taxes.length === 2 && taxes[0]!.value === taxes[1]!.value ? taxes[0] : joined(taxes);
  const inclusive = !!tax && tax.value > 0 && tax.value < sum.value * 0.35 && (!subtotal || near(subtotal.value, sum.value, 0.011));
  if (inclusive) subtotal = { value: cents(sum.value - tax!.value), text: "", confidence: Math.min(sum.confidence, tax!.confidence), page: sum.page, source: "computed" };
  return { inclusive, ...(doubt ? { doubt } : {}), total: sum, ...(tax ? { tax } : {}), ...(subtotal ? { subtotal } : {}), ...(words ? { words } : {}) };
}

function wordsOf(view: View, hits: readonly Hit[]): Found<string> | undefined {
  const parse = (text: string): Parsed<string> => {
    const m = /[^\s⊗ⓧ×:：（(）)¥￥][^¥￥\d]*[元圆圓円整正分角]|[a-zA-Z][a-zA-Z\s\-,/\d]{6,}/.exec(text);
    return m && parseAmountInWords(m[0]) !== null ? { value: m[0].trim(), start: m.index, end: m.index + m[0].length } : null;
  };
  const [named] = collect(hits, ["words", "wordsOrTotal"], parse);
  if (named) return named;
  for (const p of view.pieces) {
    const spoken = (p.fold.match(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million)\b/g) ?? []).length;
    if ((p.text.match(/[壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]/g) ?? []).length < 3 && !(spoken > 1 && /\bonly\b|dollars|pounds|euros|\/100/.test(p.fold))) continue;
    const r = parse(p.text);
    if (r) return found({ ...whole(p, 0.9), start: r.start, end: r.end }, r.value);
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

export function checksOf(v: Invoice, inclusive: boolean, sums: Pick<Sums, "discount" | "extra">): InvoiceCheck[] {
  const out: InvoiceCheck[] = [];
  const add = (id: InvoiceCheck["id"], ok: boolean, expected?: number | string, actual?: number | string) => out.push({ id, ok, ...(expected !== undefined ? { expected } : {}), ...(actual !== undefined ? { actual } : {}) });
  const unit = isZeroDecimalCurrency(v.currency) ? 1 : 0.01;
  const by = unit * 1.1;
  const { total: t, subtotal: s, tax } = v;
  // A total taken from the words proves nothing about them.
  if (v.totalInWords && t && t.text !== v.totalInWords.text) {
    const m = wordsMatch(v.totalInWords.text, t.value);
    add("words_match_total", m !== "no", parseAmountInWords(v.totalInWords.text) ?? v.totalInWords.value, t.value);
  }
  const off = Math.abs(total(distinct(sums.discount)));
  const more = total(distinct(sums.extra));
  const goods = v.items.filter((i) => i.amount !== undefined);
  if (goods.length && goods.length === v.items.length && (s ?? t)) {
    const sum = cents(goods.reduce((n, i) => n + i.amount!, 0));
    // Printed prices may be with or without tax, before or after a discount.
    const aims = [s?.value, t?.value, ...(t ? [t.value + off, t.value - more, t.value + off - more] : []), ...(s ? [s.value + off, s.value - more] : [])].filter((n): n is number => n !== undefined);
    const hit = aims.find((n) => near(n, sum, by));
    add("items_match_subtotal", hit !== undefined, hit ?? (inclusive ? t?.value : s?.value) ?? t?.value, sum);
  }
  const taxed = v.items.filter((i) => i.tax !== undefined);
  if (tax && taxed.length && taxed.length === goods.length) {
    const sum = cents(taxed.reduce((n, i) => n + i.tax!, 0));
    add("items_match_tax", near(sum, tax.value, by), tax.value, sum);
  }
  if (s && tax && t && s.source === "text") {
    const base = s.value + tax.value;
    const aims = [base, base - off, base + more, base - off + more];
    add("subtotal_plus_tax", aims.some((n) => near(n, t.value, by)), t.value, cents(base));
  }
  const rated = v.items.filter((i) => i.taxRate !== undefined && i.tax !== undefined && i.amount !== undefined);
  // The tax office accepts 0.06 per line.
  const slack = Math.max(0.06, unit * 0.6);
  if (rated.length) {
    const wrong = rated.find((i) => !near(i.amount! * i.taxRate!, i.tax!, slack) && !near((i.amount! * i.taxRate!) / (1 + i.taxRate!), i.tax!, slack));
    add("tax_matches_rate", !wrong, ...((wrong ? [cents(wrong.amount! * wrong.taxRate!), wrong.tax!] : []) as [number?, number?]));
  } else if (v.taxRate && s && tax && tax.source === "text") {
    const want = cents(s.value * v.taxRate);
    add("tax_matches_rate", near(want, tax.value, Math.max(slack, 0.005 * v.items.length)), want, tax.value);
  }
  if (v.seller.taxId && v.seller.taxIdValid !== undefined) add("seller_tax_id", v.seller.taxIdValid, undefined, v.seller.taxId.value);
  if (v.buyer.taxId && v.buyer.taxIdValid !== undefined) add("buyer_tax_id", v.buyer.taxIdValid, undefined, v.buyer.taxId.value);
  return out;
}

/** What the checks say about the values they compare. */
function weigh(v: Invoice, doubt = false): void {
  const state = (id: InvoiceCheck["id"]) => v.checks.find((c) => c.id === id)?.ok;
  const good = (f: Found<number> | undefined) => f && (f.confidence = Math.max(f.confidence, 0.98));
  const bad = (f: Found<number> | undefined) => f && (f.confidence = Math.min(f.confidence, 0.6));
  const [words, lines, plus] = [state("words_match_total"), state("items_match_subtotal"), state("subtotal_plus_tax")];
  // A total added up from the subtotal and the tax (it has no text of its own) agrees with them by itself.
  const added = v.total?.source === "computed" && !v.total.text;
  if (words || (!added && (plus || (lines && !doubt && plus === undefined && words === undefined)))) good(v.total);
  else if (words === false || plus === false) bad(v.total);
  if (plus || lines) good(v.subtotal);
  else if (plus === false) bad(v.subtotal);
  if (plus || state("items_match_tax")) good(v.tax);
  else if (plus === false && !state("tax_matches_rate")) bad(v.tax);
}

/** The QR code is not read by eye: it fills gaps and wins over the print where they differ. */
function mergeQr(v: Invoice, qr: InvoiceQr): void {
  const page = v.number?.page ?? 1;
  const wrong: [string, string][] = [];
  let compared = 0;
  const use = <T extends string | number>(printed: Found<T> | undefined, value: T | undefined, same: (a: T, b: T) => boolean = (a, b) => a === b): Found<T> | undefined => {
    if (value === undefined || value === "") return printed;
    if (!printed) return { value, text: String(value), confidence: 0.99, page, source: "qr" };
    compared++;
    if (same(printed.value, value)) return { ...printed, confidence: 0.99 };
    wrong.push([String(value), String(printed.value)]);
    return { ...printed, value, confidence: 0.85, source: "qr" };
  };
  const set = <K extends "number" | "code" | "date" | "checkCode">(k: K, value: string | undefined) => {
    const f = use(v[k], value, k === "checkCode" ? (a, b) => a.replace(/\s/g, "").endsWith(b.slice(-6)) : undefined);
    if (f) v[k] = f;
  };
  set("number", qr.number);
  set("code", qr.code);
  set("date", qr.date);
  set("checkCode", qr.checkCode);
  const amount = qr.amountIncludesTax ? "total" : "subtotal";
  const f = use(v[amount], qr.amount, (a, b) => near(a, b));
  if (f) v[amount] = f;
  for (const [side, id] of [["seller", qr.sellerTaxId], ["buyer", qr.buyerTaxId]] as const) {
    const g = use(v[side].taxId, id);
    if (g) v[side] = { ...v[side], taxId: g, ...(id ? { taxIdValid: true, taxIdScheme: "tw_ubn" as const } : {}) };
  }
  if (!v.items.length && qr.items) v.items = qr.items.map((i) => ({ name: i.name, quantity: i.quantity, unitPrice: i.unitPrice, amount: cents(i.quantity * i.unitPrice), page, confidence: 0.99 }));
  if (compared) v.checks.push({ id: "qr_matches_text", ok: !wrong.length, ...(wrong[0] ? { expected: wrong[0][0], actual: wrong[0][1] } : {}) });
}

export function overall(v: Invoice): number {
  const want: (Found<unknown> | undefined)[] = [v.total, v.date, v.seller.name ?? v.seller.taxId];
  if (v.kind !== "receipt") want.push(v.number);
  if (v.kind.startsWith("cn_")) want.push(v.buyer.name, v.seller.taxId);
  const mean = want.reduce((s, f) => s + (f?.confidence ?? 0.2), 0) / want.length;
  const failed = v.checks.filter((c) => !c.ok).length;
  return Math.round(mean * 0.9 ** Math.min(3, failed) * 100) / 100;
}

// ---------------------------------------------------------------------------

/** Reads an invoice or receipt (one document, all its pages). */
export function readInvoice(input: DocInput, opts: ReadInvoiceOptions = {}): Invoice {
  const view = viewOf(asDocument(input));
  const now = opts.now ?? new Date();
  const qr = opts.qr ? parseInvoiceQr(opts.qr) : null;
  const kind = kindOf(view, qr);
  const all = scan(view, INVOICE_LABELS, new Set<InvoiceLabel>(["remarks"]), true);
  const currency = currencyOf(view, kind, all);
  let country = countryOf(kind, currency);
  const style: DateStyle = { order: dateOrder(view, currency, now), roc: currency === "TWD" || /民国/.test(view.text), calendar: calendarOf(printedText(view)), now };
  const exact = THOUSANDTHS.has(currency);
  const items = readItems(view, exact ? "." : decimalMark(view.text), kind === "receipt" || kind === "tw_invoice" || kind === "cn_other", exact);
  // Titles and goods of the item table are not labels ("Rate", "Card holder, black").
  // "Montant TTC" over a column of figures is the title of that column, not the total of the paper.
  const column = ({ key, piece: { table, cell } }: Hit): boolean =>
    (key === "total" || key === "payable" || key === "subtotal" || key === "tax") && !!table && !!cell && !readAmounts(cell.text).length && table.cells.filter((c) => c.column === cell.column && c.columnSpan === 1 && c.row > cell.row && readAmounts(c.text).length).length > 1 && !table.cells.some((c) => c.row === cell.row && c.column > cell.column && readAmounts(c.text).length);
  // "DUE" alone names what is to be paid; "HANGE DUE" and "Amount past due" are something else.
  const part = (h: Hit): boolean => h.key === "payable" && h.end - h.start === 3 && h.start > 0;
  const hits = all.filter((h) => !part(h) && (!h.piece.cell || (!items.used.has(h.piece.cell) && !column(h))));

  const parties = readParties(view, hits, kind, country);
  if (kind === "tw_einvoice" && !parties.seller.name) {
    // The shop's name stands above 電子發票證明聯.
    const title = view.pieces.find((p) => /电子发票/.test(squeeze(p.fold)));
    const shop = view.pieces.find((p) => title && p.order < title.order && p.page === title.page && p.block.type === "text" && !/\d{4}/.test(p.text));
    if (shop) parties.seller.name = found(whole(shop, 0.95), shop.text.trim());
  }
  if (kind.startsWith("tw_") || kind.startsWith("cn_") || !parties.seller.name) fromStamps(view, parties.seller, country);
  const buyerLabel = hits.find((h) => h.key === "buyer")?.piece;
  if (!/^cn_(?:vat|digital)/.test(kind)) guessSeller(view, parties, kind, items.used, buyerLabel);
  if (kind === "invoice") guessBuyer(view, parties);
  if (parties.seller.taxIdScheme === "eu_vat") country = parties.seller.taxId!.value.slice(0, 2).replace("EL", "GR");
  else if (parties.seller.taxIdScheme === "jp_invoice") country = "JP";

  const words = wordsOf(view, hits);
  const sums = sumsOf(hits, items, currency);
  items.items = pricedLines(items.items, sums);
  const settled = settle(view, sums, words, items.items, headlines(view));
  const number = numberOf(view, hits, kind, style);
  const date = dateOf(view, hits, style, items.used);
  const dueDate = kind === "invoice" ? dueDateOf(view, hits, style, date) : undefined;
  const code = kind === "cn_other" || kind.startsWith("cn_vat") ? (collect(hits, ["code"], matcher(/(?<!\d)\d{10}(?:\d{2})?(?!\d)/))[0] ?? anywhere(view, /^\s*(\d{12}|\d{10})\s*$/, (m) => m[1]!, 0.95, (p) => p.box[1] < p.page.height * 0.3)) : undefined;
  const [checkCode] = kind.startsWith("cn_") ? collect(hits, ["checkCode"], matcher(/\d(?:\s?\d){5,19}/, (m) => digits(m[0]))) : kind.startsWith("tw_") ? collect(hits, ["checkCode"], matcher(/(?<!\d)\d(?:\s?\d){3}(?!\d)/, (m) => digits(m[0]))) : [];
  const period = kind.startsWith("tw_") ? periodOf(view) : undefined;
  const person = (key: InvoiceLabel) => collect(hits, [key], (t) => (t.trim() && t.trim().length <= 24 && !/^[\s（(]*(?:签|章)/.test(t) ? { value: t.trim().replace(/[,，;；]$/, ""), start: 0, end: t.length } : null))[0];
  const [remarks] = collect(
    hits.filter((h) => h.key !== "remarks" || !COMPANY.test(h.piece.fold.slice(0, h.start))),
    ["remarks"],
    (t) => (t.trim().length > 1 ? { value: t.trim(), start: 0, end: t.length } : null),
  );
  const rates = [...new Set([...items.items.map((i) => i.taxRate), ...hits.filter((h) => h.key === "tax").map((h) => readRate(h.piece.text.slice(h.start))?.rate)].filter((r): r is number => r !== undefined))];
  const paid = all.find((h) => h.key === "paid" && sumLabel(h.piece.text) === "paid" && h.values.some((v) => readAmounts(valueText(v)).length));
  const method = hits.find((h) => h.key === "payment")?.values[0];
  const paymentMethod = method ? valueText(method).trim() : paid && !PAID_SOMEHOW.test(paid.piece.fold.slice(paid.start)) ? paid.piece.text.slice(paid.start, paid.end).trim() : undefined;
  const title = titleOf(view);

  const out: Invoice = {
    kind,
    ...(country ? { country } : {}),
    ...(title ? { title } : {}),
    ...(code ? { code } : {}),
    ...(number ? { number } : {}),
    ...(checkCode ? { checkCode } : {}),
    ...(date ? { date } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(period ? { period } : {}),
    currency,
    seller: parties.seller,
    buyer: parties.buyer,
    items: items.items,
    ...(settled.subtotal ? { subtotal: settled.subtotal } : {}),
    ...(settled.tax ? { tax: settled.tax } : {}),
    ...(rates.length === 1 ? { taxRate: rates[0]! } : {}),
    ...(settled.total ? { total: settled.total } : {}),
    ...(settled.words ? { totalInWords: settled.words } : {}),
    ...(remarks ? { remarks } : {}),
    checks: [],
    confidence: 0,
  };
  for (const k of ["payee", "reviewer", "drawer"] as const) {
    const f = person(k);
    if (f) out[k] = f;
  }
  if (paymentMethod) out.paymentMethod = paymentMethod;
  if (qr) mergeQr(out, qr);
  out.checks = [...checksOf(out, settled.inclusive, sums), ...out.checks];
  weigh(out, settled.doubt);
  if (mend(out, !settled.inclusive && !sums.discount.length && !sums.extra.length)) out.checks = [...checksOf(out, settled.inclusive, sums), ...out.checks.filter((c) => c.id === "qr_matches_text")];
  // "*category*goods": the first star of the tax office's category is easily lost.
  if (kind.startsWith("cn_")) out.items = out.items.map((i) => (/^[\u4e00-\u9fff、]{2,12}\*\S/.test(i.name) ? { ...i, name: `*${i.name}` } : i));
  out.confidence = overall(out);
  return out;
}
