/**
 * Identity documents (App. A): passports (MRZ first, visual zone as fallback/addition), ID cards
 * (MRZ TD1/TD2, CN 居民身份证, TW 國民身分證, JP マイナンバーカード, KR 주민등록증, generic labels) and
 * driver's licences (US AAMVA, EU numbered fields, CN/TW/JP/KR labels).
 */
import type { Field } from "@freedomscan/schema";
import type { MrzResult } from "../types.ts";
import { findMrz, normalizeMrzLine } from "../mrz.ts";
import {
  best,
  cleanName,
  dateParser,
  datesIn,
  idParser,
  labeled,
  labelRe,
  makeField,
  textParser,
  type Ctx,
  type Found,
  type Span,
} from "./shared.ts";
import { parsePeriod } from "./finance.ts";
import { cnResidentIdInfo, isValidCnResidentId, isValidTwNationalId, twNationalIdSex } from "../pii.ts";
import { hasCjk, squash } from "../util/text.ts";
import type { DocLine } from "../util/ocr.ts";

const EAST_ASIAN = new Set(["CHN", "TWN", "HKG", "MAC", "JPN", "KOR", "PRK", "VNM"]);

/** "ERIKSSON" → "Eriksson", "O'NEIL-SMITH" → "O'Neil-Smith". */
export function nameCase(s: string): string {
  const lower = s.toLowerCase();
  let out = "";
  let start = true;
  for (const ch of lower) {
    out += start ? ch.toUpperCase() : ch;
    start = ch === " " || ch === "'" || ch === "’" || ch === "-" || ch === "\t";
  }
  return out;
}

export function mrzDisplayName(m: Pick<MrzResult, "surname" | "givenNames" | "nationality" | "issuingCountry">): string {
  const sur = nameCase(m.surname);
  const given = nameCase(m.givenNames);
  if (!given) return sur;
  if (!sur) return given;
  return EAST_ASIAN.has(m.nationality) || EAST_ASIAN.has(m.issuingCountry) ? `${sur} ${given}` : `${given} ${sur}`;
}

const NAME_LABELS = labelRe(["full name", "name", "姓名", "氏名", "성명", "이름", "nombre completo", "nombre", "nom et prenom", "nom", "nome completo", "nome", "name, vorname"]);
const SURNAME_LABELS = labelRe(["surname", "last name", "family name", "apellidos", "apellido", "nom de famille", "cognome", "sobrenome", "familienname", "姓"]);
const GIVEN_LABELS = labelRe(["given names", "given name", "first name", "nombres", "prenoms", "prenom", "vornamen", "vorname", "nomi", "nome proprio", "prenomes", "名"]);
const DOB_LABELS = labelRe([
  "date of birth", "birth date", "dob", "born", "出生年月日", "出生日期", "出生", "生年月日", "생년월일", "fecha de nacimiento", "nacimiento", "date de naissance",
  "ne le", "nee le", "geburtsdatum", "geboren am", "data di nascita", "nato il", "nata il", "data de nascimento",
]);
const SEX_LABELS = labelRe(["sex", "gender", "性別", "性别", "성별", "sexo", "sexe", "geschlecht", "sesso"]);
const EXPIRY_LABELS = labelRe([
  "date of expiry", "expiry date", "expiration date", "expiration", "expires", "exp", "valid until", "valid thru", "valid through", "有效期至", "有效期限", "有效期间",
  "有效日期", "效期", "有効期限", "有効期間満了日", "유효기간", "만료일", "적성검사기간", "fecha de caducidad", "caducidad", "valido hasta", "fecha de vencimiento",
  "date d'expiration", "valable jusqu'au", "expire le", "gultig bis", "ablaufdatum", "data di scadenza", "scadenza", "valida fino al", "data de validade", "validade",
  "valido ate", "4b",
]);
const ISSUE_LABELS = labelRe([
  "date of issue", "issue date", "issued", "iss", "發照日期", "發證日期", "签发日期", "簽發日期", "交付", "発行年月日", "발급일", "발행일", "fecha de expedicion",
  "fecha de emision", "expedido", "date de delivrance", "delivre le", "ausstellungsdatum", "ausgestellt am", "data di rilascio", "rilasciato il", "data de emissao",
  "emitido em", "4a",
]);
const ISSUER_LABELS = labelRe([
  "issuing authority", "authority", "issued by", "签发机关", "簽發機關", "發證機關", "発行者", "交付者", "발급기관", "autoridad", "autorite", "ausstellende behorde",
  "behorde", "autorita", "autoridade", "4c",
]);
const ADDRESS_LABELS = labelRe(["address", "addr", "住址", "地址", "住所", "주소", "domicilio", "direccion", "adresse", "anschrift", "wohnort", "indirizzo", "residenza", "endereco"]);
const NATIONALITY_LABELS = labelRe(["nationality", "國籍", "国籍", "국적", "nacionalidad", "nationalite", "staatsangehorigkeit", "nazionalita", "nacionalidade"]);
const PASSPORT_NO_LABELS = labelRe(["passport no", "passport number", "passport #", "護照號碼", "护照号码", "旅券番号", "여권번호", "numero de pasaporte", "pasaporte n", "passeport n", "numero de passeport", "reisepassnummer", "pass-nr", "numero passaporto", "numero do passaporte"]);
const ID_NUMBER_LABELS = labelRe([
  "id no", "id number", "id #", "identity no", "document no", "document number", "card no", "idn", "公民身份号码", "公民身份號碼", "身份证号码", "身份证号", "身分證號碼",
  "統一編號", "统一编号", "個人番号", "주민등록번호", "dni", "numero de documento", "numero de soporte", "n de document", "numero de la carte", "ausweisnummer",
  "dokumentennummer", "numero documento", "numero carta", "n documento", "numero do documento", "registro geral",
]);
const LICENSE_NO_LABELS = labelRe([
  "driver license number", "license number", "licence number", "license no", "licence no", "lic no", "lic#", "lic", "dln", "dl", "4d", "5",
  "驾驶证号", "证号", "駕照號碼", "管轄編號", "免許証番号", "면허번호", "numero de licencia", "numero de permis", "fuhrerscheinnummer", "numero patente",
  "numero de registro",
]);
const CLASS_LABELS = labelRe(["class", "准驾车型", "準駕車型", "駕照種類", "免許の種類", "면허종별", "clase", "categoria", "categorie", "categories", "klasse", "klassen", "categorias", "9"]);

const US_STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana",
  "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska",
  "Nevada", "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania",
  "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming",
  "District of Columbia",
];

function sexValue(s: string): "M" | "F" | "X" | null {
  const t = s.trim();
  const m = /^(?:\/\s*)?(m|f|x|male|female|男|女|남|여|masculino|femenino|feminino|masculin|feminin|mannlich|weiblich|maschile|femminile|h)\b|^(男|女|남|여)/i.exec(t);
  if (!m) return null;
  const v = (m[1] ?? m[2])!.toLowerCase();
  if (/^(m|male|男|남|masculino|masculin|mannlich|maschile|h)$/.test(v)) return "M";
  if (/^(f|female|女|여|femenino|feminino|feminin|weiblich|femminile)$/.test(v)) return "F";
  return "X";
}

function sexParser(): (text: string, line: DocLine, from: number) => { value: string; start: number; end: number } | null {
  return (text, line, from) => {
    let s = from;
    while (s < text.length && /[\s:：/.]/.test(text[s]!)) s++;
    const v = sexValue(line.folded.slice(s, Math.max(s, text.length)));
    if (!v) return null;
    const m = /\S+/.exec(text.slice(s));
    return { value: v, start: s, end: s + (m ? m[0].length : 1) };
  };
}

/** Expiry: the end of a range ("2016.01.01-2036.01.01") or the first date after the label. */
function expiryParser(ctx: Ctx): (text: string, line: DocLine, from: number) => { value: string; start: number; end: number } | null {
  const single = dateParser(ctx);
  return (text, line, from) => {
    const p = parsePeriod(ctx, text, from);
    if (p && p.value.includes("/")) return { value: p.value.split("/")[1]!, start: p.start, end: p.end };
    return single(text, line, from);
  };
}

function mrzSpans(ctx: Ctx): { name?: Span; data?: Span; first?: Span } {
  const lines = ctx.body.filter((l) => normalizeMrzLine(l.text).length >= 25 && /[<«]/.test(l.text));
  if (!lines.length) return {};
  const span = (l: DocLine): Span => ({ line: l, start: 0, end: l.text.length });
  if (lines.length >= 3) return { first: span(lines[0]!), data: span(lines[1]!), name: span(lines[2]!) };
  return { name: span(lines[0]!), data: span(lines[lines.length - 1]!), first: span(lines[0]!) };
}

/** Visible occurrence of a value outside the MRZ (for the box), else the MRZ span. */
function locate(ctx: Ctx, value: string, fallback?: Span): Span[] {
  for (const line of ctx.body) {
    if (/[<«]{2}/.test(line.text)) continue;
    const i = line.text.indexOf(value);
    if (i >= 0) return [{ line, start: i, end: i + value.length }];
  }
  return fallback ? [fallback] : [];
}

function cjkName(ctx: Ctx): Found<string> | undefined {
  const f = best(labeled(ctx, NAME_LABELS, (text, line, from) => {
    const r = textParser({ max: 40 })(text, line, from);
    if (!r || !hasCjk(r.value)) return null;
    const v = r.value.split(/\s{2,}|\s+(?:性別|性别|性|sex|성별)/i)[0]!.trim();
    return v ? { value: v, start: r.start, end: r.start + v.length } : null;
  }, { below: 1 }));
  return f;
}

function latinName(ctx: Ctx): Found<string> | undefined {
  const sur = best(labeled(ctx, SURNAME_LABELS, textParser({ max: 50 }), { below: 1 }));
  const given = best(labeled(ctx, GIVEN_LABELS, textParser({ max: 50 }), { below: 1 }));
  if (sur && given) {
    return { value: `${nameCase(cleanName(given.value))} ${nameCase(cleanName(sur.value))}`, conf: Math.min(sur.conf, given.conf) - 0.04, spans: [...given.spans, ...sur.spans] };
  }
  const full = best(labeled(ctx, NAME_LABELS, textParser({ max: 60 }), { below: 1, exclude: /name of|company|employer|user name|nombre de la|nom de l/ }));
  if (full) {
    const v = cleanName(full.value.split(/\s{2,}/)[0]!);
    return { ...full, value: /[a-z]/.test(v) ? v : nameCase(v) };
  }
  return undefined;
}

function pushDate(fields: Field[], ctx: Ctx, key: string, labels: RegExp, parser = dateParser(ctx)): Found<string> | undefined {
  const f = best(labeled(ctx, labels, parser, { below: 1 }));
  if (f) fields.push(makeField(key, f));
  return f;
}

function addressAfterLabel(ctx: Ctx): Found<string> | undefined {
  const f = best(labeled(ctx, ADDRESS_LABELS, textParser({ max: 120, allowDigitsOnly: false }), { below: 1 }));
  if (!f) return undefined;
  // Addresses on ID cards wrap onto following lines until the next label.
  const first = f.spans[f.spans.length - 1]!.line;
  const idx = ctx.body.indexOf(first);
  let value = f.value;
  const spans = [...f.spans];
  const stop = /[:：]|公民身份|身分證|統一編號|号码|號碼|number|no\.|dob|exp|sex|性別|性别|有效|签发|簽發|\d{6,}/i;
  for (let i = idx + 1; i < Math.min(ctx.body.length, idx + 3); i++) {
    const l = ctx.body[i]!;
    if (l.page !== first.page || stop.test(l.folded) || l.text.trim().length > 60) break;
    if (!hasCjk(value) && !/\d/.test(l.text)) break;
    value = hasCjk(value) ? value + l.text.trim() : `${value}, ${l.text.trim()}`;
    spans.push({ line: l, start: 0, end: l.text.length });
  }
  return { ...f, value: squash(value), spans };
}

// ---------------------------------------------------------------------------

export function extractPassport(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const mrz = findMrz(ctx.pages, { now: ctx.now });
  const spans = mrzSpans(ctx);
  const cjk = ctx.locale && /^(zh|ja|ko)/.test(ctx.locale) ? cjkName(ctx) : undefined;
  if (cjk) fields.push(makeField("name", cjk));
  else if (mrz && (mrz.surname || mrz.givenNames)) {
    fields.push(makeField("name", { value: mrzDisplayName(mrz), conf: mrz.valid ? 0.97 : 0.8, spans: spans.name ? [spans.name] : [] }));
  } else {
    const n = latinName(ctx);
    if (n) fields.push(makeField("name", n));
  }
  if (mrz && mrz.documentNumber) {
    fields.push(makeField("passportNumber", { value: mrz.documentNumber, conf: mrz.checks.documentNumber ? 0.98 : 0.6, spans: locate(ctx, mrz.documentNumber, spans.data) }));
  } else {
    const n = best(labeled(ctx, PASSPORT_NO_LABELS, idParser(/[A-Z0-9]{1,2}\d{6,8}[A-Z0-9]?/), { below: 1 }));
    if (n) fields.push(makeField("passportNumber", { ...n, conf: 0.85 }));
  }
  if (mrz?.nationality) fields.push(makeField("nationality", { value: mrz.nationality, conf: mrz.valid ? 0.97 : 0.8, spans: spans.data ? [spans.data] : [] }));
  else {
    const n = best(labeled(ctx, NATIONALITY_LABELS, textParser({ max: 40 }), { below: 1 }));
    if (n) fields.push(makeField("nationality", n));
  }
  if (mrz?.birthDate) fields.push(makeField("birthDate", { value: mrz.birthDate, conf: mrz.checks.birthDate ? 0.98 : 0.6, spans: spans.data ? [spans.data] : [] }));
  else pushDate(fields, ctx, "birthDate", DOB_LABELS);
  if (mrz) fields.push(makeField("sex", { value: mrz.sex, conf: mrz.valid ? 0.97 : 0.8, spans: spans.data ? [spans.data] : [] }));
  else {
    const s = best(labeled(ctx, SEX_LABELS, sexParser(), { below: 1 }));
    if (s) fields.push(makeField("sex", s));
  }
  pushDate(fields, ctx, "issueDate", ISSUE_LABELS);
  if (mrz?.expiryDate) fields.push(makeField("expiryDate", { value: mrz.expiryDate, conf: mrz.checks.expiryDate ? 0.98 : 0.6, spans: spans.data ? [spans.data] : [] }));
  else pushDate(fields, ctx, "expiryDate", EXPIRY_LABELS, expiryParser(ctx));
  if (mrz?.issuingCountry) fields.push(makeField("issuingCountry", { value: mrz.issuingCountry, conf: mrz.valid ? 0.97 : 0.8, spans: spans.first ? [spans.first] : [] }));
  return fields;
}

export function extractIdCard(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const mrz = findMrz(ctx.pages, { now: ctx.now });
  const spans = mrzSpans(ctx);
  const has = (k: string): boolean => fields.some((f) => f.key === k);

  // Name: native-script label first (CN/TW/JP/KR cards), then MRZ, then Latin labels.
  const cjk = cjkName(ctx);
  if (cjk) fields.push(makeField("name", cjk));
  else if (mrz && (mrz.surname || mrz.givenNames)) fields.push(makeField("name", { value: mrzDisplayName(mrz), conf: mrz.valid ? 0.96 : 0.78, spans: spans.name ? [spans.name] : [] }));
  else {
    const n = latinName(ctx);
    if (n) fields.push(makeField("name", n));
  }

  // National id numbers with checksums.
  let country: string | undefined;
  for (const line of ctx.body) {
    const cn = /\d{17}[\dXx]/.exec(line.text);
    if (cn && isValidCnResidentId(cn[0], ctx.now)) {
      const info = cnResidentIdInfo(cn[0])!;
      const span: Span = { line, start: cn.index, end: cn.index + 18 };
      fields.push(makeField("idNumber", { value: cn[0].toUpperCase(), conf: 0.98, spans: [span] }));
      country = "CHN";
      if (!best(labeled(ctx, DOB_LABELS, dateParser(ctx), { below: 0 }))) fields.push(makeField("birthDate", { value: info.birthDate, conf: 0.95, spans: [span] }));
      if (!best(labeled(ctx, SEX_LABELS, sexParser(), { below: 0 }))) fields.push(makeField("sex", { value: info.sex, conf: 0.95, spans: [span] }));
      break;
    }
    const tw = /\b[A-Z][12]\d{8}\b/.exec(line.text);
    if (tw && isValidTwNationalId(tw[0])) {
      const span: Span = { line, start: tw.index, end: tw.index + 10 };
      fields.push(makeField("idNumber", { value: tw[0], conf: 0.97, spans: [span] }));
      country = "TWN";
      const sex = twNationalIdSex(tw[0]);
      if (sex && !best(labeled(ctx, SEX_LABELS, sexParser(), { below: 0 }))) fields.push(makeField("sex", { value: sex, conf: 0.93, spans: [span] }));
      break;
    }
  }
  if (!has("idNumber") && mrz?.documentNumber) {
    fields.push(makeField("idNumber", { value: mrz.documentNumber, conf: mrz.checks.documentNumber ? 0.97 : 0.6, spans: locate(ctx, mrz.documentNumber, spans.first) }));
  }
  if (!has("idNumber")) {
    const n = best(labeled(ctx, ID_NUMBER_LABELS, (text, line, from) => {
      const r = idParser(/[A-Z0-9][A-Z0-9 -]{4,20}[A-Z0-9]/i)(text, line, from);
      if (!r || (r.value.match(/\d/g) ?? []).length < 4) return null;
      const v = r.value.split(/\s{2,}/)[0]!;
      return { value: v, start: r.start, end: r.start + v.length };
    }, { below: 1 }));
    if (n) fields.push(makeField("idNumber", { ...n, conf: Math.min(n.conf, 0.88) }));
  }

  if (!has("birthDate")) {
    if (mrz?.birthDate) fields.push(makeField("birthDate", { value: mrz.birthDate, conf: mrz.checks.birthDate ? 0.97 : 0.6, spans: spans.data ? [spans.data] : [] }));
    else pushDate(fields, ctx, "birthDate", DOB_LABELS);
  }
  if (!has("sex")) {
    const s = best(labeled(ctx, SEX_LABELS, sexParser(), { below: 1 }));
    if (s) fields.push(makeField("sex", s));
    else if (mrz) fields.push(makeField("sex", { value: mrz.sex, conf: mrz.valid ? 0.95 : 0.75, spans: spans.data ? [spans.data] : [] }));
  }
  const address = addressAfterLabel(ctx);
  if (address) fields.push(makeField("address", address));
  if (mrz?.expiryDate) fields.push(makeField("expiryDate", { value: mrz.expiryDate, conf: mrz.checks.expiryDate ? 0.97 : 0.6, spans: spans.data ? [spans.data] : [] }));
  else {
    const exp = best(labeled(ctx, EXPIRY_LABELS, expiryParser(ctx), { below: 1 }));
    const until = ctx.body.find((l) => /まで有効/.test(l.text) && datesIn(ctx, l.text).length);
    if (exp) fields.push(makeField("expiryDate", exp));
    else if (until) {
      const d = datesIn(ctx, until.text)[0]!;
      fields.push(makeField("expiryDate", { value: d.iso, conf: 0.9, spans: [{ line: until, start: d.start, end: d.end }] }));
    }
  }
  const issuer = best(labeled(ctx, ISSUER_LABELS, textParser({ max: 60 }), { below: 1 }));
  if (issuer) fields.push(makeField("issuer", { ...issuer, value: cleanName(issuer.value) }));
  else {
    const tw = ctx.body.find((l) => /發證日期/.test(l.text) && /[（(]([^)）]{1,6})[)）]/.test(l.text));
    if (tw) {
      const m = /[（(]([^)）]{1,6})[)）]/.exec(tw.text)!;
      fields.push(makeField("issuer", { value: m[1]!, conf: 0.85, spans: [{ line: tw, start: m.index + 1, end: m.index + 1 + m[1]!.length }] }));
    }
  }
  if (mrz?.issuingCountry) country = mrz.issuingCountry;
  if (!country) {
    if (/中华人民共和国|居民身份证/.test(ctx.text)) country = "CHN";
    else if (/中華民國|國民身分證/.test(ctx.text)) country = "TWN";
    else if (/マイナンバー|個人番号カード|日本国/.test(ctx.text)) country = "JPN";
    else if (/주민등록증|대한민국/.test(ctx.text)) country = "KOR";
  }
  if (country) fields.push(makeField("country", { value: country, conf: mrz?.valid || fields.some((f) => f.key === "idNumber" && f.confidence >= 0.95) ? 0.95 : 0.86, spans: [] }));
  return fields;
}

export function extractDriversLicense(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const mrz = findMrz(ctx.pages, { now: ctx.now });
  // Name: AAMVA "LN"/"FN" or numbered "1"/"2" (US & EU), CJK labels, MRZ.
  const ln = ctx.body.map((l) => ({ l, m: /^\s*(?:ln|1\.?)\s+([A-Za-z\u00c0-\u024f' -]{2,40})$/i.exec(l.text) })).find((x) => x.m);
  const fn = ctx.body.map((l) => ({ l, m: /^\s*(?:fn|2\.?)\s+([A-Za-z\u00c0-\u024f' -]{2,40})$/i.exec(l.text) })).find((x) => x.m);
  const cjk = cjkName(ctx);
  if (cjk) fields.push(makeField("name", cjk));
  else if (ln && fn) {
    fields.push(makeField("name", { value: `${nameCase(fn.m![1]!.trim())} ${nameCase(ln.m![1]!.trim())}`, conf: 0.9, spans: [{ line: fn.l, start: 0, end: fn.l.text.length }, { line: ln.l, start: 0, end: ln.l.text.length }] }));
  } else if (mrz) fields.push(makeField("name", { value: mrzDisplayName(mrz), conf: mrz.valid ? 0.95 : 0.75, spans: [] }));
  else {
    const n = latinName(ctx);
    if (n) fields.push(makeField("name", n));
  }
  const num = best(labeled(ctx, LICENSE_NO_LABELS, (text, line, from) => {
    const r = idParser(/(?:第\s*)?([A-Z0-9][A-Z0-9 -]{4,20}[A-Z0-9])/i, { group: 1 })(text, line, from);
    if (!r) return null;
    const v = r.value.split(/\s{2,}|\s+(?:exp|class|dob|iss)\b/i)[0]!;
    if ((v.match(/\d/g) ?? []).length < 4 || datesIn(ctx, v).length) return null;
    return { value: v, start: r.start, end: r.start + v.length };
  }, { below: 1, exclude: /^\s*(?:dd|document discriminator)\b/ }));
  if (num) fields.push(makeField("licenseNumber", { ...num, conf: Math.min(num.conf, 0.9) }));
  else if (mrz?.documentNumber) fields.push(makeField("licenseNumber", { value: mrz.documentNumber, conf: mrz.checks.documentNumber ? 0.95 : 0.6, spans: [] }));
  if (mrz?.birthDate) fields.push(makeField("birthDate", { value: mrz.birthDate, conf: 0.95, spans: [] }));
  else pushDate(fields, ctx, "birthDate", DOB_LABELS);
  const exp = best(labeled(ctx, EXPIRY_LABELS, expiryParser(ctx), { below: 1 }));
  const until = ctx.body.find((l) => /まで有効/.test(l.text) && datesIn(ctx, l.text).length);
  if (exp) fields.push(makeField("expiryDate", exp));
  else if (until) {
    const d = datesIn(ctx, until.text)[0]!;
    fields.push(makeField("expiryDate", { value: d.iso, conf: 0.9, spans: [{ line: until, start: d.start, end: d.end }] }));
  } else if (mrz?.expiryDate) fields.push(makeField("expiryDate", { value: mrz.expiryDate, conf: 0.95, spans: [] }));
  // Region: US state name at the top, 公安委員会 / 公安厅 / 監理 issuers.
  const top = ctx.body.slice(0, 5);
  let region: Found<string> | undefined;
  for (const l of top) {
    const st = US_STATES.find((s) => new RegExp(`\\b${s.toLowerCase()}\\b`).test(l.folded));
    if (st) {
      region = { value: st, conf: 0.9, spans: [{ line: l, start: 0, end: l.text.length }] };
      break;
    }
  }
  if (!region) {
    for (const l of ctx.body) {
      const m = /([\u4e00-\u9fff]{2,4}?[都道府県省市])公安|([\u4e00-\u9fff]{2,5}?)監理/.exec(l.text);
      if (m) {
        const v = (m[1] ?? m[2])!;
        region = { value: v, conf: 0.85, spans: [{ line: l, start: m.index, end: m.index + v.length }] };
        break;
      }
    }
  }
  if (region) fields.push(makeField("region", region));
  const cls = best(labeled(ctx, CLASS_LABELS, (text, _line, from) => {
    const m = /^[\s:：.]*([A-Z]{1,3}\d?(?:\s*[,/]\s*[A-Z]{1,3}\d?)*|[\u4e00-\u9fff]{2,8}|[가-힣0-9 ]{2,10})/.exec(text.slice(from));
    return m && m[1]!.trim() ? { value: m[1]!.trim(), start: from + m.index + m[0].indexOf(m[1]!), end: from + m.index + m[0].length } : null;
  }, { below: 0, exclude: /class(?:ification)? of|dd\b/ }));
  if (cls) fields.push(makeField("class", cls));
  return fields;
}
