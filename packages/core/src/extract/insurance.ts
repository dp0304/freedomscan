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
import { findPeriod } from "./finance.ts";
import { findVendor } from "./receipt.ts";
import { daysInMonth } from "../util/dates.ts";
import { squash, titleCaseIfShouting } from "../util/text.ts";

const INSURER_LABELS = labelRe([
  "insurance company", "insurer", "underwritten by", "insured by", "carrier", "plan provider", "health plan", "issuer",
  "保險公司", "保险公司", "承保公司", "承保機構", "保険会社", "保険者名称", "保険者名", "引受保険会社", "보험사", "보험회사",
  "aseguradora", "compania aseguradora", "seguradora", "assureur", "compagnie d'assurance", "versicherer", "versicherungsgesellschaft",
  "compagnia assicurativa", "compagnia",
]);
const INSURANCE_WORDS =
  /insurance|assurance|mutual|indemnity|casualty|health plan|blue cross|blue shield|保險|保险|保険|人壽|人寿|產險|产险|생명|화재|보험|seguros?|assurances?|versicherung|assicurazioni|mutuelle|krankenkasse/;

function findInsurer(ctx: Ctx): Found<string> | undefined {
  const v = findVendor(ctx, ["insurer"]);
  if (v && v.conf >= 0.85) return v;
  const l = best(labeled(ctx, INSURER_LABELS, textParser({ max: 80 }), { below: 1, conf: 0.88 }));
  if (l) return { ...l, value: titleCaseIfShouting(cleanName(l.value)) };
  for (const line of ctx.body.slice(0, 10)) {
    const t = squash(line.text);
    if (t.length > 60 || /\d{3,}/.test(t)) continue;
    if (INSURANCE_WORDS.test(line.folded) && (COMPANY_SUFFIX.test(line.folded) || /company|group|mutual|保險|保险|保険|生命|보험/.test(line.folded))) {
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
]);
const ID_RE = /[A-Z0-9](?:[A-Z0-9-]|\s(?=[A-Z0-9]))*[A-Z0-9]/i;

function idWithDigits(min: number): Parser<string> {
  const p = idParser(ID_RE, { normalize: (s) => s.replace(/\s+/g, " ").trim() });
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
  ["auto", /\b(?:auto|automobile|car|vehicle|motor)\b|汽車|汽车|機車|车险|車險|自動車|자동차|automovil|vehiculo|automovel|veiculo|vehicule|kfz|autoversicherung|\brca\b/],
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
    return undefined;
  };
  return scan(ctx.body.slice(0, 6), 0.84) ?? scan(ctx.body, 0.7);
}

const INSURED_LABELS = labelRe([
  "named insured", "insured name", "name of insured", "insured", "policyholder", "policy holder", "policy owner",
  "被保險人", "被保险人", "要保人", "投保人", "被保険者", "契約者", "保険契約者", "피보험자", "계약자",
  "asegurado", "tomador", "segurado", "assure", "souscripteur", "versicherungsnehmer", "versicherte person", "assicurato", "contraente",
]);
const PERIOD_LABELS = labelRe([
  "policy period", "coverage period", "period of insurance", "policy term", "effective dates", "term", "period",
  "保險期間", "保险期间", "保險期限", "保险期限", "保障期間", "保険期間", "보험기간", "vigencia", "periodo de cobertura", "vigencia da apolice",
  "periode de validite", "periode d'assurance", "duree", "versicherungsdauer", "versicherungszeitraum", "laufzeit", "periodo di copertura", "durata",
]);
const BEGIN_LABELS = labelRe(["effective date", "effective", "start date", "inception date", "生效日", "始期", "開始日", "개시일", "fecha de efecto", "inicio", "date d'effet", "beginn", "decorrenza"]);
const END_LABELS = labelRe(["expiration date", "expiry date", "expires", "end date", "到期日", "終期", "満期日", "만기일", "fecha de vencimiento", "vencimento", "date d'echeance", "ablauf", "scadenza"]);
const PREMIUM_LABELS = labelRe([
  "total premium", "annual premium", "policy premium", "premium", "保費", "保费", "保險費", "保险费", "保険料", "보험료",
  "prima total", "prima", "premio total", "premio", "prime totale", "prime", "cotisation", "jahresbeitrag", "pramie", "beitrag", "premio annuo",
]);
const RENEWAL_LABELS = labelRe([
  "renewal date", "renews on", "renewal", "續保日", "续保日", "續約日", "更新日", "갱신일", "fecha de renovacion", "data de renovacao",
  "date de renouvellement", "verlangerungsdatum", "hauptfalligkeit", "data di rinnovo",
]);

export function extractInsurancePolicy(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const insurer = findInsurer(ctx);
  if (insurer) fields.push(makeField("insurer", insurer));
  const policy = best(labeled(ctx, POLICY_NO_LABELS, idWithDigits(3), { below: 1, exclude: /period|term|premium|holder|type|effective|期間|期限|保險費|保険料/ }));
  if (policy) fields.push(makeField("policyNumber", policy));
  const kind = insuranceKind(ctx);
  if (kind) fields.push(makeField("kind", kind));
  const insured = best(labeled(ctx, INSURED_LABELS, textParser({ max: 80 }), { below: 1, conf: 0.9, exclude: /insured (?:vehicle|property|location|amount|value)|sum insured|insured amount|保險金額|保险金额/ }));
  if (insured) fields.push(makeField("insured", { ...insured, value: titleCaseIfShouting(cleanName(insured.value)) }));
  const period = findPeriod(ctx, PERIOD_LABELS, { beginLabels: BEGIN_LABELS, endLabels: END_LABELS });
  if (period && period.value.includes("/")) fields.push(makeField("period", period));
  const premium = best(labeled(ctx, PREMIUM_LABELS, moneyParser(ctx), { below: 1, conf: 0.9 }));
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
]);
const CARD_NAME_LABELS = labelRe([
  "member name", "subscriber name", "member", "subscriber", "name", "insured", "被保險人", "被保险人", "姓名", "氏名", "被保険者氏名", "성명",
  "nombre", "afiliado", "nome", "beneficiario", "nom", "beneficiaire", "name", "versicherter", "nome e cognome",
]);
const VALID_LABELS = labelRe([
  "valid until", "valid thru", "valid through", "good thru", "expiration date", "expiry date", "expires", "exp date", "exp",
  "有效期限", "有效期至", "有效日期", "有効期限", "유효기간", "valido hasta", "fecha de caducidad", "valido ate", "validade",
  "valable jusqu'au", "date d'expiration", "gultig bis", "valido fino al", "scadenza",
]);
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

export function extractInsuranceCard(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  let insurer = findInsurer(ctx);
  if (!insurer) {
    const m = /全民健康保險|全民健康保险|国民健康保険|全国健康保険協会|健康保険|医疗保障|医保|국민건강보험/.exec(ctx.text);
    const line = m ? ctx.body.find((l) => l.text.includes(m[0])) : undefined;
    if (m && line) insurer = { value: m[0], conf: 0.85, spans: [{ line, start: line.text.indexOf(m[0]), end: line.text.indexOf(m[0]) + m[0].length }] };
  }
  if (insurer) fields.push(makeField("insurer", insurer));
  const member = best(labeled(ctx, MEMBER_LABELS, idWithDigits(4), { below: 1, conf: 0.9, exclude: NOT_MEMBER }));
  if (member) fields.push(makeField("memberId", member));
  const name = best(labeled(ctx, CARD_NAME_LABELS, textParser({ max: 60 }), { below: 1, conf: 0.88, exclude: /plan name|group name|保険者名|company name/ }));
  if (name) fields.push(makeField("insured", { ...name, value: titleCaseIfShouting(cleanName(name.value)) }));
  const valid = best(labeled(ctx, VALID_LABELS, dateOrMonthEnd(ctx), { below: 1, conf: 0.9 }));
  if (valid) fields.push(makeField("validUntil", valid));
  return fields;
}
