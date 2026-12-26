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
  birthDates,
  cleanName,
  dateParser,
  datesIn,
  idParser,
  isLabelText,
  labeled,
  labelRe,
  makeField,
  textParser,
  type Ctx,
  type Found,
  type Span,
} from "./shared.ts";
import { parsePeriod } from "./finance.ts";
import { koreanCard, personNumber, personNoSpan, type CardLines } from "./korean.ts";
import { cnResidentIdInfo, isValidCnResidentId, isValidHkId, isValidTwNationalId, twNationalIdSex } from "../pii.ts";
import { isPersonName } from "./names.ts";
import { hasCjk, squash, toHalfWidth } from "../util/text.ts";
import { rightNeighbors, type DocLine } from "../util/ocr.ts";
import { placeOf, type Place } from "../util/place.ts";
import { isPaperTitle } from "../util/title.ts";
import * as W from "../scripts/words.ts";
import { bareText, hasOtherLetters, OTHER_LETTERS, withOwnLetters } from "../scripts/letters.ts";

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
const SURNAME_LABELS = labelRe(["surname", "sumame", "name/sumame", "last name", "family name", "apellidos", "apellido", "apelido[s]", "apelidos", "apelido", "cognome/surname", "nom de famille", "cognome", "sobrenome", "familienname", /(?<![\u3400-\u9fff])姓(?!\s{0,4}[名\u3400-\u9fff])/]);
const GIVEN_LABELS = labelRe(["given names", "given name", "first name", "nombres", "prenoms", "prenom", "vornamen", "vorname", "nomi", "nome proprio", "prenomes", "nome[s]", /(?<![\u3400-\u9fff]\s{0,4})名(?![\u3400-\u9fff])/]);
const DOB_LABELS = labelRe([
  "date of birth", "birth date", "dob", "born", "出生年月日", "出生日期", "出生", /(?<![\u3400-\u9fff])年\s?月\s?日(?![\u3400-\u9fff])/, "生年月日", "생년월일", "fecha de nacimiento", "nacimiento", "date de naissance",
  "ne le", "nee le", "geburtsdatum", "geboren am", "data di nascita", "nato il", "nata il", "data de nascimento", "data nascimento", "luogo e data di nascita",
], W.BIRTH);
const SEX_LABELS = labelRe(["sex", "gender", "性別", "性别", "성별", "sexo", "sexe", "geschlecht", "sesso"], W.SEX);
const EXPIRY_LABELS = labelRe([
  "date of expiry", "expiry date", "expiration date", "expiration", "expires", "exp", "valid until", "valid thru", "valid through", "有效期至", "有效期限", "有效期间",
  "有效日期", "效期", "有効期限", "有効期間満了日", "유효기간", "만료일", "적성검사기간", "fecha de caducidad", "caducidad", "valido hasta", "fecha de vencimiento",
  "date d'expiration", "valable jusqu'au", "expire le", "gultig bis", "ablaufdatum", "data di scadenza", "scadenza", "valida fino al", "data de validade", "validade",
  "valido ate", "4b", "validez", "valida hasta", "valida ate", "기간만료일", "기간 만료일", "갱신기간", "적성검사 기간", "scade il", "data scadenza",
], W.EXPIRY);
const ISSUE_LABELS = labelRe([
  "date of issue", "issue date", "issued", "iss", "發照日期", "發證日期", "签发日期", "簽發日期", "交付", "発行年月日", "발급일", "발행일", "fecha de expedicion",
  "fecha de emision", "expedido", "date de delivrance", "delivre le", "ausstellungsdatum", "ausgestellt am", "data di rilascio", "rilasciato il", "data de emissao",
  "emitido em", "4a", "data emissao", "data de expedicao", "발급 일자", "발급일자", "emissione", "data emissione",
], W.ISSUED);
const ISSUER_LABELS = labelRe([
  "issuing authority", "authority", "issued by", "签发机关", "簽發機關", "發證機關", "発行者", "交付者", "발급기관", "autoridad", "autorite", "ausstellende behorde",
  "behorde", "autorita", "autoridade", "4c",
], W.ISSUE_PLACE);
const ADDRESS_LABELS = labelRe(["address", "addr", "住址", "地址", "住所", "주소", "domicilio", "direccion", "adresse", "anschrift", "wohnort", "indirizzo", "residenza", "endereco"], W.ADDRESS);
const NATIONALITY_LABELS = labelRe(["nationality", "國籍", "国籍", "국적", "nacionalidad", "nationalite", "staatsangehorigkeit", "nazionalita", "nacionalidade"], W.NATIONALITY);
const PASSPORT_NO_LABELS = labelRe(["passport no", "passport number", "passport #", "護照號碼", "护照号码", "旅券番号", "여권번호", "numero de pasaporte", "pasaporte n", "passeport n", "numero de passeport", "reisepassnummer", "pass-nr", "numero passaporto", "numero do passaporte"], W.PASSPORT_NO);
const ID_NUMBER_LABELS = labelRe([
  "id no", "id number", "id #", "identity no", "document no", "document number", "card no", "idn", "公民身份号码", "公民身份號碼", "身份证号码", "身份证号", "身分證號碼",
  "統一編號", "统一编号", "個人番号", "주민등록번호", "dni", "numero de documento", "numero de soporte", "n de document", "numero de la carte", "ausweisnummer",
  "dokumentennummer", "numero documento", "numero carta", "n documento", "numero do documento", "registro geral", "nº documento", "n.º documento", "n° documento", "clave de elector", "nº documento document no", "외국인등록번호", "등록번호", "cedula de ciudadania", "numero de cedula",
], W.ID_NO);
const LICENSE_NO_LABELS = labelRe([
  "driver license number", "license number", "licence number", "license no", "licence no", "lic no", "lic#", "lic", "dln", "dl", "4d", "5",
  "驾驶证号", "证号", "駕照號碼", "管轄編號", "免許証番号", "면허번호", "numero de licencia", "numero de permis", "fuhrerscheinnummer", "numero patente",
  "numero de registro", "면허증번호", "면허 번호", "nº registro", "n° registro", "no registro", "numero do registro", "nº de licencia", "no. de licencia",
], W.LICENSE_NO);
const CLASS_LABELS = labelRe(["class", "准驾车型", "準駕車型", "駕照種類", "免許の種類", "면허종별", "clase", "categoria", "categorie", "categories", "klasse", "klassen", "categorias", "cat. hab.", "cat hab", "면허 종류", "면허종류", "9"]);

const US_STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana",
  "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska",
  "Nevada", "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania",
  "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming",
  "District of Columbia",
];

function sexValue(s: string): "M" | "F" | "X" | null {
  const t = s.trim();
  // "Ж/F", "Ч/M", "ذكر", "ชาย"; a Cyrillic word read in Latin letters is "KEH." for "ЖЕН.".
  if (hasOtherLetters(t) || /^(?:keh|m[yu]k)\b|^\S\/[mf]\b/i.test(t)) {
    const line = { folded: t, ...(bareText(t) ? { other: bareText(t)! } : {}) };
    const both = /^\S{1,3}\s?\/\s?([mf])\b/i.exec(t);
    if (both) return both[1]!.toUpperCase() as "M" | "F";
    if (W.FEMALE.at(line.other)?.start === 0 || /^keh/i.test(t)) return "F";
    if (W.MALE.at(line.other)?.start === 0 || /^m[yu]k/i.test(t)) return "M";
  }
  const m = /^(?:\/\s*)?(m|f|x|male|female|男|女|남|여|masculino|femenino|feminino|masculin|feminin|mannlich|weiblich|maschile|femminile|h)\b|^(男|女|남|여)/i.exec(t);
  if (!m) return null;
  const v = (m[1] ?? m[2])!.toLowerCase();
  if (/^(m|male|男|남|masculino|masculin|mannlich|maschile|h)$/.test(v)) return "M";
  if (/^(f|female|女|여|femenino|feminino|feminin|weiblich|femminile)$/.test(v)) return "F";
  return "X";
}

function sexParser(mexican = false): (text: string, line: DocLine, from: number) => { value: string; start: number; end: number } | null {
  return (text, line, from) => {
    let s = from;
    while (s < text.length && /[\s:：/.]/.test(text[s]!)) s++;
    const said = sexValue(line.folded.slice(s, Math.max(s, text.length)));
    // On the cards of Mexico M is "mujer" and H is "hombre".
    const v = said === "M" && mexican && /^\s*m\b/.test(line.folded.slice(s)) ? "F" : said;
    if (!v) return null;
    const m = /\S+/.exec(text.slice(s));
    return { value: v, start: s, end: s + (m ? m[0].length : 1) };
  };
}

/** Hong Kong, A123456(3): the digit in brackets checks the rest. When it does not fit, a character was read wrong and the user is asked. */
const HK_ID = /(?<![A-Z0-9])[A-Z]{1,2}\d{6}\s?\([0-9A]\)/;
export function hkId(ctx: Ctx): Found<string> | undefined {
  let doubtful: Found<string> | undefined;
  for (const line of ctx.body) {
    const m = HK_ID.exec(toHalfWidth(line.text));
    if (!m) continue;
    const found = { value: m[0].replace(/\s/g, ""), conf: isValidHkId(m[0]) ? 0.97 : 0.6, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
    if (found.conf > 0.9) return found;
    doubtful ??= found;
  }
  return doubtful;
}

/** The boxes of American and European cards are numbered: 1 family name, 2 given names, 3 day and place of birth, 8 address. */
function numbered(ctx: Ctx): { name?: Found<string>; birthDate?: Found<string>; address?: Found<string> } {
  const box = (re: RegExp): { line: DocLine; value: string } | undefined => {
    for (const line of ctx.body) {
      const m = re.exec(line.text);
      if (m) return { line, value: m[1]!.trim() };
    }
    return undefined;
  };
  const whole = (line: DocLine): Span => ({ line, start: 0, end: line.text.length });
  // "1. ОРЛОВ" on Russian licences, "1. ΑΛΕΞΙΟΥ" on Greek ones, where a family name comes first or last.
  const own = ctx.script === "cyrl" || ctx.script === "grek";
  const sur = box(own ? SURNAME_BOX : /^\s*(?:ln|1\.?)\s+([A-Za-z\u00c0-\u024f' -]{2,40})$/i);
  const given = box(own ? GIVEN_BOX : /^\s*(?:fn|2\.?)\s+([A-Za-z\u00c0-\u024f' -]{2,40})$/i);
  const names = sur && given ? (ctx.script === "cyrl" ? [sur, given] : [given, sur]) : [];
  const born = ctx.body.some((l) => /^\s*4\s?b\b/i.test(l.text)) ? box(/^\s*3\s?[.)]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{4})(?!\d)/) : undefined;
  const birth = born && datesIn(ctx, born.value)[0];
  const home = box(/^\s*8\.?\s+(\d+[A-Z]?\s+.{6,80})$/i);
  const zip = home && ctx.body[ctx.body.indexOf(home.line) + 1];
  const more = zip && /^\s*(?:[A-Z]{2}\s+)?\d{5}(?:-\d{4})?\s*$/.test(zip.text) ? zip : undefined;
  return {
    ...(names.length ? { name: { value: names.map((n) => nameCase(own ? withOwnLetters(n.value) : n.value)).join(" "), conf: 0.9, spans: names.map((n) => whole(n.line)) } } : {}),
    ...(born && birth ? { birthDate: { value: birth.iso, conf: 0.9, spans: [whole(born.line)] } } : {}),
    ...(home ? { address: { value: squash(`${home.value}${more ? ` ${more.text}` : ""}`), conf: 0.88, spans: [whole(home.line), ...(more ? [whole(more)] : [])] } } : {}),
  };
}

const nameInBox = (n: number): RegExp => new RegExp(`^\\s*${n}\\s?[.)]?\\s*([A-Z\\u00c0-\\u00de${OTHER_LETTERS}][A-Za-z\\u00c0-\\u024f${OTHER_LETTERS}' -]{1,40})$`);
const [SURNAME_BOX, GIVEN_BOX] = [nameInBox(1), nameInBox(2)];

/** Expiry: the end of a range ("2016.01.01-2036.01.01") or the first date after the label. */
function expiryParser(ctx: Ctx): (text: string, line: DocLine, from: number) => { value: string; start: number; end: number } | null {
  const single = dateParser(ctx);
  return (text, line, from) => {
    const p = parsePeriod(ctx, text, from);
    if (p && p.value.includes("/")) return { value: p.value.split("/")[1]!, start: p.start, end: p.end };
    return single(text, line, from);
  };
}

/** 「적성검사 기간 2028.01.01.」 and below it 「(갱신기간) ~ 2028.12.31.」: until the later one the licence has to be renewed. */
function koreanRenewal(ctx: Ctx): Found<string> | undefined {
  const i = ctx.body.findIndex((l) => /적성\s?검사|갱신\s?기간/.test(l.text));
  if (i < 0) return undefined;
  const days = ctx.body.slice(i, i + 4).flatMap((line) => datesIn(ctx, line.text).filter((d) => d.precision === "day").map((d) => ({ line, d })));
  const last = days.reduce<(typeof days)[number] | undefined>((a, b) => (!a || b.d.iso > a.d.iso ? b : a), undefined);
  return last && days.length > 1 ? { value: last.d.iso, conf: 0.9, spans: [{ line: last.line, start: last.d.start, end: last.d.end }] } : undefined;
}

/** 「有效期 Valid from 15/06/2020」 and in the next row 「至 to 14/06/2030」: the later one is the end. */
const UNTIL_LABELS = labelRe(["至", "到", "to", "until", "till", "bis", "au", "hasta"]);
function findExpiry(ctx: Ctx): Found<string> | undefined {
  // "Валидност/Date of" and "expiry" are two lines on a Bulgarian card.
  const exp = best(labeled(ctx, EXPIRY_LABELS, expiryParser(ctx), { below: ctx.script || ctx.speech ? 2 : 1 }));
  const starts = ctx.body.some((l) => /valid from|有效期\s*(?:由|自|從|从)|[起自]\s*$/.test(l.folded));
  const end = starts || !exp ? best(labeled(ctx, UNTIL_LABELS, dateParser(ctx), { below: 0, lead: true, conf: 0.9 })) : undefined;
  return end && (!exp || end.value > exp.value) ? end : exp;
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
  // "APELLIDOS" and "NOMBRE", "COGNOME" and "NOME": beside the family name the plain word means the given one.
  const given = best(labeled(ctx, GIVEN_LABELS, textParser({ max: 50 }), { below: 1 })) ?? (sur && ctx.speech ? best(labeled(ctx, NAME_LABELS, textParser({ max: 50 }), { below: 1, exclude: /apellid|cognome|apelido|sobrenome|surname/ }).filter((f) => f.value !== sur.value)) : undefined);
  if (sur && given && ctx.speech && /[\s/]/.test(given.value) && cleanName(given.value).toLowerCase().includes(cleanName(sur.value).toLowerCase())) return { ...given, value: nameCase(cleanName(given.value)) };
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

/** Family name and given name out of two boxes, and nothing where only one of them is found. */
export function nameOfTwo(ctx: Ctx): Found<string> | undefined {
  const name = best(labeled(ctx, SURNAME_LABELS, textParser({ max: 50 }), { below: 1 })) ? latinName(ctx) : undefined;
  return name && /\s/.test(name.value) ? name : undefined;
}

/** What stands at the head of such a card and is no name: the state, the ministry, the card itself. */
const STATE = W.STATE;
/**
 * The name on papers in the other scripts: "ФАМИЛИЯ ИВАНОВА / ИМЯ МАРИЯ / ОТЧЕСТВО ПЕТРОВНА", "ชื่อตัวและชื่อสกุล …".
 * Cards of Egypt, Saudi Arabia and India print it without a title, right under the head.
 */
function otherName(ctx: Ctx): Found<string> | undefined {
  return nameInBoxes(ctx) ?? nameWithoutTitle(ctx);
}
/** … as long as titles say what is what. */
export function nameInBoxes(ctx: Ctx): Found<string> | undefined {
  if (!ctx.script) return undefined;
  const own: typeof labeled = (c, re, parse, opts) => labeled(c, re, parse, opts).filter((f) => typeof f.value === "string" && !/\d/.test(f.value));
  const text = textParser({ max: 60 });
  const at = { below: 2, conf: 0.92 } as const;
  const sur = best(own(ctx, OTHER_SURNAME, text, at));
  // "I'/Name": the title in English is read where the other one is not.
  const given = best(own(ctx, OTHER_GIVEN, text, at)) ?? (sur && best(own(ctx, OTHER_NAME, text, at)));
  if (sur && given && sur.value !== given.value) {
    // (In Sofia "презиме" is the father's name, in Belgrade and Skopje that of the family.)
    const father = ctx.script === "cyrl" && ctx.tongue !== "sr" && ctx.tongue !== "mk" ? best(own(ctx, OTHER_PATRONYMIC, text, at)) : undefined;
    // "Имя, отчество | Дарья Олеговна": one box for both.
    const parts = ctx.script === "cyrl" ? [sur, given, ...(father && father.value !== given.value ? [father] : [])] : [given, sur];
    // "КОВАЛЬ/KOVAL": the name once more in Latin letters.
    const once = (v: string): string => (hasOtherLetters(v) ? v.replace(/\s*\/\s*[A-Za-z][A-Za-z' -]*$/, "") : v);
    return { value: parts.map((f) => nameCase(cleanName(once(f.value)))).join(" "), conf: Math.min(...parts.map((f) => f.conf)) - 0.02, spans: parts.flatMap((f) => f.spans) };
  }
  // "ชื่อ นาย สมชาย ตัวอย่าง": the title says "name" and means all of it.
  if (given && !sur && ctx.script !== "cyrl" && hasOtherLetters(given.value) && cleanName(given.value).split(" ").length >= 2) return { ...given, value: cleanName(given.value), conf: Math.min(given.conf, 0.88) };
  const full = best(own(ctx, OTHER_NAME, text, at).filter((f) => hasOtherLetters(f.value) || !ctx.body.some((l) => l.other && isPersonName(l.text))));
  return full && { ...full, value: cleanName(full.value) };
}
/** Without titles: the first lines of nothing but words. */
function nameWithoutTitle(ctx: Ctx): Found<string> | undefined {
  const bare = ctx.body.filter((l) => l.other?.script === ctx.script && !/\d|[:/]/.test(l.text) && !isLabelText(l.text) && !STATE.test(l.other) && !W.STREET.test(l.other) && !isPaperTitle(l.text) && l.text.trim().length <= 60);
  const words = (l: DocLine): number => l.text.trim().split(/\s+/).length;
  const [first, second] = bare;
  if (!first || (ctx.script !== "arab" && ctx.script !== "deva")) return undefined;
  const whole = (l: DocLine): Span => ({ line: l, start: 0, end: l.text.length });
  // Egypt: the given name on the first line, those of father and grandfathers on the next.
  if (words(first) === 1 && second && words(second) >= 2 && ctx.body.indexOf(second) - ctx.body.indexOf(first) <= 2) return { value: squash(`${first.text} ${second.text}`), conf: 0.84, spans: [whole(first), whole(second)] };
  const line = bare.find((l) => words(l) >= 2);
  return line && { value: cleanName(line.text), conf: 0.82, spans: [whole(line)] };
}
const OTHER_NAME = labelRe(["name"], W.NAME);
const OTHER_SURNAME = labelRe([], W.SURNAME);
const OTHER_GIVEN = labelRe([], W.GIVEN);
const OTHER_PATRONYMIC = labelRe(["patronymic", "father's name"], W.PATRONYMIC);

/** The number on such a card without a title: "0000 1111 0417", fourteen digits in Egypt, "00 00 004417" on a Russian passport. */
function bareNumber(ctx: Ctx, digits: (n: number) => boolean): Found<string> | undefined {
  if (!ctx.script) return undefined;
  const figures = (l: DocLine): boolean => /^\s*\d[\d ]*$/.test(l.text);
  for (const line of ctx.body) {
    if (!figures(line)) continue;
    // Groups set wide apart are pieces of one row.
    const row = [line, ...rightNeighbors(ctx.body, line).filter(figures)];
    const t = row.map((l) => l.text.trim()).join(" ");
    if (datesIn(ctx, t).length || !digits(t.replace(/\D/g, "").length)) continue;
    // Groups of Arabic digits may run from the right: a look at them settles it.
    return { value: t, conf: ctx.script === "arab" && / /.test(t) ? 0.8 : 0.86, spans: row.map((l) => ({ line: l, start: 0, end: l.text.length })) };
  }
  return undefined;
}

/** "पुरुष / MALE" stands on an Aadhaar card without a title. */
function bareSex(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.body) {
    const [male, female] = [W.MALE.at(line.other), W.FEMALE.at(line.other)];
    const at = male ?? female;
    if (at && !(male && female) && at.start <= 1 && line.text.trim().length <= at.end + 9 && !/\d/.test(line.text)) return { value: male ? "M" : "F", conf: 0.88, spans: [{ line, ...at }] };
  }
  return undefined;
}

const ISO3: Partial<Record<Place, string>> = {
  RU: "RUS", BY: "BLR", KZ: "KAZ", UA: "UKR", BG: "BGR", RS: "SRB", MK: "MKD", GR: "GRC", CY: "CYP", EG: "EGY", SD: "SDN", SA: "SAU", AE: "ARE", QA: "QAT", KW: "KWT", BH: "BHR", OM: "OMN", JO: "JOR", LB: "LBN", SY: "SYR",
  KR: "KOR", ES: "ESP", MX: "MEX", CO: "COL", AR: "ARG", CL: "CHL", PE: "PER", UY: "URY", PT: "PRT", BR: "BRA", IT: "ITA",
  IQ: "IRQ", MA: "MAR", DZ: "DZA", TN: "TUN", LY: "LBY", YE: "YEM", IR: "IRN", IN: "IND", NP: "NPL", TH: "THA", KG: "KGZ", MN: "MNG", TJ: "TJK", UZ: "UZB",
};
/** Whose card it is, by its head, its language and its signs. */
const countryOf = (ctx: Ctx): string | undefined => (ctx.script || ctx.speech ? ISO3[placeOf(ctx.text) as Place] : undefined);

function pushDate(fields: Field[], ctx: Ctx, key: string, labels: RegExp, parser = dateParser(ctx, { past: key !== "expiryDate" })): Found<string> | undefined {
  // "Дата народження/Date of" and "birth" are two lines on a Ukrainian card.
  const f = best(labeled(ctx, labels, parser, { below: ctx.script || ctx.speech ? 2 : 1 }));
  if (f) fields.push(makeField(key, f));
  return f;
}

/** An Egyptian card has the street and the district under the name, without a title. */
function streetLines(ctx: Ctx): Found<string> | undefined {
  if (ctx.script !== "arab") return undefined;
  const i = ctx.body.findIndex((l) => W.STREET.test(l.other) && !isLabelText(l.text) && l.text.trim().length <= 60);
  const line = ctx.body[i];
  if (!line) return undefined;
  const next = ctx.body[i + 1];
  const more = next && next.page === line.page && next.other && !/\d|:/.test(next.text) && !isLabelText(next.text) && next.text.trim().length <= 60 ? [next] : [];
  return { value: squash([line, ...more].map((l) => l.text).join(" ")), conf: 0.8, spans: [line, ...more].map((l) => ({ line: l, start: 0, end: l.text.length })) };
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
    if (ctx.script && (isLabelText(l.text) || datesIn(ctx, l.text).length)) break;
    if (!hasCjk(value) && !/\d/.test(l.text)) break;
    // A stamp or a mark across the card is no part of a Chinese address.
    if (hasCjk(value) && !hasCjk(l.text) && !/\d/.test(l.text)) break;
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
    const n = otherName(ctx) ?? latinName(ctx);
    if (n) fields.push(makeField("name", n));
  }
  if (mrz && mrz.documentNumber) {
    fields.push(makeField("passportNumber", { value: mrz.documentNumber, conf: mrz.checks.documentNumber ? 0.98 : 0.6, spans: locate(ctx, mrz.documentNumber, spans.data) }));
  } else {
    // "00 00 004417": series and number of a Russian passport.
    const n = best(labeled(ctx, PASSPORT_NO_LABELS, idParser(ctx.script ? /\d{2}\s?\d{2}\s?(?:№\s?)?\d{6}|[A-Z0-9]{1,2}\s?\d{6,8}[A-Z0-9]?/ : /[A-Z0-9]{1,2}\d{6,8}[A-Z0-9]?/), { below: 1 })) ?? bareNumber(ctx, (k) => k === 9 || k === 10);
    if (n) fields.push(makeField("passportNumber", { ...n, value: ctx.script ? n.value.replace(/[\s№]/g, "") : n.value, conf: 0.85 }));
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
  const country = countryOf(ctx);
  if (mrz?.issuingCountry) fields.push(makeField("issuingCountry", { value: mrz.issuingCountry, conf: mrz.valid ? 0.97 : 0.8, spans: spans.first ? [spans.first] : [] }));
  else if (country) fields.push(makeField("issuingCountry", { value: country, conf: 0.86, spans: [] }));
  return fields;
}

/** It has the shape of a number with a check digit, and the digit is wrong: a character was read wrong. */
function misread(id: string, now: Date): boolean {
  const s = id.replace(/[\s-]/g, "").toUpperCase();
  return (/^\d{17}[\dX]$/.test(s) && !isValidCnResidentId(s, now)) || (/^[A-Z][12]\d{8}$/.test(s) && !isValidTwNationalId(s));
}

export function extractIdCard(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const mrz = findMrz(ctx.pages, { now: ctx.now });
  const spans = mrzSpans(ctx);
  const has = (k: string): boolean => fields.some((f) => f.key === k);

  // Name: native-script label first (CN/TW/JP/KR cards), then MRZ, then Latin labels.
  const korean: CardLines = ctx.speech === "ko" ? koreanCard(ctx) : {};
  const cjk = cjkName(ctx) ?? korean.name;
  const boxes = numbered(ctx);
  const hk = hkId(ctx);
  if (cjk) fields.push(makeField("name", cjk));
  else if (mrz && (mrz.surname || mrz.givenNames)) fields.push(makeField("name", { value: mrzDisplayName(mrz), conf: mrz.valid ? 0.96 : 0.78, spans: spans.name ? [spans.name] : [] }));
  else if (ctx.script) {
    const n = otherName(ctx) ?? latinName(ctx);
    if (n) fields.push(makeField("name", n));
  } else {
    // A Hong Kong card prints the names without a title: 「陳美玲」, "CHAN, Mei Ling".
    const own = hk && (ctx.body.find((l) => /^[\u4e00-\u9fff\s]+$/.test(l.text) && isPersonName(l.text)) ?? ctx.body.find((l) => /^[A-Z]{2,}, [A-Z][a-z]+(?: [A-Z][a-z]+)*$/.test(l.text.trim())));
    const n = own ? { value: own.text.replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "").trim(), conf: 0.88, spans: [{ line: own, start: 0, end: own.text.length }] } : (boxes.name ?? latinName(ctx));
    if (n) fields.push(makeField("name", n));
  }

  // National id numbers with checksums.
  let country: string | undefined;
  const kr = ctx.speech === "ko" || /주민등록/.test(ctx.text) ? personNumber(ctx) : undefined;
  if (kr) {
    fields.push(makeField("idNumber", { value: kr.value, conf: kr.whole ? 0.93 : 0.82, spans: [personNoSpan(kr)] }));
    fields.push(makeField("birthDate", { value: kr.birth, conf: 0.93, spans: [personNoSpan(kr)] }));
    fields.push(makeField("sex", { value: kr.sex, conf: 0.93, spans: [personNoSpan(kr)] }));
    country = "KOR";
  }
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
  if (hk && !has("idNumber")) {
    fields.push(makeField("idNumber", hk));
    country = "HKG";
    const sex = ctx.body.map((line) => ({ line, m: /(?:男\s?M|女\s?F)(?![A-Za-z])/.exec(line.text) })).find((x) => x.m);
    if (sex) fields.push(makeField("sex", { value: sex.m![0].slice(-1), conf: 0.92, spans: [{ line: sex.line, start: sex.m!.index, end: sex.m!.index + sex.m![0].length }] }));
  }
  if (!has("idNumber") && mrz?.documentNumber) {
    fields.push(makeField("idNumber", { value: mrz.documentNumber, conf: mrz.checks.documentNumber ? 0.97 : 0.6, spans: locate(ctx, mrz.documentNumber, spans.first) }));
  }
  if (!has("idNumber")) {
    const n = best(labeled(ctx, ID_NUMBER_LABELS, (text, line, from) => {
      const r = idParser(/[A-Z0-9][A-Z0-9 -]{4,20}[A-Z0-9]/i)(text, line, from);
      if (!r || (r.value.match(/\d/g) ?? []).length < 4) return null;
      const v = r.value.split(/\s{2,}/)[0]!;
      // "19880809-00000" is the entry in the register of Ukraine, the number of the card stands behind "Документ №".
      if (ctx.script && datesIn(ctx, v).length) return null;
      // "ΑΒ0000417", "АА 000417": letters of the script belong to the number.
      const lead = (line.other && OWN_LEAD.exec(text.slice(from, r.start))?.[1]) || "";
      return { value: lead + v, start: r.start - lead.length, end: r.start + v.length };
    }, { below: ctx.script ? 2 : 1 })) ?? bareNumber(ctx, (k) => k >= 9);
    if (n) fields.push(makeField("idNumber", { ...n, conf: misread(n.value, ctx.now) ? 0.55 : Math.min(n.conf, 0.88) }));
    else {
      // The front of a German card has the number in its corner, without a title; so have the paper cards of Greece ("ΑΧ 000417").
      const form = ctx.speech === "it" ? ITALIAN_ID : /\b(?:personalausweis|aufenthaltstitel)\b/.test(ctx.folded) ? GERMAN_ID : /\bpermanent account number\b/.test(ctx.folded) ? INDIAN_TAX_ID : ctx.script === "grek" ? GREEK_ID : ctx.tongue === "ru" ? PENSION_ID : undefined;
      const line = form && ctx.body.slice(0, form === INDIAN_TAX_ID ? 12 : 6).find((l) => form.test(l.text));
      const m = line && form!.exec(line.text);
      if (m) fields.push(makeField("idNumber", { value: m[0], conf: 0.86, spans: [{ line, start: m.index, end: m.index + m[0].length }] }));
    }
  }

  if (!has("birthDate")) {
    if (mrz?.birthDate) fields.push(makeField("birthDate", { value: mrz.birthDate, conf: mrz.checks.birthDate ? 0.97 : 0.6, spans: spans.data ? [spans.data] : [] }));
    else pushDate(fields, ctx, "birthDate", DOB_LABELS);
  }
  if (!has("sex")) {
    const s = best(labeled(ctx, SEX_LABELS, sexParser(ctx.speech === "es" && placeOf(ctx.text) === "MX"), { below: 1 })) ?? bareSex(ctx);
    if (s) fields.push(makeField("sex", s));
    else if (mrz) fields.push(makeField("sex", { value: mrz.sex, conf: mrz.valid ? 0.95 : 0.75, spans: spans.data ? [spans.data] : [] }));
  }
  const address = boxes.address ?? korean.address ?? addressAfterLabel(ctx) ?? streetLines(ctx);
  if (address) fields.push(makeField("address", address));
  if (mrz?.expiryDate) fields.push(makeField("expiryDate", { value: mrz.expiryDate, conf: mrz.checks.expiryDate ? 0.97 : 0.6, spans: spans.data ? [spans.data] : [] }));
  else {
    const exp = findExpiry(ctx);
    const until = ctx.body.find((l) => /まで有効/.test(l.text) && datesIn(ctx, l.text).length);
    if (exp) fields.push(makeField("expiryDate", exp));
    else if (until) {
      const d = datesIn(ctx, until.text)[0]!;
      fields.push(makeField("expiryDate", { value: d.iso, conf: 0.9, spans: [{ line: until, start: d.start, end: d.end }] }));
    }
  }
  const issuer = best(labeled(ctx, ISSUER_LABELS, textParser({ max: 60 }), { below: 1 })) ?? korean.issuer;
  if (issuer) fields.push(makeField("issuer", { ...issuer, value: cleanName(issuer.value) }));
  else {
    // 「民國110年4月15日（北市）換發」, beside its label or behind it.
    const tw = country === "TWN" ? ctx.body.find((l) => /日\s*[（(][\u4e00-\u9fff]{1,6}[)）]/.test(l.text)) : undefined;
    if (tw) {
      const m = /(?<=日\s*)[（(]([\u4e00-\u9fff]{1,6})[)）]/.exec(tw.text)!;
      fields.push(makeField("issuer", { value: m[1]!, conf: 0.85, spans: [{ line: tw, start: m.index + 1, end: m.index + 1 + m[1]!.length }] }));
    }
  }
  if (mrz?.issuingCountry) country = mrz.issuingCountry;
  if (!country) {
    if (/中华人民共和国|居民身份证/.test(ctx.text)) country = "CHN";
    else if (/中華民國|國民身分證/.test(ctx.text)) country = "TWN";
    else if (/マイナンバー|個人番号カード|日本国/.test(ctx.text)) country = "JPN";
    else if (/주민등록증|대한민국/.test(ctx.text)) country = "KOR";
    else if (/香港[^\n]{0,8}身[份分][證证]|HONG KONG[A-Z ]*IDENTITY CARD/.test(ctx.text)) country = "HKG";
    else country = countryOf(ctx);
  }
  if (country) fields.push(makeField("country", { value: country, conf: mrz?.valid || fields.some((f) => f.key === "idNumber" && f.confidence >= 0.95) ? 0.95 : 0.86, spans: [] }));
  return fields;
}

/** "ΑΒ0000417", "АА 000417", "ВХЕ 000417": letters of the script that belong to the number behind them. */
const OWN_LEAD = /^[\s:.#№]*(\p{Lu}{1,3}[ -]?)$/u;
/** "5" is the title of a box at the beginning of a line, and nothing of the kind in "5 มิถุนายน 2567". */
const isBoxNumber = ({ line, start, end }: Span): boolean => /^\d$/.test(line.text.slice(start, end)) && /\S/.test(line.text.slice(0, start));

const GERMAN_ID = /(?<![A-Z0-9])(?=(?:[A-Z]*\d){4})[CFGHJKLMNPRTVWXYZ0-9]{9}(?![A-Z0-9])/;
/** "CA00000AA" in the corner of the electronic card, "AX 0000000" on the one of paper. */
const ITALIAN_ID = /(?<![A-Z0-9])(?:C[A-Z]\d{5}[A-Z]{2}|A[A-Z]\s?\d{7})(?![A-Z0-9])/;
const INDIAN_TAX_ID = /(?<![A-Z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Z0-9])/;
/** "000-000-004 17" on the green card, СНИЛС. */
const PENSION_ID = /(?<![\d-])\d{3}-\d{3}-\d{3}[ -]\d{2}(?![\d-])/;
const GREEK_ID = /^[Α-ΩA-Z]{1,2}[ -]?\d{6}(?=\s*$)/;

export function extractDriversLicense(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const mrz = findMrz(ctx.pages, { now: ctx.now });
  // Name: AAMVA "LN"/"FN" or numbered "1"/"2" (US & EU), CJK labels, MRZ.
  const korean: CardLines = ctx.speech === "ko" ? koreanCard(ctx) : {};
  const kr = ctx.speech === "ko" ? personNumber(ctx) : undefined;
  const krNumber = ctx.speech === "ko" ? ctx.body.map((line) => ({ line, m: /(?<![\d-])(?:\d{2}|[가-힣]{2})\s?-\s?\d{2}\s?-\s?\d{6}\s?-\s?\d{2}(?![\d-])/.exec(line.text) })).find((x) => x.m) : undefined;
  const cjk = cjkName(ctx) ?? korean.name;
  const boxes = numbered(ctx);
  if (cjk) fields.push(makeField("name", cjk));
  else if (boxes.name) fields.push(makeField("name", boxes.name));
  else if (mrz) fields.push(makeField("name", { value: mrzDisplayName(mrz), conf: mrz.valid ? 0.95 : 0.75, spans: [] }));
  else {
    const n = otherName(ctx) ?? latinName(ctx);
    if (n) fields.push(makeField("name", n));
  }
  const num = best(labeled(ctx, LICENSE_NO_LABELS, (text, line, from) => {
    const next = idParser(/(?:第\s*)?([A-Z0-9][A-Z0-9 -]{4,20}[A-Z0-9])/i, { group: 1 });
    for (let r = next(text, line, from); r; r = next(text, line, r.end)) {
      const v = r.value.split(/\s{2,}|\s+(?:exp|class|dob|iss)\b/i)[0]!;
      if ((v.match(/\d/g) ?? []).length < 4 || datesIn(ctx, v).length) continue;
      if (!ctx.script) return { value: v, start: r.start, end: r.start + v.length };
      // "2567 Issue Date" is no number; in "ВХЕ 000417" the letters of the script belong to it.
      if (/[a-z]{2}/.test(v)) continue;
      const lead = OWN_LEAD.exec(text.slice(from, r.start))?.[1] ?? "";
      return { value: lead + v, start: r.start - lead.length, end: r.start + v.length };
    }
    return null;
  }, { below: 1, exclude: /^\s*(?:dd|document discriminator)\b/ }).filter((f) => !ctx.script || !isBoxNumber(f.spans[0]!)));
  // The Japanese number stands between 「第」 and 「号」, that of Hong Kong is the one of the identity card.
  const jp = ctx.body.map((line) => ({ line, m: /第\s?(\d{12})\s?号/.exec(line.text) })).find((x) => x.m);
  const hk = hkId(ctx);
  if (krNumber) fields.push(makeField("licenseNumber", { value: krNumber.m![0].replace(/\s/g, ""), conf: 0.93, spans: [{ line: krNumber.line, start: krNumber.m!.index, end: krNumber.m!.index + krNumber.m![0].length }] }));
  else if (jp) fields.push(makeField("licenseNumber", { value: jp.m![1]!, conf: 0.93, spans: [{ line: jp.line, start: jp.m!.index, end: jp.m!.index + jp.m![0].length }] }));
  else if (hk) fields.push(makeField("licenseNumber", hk));
  else if (num) fields.push(makeField("licenseNumber", { ...num, conf: Math.min(num.conf, 0.9) }));
  else if (mrz?.documentNumber) fields.push(makeField("licenseNumber", { value: mrz.documentNumber, conf: mrz.checks.documentNumber ? 0.95 : 0.6, spans: [] }));
  if (mrz?.birthDate) fields.push(makeField("birthDate", { value: mrz.birthDate, conf: 0.95, spans: [] }));
  else if (kr) fields.push(makeField("birthDate", { value: kr.birth, conf: 0.92, spans: [personNoSpan(kr)] }));
  else if (!pushDate(fields, ctx, "birthDate", DOB_LABELS) && boxes.birthDate) fields.push(makeField("birthDate", boxes.birthDate));
  else if (!fields.some((f) => f.key === "birthDate")) {
    // 「昭和63年8月9日生」 has no title.
    const born = ctx.body.flatMap((line) => datesIn(ctx, line.text).filter((d) => birthDates(ctx).has(d.iso)).map((d) => ({ line, d })))[0];
    if (born) fields.push(makeField("birthDate", { value: born.d.iso, conf: 0.9, spans: [{ line: born.line, start: born.d.start, end: born.d.end }] }));
  }
  const exp = (ctx.speech === "ko" ? koreanRenewal(ctx) : undefined) ?? findExpiry(ctx);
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
  const krOffice = ctx.speech === "ko" ? ctx.body.map((line) => ({ line, m: /([가-힣]{2,4})(?:특별시|광역시|특별자치도|도)?\s?(?:남부|북부)?\s?경찰청장/.exec(line.text) })).find((x) => x.m) : undefined;
  if (krOffice) region = { value: krOffice.m![1]!, conf: 0.86, spans: [{ line: krOffice.line, start: krOffice.m!.index, end: krOffice.m!.index + krOffice.m![0].length }] };
  if (region) fields.push(makeField("region", region));
  const krClass = ctx.speech === "ko" ? ctx.body.map((line) => ({ line, m: /[12]\s?종\s?(?:보통|대형|소형|특수|원동기)(?:\s?\([^()]{1,8}\))?/.exec(line.text) })).find((x) => x.m) : undefined;
  const cls = krClass ? { value: krClass.m![0].replace(/\s/g, ""), conf: 0.9, spans: [{ line: krClass.line, start: krClass.m!.index, end: krClass.m!.index + krClass.m![0].length }] } : best(labeled(ctx, CLASS_LABELS, (text, _line, from) => {
    const many = ctx.speech && /^[\s:：.]*((?:AM|[ABCDEFGT][12]?E?|BTP|BSP|LCC|KA|KB)(?:[\s,/]+(?:AM|[ABCDEFGT][12]?E?|BTP|BSP|LCC|KA|KB))*)(?![A-Za-z\d])/.exec(text.slice(from));
    if (many) return { value: many[1]!, start: from + many[0].indexOf(many[1]!), end: from + many[0].length };
    const m = /^[\s:：.]*([A-Z]{1,3}\d?(?:\s*[,/]\s*[A-Z]{1,3}\d?)*|[\u4e00-\u9fff]{2,8}|[가-힣0-9 ]{2,10})/.exec(text.slice(from));
    return m && m[1]!.trim() ? { value: m[1]!.trim(), start: from + m.index + m[0].indexOf(m[1]!), end: from + m.index + m[0].length } : null;
  }, { below: ctx.speech ? 1 : 0, exclude: /class(?:ification)? of|dd\b/ }));
  if (cls) fields.push(makeField("class", cls));
  return fields;
}
