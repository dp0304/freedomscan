/** Insurance policies and insurance/health cards (App. A). */
import type { Field } from "@freedomscan/schema";
import {
  best,
  cleanName,
  dateParser,
  datesIn,
  idParser,
  labeled,
  labelRe,
  makeField,
  moneyParser,
  textParser,
  COMPANY_SUFFIX,
  type Ctx,
  type Found,
  type Parser,
} from "./shared.ts";
import { findPeriod, OTHER_NO_VALUE } from "./finance.ts";
import { findVendor } from "./receipt.ts";
import { isPersonName } from "./names.ts";
import { nameOfTwo } from "./identity.ts";
import { daysInMonth } from "../util/dates.ts";
import { fold1to1, squash, titleCaseIfShouting } from "../util/text.ts";
import { isPaperTitle } from "../util/title.ts";
import * as W from "../scripts/words.ts";
import { either } from "../scripts/find.ts";

const INSURER_LABELS = labelRe([
  "insurance company", "insurer", "underwritten by", "insured by", "carrier", "plan provider", "health plan", "issuer",
  "保險公司", "保险公司", "承保公司", "承保機構", /(?<![被要])保[險险]人(?:名[稱称])?/, /保[險险]人\s*公司名[稱称]/, "保険会社", "保険者名称", "保険者名", "引受保険会社", "보험사", "보험회사",
  "aseguradora", "compania aseguradora", "seguradora", "assureur", "compagnie d'assurance", "versicherer", "versicherungsgesellschaft",
  "compagnia assicurativa", "compagnia",
], W.INSURER);
const INSURANCE_WORDS =
  /insurance|assurance|mutual|indemnity|casualty|health plan|blue cross|blue shield|保險|保险|保険|人壽|人寿|產險|产险|생명|화재|보험|seguros?|assurances?|versicherung|assicurazioni|mutuelle|krankenkasse/;

/** "Un marchio di Prototipo Assicurazioni S.p.A." names the insurer behind the brand; "Mutua Prototipo" has no "S.A." behind it and no "Seguros" in it. */
const BRAND_OF = /^\s*(?:(?:un|una|um|uma)\s+)?(?:marchio|marca|produto|producto|prodotto)\s+(?:di|de|da|do|del)\s+(?=\S)/;
const MUTUAL = /^\s*(?:mutua|mutualidad|mutualidade|mutualita)\s+(?=[a-z])/;
/** "SEGURO DE AUTOMÓVILES - CONDICIONES": what is insured, not by whom. */
const WHAT_IS_INSURED = /^\s*(?:seguro (?:de|do|da|del)|assicurazione (?:auto|casa|viaggi|per|sulla|della)|polizza|poliza|apolice|certificad[oa] de|certificato di|condicion|condizion|condico)\b/;
function romanceInsurer(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.body.slice(0, 6)) {
    const brand = BRAND_OF.exec(line.folded)?.[0].length ?? 0;
    if (!(brand > 0 && (COMPANY_SUFFIX.test(line.folded) || INSURANCE_WORDS.test(line.folded))) && !(MUTUAL.test(line.folded) && squash(line.text).length <= 80)) continue;
    return { value: titleCaseIfShouting(cleanName(line.text.slice(brand))), conf: 0.86, spans: [{ line, start: brand, end: line.text.length }] };
  }
  return undefined;
}

function findInsurer(ctx: Ctx): Found<string> | undefined {
  const seller = findVendor(ctx, ["insurer"]);
  const v = seller && ctx.speech && WHAT_IS_INSURED.test(fold1to1(seller.value)) ? undefined : seller;
  // "Compagnia Assicuratrice Prototipo S.p.A.": the title of the box is the first word of the name.
  const firm = ctx.speech && ctx.speech !== "ko" ? ctx.body.slice(0, 5).find((l) => /^\s*(?:compagnia|compania|companhia|sociedad|societa) [^:]*(?:segur|assicur)[^:]*$/.test(l.folded) && COMPANY_SUFFIX.test(l.folded) && squash(l.text).length <= 80) : undefined;
  if (firm) return { value: titleCaseIfShouting(cleanName(firm.text)), conf: 0.88, spans: [{ line: firm, start: 0, end: firm.text.length }] };
  const known = ctx.speech && ctx.speech !== "ko" ? romanceInsurer(ctx) : undefined;
  if (known) return known;
  if (v && v.conf >= 0.85) return v;
  // "Redwood Mutual Insurance Company" is a name, "Insurance Company:" a title.
  const l = best(labeled(ctx, INSURER_LABELS, textParser({ max: 80 }), { below: 1, conf: 0.88, lead: true }));
  if (l) return { ...l, value: titleCaseIfShouting(cleanName(l.value)) };
  for (const line of ctx.body.slice(0, 10)) {
    const t = squash(line.text);
    if (t.length > 60 || /\d{3,}/.test(t) || isPaperTitle(t)) continue;
    if (INSURANCE_WORDS.test(line.folded) && (COMPANY_SUFFIX.test(line.folded) || /company|group|mutual|health plan$|保險|保险|保険|生命|보험/.test(line.folded.trim()))) {
      return { value: titleCaseIfShouting(cleanName(t)), conf: 0.75, spans: [{ line, start: 0, end: line.text.length }] };
    }
  }
  return v;
}

const POLICY_NO_LABELS = labelRe([
  "policy number", "policy no", "policy #", "policy", "certificate number", "contract number",
  "保單號碼", "保單號", "保单号码", "保单号", "保險單號", "保险单号", "証券番号", "保険証券番号", "증권번호",
  "numero de poliza", "poliza n", "poliza", "numero da apolice", "apolice", "numero de police", "n° de police", "police",
  "policennummer", "versicherungsnummer", "versicherungsschein-nr", "vertragsnummer", "numero di polizza", "polizza n", "polizza",
  "증권 번호", "보험증권번호", "계약번호", "nº de poliza", "n.º de poliza", "n° de poliza", "no. de poliza", "num. de poliza", "n. de poliza", "nº poliza", "n.º poliza", "n° poliza", "no. poliza", "num. poliza", "n. poliza", "nº da apolice", "n.º da apolice", "n° da apolice", "no. da apolice", "num. da apolice", "n. da apolice", "nº apolice", "n.º apolice", "n° apolice", "no. apolice", "num. apolice", "n. apolice", "nº polizza", "n.º polizza", "n° polizza", "no. polizza", "num. polizza", "n. polizza", "poliza nº", "poliza n.º", "apolice nº", "apolice n.º", "polizza n.", "polizza n°", "polizza nº",
], W.POLICY_NO);
/** "0417/00041700", "H-0041700", "01.0417.004170" */
const SLASHED_ID = /[A-Z0-9](?:[A-Z0-9./-]|\s(?=\d))*[A-Z0-9]/i;
const ID_RE = /[A-Z0-9](?:[A-Z0-9-]|\s(?=[A-Z0-9]))*[A-Z0-9]/i;

/** `other`: with letters of the other scripts in it, "ИМ-0004417". */
function idWithDigits(min: number, other = false, slashes = false): Parser<string> {
  const p = slashes ? idParser(SLASHED_ID) : other ? idParser(OTHER_NO_VALUE, { group: 1 }) : idParser(ID_RE, { normalize: (s) => s.replace(/\s+/g, " ").trim() });
  return (text, line, from) => {
    let f = from;
    for (let guard = 0; guard < 6; guard++) {
      const r = p(text, line, f);
      if (!r) return null;
      if ((r.value.match(/\d/g) ?? []).length >= min && r.value.length >= 4 && r.value.length <= 30) return r;
      f = r.end;
    }
    return null;
  };
}

const KINDS: [string, RegExp][] = [
  ["auto", /\b(?:auto|automobile|car|vehicle|motor)\b|汽車|汽车|機車|机动车|機動車|交强险|车险|車險|自動車|자동차|automovil|vehiculo|automovel|veiculo|vehicule|kfz|autoversicherung|\brca\b/],
  ["renters", /\brenters?\b|\btenants?\b|租屋|租客|賃貸住宅|세입자/],
  ["home", /\b(?:homeowners?|home|dwelling|property|house)\b|住宅|房屋|火災|火灾|住宅火災|家財|주택|화재|hogar|vivienda|residencial|habitation|multirisque|hausrat|wohngebaude|casa|abitazione/],
  ["health", /\b(?:health|medical|dental|vision)\b|醫療|医疗|健康|健保|医療|건강|의료|salud|medico|saude|sante|kranken|salute|sanitaria/],
  ["life", /\blife\b|人壽|人寿|壽險|寿险|生命保険|終身|생명|vida|\bvie\b|lebens|\bvita\b/],
  ["travel", /\btravel\b|旅遊|旅游|旅行|여행|viaje|viagem|voyage|reise|viaggio/],
  ["pet", /\bpet\b|寵物|宠物|ペット|반려동물|mascota|animaux|tierversicherung/],
  ["liability", /\bliability\b|責任險|责任险|賠償責任|배상책임|responsabilidad civil|responsabilite civile|haftpflicht|responsabilita civile/],
];

function insuranceKind(ctx: Ctx): Found<string> | undefined {
  const scan = (lines: typeof ctx.body, conf: number): Found<string> | undefined => {
    for (const line of lines) for (const [k, re] of KINDS) {
      const m = re.exec(line.folded);
      if (m) return { value: k, conf, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
    }
    for (const line of lines) for (const [k, own] of W.POLICY_KINDS) {
      const at = own.at(line.other);
      if (at) return { value: k, conf, spans: [{ line, ...at }] };
    }
    return undefined;
  };
  return scan(ctx.body.slice(0, 6), 0.84) ?? scan(ctx.body, 0.7);
}

const INSURED_LABELS = labelRe([
  "named insured", "insured name", "name of insured", "insured", "policyholder", "policy holder", "policy owner",
  "被保險人", "被保险人", "要保人", "投保人", "被保険者", "契約者", "保険契約者", "피보험자", "계약자",
  "보험계약자", "asegurado", "tomador del seguro", "tomador do seguro", "tomador", "segurado", "assure", "souscripteur", "versicherungsnehmer", "versicherte person", "assicurato", "contraente",
], W.INSURED);
const PERIOD_LABELS = labelRe([
  "policy period", "coverage period", "period of insurance", "policy term", "effective dates", "term", "period",
  "保險期間", "保险期间", "保險期限", "保险期限", "保障期間", "保険期間", "보험기간", "vigencia", "periodo de cobertura", "vigencia da apolice",
  "periode de validite", "periode d'assurance", "duree", "versicherungsdauer", "versicherungszeitraum", "laufzeit", "periodo di copertura", "durata",
  "보험 기간", "periodo de vigencia", "periodo di validita", "validita",
], W.POLICY_PERIOD);
const BEGIN_LABELS = labelRe(["effective date", "effective", "start date", "inception date", "生效日", "始期", "開始日", "개시일", "fecha de efecto", "inicio", "date d'effet", "beginn", "decorrenza"], W.POLICY_START);
const END_LABELS = labelRe(["expiration date", "expiry date", "expires", "end date", "到期日", "終期", "満期日", "만기일", "fecha de vencimiento", "vencimento", "date d'echeance", "ablauf", "scadenza"], W.POLICY_END);
const PREMIUM_LABELS = labelRe([
  "total premium", "annual premium", "policy premium", "premium", "保費", "保费", "保險費", "保险费", "保险费合计", "保險費合計", "總保險費", "保険料", "보험료",
  "prima total", "prima", "premio total", "premio", "prime totale", "prime", "cotisation", "jahresbeitrag", "pramie", "beitrag", "premio annuo", "총 보험료", "총보험료", "합계보험료", "납입보험료", "prima total anual", "premio annuo totale", "premio commerciale", "premio comercial",
], W.PREMIUM);
/** The same on policies in Spanish, Portuguese and Italian: "Efecto 00:00 horas del 01/01/2027", "Termo 19-12-2027", "Scadenza alle ore 24 del 31/12/2027". */
const ROMANCE_BEGIN = labelRe(["efecto del seguro", "fecha efecto", "efecto", "entrada en vigor", "inicio del seguro", "inicio de vigencia", "data de inicio", "data inicio", "inicio do seguro", "inicio", "data di effetto", "data effetto", "effetto dalle ore", "effetto", "decorrenza dalle ore", "dalle ore 24 del", "dalle ore 24:00 del", "dalle ore 00 del", "vigente desde", "valida desde", "data di partenza", "data partenza", "fecha de salida", "fecha de inicio", "data de partida"]);
const ROMANCE_END = labelRe(["fecha vencimiento", "vencimiento del seguro", "vencimiento", "fin de vigencia", "fim de vigencia", "data de termo", "data termo", "termo", "fim do seguro", "data de vencimento", "data di scadenza", "data scadenza", "scadenza alle ore", "alle ore 24 del", "alle ore 24:00 del", "vigente hasta", "valida hasta", "data di rientro", "data rientro", "data di ritorno", "fecha de regreso", "fecha de vuelta", "fecha de fin", "data de regresso", "data de retorno"]);
/** What is paid in the end, taxes and all: "Total recibo", "Prémio total anual", "Premio lordo annuo". */
const ROMANCE_SUM = labelRe(["total recibo", "importe total", "total a pagar", "total anual", "prima total anual", "prima total", "premio total anual", "premio total", "premio comercial total", "premio lordo annuo", "premio lordo", "premio annuo lordo", "premio totale annuo", "premio totale", "totale premio", "totale da pagare", "totale"]);
const NET_PREMIUM = /\b(?:net[ao]|neto|netto|liquid[ao]|imponibile|simples|base)\b/;
const RENEWAL_LABELS = labelRe([
  "renewal date", "renews on", "renewal", "續保日", "续保日", "續約日", "更新日", "갱신일", "fecha de renovacion", "data de renovacao",
  "date de renouvellement", "verlangerungsdatum", "hauptfalligkeit", "data di rinnovo",
]);

const SUM_LABELS = labelRe([], either(W.PREMIUM, W.ANY_TOTAL));
/** Net premium, tax and what is paid in the end stand below each other on papers in the other scripts: the last is meant. */
function findPremium(ctx: Ctx): Found<number> | undefined {
  const first = best(labeled(ctx, PREMIUM_LABELS, moneyParser(ctx), { below: 1, conf: 0.9 }));
  if (ctx.speech && ctx.speech !== "ko") {
    const total = labeled(ctx, ROMANCE_SUM, moneyParser(ctx), { below: 1, conf: 0.9 }).filter((f) => !first || (f.value >= first.value && f.value < 1.6 * first.value));
    const all = total.sort((a, b) => b.value - a.value)[0];
    // "Prima neta 148,20" and nothing below it: what is paid in the end is more.
    return all ?? (first && NET_PREMIUM.test(first.spans[0]!.line.folded) ? { ...first, conf: 0.6 } : first);
  }
  if (!ctx.script || !first) return first;
  return labeled(ctx, SUM_LABELS, moneyParser(ctx), { below: 0, conf: 0.9 }).reduce((a, b) => (b.value > a.value && b.value < 1.5 * first.value ? b : a), first);
}

/** "Серия ХХХ № 0000000417" on the policy of a car. The series of a passport, or of the car's papers, has digits in it. */
const SERIES = /сер(?:ия|ія)\s*:?\s*(\p{L}{2,5})\s*(?:№|N[o°º]?\.?)\s*(\d{6,12})(?!\d)/iu;
function numberBySeries(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.script === "cyrl" ? ctx.body : []) {
    const m = SERIES.exec(line.text);
    if (m) return { value: `${m[1]} ${m[2]}`, conf: 0.9, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
  }
  return undefined;
}

/** "№ EP-000000417" in a line of its own under the title. */
function numberInHead(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.script ? ctx.body.slice(0, 8) : []) {
    const m = /^\s*(?:№|N[o°º]\.?)\s*([\p{L}\d][\p{L}\d/ -]{4,24}\d)\s*$/u.exec(line.text);
    if (m && m[1]!.replace(/\D/g, "").length >= 5) return { value: m[1]!, conf: 0.86, spans: [{ line, start: line.text.indexOf(m[1]!), end: line.text.indexOf(m[1]!) + m[1]!.length }] };
  }
  return undefined;
}

/** "Efecto | 00:00 horas del 01/01/2027", "Vencimiento | 00:00 horas del 01/01/2028" */
function inTwoBoxes(ctx: Ctx): Found<string> | undefined {
  if (!ctx.speech || ctx.speech === "ko") return undefined;
  const [from, to] = [ROMANCE_BEGIN, ROMANCE_END].map((labels) => best(labeled(ctx, labels, dateParser(ctx), { below: 1 })));
  return from && to && from.value < to.value ? { value: `${from.value}/${to.value}`, conf: Math.min(from.conf, to.conf), spans: [...from.spans, ...to.spans] } : undefined;
}

export function extractInsurancePolicy(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const insurer = findInsurer(ctx);
  if (insurer) fields.push(makeField("insurer", insurer));
  const policy = best(labeled(ctx, POLICY_NO_LABELS, idWithDigits(3, ctx.script !== undefined, ctx.speech !== undefined), { below: 1, exclude: /period|term|premium|holder|type|effective|期間|期限|保險費|保険料/ })) ?? numberBySeries(ctx) ?? numberInHead(ctx);
  if (policy) fields.push(makeField("policyNumber", policy));
  const kind = insuranceKind(ctx);
  if (kind) fields.push(makeField("kind", kind));
  const insured = best(labeled(ctx, INSURED_LABELS, textParser({ max: 80 }), { below: 1, conf: 0.9, exclude: /insured (?:vehicle|property|location|amount|value)|sum insured|insured amount|保險金額|保险金额/ }));
  if (insured) fields.push(makeField("insured", { ...insured, value: titleCaseIfShouting(cleanName(insured.value)) }));
  const printed = findPeriod(ctx, PERIOD_LABELS, { beginLabels: BEGIN_LABELS, endLabels: END_LABELS });
  const period = printed && printed.conf >= 0.8 && printed.value.includes("/") ? printed : (inTwoBoxes(ctx) ?? printed);
  if (period && period.value.includes("/")) fields.push(makeField("period", period));
  const premium = findPremium(ctx);
  if (premium) fields.push(makeField("premium", premium));
  const renewal = best(labeled(ctx, RENEWAL_LABELS, dateParser(ctx), { below: 1, conf: 0.9 }));
  if (renewal) fields.push(makeField("renewalDate", renewal));
  else if (period && period.value.includes("/")) {
    fields.push(makeField("renewalDate", { value: period.value.split("/")[1]!, conf: Math.min(period.conf, 0.8), spans: period.spans }));
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Insurance / health cards
// ---------------------------------------------------------------------------

const MEMBER_LABELS = labelRe([
  "member id", "member #", "member number", "member no", "subscriber id", "subscriber #", "identification number", "id number",
  "id no", "id #", "id", "card number", "card no",
  "保險證號", "保险证号", "卡號", "卡号", "健保卡號", "医保卡号", "社会保障号码", "社會保障號碼", "記号", "被保険者番号", "番号", "보험증번호", "증번호",
  "numero de afiliado", "n° de afiliacion", "numero de afiliacion", "numero da carteirinha", "carteirinha", "numero de adherent",
  "n° de securite sociale", "numero de securite sociale", "versichertennummer", "versicherten-nr", "numero tessera", "tessera sanitaria",
], W.MEMBER_NO);
const CARD_NAME_LABELS = labelRe([
  "member name", "subscriber name", "member", "subscriber", "name", "insured", "被保險人", "被保险人", "姓名", "氏名", "被保険者氏名", "성명",
  "nombre", "afiliado", "nome", "beneficiario", "nom", "beneficiaire", "name", "versicherter", "nome e cognome",
], either(W.NAME, W.INSURED));
const VALID_LABELS = labelRe([
  "valid until", "valid thru", "valid through", "good thru", "expiration date", "expiry date", "expires", "exp date", "exp",
  "有效期限", "有效期至", "有效日期", "有効期限", "유효기간", "valido hasta", "fecha de caducidad", "valido ate", "validade",
  "valable jusqu'au", "date d'expiration", "gultig bis", "valido fino al", "scadenza",
], W.EXPIRY);
const NOT_MEMBER = /group|grp|rx ?bin|rx ?pcn|rx ?grp|payer|plan code|保険者番号|團體|团体/;

/** Day-precision date, or the last day of a month ("VALID THRU 12/28" → 2028-12-31). */
function dateOrMonthEnd(ctx: Ctx): Parser<string> {
  const day = dateParser(ctx);
  return (text, line, from) => {
    const d = day(text, line, from);
    if (d) return d;
    for (const m of datesIn(ctx, text, true)) {
      if (m.start < from || m.precision !== "month") continue;
      const y = +m.iso.slice(0, 4);
      const mo = +m.iso.slice(5, 7);
      return { value: `${m.iso}-${String(daysInMonth(y, mo)).padStart(2, "0")}`, start: m.start, end: m.end };
    }
    const mmyy = /\b(0[1-9]|1[0-2])\s*\/\s*(\d{2})\b/.exec(text.slice(from));
    if (mmyy) {
      const y = 2000 + +mmyy[2]!;
      const mo = +mmyy[1]!;
      const s = from + mmyy.index;
      return { value: `${y}-${mmyy[1]}-${String(daysInMonth(y, mo)).padStart(2, "0")}`, start: s, end: s + mmyy[0].length };
    }
    return null;
  };
}

/** "0000 0000 0000 0417" in a line of its own. */
function longNumber(ctx: Ctx): Found<string> | undefined {
  const line = ctx.body.find((l) => /^\s*\d(?:[ -]?\d){9,19}\s*$/.test(l.text));
  return line && { value: squash(line.text), conf: 0.82, spans: [{ line, start: 0, end: line.text.length }] };
}

export function extractInsuranceCard(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  let insurer = findInsurer(ctx);
  if (!insurer) {
    const m = /全民健康保險|全民健康保险|国民健康保険|全国健康保険協会|健康保険|医疗保障|医保|국민건강보험/.exec(ctx.text);
    const line = m ? ctx.body.find((l) => l.text.includes(m[0])) : undefined;
    if (m && line) insurer = { value: m[0], conf: 0.85, spans: [{ line, start: line.text.indexOf(m[0]), end: line.text.indexOf(m[0]) + m[0].length }] };
  }
  // The only name on the card is that of the insured.
  if (insurer && !(ctx.script && isPersonName(insurer.value))) fields.push(makeField("insurer", insurer));
  // The number on an Italian "tessera sanitaria" is the tax code of the person.
  const code = ctx.speech === "it" ? ctx.body.map((line) => ({ line, m: /(?<![A-Z\d])[A-Z]{6}\d{2}[A-EHLMPRST]\d{2}[A-Z]\d{3}[A-Z](?![A-Z\d])/.exec(line.text) })).find((x) => x.m) : undefined;
  const member = code ? { value: code.m![0], conf: 0.92, spans: [{ line: code.line, start: code.m!.index, end: code.m!.index + 16 }] } : best(labeled(ctx, MEMBER_LABELS, idWithDigits(4), { below: 1, conf: 0.9, exclude: NOT_MEMBER })) ?? (ctx.script ? longNumber(ctx) : undefined);
  if (member) fields.push(makeField("memberId", member));
  let name = (ctx.speech && ctx.speech !== "ko" ? nameOfTwo(ctx) : undefined) ?? best(labeled(ctx, CARD_NAME_LABELS, textParser({ max: 60 }), { below: 1, conf: 0.88, exclude: /plan name|group name|保険者名|company name|member (?:services|id|since)|customer/ }));
  if (!name) {
    // Taiwan's health card prints the name and nothing beside it.
    const line = ctx.body.find((l) => (/[\u4e00-\u9fff]/.test(l.text) || (l.other && !isPaperTitle(l.text))) && isPersonName(l.text));
    if (line) name = { value: squash(line.text), conf: 0.8, spans: [{ line, start: 0, end: line.text.length }] };
  }
  if (name) fields.push(makeField("insured", { ...name, value: titleCaseIfShouting(cleanName(name.value)) }));
  const valid = best(labeled(ctx, VALID_LABELS, dateOrMonthEnd(ctx), { below: 1, conf: 0.9 }));
  if (valid) fields.push(makeField("validUntil", valid));
  return fields;
}
