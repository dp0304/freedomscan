/**
 * Invoices, bills, bank statements and pay stubs (App. A). Periods are ISO 8601 intervals
 * ("2026-10-15/2026-11-13") or months ("2026-11").
 */
import type { Field } from "@freedomscan/schema";
import {
  boxOwner,
  best,
  cleanName,
  dateParser,
  datesIn,
  firstDate,
  idParser,
  labeled,
  labelRe,
  makeField,
  moneyIn,
  moneyParser,
  paperDay,
  textParser,
  withWords,
  type Ctx,
  type Found,
  type Parser,
} from "./shared.ts";
import { isPaperTitle } from "../util/title.ts";
import { isPersonName } from "./names.ts";
import { isNobody } from "./nobody.ts";
import { findBrand } from "./brands.ts";
import { findTotal, findVendor } from "./receipt.ts";
import { withoutStampWords } from "./stamp.ts";
import { koreanSides } from "./korean.ts";
import { houseOf } from "./house.ts";
import { joinedSpans, joinLines } from "./joined.ts";
import { addDays, daysInMonth, findDaysOfMonth, findYearlessDates, isValidYmd, toIso, toIsoMonth } from "../util/dates.ts";
import { hanFold } from "../util/hanfold.ts";
import { fold1to1, hasLetters, titleCaseIfShouting } from "../util/text.ts";
import { type DocLine, linesBelow, rightNeighbors, sameRow } from "../util/ocr.ts";
import * as W from "../scripts/words.ts";
import { bareText, OTHER_LETTERS, ownLetters, type ScriptId } from "../scripts/letters.ts";
import { consistsOf } from "../scripts/find.ts";

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

const CONNECTOR =
  /^\s*(?:-|–|—|~|～|〜|to|through|thru|until|till|至|到|迄|から|부터|~|au|bis(?:\s+zum)?|al|hasta|a|ate|até|dal|vom|du|(?:and\s+)?(?:end(?:ing|s)?|expir(?:ing|es)|continu(?:ing|es)|terminat(?:ing|es)|run(?:ning|s))(?:\s+(?:on|through|until|to))?)?\s*$/i;
/** Times of day between the two ends, and words that belong to them: 「中午12時起至」, "12:01 a.m. standard time to". */
const CLOCK =
  /[（(][^()（）]{0,14}[)）]|(?:上午|下午|中午|正午|凌晨|午前|午後)?\s*\d{1,2}\s*[時时点點시](?:\s*\d{1,2}\s*分|整|正)?|上午|下午|中午|正午|零時|零时|\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?\s?m\.?)?|\b\d{1,2}\s*(?:[ap]\.?\s?m\.?|uhr\b|h\b)|\b(?:noon|midnight|standard time)\b|[起止始，,]/gi;

/** "Από 01/01/2027 12:00 Έως 01/07/2027 12:00", "с 00:00 ч. 01.01.2027 по 24:00 ч. 31.12.2027", "по 24 ч. 00 мин. 31.12.2027" */
const OTHER_CLOCK = /(?:ώρα|ὥρα|الساعة|ساعت|เวลา)?\s*(?:\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:час(?:ов|а)?|ч\.|год\.?|ώρα|μ\.?μ\.?|π\.?μ\.?|बजे|น\.|ص|م)?|\d{1,2}\s?(?:час(?:ов|а)?|ч\.?|год(?:ин)?\.?)(?:\s?\d{1,2}\s?(?:мин(?:ут)?|хв(?:илин)?)\.?)?)(?=\s|$)/gi;

const monthEnd = (month: string): string => `${month}-${String(daysInMonth(+month.slice(0, 4), +month.slice(5, 7))).padStart(2, "0")}`;

/** "01.11.2026 по 30.11.2026", "01/11/2026 إلى 30/11/2026": nothing but the word for "until" stands between the two days. (The reader loses the last letter of the Persian one, "تا", in a narrow cell.) */
function isUntil(between: string, script: ScriptId): boolean {
  if (script === "arab" && between.trim() === "ت") return true;
  const folded = fold1to1(between).replace(/^\s*(?:г\.|года|р\.|року|г\.)/, (m) => " ".repeat(m.length));
  return consistsOf({ folded, other: bareText(ownLetters(folded, script)) ?? undefined }, W.UNTIL);
}

/** "das 24h de 15/12/2026 às 24h de 15/12/2027", "dalle ore 24 del 31/12/2026 alle ore 24 del 31/12/2027": hours, and the small words around them. */
const ROMANCE_UNTIL = /^[\s,.]*(?:(?:\d{1,2}(?:[:.]\d{2})?\s?(?:horas|hs?|h)?|a las|as|alle|ore|horas|hs?|hasta(?: el| las)?|ate(?: ao| as| o)?|al|a|fino al?|del?|do|di|dia|las|[-–—])(?![a-z\d])[\s,.]*)+$/;

/** A date range or a month inside `text` starting at `from`. */
export function parsePeriod(ctx: Ctx, text: string, from = 0): { value: string; start: number; end: number } | null {
  const seg = text.slice(from);
  // "10/15 - 11/13/2026" (first date without a year)
  const us = /(?<![\d/])(\d{1,2})\/(\d{1,2})\s*[-–~]\s*(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d)/.exec(seg);
  if (us) {
    const y2 = us[5]!.length === 2 ? 2000 + +us[5]! : +us[5]!;
    const [m1, d1, m2, d2] = ctx.order === "MDY" ? [+us[1]!, +us[2]!, +us[3]!, +us[4]!] : [+us[2]!, +us[1]!, +us[4]!, +us[3]!];
    const y1 = m1 > m2 ? y2 - 1 : y2;
    if (isValidYmd(y1, m1, d1) && isValidYmd(y2, m2, d2)) {
      return { value: `${toIso(y1, m1, d1)}/${toIso(y2, m2, d2)}`, start: from + us.index, end: from + us.index + us[0].length };
    }
  }
  // 「2026年第四季度（10月1日至12月31日）」, 「2026年10月1日至12月31日」 with the year far from the first day.
  const zh = /(\d{4})\s*年[^。\n]{0,14}?(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*日?\s*[至到~～—–-]\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(seg);
  if (zh) {
    const [y, m1, d1, m2, d2] = zh.slice(1).map(Number) as [number, number, number, number, number];
    const y2 = m2 < m1 ? y + 1 : y;
    if (isValidYmd(y, m1, d1) && isValidYmd(y2, m2, d2)) return { value: `${toIso(y, m1, d1)}/${toIso(y2, m2, d2)}`, start: from + zh.index, end: from + zh.index + zh[0].length };
  }
  const month = findDaysOfMonth(seg);
  if (month) return { value: `${month.from}/${month.to}`, start: from + month.start, end: from + month.end };
  const dates = datesIn(ctx, text).filter((d) => d.start >= from && d.precision === "day");
  const joined = (a: number, b: number): boolean => CONNECTOR.test(text.slice(a, b).replace(/^\./, "").replace(CLOCK, "").replace(/[()（）]/g, "")) || (ctx.script !== undefined && isUntil(text.slice(a, b).replace(OTHER_CLOCK, " "), ctx.script)) || (ctx.speech !== undefined && ctx.speech !== "ko" && ROMANCE_UNTIL.test(fold1to1(text.slice(a, b))));
  for (let i = 0; i + 1 < dates.length; i++) {
    const a = dates[i]!;
    const b = dates[i + 1]!;
    if (joined(a.end, b.start)) {
      const [s, e] = a.iso <= b.iso ? [a.iso, b.iso] : [b.iso, a.iso];
      return { value: `${s}/${e}`, start: a.start, end: b.end };
    }
  }
  // "01.01.2027 .  31.12.2027 r.": two days in one box, and the words around them were not read.
  if (ctx.script && dates.length === 2 && dates[0]!.iso < dates[1]!.iso && /^\P{L}{1,8}$/u.test(text.slice(dates[0]!.end, dates[1]!.start)) && !/\d/.test(text.slice(dates[0]!.end, dates[1]!.start)) && text.slice(from, dates[0]!.start).trim().length <= 3) return { value: `${dates[0]!.iso}/${dates[1]!.iso}`, start: dates[0]!.start, end: dates[1]!.end };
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
    // "October 1 through November 2, 2026": the first day has its year from the second.
    const [first] = findYearlessDates(text.slice(0, a.start), { from: addDays(a.iso, -350), order: ctx.order }).filter((d) => d.start >= from && joined(d.end, a.start));
    if (first && first.iso < a.iso) return { value: `${first.iso}/${a.iso}`, start: first.start, end: a.end };
  } else {
    // 「11月5日～12月4日」, "Nov 5 – Dec 4", "11/05-12/04": no year at all. A bill is written near the last day of its period, after it or, where the month is paid ahead, before it.
    const day = paperDay(ctx);
    const spaced = text.replace(/(?<=(?<![\d/.-])\d{1,2}\/\d{1,2})-(?=\d{1,2}\/\d{1,2}(?![\d/.-]))/, "~");
    const pair = findYearlessDates(spaced, { from: addDays(day, -175), order: ctx.order }).filter((d) => d.start >= from);
    for (let i = 0; i + 1 < pair.length; i++) {
      const [a, b] = [pair[i]!, pair[i + 1]!];
      if (!joined(a.end, b.start)) continue;
      const end = b.iso;
      const start = a.iso <= end ? a.iso : `${+a.iso.slice(0, 4) - 1}${a.iso.slice(4)}`;
      return { value: `${start}/${end}`, start: a.start, end: b.end };
    }
  }
  const quarter = /(\d{4})\s*年?\s*第?\s*([一二三四1-4])\s*季度?|(?:\bq([1-4])|\b([1-4])\.?\s?(?:st|nd|rd|th|er|do|e|[ºª°])?\s?(?:quarter|quartal|trimestre))\s*(?:of\s+|\/\s?)?(\d{4})/i.exec(seg);
  if (quarter) {
    const q = quarter[2] ? "一二三四".indexOf(quarter[2]) + 1 || +quarter[2] : +(quarter[3] ?? quarter[4])!;
    const y = +(quarter[1] ?? quarter[5])!;
    if (y > 1990 && y < 2100) return { value: `${toIso(y, q * 3 - 2, 1)}/${toIso(y, q * 3, q === 1 || q === 4 ? 31 : 30)}`, start: from + quarter.index, end: from + quarter.index + quarter[0].length };
  }
  const months = datesIn(ctx, text, true).filter((d) => d.start >= from && d.precision === "month");
  // 「2026年09月－2026年10月」, 「2026年9-10月」, "Sep 2026 – Oct 2026"
  const [one, two] = months;
  if (one && two && one.iso < two.iso && joined(one.end, two.start)) return { value: `${one.iso}-01/${monthEnd(two.iso)}`, start: one.start, end: two.end };
  const pair = /(?<!\d)(\d{4}|1\d{2})\s*年\s*(\d{1,2})\s*月?\s*[-–—~至到、]\s*(\d{1,2})\s*月/.exec(seg.replace(/[～〜－]/g, "-"));
  if (pair && +pair[2]! < +pair[3]! && +pair[3]! <= 12) {
    const y = pair[1]!.length === 3 ? +pair[1]! + 1911 : +pair[1]!;
    return { value: `${toIso(y, +pair[2]!, 1)}/${monthEnd(toIsoMonth(y, +pair[3]!))}`, start: from + pair.index, end: from + pair.index + pair[0].length };
  }
  // A Persian month begins and ends within ours.
  if (one) return { value: one.days ? one.days.join("/") : one.iso, start: one.start, end: one.end };
  return null;
}

/** 「이용기간 2026.1 | 1.12~2026.12.11」, two ones set wide apart: which month it is stands on the next line. */
const monthCutOff = (f: Found<string>): boolean => {
  const last = f.spans.at(-1);
  return f.value.endsWith("-01") && last !== undefined && last.line.text.length === last.end && /\d{4}\.1$/.test(last.line.text);
};

/** 「115年11月電信費帳單」, "Statement for November 2026": the month a paper is for stands in its head, without a label. */
function monthInHead(ctx: Ctx): Found<string> | undefined {
  const head = ctx.body.slice(0, 10);
  for (const line of head) {
    const [m] = datesIn(ctx, line.text, true).filter((d) => d.precision === "month").map((d) => ({ value: d.iso, conf: 0.8, spans: [{ line, start: d.start, end: d.end }] }));
    if (m && !(ctx.speech === "ko" && monthCutOff(m))) return m;
    // "Novembro | de 2026": the year stands in the next line.
    const next = m || !ctx.speech ? undefined : ctx.body[ctx.body.indexOf(line) + 1];
    const both = next && /^\s*de(?:l| )\s?20\d\d\s*$/.test(next.folded) ? datesIn(ctx, `${line.text.trim()} ${next.text.trim()}`, true).find((d) => d.precision === "month") : undefined;
    if (next && both) return { value: both.iso, conf: 0.78, spans: [line, next].map((l) => ({ line: l, start: 0, end: l.text.length })) };
  }
  // 「12 月份管理費繳費通知單」: the year is the one of the day the paper is from.
  for (const line of head) {
    const m = /(?<![\d年])\s*(\d{1,2})\s*(?:月份|월분|월 (?:이용|사용|청구|고지|요금|관리비))/.exec(line.text);
    const month = m ? +m[1]! : 0;
    if (!m || month < 1 || month > 12) continue;
    const day = paperDay(ctx);
    const years = [-1, 0, 1].map((k) => +day.slice(0, 4) + k);
    const far = (y: number): number => Math.abs(y * 12 + month - (+day.slice(0, 4) * 12 + +day.slice(5, 7)));
    const year = years.sort((a, b) => far(a) - far(b))[0]!;
    return { value: toIsoMonth(year, month), conf: 0.78, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
  }
  return undefined;
}

/** 「請於2026年12月31日前至櫃檯繳納」, "Please pay by December 20": the sentence says it. */
function dueInSentence(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.body) {
    if (!/[缴繳付交匯汇]|\bpay(?:ment|able)?\b|\bremit|\bzahl|\buberweis|\bregler\b|\bpagar\b|\bpagare\b/.test(line.folded)) continue;
    const days = [...datesIn(ctx, line.text), ...findYearlessDates(line.text, { from: paperDay(ctx), order: ctx.order })];
    const d = days.find((m) => m.precision === "day" && !m.other && (/^\s*(?:（[^（）]*）)?\s*(?:之前|以前|前|截止)/.test(line.text.slice(m.end)) || /\b(?:by|before|no later than|bis(?: zum)?|avant le|antes del?|entro il)\s*$/.test(line.folded.slice(0, m.start))));
    if (d) return { value: d.iso, conf: 0.84, spans: [{ line, start: d.start, end: d.end }] };
  }
  return undefined;
}

/** A date, or a day without its year: bills say 「12 月 20 日前」 and "Pay by Dec 20". */
export function dueParser(ctx: Ctx): Parser<string> {
  const full = dateParser(ctx);
  return (text, line, from) => {
    const d = full(text, line, from);
    if (d) return d;
    const [y] = findYearlessDates(text, { from: paperDay(ctx), order: ctx.order }).filter((m) => m.start >= from);
    return y ? { value: y.iso, start: y.start, end: y.end, trust: /[月a-z]/i.test(y.raw) ? 0.93 : 0.84 } : null;
  };
}

export function findPeriod(ctx: Ctx, labels: RegExp, opts: { beginLabels?: RegExp; endLabels?: RegExp } = {}): Found<string> | undefined {
  const viaLabel = best(labeled(ctx, labels, (text, _line, from) => parsePeriod(ctx, text, from), { below: 1 }));
  if (viaLabel && !(ctx.speech === "ko" && monthCutOff(viaLabel))) return viaLabel;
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
  "payment due date", "due date", "payment due by", "payment due", "pay by", "due by", "please pay by", "due on", "due", "autopay is scheduled for", "autopay scheduled for", "autopay date", "autopay on", "will be charged on",
  /最[晚后後遲迟][\u4e00-\u9fff]{0,4}[日期限]/, "繳費期限", "繳款期限", "繳納期限", "缴费期限", "缴费截止日期", "缴费截止", "缴款期限", "繳款截止日", "繳費截止日", "截止日期", "最後繳款日", "最后还款日", "到期还款日", "還款日", "付款期限", "付款截止", "付款到期日", "到期日",
  "お支払期限", "お支払い期限", "支払期限", "支払期日", "振替日", "引落日", "お振込期限",
  "납부기한", "납기일", "납부마감일", "결제일",
  "fecha limite de pago", "fecha de vencimiento", "vencimiento", "fecha limite", "date limite de paiement", "date d'echeance", "echeance",
  "a payer avant le", "a regler avant le", "fallig am", "falligkeit", "zahlbar bis", "zahlungsziel", "scadenza", "data di scadenza", "entro il",
  "data de vencimento", "vencimento", "pagar ate",
  "납기", "납기내", "납부기일", "납부 기한", "결제기한", "결제 기한", "지급기한", "입금기한", "자동이체일", "출금일", "이체예정일", "의견제출기한",
  "limite de pago", "fecha de vto. para el pago", "fecha de vto para el pago", "fecha de vto", "fecha de cargo", "fecha de cobro", "fecha de pago oportuno", "pago oportuno", "pagar antes del", "pague antes del", "pagar antes de", "vence el", "fecha limite de pago con reduccion", "fecha maxima de pago", "data limite de pagamento", "data limite para pagamento", "data limite", "data do vencimento", "pagamento ate", "vence em",
  "scadenza pagamento", "data scadenza", "da pagare entro il", "pagare entro il", "termine di pagamento", "entro e non oltre il",
], W.DUE);

const ACCOUNT_LABELS = labelRe([
  "account number", "account no", "account #", /\baccount(?=\s*[:：])/, "acct no", "acct #", "acct", "customer number", "customer no", "customer id", "service account",
  "用戶編號", "用户编号", "用戶號碼", "用户号码", "用戶代號", "用戶號", "用户号", "電號", "电号", "水號", "水号", "戶號", "户号", "客戶編號", "客户编号", "客戶號碼", "客户号", "帳號", "账号", "賬號", "帳戶號碼", "账户号码", "賬戶號碼", "門號", "手機號碼", "手机号码", "住戶編號", "合同号", "お客様番号", "お客さま番号", "ご契約番号", "契約番号", "口座番号", "고객번호", "납부자번호", "계좌번호",
  "numero de cuenta", "n de cuenta", "numero de contrato", "numero de client", "reference client", "n client", "n° client", "n° de client", "n° de compte", "kundennummer", "vertragskonto",
  "vertragsnummer", "kontonummer", "codice cliente", "numero cliente", "numero di conto", "numero do cliente", "codigo do cliente", "numero da conta",
  "청구계정번호", "계정번호", "계약번호", "수용가번호", "가입자번호", "회원번호", "서비스번호", "계좌 번호", "고객 번호",
  "nº de cliente", "n.º de cliente", "n° de cliente", "no. de cliente", "num. de cliente", "n. de cliente", "nº cliente", "n.º cliente", "n° cliente", "no. cliente", "num. cliente", "n. cliente", "nº do cliente", "n.º do cliente", "n° do cliente", "no. do cliente", "num. do cliente", "n. do cliente", "nº de cuenta", "n.º de cuenta", "n° de cuenta", "no. de cuenta", "num. de cuenta", "n. de cuenta", "nº cuenta", "n.º cuenta", "n° cuenta", "no. cuenta", "num. cuenta", "n. cuenta", "nº de contrato", "n.º de contrato", "n° de contrato", "no. de contrato", "num. de contrato", "n. de contrato", "nº da conta", "n.º da conta", "n° da conta", "no. da conta", "num. da conta", "n. da conta", "nº da instalacao", "n.º da instalacao", "n° da instalacao", "no. da instalacao", "num. da instalacao", "n. da instalacao", "nº de servicio", "n.º de servicio", "n° de servicio", "no. de servicio", "num. de servicio", "n. de servicio",
  "numero de cliente", "numero de cuenta", "codigo de cliente", "referencia del contrato", "cuenta contrato", "numero de servicio", "contrato n", "conta contrato", "conta corrente", "conta", "numero da instalacao", "codice utenza", "codice contribuente", "conto corrente n", "conto n",
], W.ACCOUNT);
/** "р/с 40702…": the account of the one who is paid. */
const PAYEE_ACCOUNT = withWords(/(?!)/, W.NOT_ACCOUNT);
const ACCOUNT_VALUE = /[A-Z0-9][A-Z0-9 -]{2,26}[A-Z0-9]/i;
/** "1.0417004", "0417/004170" */
const DOTTED_ACCOUNT = /[A-Z0-9][A-Z0-9 ./-]{2,26}[A-Z0-9]/i;
/** "Contrato: 004170417": the account of a bill that names no other. */
const CONTRACT_AS_ACCOUNT = labelRe(["contrato", "contratto", "suministro", "numero de suministro", "codice fornitura", "numero fornitura", "abonado"]);

function accountParser(value = ACCOUNT_VALUE): (text: string, line: DocLine, from: number) => { value: string; start: number; end: number } | null {
  const p = idParser(value);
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
  "승인번호", "청구서번호", "계산서번호", "거래번호", "일련번호", "청구번호",
  "numero da nota", "numero da nfs-e", "numero da nf-e", "nº da nota", "n° da nota", "comp. nro", "comprobante nro", "nro. de comprobante",
  "nº de factura", "n.º de factura", "n° de factura", "no. de factura", "num. de factura", "n. de factura", "nº factura", "n.º factura", "n° factura", "no. factura", "num. factura", "n. factura", "nº da fatura", "n.º da fatura", "n° da fatura", "no. da fatura", "num. da fatura", "n. da fatura", "nº fatura", "n.º fatura", "n° fatura", "no. fatura", "num. fatura", "n. fatura", "nº fattura", "n.º fattura", "n° fattura", "no. fattura", "num. fattura", "n. fattura", "nº documento", "n.º documento", "n° documento", "no. documento", "num. documento", "n. documento", "nº da nota", "n.º da nota", "n° da nota", "no. da nota", "num. da nota", "n. da nota",
  "factura nº", "factura n.º", "factura n°", "factura num.", "factura", "serie y folio", "folio", "fatura nº", "fatura n.º", "fatura n°", "fatura", "fatura-recibo nº", "fatura-recibo n.º", "fatura-recibo", "nota fiscal nº", "nf-e nº", "fattura nº", "fattura n.", "fattura n°", "fattura", "bolletta n.", "bolletta n", "numero documento",
], W.INVOICE_NO);
const INVOICE_NO_VALUE = /(?:n[o°º]\.?\s*|#\s*|:\s*)?([A-Z0-9][A-Z0-9\-/._]{2,29})/i;
/** "№ 14-У", "417", "ΤΠΥ-0417": numbers on papers in the other scripts, with letters of theirs. */
export const OTHER_NO_VALUE = new RegExp(`(?:n[o°º]\\.?|№|#|:)?\\s*((?:[A-Z${OTHER_LETTERS}]{1,5}[-/ ]?)?\\d[A-Z0-9${OTHER_LETTERS}\\-/._]{0,24})(?![\\d.]*[.,/]\\d)`, "i");
/** "الفترة 01/11/2026 - 30/11/2026": no invoice was written on the first day of what it is for. */
const OTHER_PERIOD = labelRe([], W.PERIOD);
const ISSUE_LABELS = labelRe([
  "invoice date", "date of issue", "issue date", "issued on", "date issued", "billing date", "date",
  "請求日", "発行日", "請求書発行日", "開票日期", "开票日期", "發票日期", "开具日期", "日期", "작성일자", "발행일", "청구일",
  "fecha de factura", "fecha de emision", "fecha", "date de facture", "date d'emission", "date de facturation", "rechnungsdatum", "ausstellungsdatum",
  "datum", "data fattura", "data di emissione", "data documento", "data de emissao", "data da fatura", "data",
  "작성일", "발행일자", "발급일", "청구일자", "fecha factura", "fecha y hora de emision", "data da emissao", "emitida a", "emitida em", "emitido em", "data emissione", "emessa il", "emessa in data",
], W.FORM_DATE);
const ISSUER_LABELS = labelRe([
  "from", "seller", "issued by", "vendor", "supplier", "biller", "销售方名称", "销售方信息", "销售方", "賣方", "賣方名稱", "請求元", "発行者", "発行元", "공급자 상호", "공급자",
  "emisor", "proveedor", "vendedor", "emetteur", "fournisseur", "vendeur", "rechnungssteller", "lieferant", "verkaufer", "fornitore", "emittente", "cedente",
  "emitente", "fornecedor",
  "transmitente", "prestador", "prestador de servicos", "prestador do servico", "prestador dos servicos", "cedente/prestatore", "cedente / prestatore",
], W.ISSUER);
const RECIPIENT_LABELS = labelRe([
  "bill to", "billed to", "invoice to", "sold to", "customer", "client", "to", "buyer", "购买方名称", "购买方信息", "购买方", "買方", "買受人", "請求先", "宛先", "공급받는자 상호",
  "공급받는자", "cliente", "facturar a", "client", "facture a", "acheteur", "kunde", "rechnungsempfanger", "empfanger", "destinatario", "cessionario", "destinatário",
  "receptor", "adquirente", "tomador", "tomador de servicos", "tomador do servico", "tomador dos servicos", "apellido y nombre / razon social", "apellido y nombre/razon social", "cessionario/committente", "cessionario / committente", "spett.le", "spettabile", "exmo.(s) sr.(s)", "exmos. senhores", "exmo(s). senhor(es)", "destinatario / remetente", "titular", "intestatario",
  "senor(es)", "senores", "senor(a)", "sr(es)", "razon social del cliente", "direccion de facturacion", "indirizzo di fatturazione", "endereco de faturamento", "morada de faturacao",
], W.RECIPIENT);
const INVOICE_TOTAL_LABELS = labelRe([
  "invoice total", "total due", "amount due", "balance due", "grand total", "total amount", "total", "amount", "价税合计", "價稅合計", "合計金額", "ご請求金額",
  "請求金額", "御請求額", "合計", "合计", "總計", "总计", "總金額", "总金额", "합계금액", "청구금액", "합계", "importe total", "total factura", "total a pagar",
  "total ttc", "montant ttc", "net a payer", "montant total", "gesamtbetrag", "rechnungsbetrag", "endbetrag", "zu zahlen", "totale fattura", "totale documento",
  "totale", "valor total", "total da fatura", "total a pagar", "valor total da nota", "importancia recebida", "importe factura", "total importe factura", "총 청구금액", "청구 금액", "총액", "total a percibir",
], W.ANY_TOTAL);

const FIRM_NAME_LABELS = labelRe([], W.FIRM_NAME);
const named = textParser({ max: 80 });
/** What stands beside the box of who is billed; so it is known for a title. */
labelRe(["direccion de envio", "direccion de entrega", "indirizzo di spedizione", "indirizzo di consegna", "endereco de entrega", "endereco de envio", "morada de entrega", "morada de envio"]);
const OVER_ADDRESS = labelRe(["bill to", "billed to", "invoice to", "sold to", "facturar a", "facture a", "rechnung an", "spett.le", "spettabile", "exmo.(s) sr.(s)", "exmos. senhores", "datos del cliente"]);
const SMALL_FIGURES = labelRe(["小写", "小寫"]);

/** "名称：…" on a mainland VAT invoice, up to the next title: in a PDF both parties can stand in one line. Matched in simplified characters. */
// Paper forms print "名      称", which is often read as two pieces.
const PARTY_TITLE = "(?:^称|(?<=^|[^\\u4e00-\\u9fff]|方|信息)名\\s*称)\\s*[:：]\\s*";
const PARTY_NAME = new RegExp(`${PARTY_TITLE}(\\S.{2,59}?)\\s*(?=$|购\\s*买?\\s*方|销\\s*售?\\s*方|名\\s*称\\s*[:：]|纳税人识别号|统一社会信用代码|地\\s*址)`, "g");
const PARTY_APART = new RegExp(`${PARTY_TITLE}$`);
const EITHER_SIDE = /.*([购销])\s*[买售]?\s*方/;

/**
 * The parties of a mainland VAT invoice stand behind the same label ("名称："), the buyer first: on
 * the left of digital invoices, on top of paper ones. When only one of them was read, its place says whose it is.
 */
function chineseParties(ctx: Ctx): { buyer?: Found<string>; seller?: Found<string> } {
  const folds = ctx.body.map((line) => hanFold(line.folded).trimEnd());
  if (!folds.some((f) => /发票/.test(f)) || !folds.some((f) => /纳税人识别号|统一社会信用代码|价税合计|购买方|销售方/.test(f))) return {};
  const total = folds.findIndex((f) => /价税合计/.test(f));
  const items = folds.findIndex((f) => /规格型号|应税劳务|项目名称/.test(f));
  const sideOf = (i: number, upTo: number): "buyer" | "seller" | undefined => {
    const above = folds[i - 1] ?? "";
    const said = EITHER_SIDE.exec(folds[i]!.slice(0, upTo)) ?? (above.length <= 8 ? EITHER_SIDE.exec(above) : null);
    if (said) return said[1] === "购" ? "buyer" : "seller";
    if (total >= 0 && i > total) return "seller";
    const box = ctx.body[i]!.box;
    return i < items && box ? (box[0] + box[2] > 1 ? "seller" : "buyer") : undefined;
  };
  const names = ctx.body.flatMap((line, i) => {
    const f = folds[i]!;
    const lead = f.length - f.trimStart().length;
    const found = [...f.slice(lead).matchAll(PARTY_NAME)].map((m) => {
      const start = lead + m.index + m[0].indexOf(m[1]!, m[0].search(/[:：]/));
      return { side: sideOf(i, lead + m.index), value: cleanName(line.text.slice(start, start + m[1]!.length)), conf: 0.94, spans: [{ line, start, end: start + m[1]!.length }] };
    });
    const next = !found.length && PARTY_APART.test(f.slice(lead)) ? rightNeighbors(ctx.body, line)[0] : undefined;
    if (next && next.text.trim().length > 2 && !/[:：]/.test(next.text) && !isNobody(next.text)) found.push({ side: sideOf(i, f.length), value: cleanName(next.text), conf: 0.92, spans: [{ line: next, start: 0, end: next.text.length }] });
    return found;
  });
  const [first, second] = names;
  if (names.length === 2 && first!.side !== "seller" && second!.side !== "buyer") return { buyer: first!, seller: second! };
  const buyer = names.find((n) => n.side === "buyer");
  const seller = names.find((n) => n.side === "seller");
  return { ...(buyer ? { buyer } : {}), ...(seller ? { seller } : {}) };
}

/** A line and those right below it that begin where it does: a name and its address. */
function blockOf(ctx: Ctx, line: DocLine): DocLine[] {
  const out = [line];
  while (out.length < 6) {
    const last = out[out.length - 1]!;
    const next = last.box && linesBelow(ctx.body, last, 1)[0];
    if (!next?.box || Math.abs(next.box[0] - last.box![0]) > 0.015 || next.box[1] - last.box![3] > last.box![3] - last.box![1]) break;
    out.push(next);
  }
  return out;
}

/** "Рахунок № 118 від 01 грудня 2026 р.", or the day alone in the line below: the title of an invoice says from when it is. */
function dayOfTitle(ctx: Ctx, title: DocLine): Found<string> | undefined {
  const next = ctx.body[ctx.body.indexOf(title) + 1];
  for (const line of next ? [title, next] : [title]) {
    const d = datesIn(ctx, line.text).find((m) => m.precision === "day");
    // "от", "від", "της" before it, and at most a "г." behind.
    if (d && (line === title || (d.start <= 5 && line.text.length - d.end <= 5))) return { value: d.iso, conf: 0.88, spans: [{ line, start: d.start, end: d.end }] };
  }
  return undefined;
}

/** The two boxes of a Brazilian invoice for services, each with "Nome/Razão Social" in it. What stands on top of it is the town. */
const SERVICE_BOX = { issuer: /^\s*prestador (?:de|dos?) servicos?\s*$/, recipient: /^\s*tomador (?:de|dos?) servicos?\s*$/ } as const;
const SERVICE_NAME = labelRe(["nome/razao social", "nome / razao social", "razao social", "nome"]);
function serviceParty(ctx: Ctx, who: keyof typeof SERVICE_BOX): Found<string> | undefined {
  const at = ctx.speech === "pt" ? ctx.body.findIndex((l) => SERVICE_BOX[who].test(l.folded)) : -1;
  const near = at < 0 ? [] : ctx.body.slice(at + 1, at + 7);
  return near.length ? labeled(ctx, SERVICE_NAME, textParser({ max: 80, parted: true }), { below: 1, conf: 0.9 }).find((f) => near.includes(f.spans[0]!.line)) : undefined;
}

export function extractInvoice(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const cn = ctx.speech === "ko" ? koreanSides(ctx) : chineseParties(ctx);
  const twNumber = ctx.body.map((line) => ({ line, m: /\b([A-Z]{2})-?(\d{8})\b/.exec(line.text) })).find((x) => x.m);
  const numbers = labeled(ctx, INVOICE_NO_LABELS, (text, line, from) => {
    const r = idParser(line.other || ctx.script ? OTHER_NO_VALUE : INVOICE_NO_VALUE, { group: 1 })(text, line, from);
    if (!r || !/\d/.test(r.value) || datesIn(ctx, r.value).length) return null;
    // "Счет на оплату № 417 от 27 ноября": the number stands right behind its title.
    if (ctx.script && hasLetters(text.slice(from, r.start), 3)) return null;
    // "INV-2026-0417": its first letters are a label, too.
    const lead = (ctx.script && /(?<![A-Za-z])[A-Za-z]{1,5}[-/]$/.exec(text.slice(0, r.start))?.[0]) || "";
    return { start: r.start - lead.length, end: r.end, value: (lead + r.value).replace(/[-/._]+$/, "") };
  }, { below: 1, exclude: /^\s*inv[-_#]?\d/ }); // "INV-10023" is the number, not its label
  // Paper VAT invoices print "№ 00654321" in the corner.
  const corner = ctx.speech === undefined && (cn.buyer || cn.seller) ? ctx.body.map((line) => ({ line, m: /(?:n[o°º0]\.?|№)\s*[:：]?\s*(\d{8})(?!\d)/i.exec(line.text) })).find((x) => x.m) : undefined;
  // "ФАКТУРА | ОРИГИНАЛ | № 0000000417": the sign says what it is, and nothing else does.
  // "Nº 000.004.170" under "DANFE": the same in Brazil.
  const alone = ctx.speech === "pt" ? ctx.body.slice(0, 14).map((line) => ({ line, m: /^\s*N[º°o.]{1,2}\s?:?\s?(\d{3}(?:\.\d{3})+|\d{4,9})\s*$/.exec(line.text) })).find((x) => x.m) : ctx.script === "cyrl" ? ctx.body.slice(0, 8).map((line) => ({ line, m: /^\s*(?:№|N[o°º])\s?(\d[\d/-]{2,19})\s*$/.exec(line.text) })).find((x) => x.m) : undefined;
  const number = best(numbers) ?? (alone ? { value: alone.m![1]!, conf: 0.82, spans: [{ line: alone.line, start: 0, end: alone.line.text.length }] } : undefined) ?? (corner ? { value: corner.m![1]!, conf: 0.9, spans: [{ line: corner.line, start: corner.m!.index, end: corner.m!.index + corner.m![0].length }] } : undefined) ?? (twNumber ? { value: `${twNumber.m![1]}-${twNumber.m![2]}`, conf: 0.9, spans: [{ line: twNumber.line, start: twNumber.m!.index, end: twNumber.m!.index + twNumber.m![0].length }] } : undefined);
  if (number) fields.push(makeField("invoiceNumber", number));

  const inBoxOf = (who: "issuer" | "recipient"): Found<string> | undefined => labeled(ctx, FIRM_NAME_LABELS, named, { below: 0 }).find((f) => boxOwner(ctx, f.spans[0]!.line) === who);
  // "مهر و امضای فروشنده | مهر و امضای خریدار": where the two sign, their titles stand once more and name nobody.
  const plain: Parser<string> = (text, line, from) => (W.SIGN_HERE.test(line.other) ? null : named(text, line, from));
  // 销售方 at the foot of a paper invoice is the place for the stamp.
  const issuerLabeled = cn.seller ?? serviceParty(ctx, "issuer") ?? best(labeled(ctx, ISSUER_LABELS, (text, line, from) => {
    const v = plain(text, line, from);
    const name = v && withoutStampWords(v.value);
    return name ? { ...v, value: name } : null;
  }, { below: 1 })) ?? (ctx.script ? inBoxOf("issuer") : undefined);
  // "Bill To" is a heading over an address; what stands beside it is another block.
  let recipient = cn.buyer ?? serviceParty(ctx, "recipient") ?? best(labeled(ctx, OVER_ADDRESS, textParser({ max: 80 }), { right: false, below: 1 })) ?? best(labeled(ctx, RECIPIENT_LABELS, plain, { below: 1, exclude: /customer (?:service|care|number|no|id)|(?:n[°ºo]\.?|numero(?: de)?|num\.?) ?client|to pay|to be|due to|(?:payable|subject|according|prior|refer|up|welcome) to/ }));
  if (!recipient) {
    const line = ctx.body.find((l) => /(?:御中|様|殿)\s*$/.test(l.text.trim()));
    if (line) recipient = { value: line.text.trim().replace(/\s*(?:御中|様|殿)\s*$/, ""), conf: 0.85, spans: [{ line, start: 0, end: line.text.length }] };
  }
  // "ΣΤΟΙΧΕΙΑ ΠΕΛΑΤΗ" and below it "Επωνυμία: …"
  if (!recipient && ctx.script) recipient = inBoxOf("recipient");
  /** The firm at the top, but none out of the customer's box: nobody bills themselves. */
  const seller = (): Found<string> | undefined => {
    const theirs = new Set(recipient?.spans.flatMap((s) => blockOf(ctx, s.line)));
    const found = findVendor({ ...ctx, body: ctx.body.filter((l) => !theirs.has(l)) }, ["merchant", "utility", "bank", "insurer", "maker", "employer"]);
    // "名称：…" on a mainland invoice is one of the two sides, and nothing says which.
    return found && found.conf > 0.8 && found.spans.some((s) => /名\s*称\s*[:：]/.test(hanFold(s.line.folded))) ? { ...found, conf: 0.8 } : found;
  };
  // (Where the heading over the customer's box was not read, their name stands behind the one of the firm's.)
  const issuer = issuerLabeled && !(recipient && cleanName(issuerLabeled.value) === cleanName(recipient.value)) ? { ...issuerLabeled, value: titleCaseIfShouting(cleanName(issuerLabeled.value)) } : seller();
  // "Example GmbH · Example Road 7 · 00000 Town" is a letterhead in one line.
  if (issuer) fields.push(makeField("issuer", { ...issuer, value: issuer.value.split(/\s+[·•|]\s+/)[0]! }));
  if (recipient) fields.push(makeField("recipient", { ...recipient, value: titleCaseIfShouting(cleanName(recipient.value)) }));

  const issue = best(labeled(ctx, ISSUE_LABELS, dateParser(ctx, { past: true }), { below: 1, exclude: /due|vencim|echeance|limite|scadenza|fallig|期限|납부/ })) ?? (ctx.script && number ? dayOfTitle(ctx, number.spans[0]!.line) : undefined) ?? firstDate(ctx, ctx.script ? { skip: OTHER_PERIOD } : {});
  if (issue) fields.push(makeField("issueDate", issue));
  let due = best(labeled(ctx, DUE_LABELS, dueParser(ctx), { below: 1 }));
  if (!due && issue) {
    const terms = ctx.body
      .map((line) => ({ line, m: /\bnet\s*(\d{1,3})\b|(\d{1,3})\s*days?\b|(\d{1,3})\s*日以内|(\d{1,3})\s*(?:天内|天內)|(\d{1,3})\s*(?:dias|días|jours|tage|giorni)/.exec(line.folded) }))
      .find((x) => x.m && /(term|net|pay|due|以内|内|内に|支払|付款|plazo|pago|paiement|zahlbar|pagamento)/.test(x.line.folded));
    if (terms) {
      const n = +(terms.m!.slice(1).find((g) => g !== undefined) ?? 0);
      if (n > 0) due = { value: addDays(issue.value, n), conf: 0.75, spans: [{ line: terms.line, start: terms.m!.index, end: terms.m!.index + terms.m![0].length }] };
    }
  }
  if (!due && ctx.speech && ctx.speech !== "ko") due = daySaid(ctx);
  if (due) fields.push(makeField("dueDate", due));
  // 价税合计 in digits stands behind （小写）; the 合计 row above it is without tax.
  const amount = best(labeled(ctx, SMALL_FIGURES, moneyParser(ctx), { below: 0 })) ?? findTotal(ctx, INVOICE_TOTAL_LABELS);
  if (amount) {
    fields.push(makeField("amount", amount));
    fields.push(makeField("currency", { value: amount.currency ?? ctx.currency, conf: ctx.currencyAsked ? 0.8 : amount.currency ? 0.93 : 0.85, spans: amount.spans.slice(-1) }));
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
  "이용기간", "사용 기간", "이용 기간", "부과기간", "청구월", "사용월", "이용월", "고지월", "periodo facturado", "periodo de faturacao", "mes de referencia", "mes/ano", "referencia (mes/ano)", "competenza",
], W.PERIOD);
const AMOUNT_DUE_LABELS = labelRe([
  "total amount due", "amount due", "total due", "please pay", "new balance", "balance due", "amount to pay", "total current charges", "total",
  /(?:应[交缴付]|應[交繳付])[\u4e00-\u9fff]{0,3}[费費]用?/, "應繳總金額", "應繳金額", "应缴金额", "应缴总额", "本期應繳", "本期应缴", "本期应还", "本期应还款额", "應繳合計", "应缴合计", "繳費金額", "繳費總金額", "缴费金额", "應繳", "应缴", "本期應繳總額", "應付金額", "应付金额", "總額", "合計", "合计",
  "ご請求予定金額", "請求予定金額", "ご請求金額", "請求金額", "今回請求額", "ご請求額", "お支払金額", "납부할 금액", "납부하실 금액", "청구금액", "납부금액",
  "importe a pagar", "total a pagar", "importe total", "montant a payer", "montant du", "total a payer", "montant total ttc", "montant ttc", "rechnungsbetrag",
  "zu zahlender betrag", "zahlbetrag", "gesamtbetrag", "importo da pagare", "totale da pagare", "totale bolletta", "valor a pagar", "total a pagar", "valor total",
  "당월요금계", "당월요금", "청구요금", "납기내금액", "납기내 금액", "총 납부금액", "사전납부 금액", "과태료", "범칙금", "이번 달 요금", "결제하실 금액", "이번 달 결제하실 금액", "이번달 결제하실 금액", "청구하신 금액", "당월 결제금액", "importe factura", "total importe factura", "importe de la multa", "importe con reduccion", "valor do documento", "montante", "totale da versare", "totale dovuto",
], W.AMOUNT_DUE);
const STRONG_DUE_LABELS = labelRe([
  "total amount due", "amount due", "total due", "please pay", "pay this amount", "new balance", "statement balance", /(?:应[交缴付]|應[交繳付])[\u4e00-\u9fff]{0,3}[费費]用?/, "應繳總金額", "應繳金額", "应缴金额", "应缴总额", "本期應繳", "本期应缴", "本期应还", "應繳合計", "应缴合计", "繳費總金額", "應付金額", "应付金额", "ご請求予定金額", "請求予定金額", "ご請求金額", "請求金額", "今回請求額",
  "납부할 금액", "납부하실 금액", "청구금액", "importe a pagar", "total a pagar", "montant a payer", "montant total ttc", "total ttc", "rechnungsbetrag", "zu zahlender betrag", "importo da pagare",
  "totale da pagare", "valor a pagar",
  "사전납부 금액", "당월요금계", "총 납부금액", "importe factura", "importe con reduccion", "importe de la multa", "valor do documento", "totale da versare", "totale dovuto",
], W.STRONG_DUE);
const PREVIOUS = withWords(/previous|prior|last (?:bill|statement|payment)|payment received|上期|前期|前回|전월|anterior|precedent|vorherig|precedente|minimum|minimo|mindest|最低|最少|最小|去年|已繳|已缴/, W.PREVIOUS);

const BENEFICIARY = labelRe(["beneficiario final", "beneficiario", "cedente"]);
/** Taxes say it their own way: "IMPORTE A INGRESAR 312,40 €", "Importo dovuto 187,50 €", 「합계 182,640」 below the parts. */
const TAX_DUE = labelRe(["importe a ingresar", "importe total a ingresar", "total a ingresar", "cuota a pagar", "cuota a ingresar", "cuota liquida", "importo dovuto", "totale dovuto", "importo totale", "a pagar", "importancia a pagar", "valor a pagar", "cota unica", "importo rata", "importo", "importe", "valor", /entro \d{1,3} giorni(?: dalla (?:data di )?notifica(?:zione)?)?/, "납부하실 금액", "납부할 세액", "총 납부세액", "납부세액", "합계", "총계"]);
/** "Periodo voluntario de pago del 01/10/2026 al 30/11/2026": the last day counts. */
const TIME_TO_PAY = labelRe(["periodo voluntario de pago", "periodo voluntario de ingreso", "periodo voluntario", "plazo voluntario", "plazo de ingreso", "plazo de pago", "periodo de pago", "periodo de cobro", "periodo de cobranza", "prazo de pagamento", "납부기간", "납부 기간"]);
const lastDay = (ctx: Ctx): Parser<string> => (text, _line, from) => {
  const d = datesIn(ctx, text).filter((m) => m.start >= from && m.precision === "day").at(-1);
  return d ? { value: d.iso, start: d.start, end: d.end } : null;
};

/** "Se cargará en tu cuenta | 28 de diciembre de 2026", "Verrà addebitato il 28/12/2026": the day on which the money goes. */
const CHARGED = /\b(?:se (?:le )?(?:cargara|adeudara|cobrara|pasara al cobro|domiciliara)|(?:sera|vai ser) (?:debitad|cobrad|descontad)[oa]|(?:verra|sara) addebitat[oa]|addebito (?:in|sul|su) (?:conto|c\/c)|debito (?:em|na) conta)\b/g;
/** "… poderá efetuar o pagamento voluntário da coima, no valor de 30,00 €, até ao dia 4 | de janeiro de 2027." */
const PAY_BEFORE = /\b(?:pag[aou]|abon[aeo]|liquid|vers[aio]|regulari)\w*\b[^;]{0,130}\b(?:ate(?: ao| o)?(?: dia)?|hasta el(?: dia)?|antes del?(?: dia)?|entro(?: e non oltre)? il(?: giorno)?)\s*$/;
/** "62,40 Euro entro il 20/12/2026": the notices of Italian offices say in one line how much and until when. */
function sumUntil(ctx: Ctx): Found<number> | undefined {
  for (const line of ctx.body) {
    const m = moneyIn(ctx, line).find((v) => v.amount > 0 && v.decimals === 2 && /^\s*(?:€|euros?|eur|r\$|reais)?\s*(?:,|a pagar)?\s*(?:entro il|hasta el|ate(?: ao)?(?: dia)?)\s+\d/.test(line.folded.slice(v.end)));
    if (m) return { value: m.amount, conf: 0.86, spans: [{ line, start: m.start, end: m.end }], currency: m.currency ?? ctx.currency };
  }
  return undefined;
}
/** The last day to pay as a sentence says it that goes over two lines. */
function daySaid(ctx: Ctx): Found<string> | undefined {
  const j = joinLines(ctx.body);
  const days = datesIn(ctx, j.text).filter((d) => d.precision === "day");
  const charged = [...j.folded.matchAll(CHARGED)].map((m) => days.find((d) => d.start >= m.index && d.start - m.index - m[0].length <= 60)).find(Boolean);
  const day = charged ?? days.find((d) => PAY_BEFORE.test(j.folded.slice(Math.max(0, d.start - 170), d.start)));
  return day && { value: day.iso, conf: 0.84, spans: joinedSpans(j, day.start, day.end) };
}

export function extractBill(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const romance = ctx.speech !== undefined && ctx.speech !== "ko";
  // The one who is paid by a Brazilian "boleto" stands under "Beneficiário"; on top stands the bank that prints it.
  const inst = (ctx.speech === "pt" ? best(labeled(ctx, BENEFICIARY, textParser({ max: 90 }), { below: 1, lead: true, exclude: /codigo do beneficiario/ }).filter((f) => !/^\W*\d/.test(f.value)).map((f) => ({ ...f, value: titleCaseIfShouting(cleanName(f.value)) }))) : undefined) ?? findVendor(ctx, ["utility", "bank", "insurer", "merchant"]);
  // On a fine stands who drove, and often nobody else.
  // House fees, contributions and fines come from an office or a house whose name stands somewhere on the paper, and in no large letters.
  const from = ctx.speech && !(inst && inst.conf >= 0.8) ? (houseOf(ctx) ?? inst) : inst;
  if (from && !((ctx.script || ctx.speech === "ko") && isPersonName(from.value))) fields.push(makeField("institution", from));
  // A telephone bill has both numbers, and its "account no." is the account.
  const acct = best(labeled(ctx, ACCOUNT_LABELS, accountParser(romance ? DOTTED_ACCOUNT : ACCOUNT_VALUE), { below: 1, exclude: PAYEE_ACCOUNT }).map((f) => (f.spans[0]!.line.other && W.PHONE.test(bareText(f.spans[0]!.line.folded.slice(f.spans[0]!.start, f.spans[0]!.end))) ? { ...f, conf: f.conf - 0.04 } : f))) ?? (romance ? best(labeled(ctx, CONTRACT_AS_ACCOUNT, accountParser(DOTTED_ACCOUNT), { below: 1, conf: 0.84 })) : undefined);
  if (acct) fields.push(makeField("accountNumber", acct));
  const period = findPeriod(ctx, BILL_PERIOD_LABELS) ?? monthInHead(ctx);
  if (period) fields.push(makeField("period", period));
  const strongDue = labeled(ctx, STRONG_DUE_LABELS, moneyParser(ctx), { below: 1, exclude: PREVIOUS });
  const anyDue = labeled(ctx, AMOUNT_DUE_LABELS, moneyParser(ctx), { below: 1, exclude: PREVIOUS });
  const amountDue = strongDue[strongDue.length - 1] ?? (anyDue.length ? { ...anyDue[anyDue.length - 1]!, conf: 0.8 } : undefined);
  const taxDue = !amountDue && ctx.speech ? (sumUntil(ctx) ?? labeled(ctx, TAX_DUE, moneyParser(ctx), { below: 1, exclude: PREVIOUS }).at(-1)) : undefined;
  if (amountDue ?? taxDue) fields.push(makeField("amountDue", amountDue ?? taxDue!));
  const lastOfAll = ctx.speech ? best(labeled(ctx, TIME_TO_PAY, lastDay(ctx), { below: 1, conf: 0.88 })) : undefined;
  const dueDate = lastOfAll ?? best(labeled(ctx, DUE_LABELS, dueParser(ctx), { below: 1, exclude: /previous|amount due on|前回|上期/ })) ?? dueInSentence(ctx) ?? (romance ? daySaid(ctx) : undefined);
  if (dueDate) fields.push(makeField("dueDate", dueDate));
  return fields;
}

// ---------------------------------------------------------------------------
// Bank statement
// ---------------------------------------------------------------------------

const STATEMENT_PERIOD_LABELS = labelRe([
  "statement period", "for the period", "period covered", "statement dates", "period", "對帳期間", "账单周期", "交易期間", "交易期间", "查询期间", "起止日期",
  "取引期間", "照会期間", "조회기간", "거래기간", "조회 기간", "거래 기간", "periodo", "periode du", "periode", "zeitraum", "kontoauszug vom", "periodo dal", "periodo de",
], W.PERIOD);
const OPENING_LABELS = labelRe([
  "opening balance", "beginning balance", "previous balance", "balance forward", "starting balance", "期初餘額", "期初余额", "期初結餘", "期初结余", "上期餘額", "上期余额", "上期結餘", "上期结余", "上月結餘", "上月结余", "前期餘額", "承前餘額", "承前结余",
  "前回残高", "前月繰越", "繰越残高", "전월잔액", "이월잔액", "기초잔액", "전월이월", "이월금액", "saldo inicial", "saldo anterior", "ancien solde", "solde precedent", "solde initial",
  "solde au", "alter kontostand", "alter saldo", "anfangssaldo", "saldo iniziale", "saldo precedente",
], W.OPENING);
const CLOSING_LABELS = labelRe([
  "closing balance", "ending balance", "new balance", "current balance", "balance", "期末餘額", "期末余额", "期末結餘", "期末结余", "本期餘額", "本期余额", "本期結餘", "本期结余", "餘額", "余额", "今回残高",
  "現在残高", "残高", "기말잔액", "현재잔액", "최종잔액", "잔액", "saldo final", "saldo actual", "nouveau solde", "solde final", "neuer kontostand", "neuer saldo", "endsaldo",
  "kontostand", "saldo finale", "saldo attuale", "saldo disponivel",
], W.CLOSING);

const OTHER_BALANCE = labelRe([], W.BALANCE);
/** What stands in the names of those who keep other people's money. */
const BANK_WORDS =
  /\b(?:bank\w*|\w*banken?|credit|savings|building society|trust|financial|finance|capital|securities|brokerage|investments?|\w*sparkasse|\w*kasse|banco|banque|banca|caja|cajamar|caisse|caixa|cassa|credito|bcc|cooperativa|pay|wallet)\b|银行|銀行|信用|[农農漁渔][会會商]|邮政|郵政|郵局|邮储|合作社|金[库庫]|[证證]券|投[资資信]|支付|钱包|錢包|은행|금고|농협|신협|증권/;

export function extractBankStatement(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  let bank = findVendor(ctx, ["bank"]);
  // A counterparty among the bookings may look more like a company than the bank in the title does.
  const title = ctx.body.find((l) => l.page === 1 && l.index < 12 && /^\s*[\u4e00-\u9fff]{2,12}(?:银行|銀行)/.test(l.text));
  if (title && !(bank && /银行|銀行/.test(bank.value))) bank = { value: title.text.trim(), conf: 0.9, spans: [{ line: title, start: 0, end: title.text.length }] };
  if (!bank) {
    const line = ctx.body.slice(0, 8).find((l) => /\bbank\b|銀行|银行|\bbanco\b|\bbanque\b|\bbanca\b|은행|sparkasse|volksbank|credit union/.test(l.folded));
    if (line) bank = { value: titleCaseIfShouting(cleanName(line.text)), conf: 0.8, spans: [{ line, start: 0, end: line.text.length }] };
  }
  // 「통장 거래내역」 is what the paper is; the bank signs at the foot. "Intestato a: DAVIDE CONTI" is whose account it is.
  if (ctx.speech && !(bank && BANK_WORDS.test(fold1to1(bank.value)))) {
    const line = [...ctx.body.slice(0, 8), ...ctx.body.slice(-3)].find((l) => (ctx.speech === "ko" ? /^\s*[가-힣A-Za-z]{2,12}(?:은행|금고|신협|농협|수협|저축은행)\s*$/.test(l.text) : /^\s*(?:cassa (?:di|rurale)|cassa|caixa|caja|banco|banca|bcc|credito cooperativo)\s+(?!\d)\S/.test(l.folded)) && !isPaperTitle(l.text) && !/\d/.test(l.text));
    if (line) bank = { value: titleCaseIfShouting(cleanName(line.text)), conf: 0.86, spans: [{ line, start: 0, end: line.text.length }] };
  }
  // The holder of the account is on every page, too, and may be a firm.
  if (bank && bank.conf > 0.8 && !ctx.script && !BANK_WORDS.test(fold1to1(bank.value)) && !findBrand(fold1to1(bank.value), ["bank"])) bank = { ...bank, conf: 0.8 };
  // "示例银行个人账户交易明细": the name ends where the bank does.
  if (bank) fields.push(makeField("bank", { ...bank, value: /^.{2,14}?(?:银行|銀行)(?:股份有限公司|有限公司)?/.exec(bank.value)?.[0] ?? bank.value }));
  const acct = best(labeled(ctx, ACCOUNT_LABELS, (text, _line, from) => {
    const m = /(?:[x*•●.]{2,}[\s-]?)*(\d[\d\s-]{2,24}\d)/i.exec(text.slice(from));
    // "Estratto conto n. 11/2026 al 30/11/2026": the number of the statement and its days.
    if (!m || /^\s*\/\s*\d|^\d{1,2}\/\d{4}/.test(text.slice(from + m.index + m[0].length)) || /\d\s*\/\s*$/.test(text.slice(0, from + m.index))) return null;
    const digits = m[1]!.replace(/\D/g, "");
    if (digits.length < 4) return null;
    const end = from + m.index + m[0].length;
    return { value: digits.slice(-4), start: end - 4, end };
  }, { below: 1 }));
  const masked = ctx.body.map((line) => ({ line, m: /(?:[x*•●]{3,}[\s-]?)+(\d{4})(?!\d)/i.exec(line.text) })).find((x) => x.m);
  // "IBAN: GR00 0000" and "0000 0000 0000 0004 417" may be two pieces of one row.
  const goesOn = (line: DocLine): string => {
    const rest = /(?<![A-Z\d])[A-Z]{2}\d{2}(?:\s?[\dA-Z]{4})*$/.test(line.text) ? rightNeighbors(ctx.body, line)[0]?.text : undefined;
    return rest && /^\d[\d ]+$/.test(rest) ? `${line.text} ${rest}` : line.text;
  };
  const iban = !acct && (ctx.script || ctx.speech) ? ctx.body.map((line) => ({ line, m: /(?<![A-Z\d])[A-Z]{2}\d{2}(?:\s?[\dA-Z]{4}){3,7}(?:\s?\d{1,4})?(?![A-Z\d])/.exec(goesOn(line)) })).find((x) => x.m) : undefined;
  const last4 = acct ?? (iban ? { value: iban.m![0].replace(/\D/g, "").slice(-4), conf: 0.88, spans: [{ line: iban.line, start: iban.m!.index, end: iban.m!.index + iban.m![0].length }] } : undefined) ?? (masked ? { value: masked.m![1]!, conf: 0.85, spans: [{ line: masked.line, start: masked.m!.index, end: masked.m!.index + masked.m![0].length }] } : undefined);
  if (last4) fields.push(makeField("accountLast4", last4));
  const period = findPeriod(ctx, STATEMENT_PERIOD_LABELS) ?? monthInHead(ctx);
  if (period) fields.push(makeField("period", period));
  const opening = best(labeled(ctx, OPENING_LABELS, moneyParser(ctx, { allowNegative: true }), { below: 1 }));
  if (opening) fields.push(makeField("openingBalance", opening));
  const closingAll = labeled(ctx, CLOSING_LABELS, moneyParser(ctx, { allowNegative: true }), { below: 1, exclude: /opening|beginning|previous|forward|期初|上期|前回|繰越|전월|이월|inicial|anterior|ancien|precedent|alter|anfangs|iniziale|precedente|average|minimum|available credit/ });
  const specific = closingAll.filter((f) => !/^\s*(?:balance|残高|잔액|餘額|余额|kontostand)\s*[:：]?/.test(f.spans[0]!.line.folded.trim()));
  // "余额" over a column names the first row's balance, not the last.
  const beside = (f: Found<number>) => f.spans.length < 2 || sameRow(f.spans[0]!.line, f.spans[1]!.line);
  const last = (list: Found<number>[]) => list[list.length - 1];
  const closing = last(specific.filter(beside)) ?? last(closingAll.filter(beside)) ?? last(specific) ?? last(closingAll);
  // "Остаток на 01.11.2026 …", "Остаток на 30.11.2026 …": the day says which balance it is.
  const [first, end] = ctx.script && period?.value.includes("/") ? period.value.split("/") : [];
  const dated = first && end ? labeled(ctx, OTHER_BALANCE, moneyParser(ctx, { allowNegative: true }), { below: 0 }).flatMap((f) => datesIn(ctx, f.spans[0]!.line.text).slice(0, 1).map((d) => ({ day: d.iso, found: { ...f, conf: 0.88 } }))) : [];
  const begun = opening ? undefined : dated.find((b) => b.day === first || b.day === addDays(first!, -1))?.found;
  if (begun) fields.push(makeField("openingBalance", begun));
  const ended = (closing && specific.length) || !dated.length ? undefined : dated.find((b) => b.day === end || b.day === addDays(end!, 1))?.found;
  if (ended) fields.push(makeField("closingBalance", ended));
  else if (closing) fields.push(makeField("closingBalance", { ...closing, conf: specific.length ? closing.conf : 0.75 }));
  return fields;
}

// ---------------------------------------------------------------------------
// Pay stub
// ---------------------------------------------------------------------------

const EMPLOYER_LABELS = labelRe(["employer", "company name", "company", "雇主", "公司名稱", "公司名称", "单位名称", "用人单位", "会社名", "事業所名", "支給者", "회사명", "사업장명", "사업체명", "소속회사", "상호", "empresa", "empleador", "entidade patronal", "entidade empregadora", "ditta", "ragione sociale", "razon social", "employeur", "societe", "arbeitgeber", "firma", "datore di lavoro", "azienda", "empregador"], W.EMPLOYER);
const PAY_PERIOD_LABELS = labelRe([
  "pay period", "period", "pay cycle", "薪資期間", "薪资期间", "计薪周期", "计薪期间", "工资月份", "薪資月份", "給与計算期間", "支給対象期間", "対象期間", "計算期間",
  "급여기간", "귀속연월", "periodo de liquidacion", "periodo de pago", "periodo", "periode de paie", "periode", "abrechnungszeitraum", "zeitraum", "abrechnungsmonat",
  "periodo di paga", "periodo di retribuzione", "periodo de referencia", "competencia", "mes de referencia", "mese di retribuzione", "referencia", "급여월", "귀속월", "지급월", "귀속 연월",
], W.PERIOD);
const PERIOD_BEGIN = labelRe(["period beginning", "period begin", "period start", "start date", "from"]);
const PERIOD_END = labelRe(["period ending", "period end", "end date", "through", "to"]);
const PAY_DATE_LABELS = labelRe([
  "pay date", "check date", "payment date", "advice date", "deposit date", "paid on", "date paid", "發薪日", "发薪日", "发放日期", "發放日期", "支給日", "給与支給日", "지급일", "급여지급일", "지급일자", "지급 일자", "급여 지급일", "fecha de abono", "data valuta", "valuta",
  "fecha de pago", "date de paiement", "date de versement", "auszahlungsdatum", "zahltag", "data pagamento", "data di pagamento", "pagamento", "data de pagamento", "data do pagamento",
], W.PAY_DATE);
const GROSS_LABELS = labelRe([
  "gross pay", "gross earnings", "total gross", "total earnings", "gross wages", "gross", "應發合計", "应发合计", "應發工資", "应发工资", "應發金額", "应发金额", "應發",
  "应发", "稅前", "税前", "総支給額", "支給合計", "支給額合計", "総支給", "지급총액", "지급합계", "지급 합계", "총지급액", "급여총액", "지급액계", "지급계", "total iliquido", "total de abonos", "total devengado", "salario bruto", "salaire brut", "brut",
  "bruttolohn", "bruttogehalt", "gesamtbrutto", "brutto", "totale competenze", "retribuzione lorda", "lordo", "total de vencimentos", "salario bruto", "bruto",
], W.GROSS);
const NET_LABELS = labelRe([
  "net pay", "net amount", "take home pay", "take home", "net check", "net", "實發金額", "实发金额", "實發工資", "实发工资", "實發", "实发", "實領", "实领",
  "差引支給額", "差引支給", "手取り", "振込額", "실수령액", "차인지급액", "실지급액", "실 수령액", "실수령 금액", "liquido total a percibir", "total a percibir", "liquido a receber", "liquido a percibir", "liquido total", "neto a pagar", "neto", "net a payer", "net paye",
  "salaire net", "auszahlungsbetrag", "nettolohn", "nettogehalt", "netto", "netto in busta", "netto a pagare", "netto del mese", "valor liquido", "salario liquido", "liquido",
], W.NET);

/** "شركة النموذج للتجارة": the word for a firm at the head of its name is no title of a box. */
const isFormOfName = ({ spans: [label] }: Found<string>): boolean => W.COMPANY.at(label!.line.other)?.start === label!.start && !/^\s*[:：]/.test(label!.line.text.slice(label!.end));

/** "TOTALES | 1.600,00 | 292,00", "Totais 1.276,00 210,50": below the columns of what is paid and what is kept back stand their sums, the first of them the wage. */
function totalsRow(ctx: Ctx): Found<number> | undefined {
  for (const line of ctx.body) {
    const m = /^\s*(?:totales|totais|totale|totali|total|합계|계)\s*:?\s*(?=\d|$)/.exec(line.folded);
    if (!m) continue;
    const row = [line, ...rightNeighbors(ctx.body, line)].flatMap((l) => moneyIn(ctx, l).filter((v) => v.decimals === 2 || v.amount >= 100000).map((v) => ({ v, l })));
    const [paid, kept] = row;
    if (paid && kept && row.length === 2 && kept.v.amount < 0.6 * paid.v.amount) return { value: paid.v.amount, conf: 0.84, spans: [{ line: paid.l, start: paid.v.start, end: paid.v.end }], currency: paid.v.currency ?? ctx.currency };
  }
  return undefined;
}

export function extractPayStub(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const empLabeled = best(labeled(ctx, EMPLOYER_LABELS, textParser({ max: 80 }), { below: 1, exclude: /employer (?:identification|id|ein)|employer's (?:share|contribution)|事業所番号/ }).filter((f) => !ctx.script || !isFormOfName(f)));
  const employer = empLabeled ? { ...empLabeled, value: titleCaseIfShouting(cleanName(empLabeled.value)) } : findVendor(ctx, ["employer", "merchant", "bank", "utility", "insurer", "maker"]);
  if (employer) fields.push(makeField("employer", employer));
  const period = findPeriod(ctx, PAY_PERIOD_LABELS, { beginLabels: PERIOD_BEGIN, endLabels: PERIOD_END }) ?? monthInHead(ctx);
  if (period) fields.push(makeField("period", period));
  const payDate = best(labeled(ctx, PAY_DATE_LABELS, dateParser(ctx), { below: 1 }));
  if (payDate) fields.push(makeField("payDate", payDate));
  // "Gross Pay 3,269.23  YTD 85,000.00": the current amount comes first; skip lines whose label is a YTD one.
  const YTD_LINE = /^\s*(?:ytd|year to date|累計|累计|年累)|(?:ytd|year to date)\s+(?:gross|net|total)/;
  // 「應發項目 金額」 heads a column; the sum stands beside its label further down.
  const gross = best(labeled(ctx, GROSS_LABELS, moneyParser(ctx), { below: 1, exclude: YTD_LINE }));
  const row = !gross && ctx.speech ? totalsRow(ctx) : undefined;
  if (gross ?? row) fields.push(makeField("grossPay", (gross ?? row)!));
  const net = best(labeled(ctx, NET_LABELS, moneyParser(ctx), { below: 1, exclude: new RegExp(`${YTD_LINE.source}|net (?:income|loss)|network`) }));
  if (net) fields.push(makeField("netPay", net));
  return fields;
}
