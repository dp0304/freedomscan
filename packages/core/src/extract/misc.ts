/**
 * Warranty cards, medical records, certificates, business cards, exam papers, mistakes, notes,
 * forms and "other" documents (App. A).
 */
import type { Field } from "@freedomscan/schema";
import { MISTAKE_REVIEW_INTERVAL_DAYS } from "@freedomscan/schema";
import {
  beside,
  best,
  birthDates,
  cleanName,
  dateParser,
  datesIn,
  firstDate,
  idParser,
  isLabelText,
  isTextual,
  labeled,
  labelRe,
  makeField,
  says,
  settleDate,
  signedOn,
  textParser,
  withWords,
  COMPANY_SUFFIX,
  type Ctx,
  type Found,
  type Parser,
} from "./shared.ts";
import { findVendor } from "./receipt.ts";
import { findPeriod } from "./finance.ts";
import { colonLabeled, joinLines, joinedSpans, parseNumberWord } from "./agreement.ts";
import { lengthsOf, type Length } from "./clauses.ts";
import { addDays, addMonths, localIsoDate } from "../util/dates.ts";
import { guessLocale } from "../util/place.ts";
import { fold1to1, hasLetters, squash, titleCaseIfShouting } from "../util/text.ts";
import { matchSubject, ownLanguage } from "../subjects.ts";
import { CUSTOMS_WORDS, extractCustoms, isCustomsPaper } from "./customs.ts";
import { leftNeighbors, linesBelow, rightNeighbors, wordConfidence, type DocLine } from "../util/ocr.ts";
import { FAMILY, isPersonName, orgIn } from "./names.ts";
import { houseIn, houseOf } from "./house.ts";
import { isBoxTitle, isNobody } from "./nobody.ts";
import { withoutStampWords } from "./stamp.ts";
import { nameInBoxes } from "./identity.ts";
import { bareText, hasOtherLetters, withOwnLetters } from "../scripts/letters.ts";
import { beginsWith, either, words, type Words } from "../scripts/find.ts";
import * as W from "../scripts/words.ts";
import { firmBeforeTitle, isFirmLine, isPaperTitle, withoutPaperTitle } from "../util/title.ts";
import { withoutKoreanTail } from "../util/hangul.ts";
import { extractTraveller, isTravellerPaper, TRAVELLER_WORDS } from "./traveller.ts";

const whole = (line: DocLine, conf: number, value = squash(line.text)): Found<string> => ({ value, conf, spans: [{ line, start: 0, end: line.text.length }] });

// ---------------------------------------------------------------------------
// Subjects / dates / titles shared by study documents
// ---------------------------------------------------------------------------

// 「學科：」 is a label, the end of 「數學科試卷」 is not.
const SUBJECT_LABELS = labelRe(["subject", "course", "class", /(?<![\u3400-\u9fff])(?:科目|學科|学科|教科)(?=\s*[:：]|\s+\S|$)/, "과목", "asignatura", "materia", "disciplina", "matiere", "fach", "materia"], W.SCHOOL_SUBJECT);
const DATE_LABELS = labelRe([
  "date", "exam date", "test date", "日期", "考試日期", "考试日期", "日付", "実施日", "試験日", "날짜", "시험일", "fecha", "data", "datum",
], W.FORM_DATE);

function findSubject(ctx: Ctx, conf: number): Found<string> | undefined {
  const locale = ctx.locale ?? guessLocale(ctx.text);
  const labeledHit = best(labeled(ctx, SUBJECT_LABELS, textParser({ max: 40 }), { below: 0 }));
  if (labeledHit) {
    const m = matchSubject(labeledHit.value.toLowerCase());
    const [label] = labeledHit.spans;
    // "Class: Biology" names a subject, "Class: 7B" the pupils.
    const pupils = !m && label && label.line.folded.slice(label.start, label.end) === "class";
    const own = m ? null : ownLanguage(fold1to1(labeledHit.value));
    if (!pupils) return { ...labeledHit, value: m ? m.subject.names[locale] : own?.name ?? labeledHit.value, conf: m || own ? 0.9 : 0.8 };
  }
  for (const [lines, c] of [[ctx.body.slice(0, 5), conf], [ctx.body, conf - 0.12]] as const) {
    for (const line of lines) {
      const m = matchSubject(line.folded);
      const own = ctx.script ? ownLanguage(line.folded) : null;
      if (own && (!m || own.index <= m.index)) return { value: own.name, conf: c, spans: [{ line, start: own.index, end: own.index + own.length }] };
      if (m) return { value: m.subject.names[locale], conf: c, spans: [{ line, start: m.index, end: m.index + m.length }] };
    }
  }
  return undefined;
}

/** The days somebody is to come back, or a thing runs out, are not the day of the paper. */
const NOT_DOC_DATE = withWords(/birth|dob|出生|生年月日|생년월일|nacimiento|nascimento|naissance|geburt|nascita|next|follow-?up|appointment|expir|valid (?:until|thru|through)|下次|回診|复诊|複診|有效|到期|截止|次回|期限/, W.NOT_DOC_DATE);

/** "ด้วยโรงเรียนกำหนดจัดประชุมในวันที่ 19 ธันวาคม 2569": "on the day" within a sentence is no title, and a letter may have a day of its own. */
function isTold(f: Found<string>): boolean {
  const { line, start, end } = f.spans[0]!;
  return !!line.other && start > 12 && line === f.spans.at(-1)!.line && !/^[\s\p{M}]*:/u.test(line.text.slice(end));
}

function findDocDate(ctx: Ctx, labels = DATE_LABELS): Found<string> | undefined {
  const births = birthDates(ctx);
  const soon = addDays(localIsoDate(ctx.now, 0), 2);
  const list = labeled(ctx, labels, dateParser(ctx, { past: true }), { below: 1, conf: 0.9, exclude: NOT_DOC_DATE }).filter((f) => !births.has(f.value));
  // A paper is written before it is scanned.
  const l = best(list.map((f) => (f.value > soon ? { ...f, conf: f.conf * 0.75 } : f)));
  if (l && !isTold(l)) return l;
  // The day a letter or a certificate was written stands in a line of its own; the days in its sentences are what it tells about.
  const own = ctx.body.flatMap((line) =>
    datesIn(ctx, line.text)
      .filter((d) => d.precision === "day" && !births.has(d.iso) && !says(line, NOT_DOC_DATE) && line.text.replace(/\s/g, "").length <= d.raw.replace(/\s/g, "").length + 6)
      .map((d) => ({ d, line, ...settleDate(ctx, d, true) })),
  );
  const last = own.filter((o) => o.iso <= soon).sort((a, b) => (a.iso < b.iso ? 1 : a.iso > b.iso ? -1 : 0))[0];
  if (last) return { value: last.iso, conf: 0.82 * last.trust, spans: [{ line: last.line, start: last.d.start, end: last.d.end }] };
  if (l) return l;
  const f = firstDate(ctx, { notFuture: true, skip: NOT_DOC_DATE }) ?? firstDate(ctx, { skip: NOT_DOC_DATE });
  return f ? { ...f, conf: Math.min(f.conf, 0.82) * (f.value > soon ? 0.75 : 1) } : undefined;
}

function firstTextualLine(ctx: Ctx, conf: number, max = 80): Found<string> | undefined {
  for (const line of ctx.body.slice(0, 5)) {
    const t = squash(line.text);
    if (t.length > max || !isTextual(t)) continue;
    return whole(line, conf, titleCaseIfShouting(cleanName(t)));
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Warranty
// ---------------------------------------------------------------------------

const PRODUCT_LABELS = labelRe([
  "product name", "product", "item description", "item", "description", "model name", "商品名稱", "商品名称", "產品名稱", "产品名称", "品名", "產品", "产品",
  "製品名", "商品名", "商品", "제품명", "품명", "producto", "articulo", "produto", "produit", "article", "produkt", "artikel", "prodotto", "articolo",
], W.PRODUCT);
const BRAND_LABELS = labelRe(["brand", "manufacturer", "make", "品牌", "廠牌", "厂牌", "製造商", "制造商", "メーカー", "브랜드", "제조사", "marca", "fabricante", "marque", "fabricant", "marke", "hersteller", "produttore"], W.BRAND);
const MODEL_LABELS = labelRe(["model number", "model no", "model #", "model", "型號", "型号", "型番", "形式", "모델명", "모델", "modelo", "modele", "modell", "modello"], W.MODEL);
const SERIAL_LABELS = labelRe(["serial number", "serial no", "serial #", "s/n", "sn", "產品序號", "機身號碼", "機身編號", "机身编号", "机身号", "機號", "机号", "出廠編號", "出厂编号", "製造號碼", "序號", "序号", "序列号", "製造番号", "製品番号", "シリアル番号", "일련번호", "시리얼", "numero de serie", "n° de serie", "seriennummer", "numero di serie", "matricola", "nº de serie", "n.º de serie", "n° de serie", "n. de serie", "no. de serie", "num. de serie", "nº serie", "n.º serie", "n° serie", "n. serie", "no. serie", "num. serie", "n. di serie", "nº di serie", "numero seriale", "시리얼번호", "시리얼 번호", "제조번호"], W.SERIAL);
const PURCHASE_LABELS = labelRe([
  "date of purchase", "purchase date", "purchased on", "purchased", "購買日期", "購買日", "购买日期", "購入日", "お買い上げ日", "お買上げ日", "ご購入日", "구입일", "구매일",
  "fecha de compra", "data da compra", "data de compra", "date d'achat", "kaufdatum", "data di acquisto",
], W.PURCHASED);
const EXPIRY_LABELS = labelRe([
  "warranty expires", "warranty expiration", "warranty expiry", "warranty end date", "warranty until", "coverage ends", "valid until", "expiry date",
  "expiration date", "expires", "保固期限", "保固到期日", "保固至", "保修期至", "保修截止", "保証期限", "保証期間満了日", "보증기간 만료", "보증 만료일",
  "garantia hasta", "garantia valida hasta", "garantia ate", "garantie jusqu'au", "fin de garantie", "garantie bis", "garanzia fino al", "scadenza garanzia",
], W.WARRANTY_END);
const WARRANTY_PERIOD_LABELS = labelRe(["warranty period", "coverage period", "保固期間", "保固期", "保修期", "保証期間", "보증기간", "periodo de garantia", "periode de garantie", "garantiezeit", "garantiedauer", "periodo di garanzia"]);
const PLACE_LABELS = labelRe([
  "purchased from", "place of purchase", "dealer", "retailer", "store", "sold by", "销售单位", "銷售單位", "销售商", "購買處", "购买地点", "購買地點", "購買店家", "購買通路", "经销商", "經銷商", "販売店", "お買い上げ店", "販売店名",
  "구입처", "lugar de compra", "distribuidor", "local de compra", "revendedor", "lieu d'achat", "revendeur", "handler", "gekauft bei", "rivenditore",
  "establecimiento", "establecimiento vendedor", "tienda", "comercio", "estabelecimento", "loja", "negozio", "punto vendita", "판매처", "구매처", "판매점",
], either(W.SHOP, W.MERCHANT));
const WARRANTY_LENGTH =
  /(?:warranty|guarantee|garantia|garantie|garanzia)[^.\n]{0,30}?(\d{1,2}|one|two|three|five|ten)[- ](years?|months?|anos?|anios?|ans?|jahre?n?|anni|meses|mois|monate?n?|mesi)|(\d{1,2}|one|two|three|five|ten)[- ](years?|months?)\s+(?:limited\s+)?(?:warranty|guarantee)|(?:保固|保修|保証|보증)[^。\n]{0,14}?(\d{1,2}|[一二两兩三五十]{1,2})\s*(年|個月|个月|か月|ヶ月|カ月|년|개월)|(\d{1,2})\s*(年|か月|ヶ月)(?:間)?(?:保証|保固|保修)/;

/** "warrants this product … for a period of two (2) years" */
const WARRANTS_FOR = /\b(?:warrant(?:s|ed|y)?|guarantee[sd]?)\b[^.]{0,160}?\bfor (?:a )?(?:period|term) of (\d{1,2}|one|two|three|four|five|six|ten|twelve)\s*(?:\(\s*\d{1,2}\s*\)\s*)?(years?|months?)\b/;
const LENGTH_OF_TIME = /(\d{1,2}|one|two|three|five|ten|[一二两兩三四五十]{1,2})\s*-?\s*(years?|yrs?|months?|anos?|ans?|jahre?n?|anni|meses|mois|monate?n?|mesi|年|個月|个月|か月|ヶ月|カ月|년|개월)/;
/** The box may give a day or a length of time: 「保固期限　自購買日起一年」. */
const WARRANTY_TERM = labelRe(["warranty period", "coverage period", "warranty", "guarantee period", "保固期間", "保固期限", "保固期", "保修期限", "保修期", "保修期间", "質保期", "质保期", "保証期間", "보증기간", "periodo de garantia", "garantia", "periode de garantie", "duree de garantie", "garantiezeit", "garantiedauer", "garantie", "periodo di garanzia", "garanzia"], W.WARRANTY_TERM);

/** "El fabricante garantiza este aparato durante 3 años", "Il prodotto è garantito per 24 mesi dalla data di acquisto" */
const GUARANTEED_FOR = /\bgarant\w*\b[^.;]{0,90}?\b(\d{1,2}|un|uno|una|dos|dois|duas|due|tres|tre|cinco|cinque|diez|dez|dieci)\s*(?:\([^()]{1,20}\)\s*)?(anos?|anni|anno|mes(?:es)?|mesi)\b/;
const ROMANCE_NUMBER: Record<string, number> = { un: 1, uno: 1, una: 1, dos: 2, dois: 2, duas: 2, due: 2, tres: 3, tre: 3, cinco: 5, cinque: 5, diez: 10, dez: 10, dieci: 10 };

const modelParser = idParser(/[A-Z0-9][A-Z0-9\-/.]{1,30}/i);
/** "ЭЧ-1704", "00ПР0004417": numbers of the makers in these countries have their letters. */
const ownModel = idParser(/[\p{L}\p{M}\d][\p{L}\p{M}\d\-/.]{1,30}/u);
/** "PCL 41" with nothing behind it is the whole name of the model, not only the piece with the digits. */
const modelInBox: Parser<string> = (text, _line, from) => {
  const m = /^\s*[:：]?\s*((?=[^\d]*\d)\p{Lu}[\p{Lu}\d./-]*(?: [\p{Lu}\d][\p{Lu}\d./-]*){1,3})\s*$/u.exec(text.slice(from));
  return m && { value: m[1]!, start: from + m[0].indexOf(m[1]!), end: from + m[0].indexOf(m[1]!) + m[1]!.length };
};
const ownSerial = idParser(/[\p{L}\p{M}\d][\p{L}\p{M}\d-]{3,30}/u);
/** On a photo "ЭЧ-1704" comes back as "34-1704" and nothing in it tells: a code read from a picture is asked about on a Cyrillic or Greek paper. */
const asRead = (ctx: Ctx, p: Parser<string>): Parser<string> => (text, line, from) => {
  const got = p(text, line, from);
  return got && (ctx.script === "cyrl" || ctx.script === "grek") && (wordConfidence(line, got.start, got.end) ?? 1) < 1 ? { ...got, trust: 0.9 } : got;
};
const withDigit = (p: Parser<string>, min = 1): Parser<string> => (text, line, from) => {
  let f = from;
  for (let g = 0; g < 6; g++) {
    const r = p(text, line, f);
    if (!r) return null;
    if ((r.value.match(/\d/g) ?? []).length >= min) return r;
    f = r.end;
  }
  return null;
};

/** Months of a warranty: a thing is guaranteed for some months or years, and never for twenty. */
const monthsOf = (l: Length): number => {
  const months = l.unit === "year" ? l.n * 12 : l.unit === "month" ? l.n : 0;
  return months <= 240 ? months : 0;
};

/** "KettleWorks Inc. warrants this product …" */
function warrantor(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.body) {
    const m = /^\s*([A-Z][^.,;:]{1,40}?)(?:,?\s+(?:Inc|LLC|Ltd|Co|Corp|GmbH)\b\.?)*\s+warrants\b/.exec(line.text);
    if (m && !/^(?:this|the|seller|manufacturer|we|company)\b/i.test(m[1]!)) return { value: m[1]!, conf: 0.84, spans: [{ line, start: line.text.indexOf(m[1]!), end: line.text.indexOf(m[1]!) + m[1]!.length }] };
  }
  return undefined;
}

const thingName = textParser({ max: 80, parted: true });
/** "ชื่อสินค้า พัดลมตั้งพื้น 16 นิ้ว": behind "name of the product" there is nothing else. */
const NAMED = /ชื่อ|اسم|نام|नाम|наименование|назва|название/i;
/** "Изделие проверено, к внешнему виду претензий не имею": without a colon the word begins a sentence, unless a name with a capital follows. */
const thing: Parser<string> = (text, line, from) => (from > 0 && line.other && !(NAMED.test(text.slice(0, from)) && /^\s/.test(text.slice(from))) && (!/^\s*(?:[:：/|–-]|\p{Lu})/u.test(text.slice(from)) || (text.length > 50 && !/\p{Ll}/u.test(text) && !/^\s*:/.test(text.slice(from)))) ? null : thingName(text, line, from));

export function extractWarranty(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const product = best(labeled(ctx, PRODUCT_LABELS, ctx.script ? thing : textParser({ max: 80, parted: true }), { below: 1, conf: 0.86, lead: true, exclude: /product (?:registration|support)|serial|model/ }));
  if (product) fields.push(makeField("product", product));
  let place = best(labeled(ctx, PLACE_LABELS, textParser({ max: 80 }), { below: 1, conf: 0.88 }));
  // "ООО «ПРИМЕР-ТЕХНИКА», г. Примерск, ул. …"
  if (place && ctx.script) place = { ...place, value: cleanName(place.value) };
  let maker = findVendor(ctx, ["maker"]);
  // Without a brand we know, only the head of the card names who made the thing; a firm further down has sold it.
  if (ctx.script && maker && maker.conf < 0.95 && (maker.value === place?.value || (product && ctx.body.indexOf(maker.spans[0]!.line) >= ctx.body.indexOf(product.spans[0]!.line)))) maker = undefined;
  const labeledBrand = best(labeled(ctx, BRAND_LABELS, textParser({ max: 40, parted: true }), { below: 1, conf: 0.88, lead: true })) ?? warrantor(ctx);
  const brand = maker && (maker.conf >= 0.85 || !labeledBrand) ? maker : labeledBrand;
  if (brand) fields.push(makeField("brand", { ...brand, value: titleCaseIfShouting(cleanName(brand.value)) }));
  const model = (ctx.speech ? best(labeled(ctx, MODEL_LABELS, modelInBox, { below: 1, conf: 0.9 })) : undefined) ?? best(labeled(ctx, MODEL_LABELS, asRead(ctx, withDigit(ctx.script ? ownModel : modelParser)), { below: 1, conf: 0.9, exclude: /model name/ }));
  if (model) fields.push(makeField("model", model));
  const serials = labeled(ctx, SERIAL_LABELS, asRead(ctx, ctx.script ? withDigit(ownSerial, 3) : withDigit(idParser(/[A-Z0-9][A-Z0-9-]{3,30}/i))), { below: 1, conf: 0.92 });
  // In "الرقم التسلسلي: SN-0004417" the English letters are a part of the number and no title of their own.
  const serial = best(ctx.script ? serials.filter((s) => !serials.some((o) => o.value.length > s.value.length && o.value.endsWith(s.value))) : serials);
  if (serial) fields.push(makeField("serialNumber", serial));
  let purchase = best(labeled(ctx, PURCHASE_LABELS, dateParser(ctx, { past: true }), { below: 1, conf: 0.92 }));
  if (!purchase) {
    const f = firstDate(ctx, { notFuture: true });
    if (f) purchase = { ...f, conf: Math.min(f.conf, 0.78) };
  }
  if (purchase) fields.push(makeField("purchaseDate", purchase));
  let expiry = best(labeled(ctx, EXPIRY_LABELS, dateParser(ctx), { below: 1, conf: 0.9 }));
  if (!expiry) {
    const p = findPeriod(ctx, WARRANTY_PERIOD_LABELS);
    if (p && p.value.includes("/")) expiry = { value: p.value.split("/")[1]!, conf: Math.min(p.conf + 0.06, 0.9), spans: p.spans };
  }
  if (!expiry && purchase) {
    const inYears = (num: number | null, unit: string): number => (num ? (/^(?:y|a|j|年|년)/.test(unit) ? num * 12 : num) : 0);
    // 「保修期限　整机三年」, "Warranty period  24 months"
    const said = best(labeled(ctx, WARRANTY_TERM, (text, line, from) => {
      const own = ctx.script && lengthsOf(line).find((l) => l.start >= from && l.end <= text.length && monthsOf(l) > 0);
      if (own) return { value: monthsOf(own), start: own.start, end: own.end };
      const m = new RegExp(LENGTH_OF_TIME).exec(line.folded.slice(from, text.length));
      const months = m ? inYears(parseNumberWord(m[1]!), m[2]!) : 0;
      return m && months > 0 && months <= 240 ? { value: months, start: from + m.index, end: from + m.index + m[0].length } : null;
    }, { below: 1, conf: 0.84 }));
    const j = joinLines(ctx.body);
    const full = WARRANTS_FOR.exec(j.folded.replace(/\n/g, " "));
    const m = WARRANTY_LENGTH.exec(j.folded);
    const verb = ctx.speech && ctx.speech !== "ko" && !said && !m ? GUARANTEED_FOR.exec(j.folded) : null;
    const promised = verb ? (ROMANCE_NUMBER[verb[1]!] ?? +verb[1]!) * (/^an/.test(verb[2]!) ? 12 : 1) : 0;
    // "Гарантия на товар действует 12 месяцев со дня продажи."
    const sentence = ctx.script && !said ? ctx.body.flatMap((line) => (W.WARRANTY.test(line.other) ? lengthsOf(line).filter((l) => monthsOf(l) > 0).map((l) => ({ line, l })) : []))[0] : undefined;
    if (sentence) expiry = { value: addMonths(purchase.value, monthsOf(sentence.l)), conf: Math.min(purchase.conf, 0.76), spans: [{ line: sentence.line, start: sentence.l.start, end: sentence.l.end }] };
    else if (said) expiry = { value: addMonths(purchase.value, said.value), conf: Math.min(said.conf, purchase.conf, 0.82), spans: said.spans };
    else if (full) expiry = { value: addMonths(purchase.value, inYears(parseNumberWord(full[1]!), full[2]!)), conf: Math.min(purchase.conf, 0.82), spans: joinedSpans(j, full.index, full.index + full[0].length) };
    else if (verb && promised > 0 && promised <= 240) expiry = { value: addMonths(purchase.value, promised), conf: Math.min(purchase.conf, 0.8), spans: joinedSpans(j, verb.index, verb.index + verb[0].length) };
    else if (m) {
      const months = inYears(parseNumberWord(m[1] ?? m[3] ?? m[5] ?? m[7] ?? ""), m[2] ?? m[4] ?? m[6] ?? m[8] ?? "");
      if (months > 0 && months <= 240) expiry = { value: addMonths(purchase.value, months), conf: 0.76, spans: joinedSpans(j, m.index, m.index + m[0].length) };
    }
  }
  if (expiry) fields.push(makeField("warrantyExpiry", expiry));
  if (!place) {
    const shop = findVendor(ctx, ["merchant"]);
    if (shop && shop.value !== brand?.value) place = { ...shop, conf: Math.min(shop.conf, 0.8) };
  }
  if (place) fields.push(makeField("purchasePlace", place));
  return fields;
}

// ---------------------------------------------------------------------------
// Medical records
// ---------------------------------------------------------------------------

const INSTITUTION_WORDS =
  /hospital|\bclinic|medical (?:center|centre|group|associates)|health (?:system|care|center|centre|department|services|clinic)|healthcare|physicians|urgent care|\b(?:family|internal|sports) (?:medicine|practice)|p(?:a)?ediatrics|\bdental\b|dermatology|cardiology|orthop(?:a)?edics|laborator(?:y|ies)|\bpharmacy\b|藥局|药房|藥房|薬局|\bapotheke\b|\bpharmacie\b|\bfarmacia\b|醫院|医院|診所|诊所|醫療|医疗|卫生院|卫生服务中心|衛生中心|卫生中心|卫生室|保健中心|醫務所|医务所|衛生所|病院|クリニック|医院|診療所|병원|의원|클리닉|보건소|의료원|한의원|치과|ospedale|poliambulatorio|azienda sanitaria|laboratorio (?:de )?anali|clinica|centro medico|centro de saude|hopital|clinique|centre medical|krankenhaus|klinik|praxis|ospedale|policlinico|ambulatorio/;
const VISIT_LABELS = labelRe([
  "date of visit", "visit date", "date of service", "service date", "encounter date", "admission date", "report date", "collection date", "date",
  "就診日期", "就诊日期", "看診日期", "應診日期", "就醫日期", "門診日期", "门诊日期", "檢驗日期", "检验日期", "檢查日期", "检查日期", "報告日期", "报告日期", "開立日期", "开具日期", "處方日期", "处方日期", "診察日", "交付年月日", "受診日", "診療日", "検査日", "진료일", "검사일", "진료일자", "검사일자", "진단일", "진단 연월일", "진단연월일", "교부번호", "발급일", "교부일",
  "fecha de la consulta", "fecha de atencion", "fecha de alta", "fecha del informe", "fecha", "data da consulta", "data do atendimento", "data do exame", "data esame", "data referto", "data", "date de consultation", "date",
  "behandlungsdatum", "untersuchungsdatum", "datum", "data della visita", "data",
], W.VISIT_DATE);
const PHYSICIAN_LABELS = labelRe([
  "attending physician", "ordering physician", "ordering provider", "physician", "provider", "doctor", "seen by", "attending", "主治醫師", "主治医师", "申请医生", "開立醫師", "處方醫師", "看診醫師", "醫師", "医师", "医生", "醫生", "担当医", "主治医", "医師名", "医師",
  "담당의", "담당의사", "주치의", "진료의", "처방 의료인의 성명", "처방의료인의 성명", "처방의", "의사", "medico responsable", "medico responsavel", "medico radiologo", "medico tratante", "medico", "medecin traitant", "medecin", "behandelnder arzt", "arzt", "arztin", "medico curante",
], W.PHYSICIAN);
const MED_KINDS: [string, RegExp][] = [
  ["lab_result", /\blab(?:oratory)? (?:results?|report)|\btest results?\b|檢驗報告|检验报告|檢驗結果|检验结果|検査結果|검사\s*결과|resultados? de (?:laboratorio|exames)|analyses|laborbefund|referto di laboratorio|analisi|analises clinicas|analisis clinicos|hemograma|emocromo|valores de referencia|valori di riferimento|혈액\s*검사|참고치/],
  ["prescription", /\bprescription\b|\brx\b|處方箋|处方笺|處方|处方|処方箋|藥袋|药袋|お薬|처방전|\breceta\b|\breceita\b|ordonnance|\brezept\b|ricetta|\breceituario\b|^\s*r\/\s*$/],
  ["discharge_summary", /discharge summary|\bdischarge\b|出院病歷|出院小结|出院|退院|퇴원|informe de alta|resumo de alta|compte rendu de sortie|entlassungsbericht|lettera di dimissione/],
  ["imaging", /x-ray|\bmri\b|\bct scan\b|ultrasound|radiology|影像|放射|レントゲン|영상|radiografia|radiographie|rontgen|ecografia/],
  ["vaccination", /vaccin|immuniz|疫苗|預防接種|预防接种|ワクチン|예방접종|vacuna|vacina|\bimpf/],
  ["diagnosis", /diagnosis|診斷證明|诊断证明|診斷書|诊断书|診断書|진단서|diagnostico|diagnostic|\bdiagnose\b|diagnosi|certificado medico|attestation medicale|arztliches attest|certificato medico/],
  ["visit_summary", /visit summary|after visit|clinical note|progress note|門診紀錄|门诊记录|病歷|病历|診療録|외래|consulta|consultation|befundbericht|visita/],
];

/** The same in the other scripts. They are looked for in the head of the paper: a doctor's letter quotes results further down. */
const OWN_MED_KINDS: [string, Words][] = [
  ["lab_result", words(`результат* анализ* | результат* лабораторн* | результат* исследован* | анализ крови | анализ мочи | общий анализ крови | биохимическ* анализ* | клинический анализ крови | лабораторн* исследован* | результат* аналіз* | результат* дослідж* | аналіз крові | загальний аналіз крові | лабораторн* дослідж*
    αποτελέσματα εξετάσεων | αποτελέσματα αιματολογικών εξετάσεων | αιματολογικές εξετάσεις | γενική αίματος | μικροβιολογικές εξετάσεις | نتائج التحاليل | نتيجة التحليل | نتائج الفحوصات | نتائج المختبر | تقرير المختبر | تقرير مخبري | تحليل الدم | تحاليل طبية | جواب آزمایش | نتیجه آزمایش | برگه آزمایش
    जांच रिपोर्ट | जाँच रिपोर्ट | रक्त जांच | रक्त परीक्षण | प्रयोगशाला रिपोर्ट | लैब रिपोर्ट | पैथोलॉजी रिपोर्ट | ผลการตรวจทางห้องปฏิบัติการ | รายงานผลการตรวจทางห้องปฏิบัติการ | ผลตรวจเลือด | ผลการตรวจเลือด | ผลตรวจทางห้องปฏิบัติการ`)],
  ["discharge_summary", words(`выписной эпикриз | выписка из истории болезни | выписка из медицинской карты стационарного больного | виписний епікриз | виписка з історії хвороби | виписка із медичної карти стаціонарного хворого | ενημερωτικό σημείωμα εξόδου | ενημερωτικό σημείωμα νοσηλείας | εξιτήριο
    تقرير خروج | ملخص الخروج | تقرير الخروج | خلاصه پرونده | برگه ترخیص | डिस्चार्ज सारांश | डिस्चार्ज समरी | छुट्टी सारांश | ใบสรุปการรักษา | สรุปการรักษา | ใบสรุปประวัติการรักษา`)],
  ["imaging", words(`рентген* | ультразвуковое исследование | узи | мрт | компьютерная томография | магнитно-резонансн* | рентгенівськ* | ультразвукове дослідження | узд | комп'ютерна томографія | ακτινογραφία | υπερηχογράφημα | υπέρηχος | μαγνητική τομογραφία | αξονική τομογραφία
    تقرير الأشعة | تقرير أشعة | الأشعة السينية | الموجات فوق الصوتية | الرنين المغناطيسي | رادیولوژی | سونوگرافی | एक्स-रे | एक्स रे | अल्ट्रासाउंड | सोनोग्राफी | एमआरआई | เอกซเรย์ | อัลตราซาวด์ | รังสีวิทยา`)],
  ["vaccination", words(`прививочный сертификат | сертификат о профилактических прививках | профилактические прививки | вакцинаци* | щеплення | вакцинація | εμβολιασμ* | βιβλιάριο εμβολίων | εμβολιαστικ* | شهادة تطعيم | التطعيمات | شهادة التلقيح | واکسیناسیون | کارت واکسن | टीकाकरण | การฉีดวัคซีน | ฉีดวัคซีน | การได้รับวัคซีน | สมุดบันทึกวัคซีน`)],
  ["prescription", words(`рецепт | рецептурный бланк | рецептурний бланк | συνταγή | ιατρική συνταγή | συνταγολόγιο | وصفة طبية | روشتة | نسخه | نسخه پزشک | दवा का पर्चा | नुस्खा | ใบสั่งยา`)],
  ["diagnosis", words(`медицинское заключение | заключение врача | консультативное заключение | медичний висновок | консультативний висновок | ιατρική γνωμάτευση | ιατρική βεβαίωση | ιατρικό πιστοποιητικό | تقرير طبي | شهادة طبية | گواهی پزشکی | گواهی استعلاجی | चिकित्सा प्रमाण पत्र | चिकित्सा रिपोर्ट | ใบรับรองแพทย์`)],
  ["visit_summary", words(`осмотр врача | осмотр терапевта | прием врача | протокол осмотра | медицинская карта | огляд лікаря | прийом лікаря | медична картка | πρακτικό επίσκεψης | κάρτα ασθενούς | كشف طبي | تقرير الزيارة | ویزیت پزشک | ओपीडी पर्ची | ओपीडी | बाह्य रोगी | เวชระเบียน | บัตรผู้ป่วยนอก`)],
];
/** The topmost line that says it. */
function ownMedKind(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.script ? ctx.body.slice(0, 8) : []) {
    const kind = OWN_MED_KINDS.find(([, w]) => w.test(line.other))?.[0];
    if (kind) return whole(line, 0.8, kind);
  }
  return undefined;
}

/** "ГБУЗ «Городская поликлиника № 0»", "โรงพยาบาลตัวอย่าง": the house in the head of the paper, without its address and telephone. */
const isClinic = (l: DocLine): boolean => W.CLINIC.test(l.other) && !beginsWith(l, W.PATIENT) && (beginsWith(l, W.CLINIC) || !beginsWith(l, W.STREET)) && !isLabelText(l.text) && !/[:]\s*\S/.test(l.text.replace(/(?:т(?:ел)?|τηλ|ت|تلفن|فون|फ़ोन|โทร)\.?\s*:?.*$/iu, ""));

/** Lines about the patient and the visit name wards and departments, not the house. */
const ABOUT_PATIENT = /^\s*(?:patient|name|dob|reason|diagnosis|medications?|department|dept|ward|room|病患|病人|患者|姓名|科別|科别|科室|診斷|诊断|病房)\s*[:：]/;

/** "Northside Urgent Care · 2100 Sample Pkwy, Madison, WI": the address stands behind the name, parted by more than a comma. */
function withoutAddress(text: string): string {
  const m = /\s*(?:[·•|]|\s[:：\-–—]\s|\s{3,})\s*(?=\d+\s|[^·•|]{0,30}[路街道]\S{0,8}\d|(?:tel|phone|ph|電話|电话)\b)/i.exec(text);
  return m && m.index > 3 ? text.slice(0, m.index) : text;
}

const EXAMINED_AT = words("สถานที่ตรวจ | ตรวจที่ | สถานพยาบาล | ชื่อสถานพยาบาล | место проведения | место обследования | місце проведення | τόπος εξέτασης | مكان الفحص | محل معاینه | जाँच का स्थान");
/** "ข้าพเจ้า นายแพทย์ …": a doctor says it of themselves. */
const I_THE = words("ข้าพเจ้า | я | أنا | أنا الموقع أدناه | اینجانب | मैं | ο υπογεγραμμένος | η υπογεγραμμένη | ο κάτωθι υπογεγραμμένος | η κάτωθι υπογεγραμμένη");
/** … and then goes on. */
const SAYS_SO = words("ได้ | เป็น | ใบอนุญาต* | ขอรับรอง* | удостоверя* | подтвержда* | засвідчу* | أشهد | أقر | قد | بأن | گواهی | تایید | प्रमाणित | यह | βεβαιώνω | πιστοποιώ");
/** "Dra. Elena Castro Rubio", "Dott.ssa Anna Ricci", "Dr. Paulo Henrique Duarte" */
const ROMANCE_DOCTOR = /(?:^|[\s:(])((?:Dr\.?ª|Dra?\.|Dott\.(?:\s?ssa)?|Dottor(?:e|essa)?|Doctora?|Doutora?)\s*\p{Lu}[\p{L}'’-]+(?:\s+(?:de|del|da|do|dos|di|la)\s+\p{Lu}[\p{L}'’-]+|\s+\p{Lu}[\p{L}'’-]+){1,3})/u;
/** 「林志文醫生」, "Dr. Lam Chi Man", "Priya Example, MD": a name with its title. */
function namedDoctor(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.body) {
    // "डॉ. अनिल मेहता", "(นายแพทย์ธนา รักษาดี)" in a line of its own.
    const said = line.other && beginsWith(line, I_THE) ? I_THE.at(line.other)!.end : 0;
    const doctor = W.DOCTOR.at(line.other);
    if (line.other && doctor && (beginsWith(line, W.DOCTOR) || (said > 0 && doctor.start - said < 3 && doctor.start >= said))) {
      const sentence = said ? SAYS_SO.at(bareText(line.folded.slice(doctor.end))) : null;
      const text = line.text.slice(0, sentence ? doctor.end + sentence.start : undefined);
      const value = squash(text.slice(said).replace(/^[\s(]+|[\s)]+$/g, ""));
      const rest = squash(text.slice(doctor.end)).replace(/^[\s.]+|[\s)]+$/g, "");
      if (hasLetters(rest) && !/[\d:/]/.test(rest) && value.split(/\s+/).length <= 6 && !isLabelText(line.text) && !W.CLINIC.test(line.other)) return whole(line, 0.82, cleanName(value));
    }
    const m = /\b(?:Dr\.?\s+([A-Z][A-Za-z'’-]+(?:\s+[A-Z](?![A-Za-z'’-])\.?)?(?:\s+[A-Z][A-Za-z'’-]+){0,2})|([A-Z][a-z]+(?:\s+[A-Z]\.)?\s+[A-Z][a-z'’-]+),?\s+(?:M\.?D\.?|D\.?O\.?|PA-C|NP|FNP)(?![A-Za-z]))/.exec(line.text);
    if (m) {
      const v = (m[1] ?? m[2])!;
      const start = line.text.indexOf(v);
      return { value: m[1] ? `Dr. ${v}` : v, conf: 0.82, spans: [{ line, start, end: start + v.length }] };
    }
    const romance = ctx.speech && ctx.speech !== "ko" ? ROMANCE_DOCTOR.exec(line.text) : null;
    if (romance) return { value: romance[1]!, conf: 0.84, spans: [{ line, start: romance.index + romance[0].indexOf(romance[1]!), end: romance.index + romance[0].length }] };
    const han = /([\u4e00-\u9fff]{2,4})\s?(?:醫師|医师|醫生|医生)(?!\s*[:：囑嘱])/.exec(line.text);
    if (han && FAMILY.test(han[1]!) && isPersonName(han[1]!)) return { value: han[1]!, conf: 0.8, spans: [{ line, start: han.index, end: han.index + han[1]!.length }] };
  }
  return undefined;
}

const CLINIC_TITLE = /^\s*(?:(?:의료기관\s?)?(?:명\s?칭)(?=\s*[:：]?\s*[가-힣A-Za-z0-9 ]{1,24}(?:병원|의원|클리닉|의료원|치과|보건소))|의료기관\s?(?:명칭|명)|요양기관\s?(?:명칭|명)|병\s?[·.]?\s?의원명|병원명|기관명|검진기관)\s*[:：]?\s*/;
const CLINIC_NAME = /^[가-힣A-Za-z0-9 ]{2,24}?(?:병원|의원|한의원|클리닉|보건소|의료원|치과|약국)(?=$|[\s(（,·|])/;
/** 「의료기관 명칭 : 샘플내과의원」 stands at the foot of a 진단서; a slip has the name of the house on top. */
function koreanClinic(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.body) {
    const label = CLINIC_TITLE.exec(line.text)?.[0].length ?? 0;
    if (!label) continue;
    const at = label < line.text.trimEnd().length ? { line, from: label } : { line: rightNeighbors(ctx.body, line)[0] ?? linesBelow(ctx.body, line, 1)[0], from: 0 };
    const value = at.line && withoutKoreanTail(at.line.text.slice(at.from).split(/\s+(?=(?:전화|주소|팩스)(?:번호)?)/)[0]!);
    if (at.line && value && value.length >= 3 && !isLabelText(value)) return { value, conf: 0.9, spans: [{ line: at.line, start: at.from, end: at.from + value.length }] };
  }
  for (const line of [...ctx.body.slice(0, 6), ...ctx.body.slice(-6)]) {
    const m = CLINIC_NAME.exec(line.text.trim());
    if (m && !isPaperTitle(line.text) && !isLabelText(m[0])) return { value: squash(m[0]), conf: 0.84, spans: [{ line, start: line.text.indexOf(m[0]), end: line.text.indexOf(m[0]) + m[0].length }] };
  }
  return undefined;
}
/** 「[√]의사 면허번호 제 000417 호 성명 : 박하준 (서명 또는 인)」, 「처방 의료인의 성명 | 최유진」, 「담당의 박하준」 */
function koreanDoctor(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.body) {
    const m = /(?:의료인의\s?성명|(?:담당|주치|진료|처방|판정|검진|집도)\s?의(?:사)?(?:\s?성명)?|(?:한|치과)?의사(?=[^가-힣]).{0,28}?성\s?명|(?:한|치과)?의사(?:\s?성명)?)\s*[:：]?\s*([가-힣]{2,4})?(?=\s*(?:[(（]|$|선생|원장|의사|전화|면허))/.exec(line.text);
    if (!m) continue;
    if (m[1] && isPersonName(m[1])) return { value: m[1], conf: 0.88, spans: [{ line, start: m.index + m[0].length - m[1].length, end: m.index + m[0].length }] };
    // The title alone, and the name in the box beside it. (「면허종류 | 의사」 is a value.)
    if (m[1] || m.index + m[0].length < line.text.trimEnd().length || !/성\s?명|담당|주치|진료|처방|판정|검진|집도/.test(m[0])) continue;
    const next = rightNeighbors(ctx.body, line)[0];
    const name = next && withoutKoreanTail(next.text);
    if (next && name && isPersonName(name)) return { value: name, conf: 0.88, spans: [{ line: next, start: 0, end: next.text.length }] };
  }
  return undefined;
}

export function extractMedicalRecord(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  // Under the title of a "receta" stand two boxes, and only below them the house.
  const own = (ctx.speech === "ko" ? koreanClinic(ctx) : undefined) ?? houseOf(ctx, "clinic");
  const inst = own ? undefined : ctx.body.slice(0, 8).find((l) => (INSTITUTION_WORDS.test(l.folded) || isClinic(l)) && squash(l.text).length <= 90 && !(isPaperTitle(l.text) && isPaperTitle(withoutPaperTitle(l.text))) && !ABOUT_PATIENT.test(l.folded));
  if (inst) {
    // "สถานที่ตรวจ คลินิกตัวอย่าง": what the line is about stands in front of the name.
    const lead = ctx.script && beginsWith(inst, EXAMINED_AT) ? EXAMINED_AT.at(inst.other)!.end : 0;
    const name = withoutAddress(inst.text.slice(lead));
    // 「安康醫務所 Good Health Medical」 was too long for its line: "Clinic" stands below, on the same axis.
    const tail = name === inst.text ? linesBelow(ctx.body, inst, 1).find((l) => stacked(inst, l) && /^(?:[A-Z][a-z]+ ){0,2}(?:Clinic|Hospital|Cent(?:er|re)|Practice|Associates|Group|Pharmacy)$/.test(l.text.trim())) : undefined;
    const spans = [{ line: inst, start: 0, end: name.length }, ...(tail ? [{ line: tail, start: 0, end: tail.text.length }] : [])];
    fields.push(makeField("institution", { value: titleCaseIfShouting(withoutPaperTitle(cleanName(tail ? `${name} ${tail.text.trim()}` : name))), conf: 0.86, spans }));
  }
  if (own) fields.push(makeField("institution", own));
  // An "atestado" says from which day somebody stays at home, and at the foot when it was written.
  const date = (ctx.speech && ctx.speech !== "ko" && !labeled(ctx, VISIT_LABELS, dateParser(ctx, { past: true }), { below: 1, exclude: NOT_DOC_DATE }).length ? signedOn(ctx) : undefined) ?? findDocDate(ctx, VISIT_LABELS);
  if (date) fields.push(makeField("date", date));
  const ownKind = ownMedKind(ctx);
  if (ownKind) fields.push(makeField("kind", ownKind));
  else for (const [kind, re] of MED_KINDS) {
    // "Laboratory" and "Results" set wide are two pieces of one row.
    const line = ctx.body.find((l) => re.test(l.folded)) ?? ctx.body.slice(0, 8).find((l) => rightNeighbors(ctx.body, l).slice(0, 1).some((r) => re.test(`${l.folded.trim()} ${r.folded.trim()}`)));
    if (line) {
      fields.push(makeField("kind", { value: kind, conf: 0.8, spans: [{ line, start: 0, end: line.text.length }] }));
      break;
    }
  }
  const isDoctor = (v: string): boolean => hasOtherLetters(v) ? isPersonName(cleanName(v)) || W.DOCTOR.at(bareText(fold1to1(v)))?.start === 0 : /[a-z\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{2}/i.test(v) && !/^(?:M\.?B|B\.?S|M\.?D|MBBS|Ph\.?D)\b/.test(v);
  const plain = textParser({ max: 60 });
  // "Врач КЛД: Белова Е. Н.": the speciality stands between the word and the name.
  const doctorIn: Parser<string> = (text, line, from) => plain(text, line, from + ((line.other && from > 0 && /^[^:\d]{1,40}:/.exec(text.slice(from))?.[0].length) || 0));
  const physician = (ctx.speech === "ko" ? koreanDoctor(ctx) : undefined) ?? best(labeled(ctx, PHYSICIAN_LABELS, doctorIn, { below: 1, conf: 0.86, lead: true, exclude: /provider (?:id|number|npi)|醫囑|医嘱|medico[ -]?(?:chirurgo|veterinari|specialist)/ }).filter((f) => isDoctor(f.value))) ?? namedDoctor(ctx);
  // "Παπαδάκη Άννα, Παθολόγος": what kind of doctor stands behind the comma.
  const alone = physician && ctx.script ? physician.value.split(/\s*[,،]\s*/)[0]! : "";
  if (physician) fields.push(makeField("physician", { ...physician, value: cleanName(isPersonName(alone) ? alone : physician.value) }));
  return fields;
}

// ---------------------------------------------------------------------------
// Certificates
// ---------------------------------------------------------------------------

const CERT_WORDS =
  /certificate|certification|diploma|\baward\b|credential|transcript|證書|证书|證明書|证明书|獎狀|奖状|結業|结业|証明書|修了証|合格証|免許状|賞状|증명서|수료증|자격증|상장|위촉장|임명장|표창장|감사장|졸업장|등본|초본|주민등록표|certificado|diploma|titulo|certificat|attestation|zertifikat|urkunde|bescheinigung|zeugnis|certificato|attestato|constancia de |declaracao de (?:matricula|residencia|frequencia|vinculo|conclusao|trabalho|presenca)|atestado de residencia/;
const ISSUER_LABELS = labelRe([
  "issued by", "issuing authority", "issuer", "awarded by", "certifying body", "發證單位", "發證機關", "发证机关", "颁发单位", "頒發單位", "發證機構", "発行者", "認定機関", "発行元",
  "발급기관", "발행처", "expedido por", "emitido por", "otorgado por", "delivre par", "ausgestellt von", "ausstellende stelle", "rilasciato da",
], W.CERT_ISSUER);
const CERT_DATE_LABELS = labelRe([
  "date of issue", "issue date", "issued on", "date awarded", "awarded on", "date", "發證日期", "发证日期", "頒發日期", "颁发日期", "交付日", "発行日", "取得日", "授与日",
  "발급일", "취득일", "fecha de emision", "fecha", "data de emissao", "data", "date de delivrance", "fait le", "date", "ausstellungsdatum", "datum", "data di rilascio", "data",
], W.FORM_DATE);
const HOLDER_RE =
  /(?:this is to certify that|this certifies that|certifies that|is hereby awarded to|presented to|awarded to|granted to|conferred upon)\s+(?!(?:this|the|it|a|an|all)\b)(.{2,60}?)(?=\s+(?:has|have|is|for|who|in recognition|successfully)\b|[,.;]|$)|(?:茲證明|兹证明|茲證|兹证)\s*(?:[本我](?:公司|[單单]位|校|院|所)(?:[員员]工|[職职][工員员]|[學学]生|教[師师])\s*)?(.{2,12}?)(?=同學|同学|先生|女士|君|於|于|在|[為为是係系](?:[我本該该]|[\u4e00-\u9fff]{2,20}(?:公司|[學学][校院生]|大[學学]|中心|[醫医]院|[銀银]行))|，|,|[（(]|\s|$)|(.{2,12}?)\s*(?:殿|様)(?=\s|$)|(?:certifica que|certifie que|bescheinigt, dass|wird bestatigt, dass|si certifica che|certifica-se que)\s+(.{2,60}?)(?=\s+(?:ha|a|hat|has|concluiu|completo)\b|[,.;]|$)/;
const HOLDER_LABELS = labelRe(["child's name", "name of child", "full name", "name", "holder", "recipient", "student name", "awarded to", "presented to", "姓名", "受證人", "氏名", "성명", "nombre", "nome", "nom", "titular", "titulaire", "inhaber", "intestatario"]);
/** 「學生王小明」, 「四年二班 陳小安 同學」: a school names whom it honours this way. */
const PUPIL = /(?:學生|学生|學員|学员|同學|同学)\s*[:：]?\s*([\u4e00-\u9fff]{2,4})(?=[\s，,。]|中華|民國|性[別别]|男|女|於|于|$)|(?:^|[\s班級级])([\u4e00-\u9fff]{2,4})\s*(?:同學|同学|小朋友)/;

/** "Автономная некоммерческая организация «Учебный центр Пример»", "जिला समिति": a line that names a school, an office, a club, and is no sentence. */
const isOrg = (l: DocLine): boolean => (W.ORG.test(l.other) || W.COMPANY.test(l.other) || SCHOOL_FORM.test(l.text)) && squash(l.text).length <= 90 && !/[:;!?।]|\.\s*$|\d{3}/.test(l.text.replace(/\s[·•|]\s.*$/, "")) && !isPaperTitle(l.text) && !isLabelText(l.text) && !W.HOLDER.test(l.other) && !W.AFTER_HOLDER.test(l.other) && !beginsWith(l, W.TO);

/** "ГО «Освіта для всіх»", "ЧОУ ДПО «Пример»": too short to be words of their own ("1-го січня"), so only in front of a name in quotes. */
const SCHOOL_FORM = /^\s*(?:ГО|БО|КЗ|КНЗ|ДНЗ|ЗДО|ЗВО|ЗЗСО|ЧОУ|НОУ|МОУ|МАОУ|МБУ|ГБПОУ|ГАПОУ|ФГБОУ|ФГАОУ|АНО)(?:\s+(?:ВО|ДПО|ДО|СПО|СОШ))?\s*[«"“„]/;

const OTHER_HOLDER = labelRe([], W.HOLDER);
const OTHER_ISSUED = labelRe([], W.ISSUED);
const PUPILS = labelRe([], W.PUPIL);
/** "تشهد أكاديمية المثال للتدريب بأن | السيدة سارة …": who says so stands between the verb and "that". */
const CERTIFIES = words("يشهد | تشهد | نشهد | يفيد | تفيد | يقر | تقر");
const THAT = labelRe([], words("بأن | أن | بأن المتدرب | بأن المتدربة | بأن الطالب | بأن الطالبة | بأن السيد | بأن السيدة"));
/** "СПРАВКА | Дана Орлову Петру Андреевичу в том, что он работает …": the first word of its line, and a person behind it. */
const GIVEN_TO = labelRe([], words("дана | дано | выдана | выдано | видана | видано"));
/** "СВІДОЦТВО | про підвищення кваліфікації | Бондар Олена Василівна | …": the name in a line of its own, below the title and above those who sign. */
function nameAlone(ctx: Ctx): Found<string> | undefined {
  const head = ctx.body.findIndex((l) => isPaperTitle(l.text));
  // ("Отец | Иванов Олег Сергеевич" is a row of a table.)
  const line = head < 0 ? undefined : ctx.body.slice(head + 1, Math.max(head + 1, ctx.body.length - 3)).find((l) => l.other && squash(l.text).split(" ").length >= 3 && !/[\d.:;,]/.test(l.text) && !isLabelText(l.text) && !isOrg(l) && isPersonName(cleanName(l.text)) && !beside(ctx, l).length);
  return line && whole(line, 0.76, cleanName(line.text));
}

const BORN = words("родился | родилась | родился(лась) | народився | народилася | народилась | роден | родена | рођен | рођена | нарадзіўся | нарадзілася");
/** "Орлова | Дарья Петровна | родилась 14.03.2019": a birth certificate has no title for the name. */
function bornAs(ctx: Ctx): Found<string> | undefined {
  const at = ctx.body.findIndex((l) => l.other && BORN.at(l.other)?.start === 0);
  for (const n of at > 0 ? [2, 1] : []) {
    const lines = ctx.body.slice(Math.max(0, at - n), at);
    const value = cleanName(lines.map((l) => squash(l.text)).join(" "));
    if (lines.length === n && !lines.some((l) => isPaperTitle(l.text) || isOrg(l) || isLabelText(l.text)) && isPersonName(value)) return { value, conf: 0.84, spans: lines.map((line) => ({ line, start: 0, end: line.text.length })) };
  }
  return undefined;
}

/** "Настоящий сертификат подтверждает, что | Иванова Мария Петровна | успешно …": the name behind the words, or in the next line. */
function otherHolder(ctx: Ctx): Found<string> | undefined {
  const name = textParser({ max: 120 });
  const parse: Parser<string> = (text, line, from) => {
    const r = name(text, line, from);
    if (!r) return null;
    // The sentence goes on behind the name.
    const at = W.AFTER_PERSON.at(bareText(fold1to1(r.value)));
    const value = squash(at ? r.value.slice(0, at.start) : r.value).replace(/[\s,،]+$/, "");
    return value.length >= 4 && !/\d/.test(value) && value.split(/\s+/).length <= 6 ? { ...r, value } : null;
  };
  const found = [
    // ("Справка дана для предъявления …": where the sentence goes on, nobody is named in the next line but who signs.)
    ...labeled(ctx, OTHER_HOLDER, parse, { below: 1, conf: 0.88 }).filter(({ spans: [label, value] }) => value?.line === label!.line || !/\p{L}/u.test(label!.line.text.slice(label!.end))),
    ...labeled(ctx, THAT, parse, { below: 1, conf: 0.88 }).filter((f) => CERTIFIES.test(f.spans[0]!.line.other)),
    ...labeled(ctx, GIVEN_TO, parse, { conf: 0.88 }).filter((f) => f.spans[0]!.start === 0 && isPersonName(f.value)),
  ];
  const best = found.find((f) => isPersonName(f.value)) ?? found[0] ?? bornAs(ctx) ?? nameAlone(ctx);
  return best && { ...best, value: cleanName(best.value).replace(/^(?:श्रीमती|श्रीमान|श्री|सुश्री|कुमारी)\s+(?=\S)/u, ""), conf: isPersonName(best.value) ? best.conf : Math.min(best.conf, 0.82) };
}

const CERTIFIES_THAT = /\b(?:certific(?:a|amos|o|an)|si certifica|si attesta|attesta|declara(?:mos)?|declara-se|certifica-se|hace constar|dichiara|se otorga(?: el presente)?(?: \w+){0,3} a|conferido a|conferito a|otorgado a|outorgado a)\b\s*:?\s*(?:que|che)?\b/;
const WHO = /(?<![\p{L}])(?:(?:D|Dª|Dña|Don|Doña|Sr|Sra|Sr\.ª|Srta|Sig|Sig\.ra|Sig\.na)\.?\s+)?((?:\p{Lu}[\p{L}'’-]+)(?:\s+(?:(?:de|del|da|do|dos|das|di|la|de la)\s+)*\p{Lu}[\p{L}'’-]+){1,4})/gu;
const NOT_WHO = /^(?:Padron|Registro|Ayuntamiento|Camara|Secretari|Municipal|Calle|Rua|Via|Avenida|Ley|Real|Comune|Ufficiale|Anagrafe|Servizi|Escuela|Escola|Universi|Instituto|Istituto|Colegio|Centro|Curso|Corso|San|Santa|El|La|Los|Il|O|A|Dichiara|Certific|Presente|Codice)\b|\b(?:Municipal|Habitantes|Fiscale|Ayuntamiento|Secretario)\b/;
/** "CERTIFICA: Que … Dña. Lucía Moreno Vidal, con DNI …", "Certificamos que | Ana Beatriz Souza | concluiu …": the first person named behind the verb. */
function certified(ctx: Ctx): Found<string> | undefined {
  const j = joinLines(ctx.body);
  const verb = CERTIFIES_THAT.exec(j.folded);
  if (!verb) return undefined;
  const from = verb.index + verb[0].length;
  const said = j.text.slice(from, from + 320);
  // What stands under a form of address or before a number of identity is surer than the first two words with capitals.
  const all = [...said.matchAll(WHO)].filter((m) => !NOT_WHO.test(fold1to1(m[1]!).replace(/^./, (c) => c.toUpperCase())) && !NOT_WHO.test(m[1]!.normalize("NFD").replace(/[\u0300-\u036f]/g, "")));
  const m = all.find((x) => /^(?:D|Do|Sr|Sig)/.test(x[0]) && x[0] !== x[1]) ?? all.find((x) => /^\s*,?\s*(?:con|com|nat[oa]|nacid[oa]|titular|portador|inscrit|DNI|NIF|CPF|concluiu|ha |has)/.test(said.slice(x.index + x[0].length))) ?? all[0];
  if (!m) return undefined;
  const start = from + m.index + m[0].length - m[1]!.length;
  return { value: titleCaseIfShouting(squash(m[1]!)), conf: 0.84, spans: joinedSpans(j, start, start + m[1]!.length) };
}

/** "Talleres Prototipo, S.L." over a certificate of work: no school, but a firm. */
function firmInHead(ctx: Ctx, title?: DocLine): Found<string> | undefined {
  const line = ctx.speech && ctx.speech !== "ko" ? ctx.body.slice(0, 4).find((l) => l !== title && COMPANY_SUFFIX.test(l.folded) && squash(l.text).length <= 60 && !/\d{3}|:/.test(l.text) && !isPaperTitle(l.text)) : undefined;
  return line && whole(line, 0.82, titleCaseIfShouting(cleanName(line.text)));
}

export function extractCertificate(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  // "گواهی می‌شود آقای …" begins like a title and is the sentence below it.
  const titles = ctx.body.slice(0, 8).filter((l) => (CERT_WORDS.test(l.folded) || isPaperTitle(l.text)) && squash(l.text).length <= 80 && !(l.other && (W.HOLDER.test(l.other) || CERTIFIES.at(l.other)?.start === 0 || /^(?:\S+\s+){4,}.*\p{Ll}\.\s*$/u.test(l.text))));
  const title = titles.find((l) => isPaperTitle(l.text)) ?? titles.find((l) => !/^(?:this|the|we|i)\b|[。，]/.test(l.folded.trim())) ?? titles[0];
  // "УДОСТОВЕРЕНИЕ ЗА НАСТОЯЩ АДРЕС": a title that ends with the name of a field.
  if (title) fields.push(makeField("name", inTwoLines(ctx, whole(title, 0.88, titleCaseIfShouting(title.other && isPaperTitle(title.text) && /^[\p{L}\p{M} ]+$/u.test(title.text) ? withOwnLetters(squash(title.text)) : cleanName(title.text))))));
  let issuer = best(labeled(ctx, ISSUER_LABELS, textParser({ max: 80 }), { below: 1, conf: 0.88 }));
  // "… Отдел ЗАГС администрации г. | Примерска": the line ended before the name did.
  const last = issuer?.spans.at(-1)?.line;
  const rest = last?.other && /(?:^|\s)(?:г|м|гр|с|пос)\.\s*$/i.test(last.text) ? linesBelow(ctx.body, last, 1)[0] : undefined;
  if (issuer && rest && /^\p{Lu}[\p{L} -]{2,30}$/u.test(rest.text.trim())) issuer = { ...issuer, value: `${issuer.value}. ${rest.text.trim()}`, spans: [...issuer.spans, { line: rest, start: 0, end: rest.text.length }] };
  if (!issuer && ctx.script) {
    const line = [...ctx.body.slice(0, 5), ...ctx.body.slice(-5)].find((l) => l !== title && isOrg(l));
    if (line) issuer = whole(line, 0.8, cleanName(line.text));
  } else if (!issuer) {
    issuer = houseOf(ctx, "any", title) ?? firmInHead(ctx, title);
    // Who signs stands at the foot, or in the letterhead.
    for (const line of issuer ? [] : [...ctx.body.slice(-5), ...ctx.body.slice(0, 4)]) {
      // 「示例科技有限公司人事专用章」
      const own = withoutStampWords(line.text);
      const org = line === title || !own.trim() ? undefined : orgIn(own, line.folded.slice(0, own.length));
      if (!org) continue;
      issuer = { value: titleCaseIfShouting(cleanName(org.value)), conf: 0.78, spans: [{ line, start: org.start, end: org.start + org.value.length }] };
      break;
    }
  }
  if (issuer) fields.push(makeField("issuer", issuer));
  // "पंजीकरण की तिथि 20/03/2021", "जारी करने की तिथि 02/12/2026": the day it was handed out, before every other.
  const issued = ctx.script ? best(labeled(ctx, OTHER_ISSUED, dateParser(ctx, { past: true }), { below: 1, conf: 0.9 }).filter((f) => !birthDates(ctx).has(f.value))) : undefined;
  const date = issued ?? (ctx.speech && ctx.speech !== "ko" ? signedOn(ctx) : undefined) ?? findDocDate(ctx, CERT_DATE_LABELS);
  if (date) fields.push(makeField("date", date));
  const j = joinLines(ctx.body);
  const m = HOLDER_RE.exec(j.folded);
  let holder: Found<string> | undefined;
  if (m) {
    const g = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (g) {
      const s = m.index + m[0].indexOf(g);
      holder = { value: titleCaseIfShouting(cleanName(j.text.slice(s, s + g.length))), conf: 0.84, spans: joinedSpans(j, s, s + g.length) };
    }
  }
  if (ctx.speech && ctx.speech !== "ko") holder = certified(ctx) ?? holder;
  // A certificate of birth has the name in boxes, and in further ones those of the parents.
  if (!holder && ctx.script) holder = nameInBoxes(ctx) ?? otherHolder(ctx) ?? best(labeled(ctx, PUPILS, textParser({ max: 60 }), { below: 1, conf: 0.88, lead: true }));
  holder ??= best(labeled(ctx, HOLDER_LABELS, textParser({ max: 60 }), { below: 1, conf: 0.86, exclude: /name of (?:school|father|mother|parent|facility|hospital|institution)|school name|father|mother|校名/ }));
  if (!ctx.script && (!holder || !isPersonName(holder.value))) {
    const line = ctx.body.find((l) => PUPIL.test(l.text));
    const p = line && PUPIL.exec(line.text)!;
    const name = p?.[1] ?? p?.[2];
    if (line && name && FAMILY.test(name)) holder = { value: name, conf: 0.86, spans: [{ line, start: line.text.indexOf(name), end: line.text.indexOf(name) + name.length }] };
  }
  // 「3학년 2반 강민서」 on what a school gives.
  if (ctx.speech === "ko" && !(holder && isPersonName(holder.value))) for (const line of ctx.body) {
    const pupil = /(?:\d\s?학년|\d\s?반|\d+\s?번)\s+([가-힣]{2,4})\s*$/.exec(line.text);
    if (pupil && isPersonName(pupil[1]!)) holder = { value: pupil[1]!, conf: 0.86, spans: [{ line, start: line.text.lastIndexOf(pupil[1]!), end: line.text.lastIndexOf(pupil[1]!) + pupil[1]!.length }] };
  }
  if (holder && holder.value) fields.push(makeField("holder", holder));
  return fields;
}

// ---------------------------------------------------------------------------
// Business cards
// ---------------------------------------------------------------------------

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_CUE = /\b(?:tel|phone|mobile|cell|mob|direct|office|fax|t|m|p)\b\.?\s*[:：.]?|☎|📞|電話|电话|手機|手机|携帯|ＴＥＬ|휴대폰|전화|movil|celular|telefono|telefone|portable|handy|cellulare/;
/** "011 0000517": an Italian number has one blank, behind the town. */
const PHONE_RE = /(?:\+\s?\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?(?:0?\d{2,4}[\s.\/-]\d{6,8}(?!\d)|\d{2,4}(?:[\s.-]\d{2,4}){1,4})/g;
const WEB_RE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|dev|app|ai|tw|cn|jp|kr|hk|de|fr|es|it|pt|br|uk|eu|us|ca|au|info|biz)(?:\.[a-z]{2})?(?:\/[^\s]*)?/i;
const JOB_WORDS =
  /manager|director|engineer|president|\bceo\b|\bcto\b|\bcfo\b|\bcoo\b|founder|consultant|designer|developer|sales|marketing|officer|partner|associate|specialist|analyst|\blead\b|\bhead\b|\bvp\b|vice president|attorney|lawyer|professor|accountant|agent|representative|nurse|teacher|architect|chef|advisor|adviser|editor|photographer|broker|realtor|planner|coordinator|supervisor|technician|therapist|physician|dentist|veterinarian|pharmacist|secretary|owner|buyer|inspector|librarian|trainer|stylist|translator|electrician|plumber|contractor|經理|经理|總監|总监|工程師|工程师|設計師|设计师|建築師|建筑师|[會会][計计]師?|律師|律师|顧問|顾问|經紀人|经纪人|業務|业务代表|主管|助理|秘書|秘书|店[長长]|教授|[講讲][師师]|營養師|營業員|董事|總經理|总经理|主任|專員|专员|部長|部长|課長|社長|代表取締役|取締役|担当|팀장|부장|과장|대표|이사|소장|실장|원장|차장|대리|사원|매니저|연구원|건축사|변호사|세무사|회계사|노무사|gerente|director|ingenier[oa]|diretora?|engenheir[oa]|arquitect[oa]|arquitet[oa]|abogad[oa]|advogad[oa]|avvocat[oa]|ingegnere|geometra|commercialista|consulente|consulent|gestora?\b|consultora?\b|asesora?\b|assessora?\b|comercial\b|commerciale\b|impiegat[oa]|fisioterapeuta|psicolog[oa]|odontolog[oa]|amministrat(?:ore|rice)|administrador|coordinador|coordenador|jef[ea] de|chefe de|titolare|socio\b|directeur|ingenieur|geschaftsfuhrer|leiter|direttore|responsabile/;
const ADDRESS_CUE =
  /\b(?:street|st\.|avenue|ave\.?|road|rd\.|blvd|boulevard|suite|ste\.?|floor|fl\.|drive|dr\.|lane|way|plaza)\b|路|街|號|号|丁目|番地|[区區]|市|県|구\s|로\s|길|\bcalle\b|avenida|\brua\b|\brue\b|strasse|\bvia\b|piazza|\bpoligono\b|\bpaseo\b|\bavda\b|\bc\/\s?[a-z]|\bctra\b|\bcarrera\b|\bpraca\b|\btravessa\b|\blargo\b|\bviale\b|\bcorso\b|(?:특별시|광역시|[가-힣]도)\s/;

/** How a company signs. "總公司：台北…" and "公司電話" say where and how, not who. */
const FIRM = [
  /[\u4e00-\u9fff](?:公司|商行|企業社|工作室|事務所|事务所|集團|集团|銀行|银行|大學|大学|學院|学院|醫院|医院|診所|诊所)(?!\s?(?:電話|电话|地址|傳真|传真|網址|网址|統編|统编|統一|税号|[:：]))/,
  /(?:株式会社|有限会社|合同会社|주식회사)/,
  /(?<![A-Za-z])(?:Ltd|Limited|Inc(?:orporated)?|LLC|LLP|PLC|Corp(?:oration)?|Company|Co|GmbH|AG|KG|S\.?A\.?S?|S\.?r\.?l|S\.?L|B\.?V|Pty|Group|Holdings?|Bank|University|Studio)\.?$/i,
];
/** A line that is the name of a company, an office or a school, and nothing else. */
export function isFirmName(line: string): boolean {
  return line.length <= 60 && !/@|\d{4}/.test(line) && !/^(?:總|总|分|子|本)?公司/.test(line) && FIRM.some((re) => re.test(line));
}

/** "john.smith@example.com" names the person: which of two lines is that? */
export function isNameInEmail(name: string | undefined, email: string | undefined): boolean {
  const box = email?.split("@")[0]?.toLowerCase();
  return Boolean(box && name?.toLowerCase().match(/[a-z]{3,}/g)?.some((w) => box.includes(w)));
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** What a card puts before a value: "地址 …", "Add: …", "職稱：…". What may also be part of the value needs its colon. */
const CARD_LABEL = {
  address: /^\s*(?:(?:(?:公司|通[訊讯]|[營营]業|营业|[聯联]絡|联系|辦公|办公)?(?:地址|住址)|住所|所在地|주소|(?:office\s+)?address|addr?\.?(?=[\s:：])|adresse|anschrift|direcci[oó]n|indirizzo|endere[cç]o)\s*[:：.]?|(?:a|[總总分]公司|[總总]部|head\s+office)\s*[:：.])\s*/i,
  title: /^\s*(?:職稱|职称|職務|职务|職位|职位|役職|직함|(?:job\s+)?title|position)\s*[:：]\s*/i,
} as const;

const FAX = words("факс | φαξ | فاكس | فکس | फैक्स | แฟกซ์ | โทรสาร");
/** The same in the other scripts: "Адрес: г. Примерск, …", "ที่อยู่ 14 ถนน…". */
const OTHER_CARD_LABEL = { address: W.ADDRESS, title: words("должность | посада | θέση | المسمى الوظيفي | المنصب | سمت | पद | पदनाम | ตำแหน่ง") } as const;

const CARD_LABEL_ANY = /[:：]|\b(?:tel|phone|mobile|fax|e-?mail|web|www)\b/;

/** Two lines in type of one size. */
const alike = (a: DocLine, b: DocLine): boolean => {
  if (!a.box || !b.box) return false;
  const [p, q] = [a.box[3] - a.box[1], b.box[3] - b.box[1]];
  return Math.min(p, q) > 0.75 * Math.max(p, q);
};
/** `b` directly under `a`, in the same type and on the same axis or edge. */
const stacked = (a: DocLine, b: DocLine): boolean => {
  if (a === b || a.page !== b.page || !alike(a, b)) return false;
  const [p, q] = [a.box!, b.box!];
  const h = p[3] - p[1];
  const gap = q[1] - p[3];
  return gap > -0.4 * h && gap < 0.6 * h && (Math.abs(p[0] - q[0]) < 0.02 || Math.abs(p[0] + p[2] - q[0] - q[2]) < 0.04);
};

const isJob = (l: DocLine): boolean => (l.other ? W.JOB.test(l.other) && !W.COMPANY.test(l.other) && !/[«»"]/.test(l.text) : JOB_WORDS.test(l.folded));
/** 「시범건축사사무소」: the job is part of the name of the office. */
const KOREAN_OFFICE = /^[^\d@]{2,30}(?:사무소|사무실|법인|연구소|연구원|센터|의원|병원|약국|학원|은행|공사|협회|재단)\s*$/;
/** 「노은채 소장 / 건축사」: the person and the job on one line, the name often set wide. */
function nameBeforeJob(line: DocLine): { name: string; end: number } | undefined {
  const job = JOB_WORDS.exec(line.folded);
  const name = job && /^(?:[가-힣]\s?){2,4}$/.test(line.text.slice(0, job.index).trim()) ? line.text.slice(0, job.index).replace(/\s/g, "") : "";
  return job && isPersonName(name) ? { name, end: job.index } : undefined;
}
const isCardFirm = (l: DocLine): boolean => (l.other ? squash(l.text).length <= 60 && (W.COMPANY.test(l.other) || W.FIRM.test(l.other)) : isFirmName(squash(l.text)));

/**
 * The person on a card in Cyrillic, Greek, Arabic, Hindi or Thai. Where capitals do not show a name, it is the line of
 * two to five words over the job, or the largest one.
 */
function otherPerson(ctx: Ctx, used: Set<DocLine>, job: DocLine | undefined): { line: DocLine; name: string; score: number } | undefined {
  const tall = (l: DocLine): number => (l.box ? l.box[3] - l.box[1] : 0);
  const most = Math.max(...ctx.body.map(tall));
  let best: { line: DocLine; name: string; score: number } | undefined;
  for (const [i, line] of ctx.body.slice(0, 8).entries()) {
    const name = cleanName(line.text);
    const count = name.split(" ").length;
    if (!line.other || used.has(line) || line === job || isCardFirm(line) || W.STREET.test(line.other) || isLabelText(line.text) || beginsWith(line, W.PHONE) || /[\d@:«»"!?|]/.test(line.text) || count < 2 || count > 5 || name.length > 50) continue;
    const at = job ? ctx.body.indexOf(job) - i : 0;
    const score = (isPersonName(name) ? 2 : 0) + (at === 1 ? 1.5 : at === -1 ? 0.8 : 0) + (most > 0 && tall(line) === most ? 0.7 : 0) - i * 0.1;
    if (score > (best?.score ?? 0.4)) best = { line, name, score };
  }
  return best;
}

export function extractBusinessCard(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const used = new Set<DocLine>();
  const pick = (key: string, line: DocLine, value: string, start: number, conf: number) => {
    used.add(line);
    fields.push(makeField(key, { value, conf, spans: [{ line, start, end: start + value.length }] }));
  };
  /** The rest of a line, without the label it begins with. */
  const pickRest = (key: keyof typeof CARD_LABEL, line: DocLine, conf: number): void => {
    const own = OTHER_CARD_LABEL[key].at(line.other);
    const start = CARD_LABEL[key].exec(line.text)?.[0].length ?? (own?.start === 0 ? own.end + /^[\s:.]*/.exec(line.text.slice(own.end))![0].length : 0);
    // In a name what stands behind the comma is no part of it, in an address it is.
    const tidy = (s: string): string => (key === "address" && line.other ? squash(s).replace(/[\s,،.;:]+$/, "") : cleanName(s));
    const value = tidy(line.text.slice(start));
    if (value) pick(key, line, value, start, conf);
    else pick(key, line, tidy(line.text), 0, conf);
  };
  const emailLine = ctx.body.find((l) => EMAIL_RE.test(l.text));
  let emailDomain: string | undefined;
  if (emailLine) {
    const m = EMAIL_RE.exec(emailLine.text)!;
    emailDomain = m[0].split("@")[1]!.toLowerCase();
    pick("email", emailLine, m[0], m.index, 0.96);
  }
  const phoneCands: { line: DocLine; value: string; start: number; cue: boolean }[] = [];
  for (const line of ctx.body) {
    if (line === emailLine && !PHONE_CUE.test(line.folded)) continue;
    PHONE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PHONE_RE.exec(line.text))) {
      const digits = m[0].replace(/\D/g, "");
      if (digits.length < 8 || digits.length > 15) continue;
      if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(m[0])) continue;
      phoneCands.push({ line, value: m[0].trim(), start: m.index, cue: (PHONE_CUE.test(line.folded) || W.PHONE.test(line.other)) && !/\bfax\b|傳真|传真|ＦＡＸ/i.test(line.folded) && !FAX.test(line.other) });
    }
  }
  const phone = phoneCands.find((p) => p.cue) ?? phoneCands[0];
  // Groups of digits between Arabic words may run from either side: "0417 000 000".
  if (phone) pick("phone", phone.line, phone.value, phone.start, phone.cue && !(phone.line.other?.script === "arab" && / /.test(phone.value)) ? 0.92 : 0.82);
  // "smirnov@example.com  www.example.com": what stands beside the address for mail, not its second half.
  const withoutEmail = (l: DocLine): string => l.text.replace(EMAIL_RE, (m) => " ".repeat(m.length));
  const webLine = ctx.body.find((l) => WEB_RE.test(withoutEmail(l)));
  if (webLine) {
    const m = WEB_RE.exec(withoutEmail(webLine))!;
    pick("website", webLine, m[0], m.index, 0.9);
  }
  const isTitle = (l: DocLine): boolean => !used.has(l) && !(l.other === undefined && isFirmName(squash(l.text))) && !KOREAN_OFFICE.test(l.text) && isJob(l) && squash(l.text).length <= 60 && !/\d{3}/.test(l.text);
  const titleLine = (ctx.script && ctx.body.find((l) => l.other && isTitle(l))) || ctx.body.find(isTitle);

  // The largest line is the company on one card and the person on the next, so the person comes first.
  const email = emailLine ? EMAIL_RE.exec(emailLine.text)![0] : undefined;
  const both = titleLine && ctx.speech === "ko" ? nameBeforeJob(titleLine) : undefined;
  let person: { line: DocLine; name: string; score: number; more?: DocLine } | undefined = both ? { line: titleLine!, name: both.name, score: 3 } : ctx.script ? otherPerson(ctx, used, titleLine) : undefined;
  for (const [i, line] of (person ? [] : ctx.body.slice(0, 8)).entries()) {
    // 「佐藤　花子」 set wide is read as two pieces; "Ph.D." behind a name is a title.
    const more = /^[\u4e00-\u9fff]{1,3}$/.test(line.text.trim()) ? rightNeighbors(ctx.body, line).find((r) => /^[\u4e00-\u9fff]{1,3}$/.test(r.text.trim()) && alike(line, r) && r.box![0] - line.box![2] < 2 * (line.box![3] - line.box![1])) : undefined;
    const name = squash(more ? `${line.text} ${more.text}` : line.text).replace(/,?\s+(?:Ph\.?\s?D|M\.?D|MBA|CPA|Esq|P\.?E|J\.?D|D\.?D\.?S|R\.?N|LL\.?M|M\.?Sc|B\.?Sc|M\.?A|B\.?A|CFA|Jr|Sr)\.?$/, "");
    if (used.has(line) || line === titleLine || isFirmName(name) || JOB_WORDS.test(line.folded) || COMPANY_SUFFIX.test(line.folded)) continue;
    const chinese = /^[\u4e00-\u9fff](?:\s?[\u4e00-\u9fff]){1,4}$/.test(name);
    if (!chinese && !/^[가-힣]{2,4}$/.test(name) && !/^[A-Z][a-zA-Z'’.-]+(?:\s+[A-Z][a-zA-Z'’.-]*){1,3}$/.test(name)) continue;
    const known = chinese && FAMILY.test(name) && name.replace(/\s/g, "").length <= 4;
    const score = (isNameInEmail(name, email) ? 2 : 0) + (known ? 2.5 : 0) - i * 0.1;
    if (!person || score > person.score) person = { line, name, score, ...(more ? { more } : {}) };
  }

  // Two languages on one side: the company as the person is written.
  const own = person !== undefined && CJK.test(person.name);
  const firms = ctx.body.filter((l) => !used.has(l) && l !== person?.line && l !== (l.other ? titleLine : undefined) && isCardFirm(l));
  const firm = (ctx.script && (firms.find((l) => W.COMPANY.test(l.other)) ?? firms.find((l) => l.other))) || (firms.find((l) => CJK.test(l.text) === own) ?? firms[0]);
  const rest = { ...ctx, body: ctx.body.filter((l) => l !== person?.line && l !== person?.more && l !== titleLine) };
  const vendor = firm ? undefined : findVendor(rest, ["merchant", "maker", "bank", "insurer", "utility", "employer"]);
  if (firm) {
    // "Lumenworks" over "Robotics, Inc.": one name in two lines of the same type.
    const over = ctx.body.find((l) => !used.has(l) && l !== person?.line && l !== titleLine && stacked(l, firm) && !isFirmName(squash(l.text)) && /^[\p{Lu}\p{Lo}][\p{L}&'’. -]*$/u.test(l.text.trim()) && !JOB_WORDS.test(l.folded));
    if (over) {
      used.add(over).add(firm);
      fields.push(makeField("company", { value: cleanName(`${over.text.trim()} ${firm.text.trim()}`), conf: 0.86, spans: [over, firm].map((line) => ({ line, start: 0, end: line.text.length })) }));
    } else pick("company", firm, cleanName(firm.text), 0, 0.9);
  }
  else if (vendor) {
    // No word in it says that it is a firm, and "Tong" may be the end of the address. A known brand is above that.
    fields.push(makeField("company", vendor.conf < 0.9 && !ctx.script && !COMPANY_SUFFIX.test(fold1to1(vendor.value)) && !isFirmLine(vendor.value) ? { ...vendor, conf: Math.min(vendor.conf, 0.8) } : vendor));
    const line = vendor.spans[0]?.line;
    if (line) used.add(line);
  } else if (emailDomain && !/gmail|yahoo|hotmail|outlook|icloud|qq\.com|163\.com/.test(emailDomain)) {
    const name = emailDomain.split(".")[0]!;
    fields.push(makeField("company", { value: name.charAt(0).toUpperCase() + name.slice(1), conf: 0.6, spans: emailLine ? [{ line: emailLine, start: 0, end: emailLine.text.length }] : [] }));
  }
  if (both && titleLine) {
    used.add(titleLine);
    fields.push(makeField("title", { value: squash(titleLine.text.slice(both.end)), conf: 0.8, spans: [{ line: titleLine, start: both.end, end: titleLine.text.length }] }), makeField("name", { value: both.name, conf: 0.88, spans: [{ line: titleLine, start: 0, end: both.end }] }));
  } else if (titleLine) pickRest("title", titleLine, 0.8);
  if (person?.more) {
    used.add(person.line).add(person.more);
    fields.push(makeField("name", { value: person.name.replace(/\s/g, ""), conf: 0.86, spans: [person.line, person.more].map((line) => ({ line, start: 0, end: line.text.length })) }));
  } else if (person && !both) pick("name", person.line, person.name, Math.max(0, person.line.text.indexOf(person.name)), person.score > 1 ? 0.88 : 0.78);
  const addr = ctx.body.find((l) => !used.has(l) && l !== titleLine && (ADDRESS_CUE.test(l.folded) || W.STREET.test(l.other)) && /\d/.test(l.text) && !EMAIL_RE.test(l.text));
  if (addr) {
    pickRest("address", addr, 0.76);
    // "…, 20 Sample Road, Kwun" goes on in the next line with "Tong".
    const tail = linesBelow(ctx.body, addr, 1)[0];
    const field = fields.at(-1)!;
    if (tail && !used.has(tail) && alike(addr, tail) && Math.abs(tail.box![0] - addr.box![0]) < 0.02 && tail.text.trim().length <= 40 && !CARD_LABEL_ANY.test(tail.folded) && !EMAIL_RE.test(tail.text) && !WEB_RE.test(tail.text) && !isFirmName(squash(tail.text))) {
      field.value = squash(`${field.value}${CJK.test(tail.text) && CJK.test(String(field.value)) ? "" : " "}${tail.text}`);
    }
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Exam papers, mistakes, notes
// ---------------------------------------------------------------------------

const SCORE_LABELS = labelRe(["score", "grade", "marks", "total score", "得分", "分數", "分数", "成績", "成绩", "点数", "得点", "점수", "puntuacion", "calificacion", "nota", "pontuacao", "note", "punkte", "punktzahl", "voto", "punteggio"]);
const scoreParser: Parser<number> = (text, _line, from) => {
  const m = /(\d{1,3}(?:\.\d)?)\s*(?:\/\s*\d{1,3})?\s*(?:分|点|점|pts?|points?|punkte)?/i.exec(text.slice(from));
  if (!m) return null;
  const v = +m[1]!;
  if (!(v >= 0 && v <= 1000)) return null;
  return { value: v, start: from + m.index, end: from + m.index + m[1]!.length };
};
/** "(B) 1. …", 「（　）3.」: the answer is written before the number. */
const QUESTION_RE = /^\s*(?:[（(]\s*[A-Ea-e○×✓TF]?\s*[)）]\s*)?(?:Q\s*|question\s+|問\s*|第\s*)?(\d{1,3})\s*(?:[.)、．:：]|題|题|問|번)(?!\d)/i;

export function extractExamPaper(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const subject = findSubject(ctx, 0.86);
  if (subject) fields.push(makeField("subject", subject));
  const date = findDocDate(ctx);
  if (date) fields.push(makeField("date", date));
  let score = best(labeled(ctx, SCORE_LABELS, scoreParser, { below: 1, conf: 0.82 }));
  if (!score) {
    for (const line of ctx.body.slice(0, 4)) {
      const m = /(?:^|\s)(\d{1,3})\s*(?:\/\s*100|分|点|점)(?=\s|$)/.exec(line.text);
      if (m) {
        const s = m.index + m[0].indexOf(m[1]!);
        score = { value: +m[1]!, conf: 0.7, spans: [{ line, start: s, end: s + m[1]!.length }] };
        break;
      }
    }
  }
  if (score) fields.push(makeField("score", score));
  const nums = new Set<number>();
  const qLines: DocLine[] = [];
  for (const line of ctx.body) {
    const m = QUESTION_RE.exec(line.text);
    if (m && +m[1]! > 0 && +m[1]! <= 200) {
      nums.add(+m[1]!);
      qLines.push(line);
    }
  }
  const max = Math.max(0, ...nums);
  if (max >= 2 && nums.size >= Math.ceil(max * 0.6)) {
    fields.push(makeField("questionCount", { value: max, conf: nums.size === max ? 0.8 : 0.68, spans: qLines.slice(0, 1).map((l) => ({ line: l, start: 0, end: l.text.length })) }));
  }
  return fields;
}

const KNOWLEDGE_LABELS = labelRe(["knowledge point", "topic", "concept", "知識點", "知识点", "考點", "考点", "単元", "ポイント", "단원", "개념", "tema", "topico", "notion", "chapitre", "thema", "argomento"]);

export function extractMistake(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const subject = findSubject(ctx, 0.86);
  if (subject) fields.push(makeField("subject", subject));
  const kp = best(labeled(ctx, KNOWLEDGE_LABELS, textParser({ max: 60 }), { below: 1, conf: 0.86 }));
  if (kp) fields.push(makeField("knowledgePoint", kp));
  fields.push({ key: "reviewStatus", value: "new", confidence: 0.99 });
  const first = MISTAKE_REVIEW_INTERVAL_DAYS[0] ?? 1;
  fields.push({ key: "nextReviewDate", value: addDays(localIsoDate(ctx.now), first), confidence: 0.99 });
  return fields;
}

export function extractNotes(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const title = firstTextualLine(ctx, 0.7, 60);
  if (title) fields.push(makeField("title", title));
  const date = findDocDate(ctx);
  if (date) fields.push(makeField("date", date));
  const subject = findSubject(ctx, 0.75);
  if (subject) fields.push(makeField("subject", subject));
  return fields;
}

// ---------------------------------------------------------------------------
// Forms & other
// ---------------------------------------------------------------------------

const FORM_WORDS =
  /\bform\b|application|request|registration|enrollment|declaration|questionnaire|申請書|申请书|申請表|申请表|登記表|登记表|表格|調查表|调查表|報關單|报关单|申報單|申报单|申報表|申报表|申込書|申請書|申告書|届出書|届|신청서|등록서|신고서|formulario|solicitud|inscripcion|formulario|requerimento|formulaire|demande|declaration|antrag|formular|anmeldung|modulo|domanda/;
const AGENCY_WORDS =
  /department|agency|office|ministry|government|bureau|administration|county|city of|state of|部|局|署|處|处|廳|厅|庁|役所|市役所|区役所|청|부\b|ministerio|ministerio|ministere|prefecture|\bamt\b|behorde|ministerium|ministero|comune|agenzia/;
const FIELD_LINE = /([A-Za-z\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af][^:：_\[\]□☐]{0,40}?)\s*[:：]\s*(_{2,}|\.{3,}|…+|\[\s*\]|□|☐|$)/g;
/** A label and nothing else: "姓名：", "Name:". */
const LABEL_ONLY = /^[^:：]{1,40}[:：]\s*$/;

/** "Name:" at the end of a line is a blank only when no value stands beside it or below. */
function leftEmpty(ctx: Ctx, line: DocLine): boolean {
  if (!line.box) return true;
  const next = [...rightNeighbors(ctx.body, line).slice(0, 1), ...linesBelow(ctx.body, line, 1).slice(0, 1)];
  return next.every((l) => LABEL_ONLY.test(l.text) || hasBlank(l.text));
}
const hasBlank = (s: string): boolean => /[:：]\s*(?:_{2,}|\.{3,}|…+|\[\s*\]|□|☐)|_{4,}/.test(s);

const FORM_DATE_LABELS = labelRe([
  "申請日期", "申请日期", "填表日期", "填寫日期", "填写日期", "報名日期", "日期", "date of application", "application date", "date", "記入日", "申込日", "提出日", "신청일", "작성일", "fecha", "data", "datum", "fait le",
], W.FORM_DATE);
/** Printed over or beside the title: "FORM APPROVED OMB NO. 1651-0009", 「填寫說明請見背面」. */
const NOT_FORM_NAME = /omb no|form approved|approved omb|expir|instructions|page \d|\bsee\b|please|[請请].{0,6}[填勾閱阅]|說明|说明|[。；]|_{3,}|[:：]\s*\S/;

/** "ЗАЯВЛЕНИЕ | о приёме на обучение", "СВІДОЦТВО | про підвищення кваліфікації": the line below says what about. */
function inTwoLines(ctx: Ctx, title: Found<string>): Found<string> {
  const line = title.spans[0]!.line;
  const next = line.other ? linesBelow(ctx.body, line, 1)[0] : undefined;
  const more = next && squash(next.text);
  if (!next || !more || more.length > 70 || !/^(?:об?|про|на|за|для|για|περί)\s+\p{L}{3}/iu.test(more) || /\d|[:;.]\s*$/.test(more)) return title;
  return { ...title, value: `${title.value} ${more}`, spans: [...title.spans, { line: next, start: 0, end: next.text.length }] };
}

/** The title is the tallest of the lines that say what the paper is for. */
function findFormName(ctx: Ctx): { line?: DocLine; found?: Found<string> } {
  const lines = ctx.body.slice(0, 8).filter((l) => (TRAVELLER_WORDS.test(l.folded) || CUSTOMS_WORDS.test(l.folded) || FORM_WORDS.test(l.folded) || isPaperTitle(l.text)) && squash(l.text).length <= 90 && !NOT_FORM_NAME.test(l.folded));
  const tall = (l: DocLine): number => (l.box ? l.box[3] - l.box[1] : 0);
  const max = Math.max(0, ...lines.map(tall));
  // In the first four lines the first one, unless a later one is clearly the headline.
  const line = lines.find((l) => tall(l) >= 0.8 * max);
  if (line) return { line, found: inTwoLines(ctx, whole(line, line.index < 6 ? 0.93 : 0.84, titleCaseIfShouting(cleanName(line.text)))) };
  const found = firstTextualLine(ctx, 0.6);
  return { ...(found ? { found } : {}) };
}

export function extractForm(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const { line: named, found: formName } = findFormName(ctx);
  if (formName) fields.push(makeField("formName", formName));
  if (isTravellerPaper(ctx)) return [...fields, ...extractTraveller(ctx)];
  if (isCustomsPaper(ctx)) return [...fields, ...extractCustoms(ctx)];
  const date = findDocDate(ctx, FORM_DATE_LABELS);
  if (date) fields.push(makeField("date", date));
  // The clinic, the club, the library … stands in front of the title of its form or over it.
  const inTitle = named && firmBeforeTitle(named.text);
  const over = named && ctx.body.slice(0, ctx.body.indexOf(named)).reverse().find((l) => !l.other && isFirmLine(l.text) && !isNobody(l.text));
  const isValue = (l: DocLine): boolean => isBoxTitle(leftNeighbors(ctx.body, l)[0]?.text ?? "");
  const agency = [...ctx.body.slice(0, 6), ...ctx.body.slice(-3)].find((l) => l !== named && (AGENCY_WORDS.test(l.folded) || isOrg(l)) && squash(l.text).length <= 70 && !isNobody(l.text) && !isValue(l));
  if (inTitle) fields.push(makeField("issuer", whole(named, 0.88, titleCaseIfShouting(cleanName(inTitle)))));
  else if (over) fields.push(makeField("issuer", whole(over, 0.86, titleCaseIfShouting(cleanName(over.text)))));
  else {
    const house = ctx.speech ? houseOf(ctx, "any", named) : undefined;
    if (house) fields.push(makeField("issuer", { ...house, conf: 0.8 }));
    else if (agency) fields.push(makeField("issuer", whole(agency, 0.7, cleanName(agency.text))));
  }
  const labels: string[] = [];
  for (const line of ctx.body) {
    FIELD_LINE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = FIELD_LINE.exec(line.text)) && labels.length < 40) {
      const l = cleanName(m[1]!);
      const blank = m[2] !== "" || (!/[\d。；;]/.test(l) && leftEmpty(ctx, line));
      if (l && blank && !labels.includes(l)) labels.push(l);
      if (m[0].length === 0) FIELD_LINE.lastIndex++;
    }
  }
  if (labels.length) fields.push({ key: "fields", value: labels, confidence: 0.7 });
  return fields;
}

const SENDER_LABELS = labelRe(["from", "sender", "寄件人", "發件人", "发件人", "差出人", "送信者", "보내는 사람", "발신", "remitente", "remetente", "expediteur", "absender", "mittente"], W.SENDER);
const CLOSING = /^(?:sincerely|best regards|kind regards|regards|yours truly|yours faithfully|respectfully|敬上|謹上|谨上|敬具|草々|드림|올림|atentamente|saludos cordiales|atenciosamente|cordialmente|cordialement|mit freundlichen grussen|cordiali saluti|distinti saluti)[,.!]?\s*$/;

const DEPARTURE_LABELS = labelRe([], W.DEPARTURE);
const SUBJECT_LINE = labelRe([], W.SUBJECT);
/** What a letter or a notice is about: "Тема: …", else what it calls itself, else its first line above the greeting that is no date, no address and no sentence, else who wrote it. */
function otherLetterTitle(ctx: Ctx): Found<string> | undefined {
  const subject = labeled(ctx, SUBJECT_LINE, textParser({ max: 90 }), { below: 0, conf: 0.84, lead: true })[0];
  if (subject) return subject;
  const greeting = ctx.body.findIndex((l) => beginsWith(l, W.DEAR));
  const head = ctx.body.slice(0, greeting > 0 ? Math.min(greeting, 8) : 8);
  const isSentence = (l: DocLine): boolean => /[.!?।]\s*$/.test(l.text) && squash(l.text).split(" ").length > 5;
  const line = head.find((l) => isPaperTitle(l.text) && squash(l.text).length <= 80) ?? head.find((l) => isTextual(l.text) && squash(l.text).length <= 80 && !isSentence(l) && !datesIn(ctx, l.text).length && !W.STREET.test(l.other) && !beginsWith(l, W.TO) && !isPersonName(l.text));
  if (line) return whole(line, 0.62, cleanName(line.text));
  const from = otherSender(ctx);
  return from && { ...from, conf: 0.6 };
}

/** Who wrote: the firm or the club in the head, else the name below "С уважением", else a firm at the foot. */
function otherSender(ctx: Ctx): Found<string> | undefined {
  const named = (l: DocLine, conf: number): Found<string> => whole(l, conf, cleanName(l.text.split(/\s+[·•|]\s+/)[0]!));
  const head = ctx.body.slice(0, 3).find(isOrg);
  if (head) return named(head, 0.78);
  const i = ctx.body.findIndex((l) => beginsWith(l, W.CLOSING_WORDS));
  const below = i >= 0 ? ctx.body.slice(i + 1, i + 5) : [];
  const beside = i >= 0 ? squash(ctx.body[i]!.text.slice(W.CLOSING_WORDS.at(ctx.body[i]!.other)!.end)).replace(/^[\s,.!:]+/, "") : "";
  if (hasLetters(beside, 3)) return { value: cleanName(beside), conf: 0.75, spans: [{ line: ctx.body[i]!, start: ctx.body[i]!.text.length - beside.length, end: ctx.body[i]!.text.length }] };
  const signed = below.find(isOrg) ?? below.find((l) => isPersonName(l.text)) ?? ctx.body.slice(-5).find(isOrg) ?? below.find((l) => isTextual(l.text) && !datesIn(ctx, l.text).length);
  return signed && named(signed, 0.75);
}

const LETTER_SUBJECT = labelRe(["asunto", "assunto", "oggetto", "제목", "건명"]);
/** The office or the firm in the head of a letter: "Câmara Municipal de Vila Exemplo". */
const LETTERHEAD = /^\s*(?:banco|banca|caixa|caja|cassa)\s+[a-z]|\b(?:ayuntamiento|ministerio|direccion general|agencia|consejeria|diputacion|juzgado|universidad|colegio|hospital|comunidad de propietarios|camara municipal|junta de freguesia|prefeitura|secretaria|autoridade|instituto|universidade|comune di|provincia di|regione|agenzia|prefettura|questura|tribunale|universita|azienda sanitaria|condominio)\b|(?:구청|시청|군청|도청|주민센터|세무서|공단|공사|교육청|경찰서|학교|협회|관리사무소)(?=$|\s)/;

/** Under the name of who writes stands what the letter is ("CONVOCATORIA DE JUNTA GENERAL ORDINARIA"), above the greeting; addresses and dates do not count. */
function titleBelow(ctx: Ctx, house: Found<string>): Found<string> | undefined {
  // Korean letters are signed with the name that heads them.
  const named = ctx.speech === "ko" ? ctx.body.slice(0, 4).findIndex((l) => houseIn(ctx, l)?.value === house.value) : -1;
  const at = named >= 0 ? named : ctx.body.indexOf(house.spans[0]!.line);
  const head = at >= 0 && at < 4 ? ctx.body.slice(at + 1, at + 6) : [];
  const greeting = head.findIndex((l) => GREETING.test(l.folded));
  const line = (greeting >= 0 ? head.slice(0, greeting) : head).find((l) => isTextual(l.text) && squash(l.text).length <= 90 && !datesIn(ctx, l.text).length && !/\d{4}|[:.;,]\s*$|@|^[^:]{3,40}:\s/.test(l.text) && !STREETS.test(l.folded) && (CALLS_ITSELF.test(l.folded) || !isPersonName(l.text)) && !houseIn(ctx, l));
  return line && whole(line, 0.72, titleCaseIfShouting(cleanName(line.text)));
}
/** ("DECLARAÇÃO DE MATRÍCULA" has the capitals of a person.) */
const CALLS_ITSELF = /^\s*(?:declara|convoca|asamblea|assemblea|assembleia|excursi|visita|gita|proposta|propuesta|renov|rinnov|cambio|variaz|alterac|modific|nota|nuev|novo|nova|nuov|calendar|horari|orari|circular|comunic|avis|avvis|notific|citac|invit|certific|carta|inform|solicit|requer|autoriz|acta|ata|verbale|reglament|regulament|regolament|memoria|programa)/;
const GREETING = /^\s*(?:estimad|querid|muy sr|muy senor|distinguid|a la atencion|apreciad|exm|ex\.mo|prezad|car[oai]\b|gentil|egregi|spett|ai genitori|alle famiglie|as familias|a las familias|aos pais|안녕|학부모|고객님|존경)/;
const STREETS = /^\s*(?:c\/|calle|avda?\.?|avenida|plaza|paseo|rua|largo|travessa|via|viale|piazza|corso|cp\b|\d{4,5}\b)/;

export function extractOther(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  // "Assunto: Renovação do cartão …", 「제목 : …」: a letter says itself what it is about.
  const subject = ctx.speech ? best(labeled(ctx, LETTER_SUBJECT, textParser({ max: 120 }), { below: 0, conf: 0.88, lead: true })) : undefined;
  const house = ctx.speech ? houseOf(ctx) : undefined;
  const title = subject ?? ((ctx.script && otherLetterTitle(ctx)) || (house && titleBelow(ctx, house)) || firstTextualLine(ctx, 0.6));
  if (title) fields.push(makeField("title", title));
  // A ticket is for the day one leaves, not for the one one arrives.
  const date = (ctx.script && best(labeled(ctx, DEPARTURE_LABELS, dateParser(ctx), { below: 1, conf: 0.88, lead: true }))) || findDocDate(ctx);
  if (date) fields.push(makeField("date", { ...date, conf: Math.min(date.conf, 0.84) }));
  let sender = colonLabeled(ctx, SENDER_LABELS, { conf: 0.85, max: 80 })[0] ?? (ctx.script ? otherSender(ctx) : undefined);
  if (!sender && house) sender = house;
  if (!sender && ctx.speech) {
    const head = ctx.body.slice(0, 5).find((l) => LETTERHEAD.test(l.folded) && squash(l.text).length <= 70 && !/\d{3}/.test(l.text));
    if (head) sender = whole(head, 0.82, titleCaseIfShouting(cleanName(head.text)));
  }
  if (!sender) {
    const i = ctx.body.findIndex((l) => CLOSING.test(l.folded.trim()));
    const next = i >= 0 ? ctx.body[i + 1] : undefined;
    if (next && isTextual(next.text)) sender = whole(next, 0.75, cleanName(next.text));
  }
  if (!sender) {
    const head = ctx.body.slice(0, 3).find((l) => COMPANY_SUFFIX.test(l.folded) && squash(l.text).length <= 60);
    if (head) sender = whole(head, 0.66, titleCaseIfShouting(cleanName(head.text)));
  }
  if (sender) fields.push(makeField("sender", sender));
  return fields;
}
