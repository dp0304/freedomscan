/**
 * Warranty cards, medical records, certificates, business cards, exam papers, mistakes, notes,
 * forms and "other" documents (App. A).
 */
import type { Field, Locale } from "@freedomscan/schema";
import { MISTAKE_REVIEW_INTERVAL_DAYS } from "@freedomscan/schema";
import {
  best,
  cleanName,
  dateParser,
  firstDate,
  idParser,
  isTextual,
  labeled,
  labelRe,
  makeField,
  textParser,
  COMPANY_SUFFIX,
  type Ctx,
  type Found,
  type Parser,
} from "./shared.ts";
import { findVendor } from "./receipt.ts";
import { findPeriod } from "./finance.ts";
import { colonLabeled, joinLines, joinedSpans, parseNumberWord } from "./agreement.ts";
import { addDays, addMonths, localIsoDate } from "../util/dates.ts";
import { scriptCounts, squash, titleCaseIfShouting } from "../util/text.ts";
import { matchSubject } from "../subjects.ts";
import type { DocLine } from "../util/ocr.ts";

const whole = (line: DocLine, conf: number, value = squash(line.text)): Found<string> => ({ value, conf, spans: [{ line, start: 0, end: line.text.length }] });

/** Best guess of the document's language for localized values. */
export function guessLocale(text: string): Locale {
  const sc = scriptCounts(text);
  if (sc.kana > 0) return "ja";
  if (sc.hangul > sc.han && sc.hangul > 0) return "ko";
  if (sc.han > 0 && sc.han >= sc.latin / 4) {
    return /[們這說個對時會國學與發見關門開來長電無萬經過還帳單據]/.test(text) ? "zh-Hant" : "zh-Hans";
  }
  const f = text.toLowerCase();
  const score = (re: RegExp) => (f.match(re) ?? []).length;
  const cands: [Locale, number][] = [
    ["es", score(/\b(?:el|la|los|las|de|del|y|para|fecha|factura|recibo)\b/g)],
    ["pt", score(/\b(?:o|os|as|da|do|dos|e|para|não|data|fatura|recibo)\b/g)],
    ["fr", score(/\b(?:le|la|les|des|du|et|pour|est|facture|reçu)\b/g)],
    ["de", score(/\b(?:der|die|das|und|für|ist|nicht|rechnung|datum)\b/g)],
    ["it", score(/\b(?:il|lo|gli|della|di|e|per|non|fattura|scontrino)\b/g)],
    ["en", score(/\b(?:the|and|of|for|to|is|date|total|receipt|invoice)\b/g)],
  ];
  cands.sort((a, b) => b[1] - a[1]);
  return cands[0]![1] > 0 ? cands[0]![0] : "en";
}

// ---------------------------------------------------------------------------
// Subjects / dates / titles shared by study documents
// ---------------------------------------------------------------------------

const SUBJECT_LABELS = labelRe(["subject", "course", "class", "科目", "學科", "学科", "教科", "과목", "asignatura", "materia", "disciplina", "matiere", "fach", "materia"]);
const DATE_LABELS = labelRe([
  "date", "exam date", "test date", "日期", "考試日期", "考试日期", "日付", "実施日", "試験日", "날짜", "시험일", "fecha", "data", "datum",
]);

function findSubject(ctx: Ctx, conf: number): Found<string> | undefined {
  const locale = ctx.locale ?? guessLocale(ctx.text);
  const labeledHit = best(labeled(ctx, SUBJECT_LABELS, textParser({ max: 40 }), { below: 0 }));
  if (labeledHit) {
    const m = matchSubject(labeledHit.value.toLowerCase());
    return { ...labeledHit, value: m ? m.subject.names[locale] : labeledHit.value, conf: 0.9 };
  }
  for (const [lines, c] of [[ctx.body.slice(0, 5), conf], [ctx.body, conf - 0.12]] as const) {
    for (const line of lines) {
      const m = matchSubject(line.folded);
      if (m) return { value: m.subject.names[locale], conf: c, spans: [{ line, start: m.index, end: m.index + m.length }] };
    }
  }
  return undefined;
}

function findDocDate(ctx: Ctx, labels = DATE_LABELS): Found<string> | undefined {
  const l = best(labeled(ctx, labels, dateParser(ctx), { below: 1, conf: 0.9, exclude: /birth|dob|出生|生年月日|생년월일|nacimiento|nascimento|naissance|geburt|nascita/ }));
  if (l) return l;
  const f = firstDate(ctx, { skip: /birth|dob|出生|生年月日|생년월일/ });
  return f ? { ...f, conf: Math.min(f.conf, 0.82) } : undefined;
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
]);
const BRAND_LABELS = labelRe(["brand", "manufacturer", "make", "品牌", "廠牌", "厂牌", "製造商", "制造商", "メーカー", "브랜드", "제조사", "marca", "fabricante", "marque", "fabricant", "marke", "hersteller", "produttore"]);
const MODEL_LABELS = labelRe(["model number", "model no", "model #", "model", "型號", "型号", "型番", "形式", "모델명", "모델", "modelo", "modele", "modell", "modello"]);
const SERIAL_LABELS = labelRe(["serial number", "serial no", "serial #", "s/n", "sn", "序號", "序号", "序列号", "製造番号", "製品番号", "シリアル番号", "일련번호", "시리얼", "numero de serie", "n° de serie", "seriennummer", "numero di serie", "matricola"]);
const PURCHASE_LABELS = labelRe([
  "date of purchase", "purchase date", "purchased on", "purchased", "購買日期", "購買日", "购买日期", "購入日", "お買い上げ日", "お買上げ日", "ご購入日", "구입일", "구매일",
  "fecha de compra", "data da compra", "data de compra", "date d'achat", "kaufdatum", "data di acquisto",
]);
const EXPIRY_LABELS = labelRe([
  "warranty expires", "warranty expiration", "warranty expiry", "warranty end date", "warranty until", "coverage ends", "valid until", "expiry date",
  "expiration date", "expires", "保固期限", "保固到期日", "保固至", "保修期至", "保修截止", "保証期限", "保証期間満了日", "보증기간 만료", "보증 만료일",
  "garantia hasta", "garantia valida hasta", "garantia ate", "garantie jusqu'au", "fin de garantie", "garantie bis", "garanzia fino al", "scadenza garanzia",
]);
const WARRANTY_PERIOD_LABELS = labelRe(["warranty period", "coverage period", "保固期間", "保固期", "保修期", "保証期間", "보증기간", "periodo de garantia", "periode de garantie", "garantiezeit", "garantiedauer", "periodo di garanzia"]);
const PLACE_LABELS = labelRe([
  "purchased from", "place of purchase", "dealer", "retailer", "store", "sold by", "購買地點", "購買店家", "購買通路", "经销商", "經銷商", "販売店", "お買い上げ店", "販売店名",
  "구입처", "lugar de compra", "distribuidor", "local de compra", "revendedor", "lieu d'achat", "revendeur", "handler", "gekauft bei", "rivenditore",
]);
const WARRANTY_LENGTH =
  /(?:warranty|guarantee|garantia|garantie|garanzia)[^.\n]{0,30}?(\d{1,2}|one|two|three|five|ten)[- ](years?|months?|anos?|anios?|ans?|jahre?n?|anni|meses|mois|monate?n?|mesi)|(\d{1,2}|one|two|three|five|ten)[- ](years?|months?)\s+(?:limited\s+)?(?:warranty|guarantee)|(?:保固|保修|保証|보증)[^。\n]{0,6}?(\d{1,2}|[一二两兩三五十]{1,2})\s*(年|個月|个月|か月|ヶ月|カ月|년|개월)|(\d{1,2})\s*(年|か月|ヶ月)(?:間)?(?:保証|保固|保修)/;

const modelParser = idParser(/[A-Z0-9][A-Z0-9\-/.]{1,30}/i);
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

export function extractWarranty(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const product = best(labeled(ctx, PRODUCT_LABELS, textParser({ max: 80 }), { below: 1, conf: 0.86, exclude: /product (?:registration|support)|serial|model/ }));
  if (product) fields.push(makeField("product", product));
  const maker = findVendor(ctx, ["maker"]);
  const brand = maker ?? best(labeled(ctx, BRAND_LABELS, textParser({ max: 40 }), { below: 1, conf: 0.88 }));
  if (brand) fields.push(makeField("brand", { ...brand, value: titleCaseIfShouting(cleanName(brand.value)) }));
  const model = best(labeled(ctx, MODEL_LABELS, withDigit(modelParser), { below: 1, conf: 0.9, exclude: /model name/ }));
  if (model) fields.push(makeField("model", model));
  const serial = best(labeled(ctx, SERIAL_LABELS, withDigit(idParser(/[A-Z0-9][A-Z0-9-]{3,30}/i)), { below: 1, conf: 0.92 }));
  if (serial) fields.push(makeField("serialNumber", serial));
  let purchase = best(labeled(ctx, PURCHASE_LABELS, dateParser(ctx), { below: 1, conf: 0.92 }));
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
    const j = joinLines(ctx.body);
    const m = WARRANTY_LENGTH.exec(j.folded);
    if (m) {
      const num = parseNumberWord(m[1] ?? m[3] ?? m[5] ?? m[7] ?? "");
      const unit = m[2] ?? m[4] ?? m[6] ?? m[8] ?? "";
      const months = num ? (/^(?:y|a|j|年|년)/.test(unit) ? num * 12 : num) : 0;
      if (months > 0 && months <= 240) expiry = { value: addMonths(purchase.value, months), conf: 0.76, spans: joinedSpans(j, m.index, m.index + m[0].length) };
    }
  }
  if (expiry) fields.push(makeField("warrantyExpiry", expiry));
  let place = best(labeled(ctx, PLACE_LABELS, textParser({ max: 80 }), { below: 1, conf: 0.88 }));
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
  /hospital|clinic|medical (?:center|centre|group)|health (?:system|care|center|centre)|healthcare|physicians|urgent care|醫院|医院|診所|诊所|醫療|卫生院|衛生所|病院|クリニック|医院|診療所|병원|의원|clinica|centro medico|centro de saude|hopital|clinique|centre medical|krankenhaus|klinik|praxis|ospedale|policlinico|ambulatorio/;
const VISIT_LABELS = labelRe([
  "date of visit", "visit date", "date of service", "service date", "encounter date", "admission date", "report date", "collection date", "date",
  "就診日期", "就诊日期", "看診日期", "門診日期", "门诊日期", "檢驗日期", "检验日期", "受診日", "診療日", "検査日", "진료일", "검사일",
  "fecha de la consulta", "fecha de atencion", "fecha", "data da consulta", "data do atendimento", "data", "date de consultation", "date",
  "behandlungsdatum", "untersuchungsdatum", "datum", "data della visita", "data",
]);
const PHYSICIAN_LABELS = labelRe([
  "attending physician", "ordering physician", "physician", "provider", "doctor", "主治醫師", "主治医师", "醫師", "医师", "医生", "醫生", "担当医", "主治医", "医師名", "医師",
  "담당의", "의사", "medico tratante", "medico", "medecin traitant", "medecin", "behandelnder arzt", "arzt", "arztin", "medico curante",
]);
const MED_KINDS: [string, RegExp][] = [
  ["lab_result", /\blab(?:oratory)? (?:results?|report)|\btest results?\b|檢驗報告|检验报告|檢驗結果|检验结果|検査結果|검사\s*결과|resultados? de (?:laboratorio|exames)|analyses|laborbefund|referto di laboratorio|analisi/],
  ["prescription", /\bprescription\b|\brx\b|處方箋|处方笺|處方|处方|処方箋|처방전|\breceta\b|\breceita\b|ordonnance|\brezept\b|ricetta/],
  ["discharge_summary", /discharge summary|\bdischarge\b|出院病歷|出院小结|出院|退院|퇴원|informe de alta|resumo de alta|compte rendu de sortie|entlassungsbericht|lettera di dimissione/],
  ["imaging", /x-ray|\bmri\b|\bct scan\b|ultrasound|radiology|影像|放射|レントゲン|영상|radiografia|radiographie|rontgen|ecografia/],
  ["vaccination", /vaccin|immuniz|疫苗|預防接種|预防接种|ワクチン|예방접종|vacuna|vacina|\bimpf/],
  ["diagnosis", /diagnosis|診斷證明|诊断证明|診斷書|诊断书|診断書|진단서|diagnostico|diagnostic|\bdiagnose\b|diagnosi|certificado medico|attestation medicale|arztliches attest|certificato medico/],
  ["visit_summary", /visit summary|after visit|clinical note|progress note|門診紀錄|门诊记录|病歷|病历|診療録|외래|consulta|consultation|befundbericht|visita/],
];

export function extractMedicalRecord(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const inst = ctx.body.slice(0, 8).find((l) => INSTITUTION_WORDS.test(l.folded) && squash(l.text).length <= 70);
  if (inst) fields.push(makeField("institution", whole(inst, 0.86, titleCaseIfShouting(cleanName(inst.text)))));
  const date = findDocDate(ctx, VISIT_LABELS);
  if (date) fields.push(makeField("date", date));
  for (const [kind, re] of MED_KINDS) {
    const line = ctx.body.find((l) => re.test(l.folded));
    if (line) {
      fields.push(makeField("kind", { value: kind, conf: 0.8, spans: [{ line, start: 0, end: line.text.length }] }));
      break;
    }
  }
  let physician = best(labeled(ctx, PHYSICIAN_LABELS, textParser({ max: 60 }), { below: 1, conf: 0.86, exclude: /provider (?:id|number|npi)/ }));
  if (!physician) {
    for (const line of ctx.body) {
      const m = /\b(?:Dr\.?\s+([A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'-]+){0,2})|([A-Z][a-z]+(?:\s+[A-Z]\.)?\s+[A-Z][a-z'-]+),?\s+(?:M\.?D\.?|D\.?O\.?)\b)/.exec(line.text);
      if (m) {
        const v = (m[1] ?? m[2])!;
        const s = line.text.indexOf(v);
        physician = { value: m[1] ? `Dr. ${v}` : v, conf: 0.8, spans: [{ line, start: s, end: s + v.length }] };
        break;
      }
    }
  }
  if (physician) fields.push(makeField("physician", { ...physician, value: cleanName(physician.value) }));
  return fields;
}

// ---------------------------------------------------------------------------
// Certificates
// ---------------------------------------------------------------------------

const CERT_WORDS =
  /certificate|certification|diploma|\baward\b|credential|transcript|證書|证书|證明書|证明书|獎狀|奖状|結業|结业|証明書|修了証|合格証|免許状|賞状|증명서|수료증|자격증|상장|certificado|diploma|titulo|certificat|attestation|zertifikat|urkunde|bescheinigung|zeugnis|certificato|attestato/;
const ISSUER_LABELS = labelRe([
  "issued by", "issuing authority", "issuer", "awarded by", "certifying body", "發證單位", "發證機關", "发证机关", "颁发单位", "頒發單位", "發證機構", "発行者", "認定機関", "発行元",
  "발급기관", "발행처", "expedido por", "emitido por", "otorgado por", "delivre par", "ausgestellt von", "ausstellende stelle", "rilasciato da",
]);
const CERT_DATE_LABELS = labelRe([
  "date of issue", "issue date", "issued on", "date awarded", "awarded on", "date", "發證日期", "发证日期", "頒發日期", "颁发日期", "交付日", "発行日", "取得日", "授与日",
  "발급일", "취득일", "fecha de emision", "fecha", "data de emissao", "data", "date de delivrance", "fait le", "date", "ausstellungsdatum", "datum", "data di rilascio", "data",
]);
const HOLDER_RE =
  /(?:this is to certify that|this certifies that|certifies that|is hereby awarded to|presented to|awarded to|granted to|conferred upon)\s+(.{2,60}?)(?=\s+(?:has|have|is|for|who|in recognition|successfully)\b|[,.;]|$)|(?:茲證明|兹证明|茲證|兹证)\s*(.{2,12}?)(?=同學|同学|先生|女士|君|於|于|在|，|,|\s|$)|(.{2,12}?)\s*(?:殿|様)(?=\s|$)|(?:certifica que|certifie que|bescheinigt, dass|wird bestatigt, dass|si certifica che|certifica-se que)\s+(.{2,60}?)(?=\s+(?:ha|a|hat|has|concluiu|completo)\b|[,.;]|$)/;
const HOLDER_LABELS = labelRe(["name", "holder", "recipient", "student name", "awarded to", "presented to", "姓名", "受證人", "氏名", "성명", "nombre", "nome", "nom", "titular", "titulaire", "inhaber", "intestatario"]);
const ORG_WORDS = /university|college|institute|association|academy|board|council|society|school|ministry|department|大學|大学|學院|学院|協會|协会|學會|学会|委員會|委员会|部|局|署|中心|대학교|협회|universidad|universidade|universite|universitat|universita|ministerio|ministere|ministerium|ministero/;

export function extractCertificate(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const title = ctx.body.slice(0, 6).find((l) => CERT_WORDS.test(l.folded) && squash(l.text).length <= 80);
  if (title) fields.push(makeField("name", whole(title, 0.88, titleCaseIfShouting(cleanName(title.text)))));
  let issuer = best(labeled(ctx, ISSUER_LABELS, textParser({ max: 80 }), { below: 1, conf: 0.88 }));
  if (!issuer) {
    const candidates = [...ctx.body.slice(0, 3), ...ctx.body.slice(-4)];
    const org = candidates.find((l) => l !== title && ORG_WORDS.test(l.folded) && squash(l.text).length <= 60 && !/\d{4}/.test(l.text));
    if (org) issuer = whole(org, 0.7, titleCaseIfShouting(cleanName(org.text)));
  }
  if (issuer) fields.push(makeField("issuer", issuer));
  const date = findDocDate(ctx, CERT_DATE_LABELS);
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
  holder ??= best(labeled(ctx, HOLDER_LABELS, textParser({ max: 60 }), { below: 1, conf: 0.86 }));
  if (holder && holder.value) fields.push(makeField("holder", holder));
  return fields;
}

// ---------------------------------------------------------------------------
// Business cards
// ---------------------------------------------------------------------------

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_CUE = /\b(?:tel|phone|mobile|cell|mob|direct|office|fax|t|m|p)\b\.?\s*[:：.]?|☎|📞|電話|电话|手機|手机|携帯|ＴＥＬ|휴대폰|전화|movil|celular|telefono|telefone|portable|handy|cellulare/;
const PHONE_RE = /(?:\+\s?\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?\d{2,4}(?:[\s.-]\d{2,4}){1,4}/g;
const WEB_RE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|dev|app|ai|tw|cn|jp|kr|hk|de|fr|es|it|pt|br|uk|eu|us|ca|au|info|biz)(?:\.[a-z]{2})?(?:\/[^\s]*)?/i;
const JOB_WORDS =
  /manager|director|engineer|president|\bceo\b|\bcto\b|\bcfo\b|\bcoo\b|founder|consultant|designer|developer|sales|marketing|officer|partner|associate|specialist|analyst|\blead\b|\bhead\b|\bvp\b|vice president|attorney|lawyer|professor|accountant|agent|representative|經理|经理|總監|总监|工程師|工程师|董事|總經理|总经理|主任|專員|专员|部長|部长|課長|社長|代表取締役|取締役|担当|팀장|부장|과장|대표|이사|gerente|director|ingeniero|diretor|engenheiro|directeur|ingenieur|geschaftsfuhrer|leiter|direttore|responsabile/;
const ADDRESS_CUE =
  /\b(?:street|st\.|avenue|ave\.?|road|rd\.|blvd|boulevard|suite|ste\.?|floor|fl\.|drive|dr\.|lane|way|plaza)\b|路|街|號|号|丁目|番地|[区區]|市|県|구\s|로\s|길|\bcalle\b|avenida|\brua\b|\brue\b|strasse|\bvia\b|piazza/;

export function extractBusinessCard(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const used = new Set<DocLine>();
  const pick = (key: string, line: DocLine, value: string, start: number, conf: number) => {
    used.add(line);
    fields.push(makeField(key, { value, conf, spans: [{ line, start, end: start + value.length }] }));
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
      phoneCands.push({ line, value: m[0].trim(), start: m.index, cue: PHONE_CUE.test(line.folded) && !/\bfax\b|傳真|传真|ＦＡＸ/i.test(line.folded) });
    }
  }
  const phone = phoneCands.find((p) => p.cue) ?? phoneCands[0];
  if (phone) pick("phone", phone.line, phone.value, phone.start, phone.cue ? 0.92 : 0.82);
  const webLine = ctx.body.find((l) => !EMAIL_RE.test(l.text) && WEB_RE.test(l.text));
  if (webLine) {
    const m = WEB_RE.exec(webLine.text)!;
    pick("website", webLine, m[0], m.index, 0.9);
  }
  const vendor = findVendor(ctx, ["merchant", "maker", "bank", "insurer", "utility", "employer"]);
  const companyLine = vendor?.spans[0]?.line ?? ctx.body.find((l) => COMPANY_SUFFIX.test(l.folded) && !used.has(l));
  if (vendor) fields.push(makeField("company", vendor));
  else if (companyLine) pick("company", companyLine, cleanName(companyLine.text), 0, 0.84);
  else if (emailDomain && !/gmail|yahoo|hotmail|outlook|icloud|qq\.com|163\.com/.test(emailDomain)) {
    const name = emailDomain.split(".")[0]!;
    fields.push(makeField("company", { value: name.charAt(0).toUpperCase() + name.slice(1), conf: 0.6, spans: emailLine ? [{ line: emailLine, start: 0, end: emailLine.text.length }] : [] }));
  }
  if (companyLine) used.add(companyLine);
  const titleLine = ctx.body.find((l) => !used.has(l) && JOB_WORDS.test(l.folded) && squash(l.text).length <= 60 && !/\d{3}/.test(l.text));
  if (titleLine) pick("title", titleLine, cleanName(titleLine.text), 0, 0.8);
  for (const line of ctx.body.slice(0, 8)) {
    if (used.has(line) || line === titleLine) continue;
    const t = squash(line.text);
    const latin = /^[A-Z][a-zA-Z'’.-]+(?:\s+[A-Z][a-zA-Z'’.-]*){1,3}$/.test(t) && !JOB_WORDS.test(line.folded) && !COMPANY_SUFFIX.test(line.folded);
    const cjk = /^[\u4e00-\u9fff](?:\s?[\u4e00-\u9fff]){1,4}$/.test(t) || /^[가-힣]{2,4}$/.test(t);
    if (latin || (cjk && !JOB_WORDS.test(line.folded) && !COMPANY_SUFFIX.test(line.folded))) {
      pick("name", line, t, line.text.indexOf(t), 0.78);
      break;
    }
  }
  const addr = ctx.body.find((l) => !used.has(l) && l !== titleLine && ADDRESS_CUE.test(l.folded) && /\d/.test(l.text) && !EMAIL_RE.test(l.text));
  if (addr) pick("address", addr, cleanName(addr.text), 0, 0.76);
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
const QUESTION_RE = /^\s*(?:Q\s*|question\s+|問\s*|第\s*)?(\d{1,3})\s*(?:[.)、．:：]|題|题|問|번)(?!\d)/i;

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
  /\bform\b|application|request|registration|enrollment|declaration|questionnaire|申請書|申请书|申請表|申请表|登記表|登记表|表格|調查表|调查表|申込書|申請書|届出書|届|신청서|등록서|formulario|solicitud|inscripcion|formulario|requerimento|formulaire|demande|declaration|antrag|formular|anmeldung|modulo|domanda/;
const AGENCY_WORDS =
  /department|agency|office|ministry|government|bureau|administration|county|city of|state of|部|局|署|處|处|廳|厅|庁|役所|市役所|区役所|청|부\b|ministerio|ministerio|ministere|prefecture|\bamt\b|behorde|ministerium|ministero|comune|agenzia/;
const FIELD_LINE = /([A-Za-z\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af][^:：_\[\]□☐]{0,40}?)\s*[:：]\s*(?:_{2,}|\.{3,}|…+|\[\s*\]|□|☐|$)/g;

export function extractForm(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const named = ctx.body.slice(0, 4).find((l) => FORM_WORDS.test(l.folded) && squash(l.text).length <= 90);
  const formName = named ? whole(named, 0.86, titleCaseIfShouting(cleanName(named.text))) : firstTextualLine(ctx, 0.6);
  if (formName) fields.push(makeField("formName", formName));
  const agency = [...ctx.body.slice(0, 6), ...ctx.body.slice(-3)].find((l) => l !== named && AGENCY_WORDS.test(l.folded) && squash(l.text).length <= 70);
  if (agency) fields.push(makeField("issuer", whole(agency, 0.7, cleanName(agency.text))));
  const labels: string[] = [];
  for (const line of ctx.body) {
    FIELD_LINE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = FIELD_LINE.exec(line.text)) && labels.length < 40) {
      const l = cleanName(m[1]!);
      if (l && !labels.includes(l)) labels.push(l);
      if (m[0].length === 0) FIELD_LINE.lastIndex++;
    }
  }
  if (labels.length) fields.push({ key: "fields", value: labels, confidence: 0.7 });
  return fields;
}

const SENDER_LABELS = labelRe(["from", "sender", "寄件人", "發件人", "发件人", "差出人", "送信者", "보내는 사람", "발신", "remitente", "remetente", "expediteur", "absender", "mittente"]);
const CLOSING = /^(?:sincerely|best regards|kind regards|regards|yours truly|yours faithfully|respectfully|敬上|謹上|谨上|敬具|草々|드림|올림|atentamente|saludos cordiales|atenciosamente|cordialmente|cordialement|mit freundlichen grussen|cordiali saluti|distinti saluti)[,.!]?\s*$/;

export function extractOther(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const title = firstTextualLine(ctx, 0.6);
  if (title) fields.push(makeField("title", title));
  const date = findDocDate(ctx);
  if (date) fields.push(makeField("date", { ...date, conf: Math.min(date.conf, 0.84) }));
  let sender = colonLabeled(ctx, SENDER_LABELS, { conf: 0.85, max: 80 })[0];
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
