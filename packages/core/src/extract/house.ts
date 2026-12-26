/**
 * Who speaks on a paper in Korean, Spanish, Portuguese or Italian where no label says it: the school, the office, the clinic, the club
 * whose name begins a line ("Agrupamento de Escolas Protótipo"), stands in front of the verb ("La Escuela de Hostelería Prototipo
 * certifica que …") or at the foot (「견본초등학교장」), and the person who signs a receipt for the rent.
 */
import { cleanName, COMPANY_SUFFIX, isLabelText, type Ctx, type Found } from "./shared.ts";
import { isPersonName } from "./names.ts";
import { withoutKoreanTail } from "../util/hangul.ts";
import { linesBelow, type DocLine } from "../util/ocr.ts";
import { squash, titleCaseIfShouting } from "../util/text.ts";
import { isPaperTitle } from "../util/title.ts";

const SCHOOL =
  "ceip|c\\.e\\.i\\.p\\.|ies|cra|cepa|eb ?1|eb ?2,3|escola (?:basica|secundaria|estadual|municipal)|e\\.e\\.|istituto comprensivo|universidade?|universita|politecnico|colegio|escuela|escola|scuola|academia|accademia|instituto|istituto|liceo|agrupamento de escolas|centro (?:de|di) (?:formac|formaz|estudi|estud|ensenan|ensino|educac|istruzion)\\w*|centro educativo|ente (?:de|di) formaz\\w*|facultad|faculdade|facolta|conservatorio|jardim de infancia|guarderia|asilo nido";
const OFFICE =
  "ayuntamiento|ajuntament|concello|comune di|municipio (?:di|de)|provincia (?:di|de)|regione|prefettura|questura|prefeitura|camara municipal|junta de (?:freguesia|andalucia|extremadura|castilla)|secretaria (?:de|da|do|municipal|estadual)|ministerio|ministero|consejeria|diputacion|direccion (?:general|provincial)|direcao-geral|agencia|agenzia|autoridade|tribunale?|juzgado|registro civil|cartorio|camara de comercio|camera di commercio|seguridad social|seguranca social|gobierno de|governo d[eo]|xunta de|generalitat|servicio de salud";
const CLUB =
  "asociacion|associacao|associazione|fundacion|fundacao|fondazione|club|clube|circolo|federacion|federacao|federazione|comunidad de propietarios|condominio|cooperativa|cruz (?:roja|vermelha)|croce rossa|parroquia|paroquia|parrocchia|sindicato|sindacato|consorcio|consorzio|museo|museu|biblioteca";
const CLINIC =
  "hospital|ospedale|clinica|centro (?:medico|de salud|de saude|de especialidades|diagnostico|sanitario)|policlinic[oa]|poliambulatorio|ambulatorio|consultorio|unidade (?:basica )?de saude|u\\.?s\\.?f\\b\\.?|u\\.?b\\.?s\\b\\.?|studio (?:medico|dentistico)|laboratorio|azienda (?:sanitaria|ospedaliera|usl)|farmacia";
const begins = (words: string): RegExp => new RegExp(`^\\s*(?:(?:el|la|los|las|o|a|il|lo|le)\\s+|l['’]\\s?)?(?:(?:real|excmo\\.?|ilmo\\.?|nuevo|novo|nuovo)\\s+)?(?:${words})(?![a-z])`);
const ROMANCE = { any: begins([SCHOOL, OFFICE, CLUB, CLINIC].join("|")), clinic: begins(CLINIC) } as const;

/** Where the name ends and the sentence goes on: "… certifica que", "… comunica a las familias". */
const SAYS = /\s+(?:certific|hace[n]? constar|declar|atest|attest|dichiar|confier|confer|otorg|conced|expid|rilasci|inform|comunic|convoc|invit|agradec|ringrazi|solicit|recuerd|ricord|record|les? |vi |se |si |que |che )/;
/** … or the address and the numbers begin. */
const PLACE = /\s+[-–—·•|]\s+|,\s*(?=(?:con (?:sede|domicilio|cif|nif|c\.i\.f)|com sede|entidad|inscrit[oa]|iscritt[oa]|c\/|calle|avda?\.?|avenida|plaza|paseo|rua|largo|travessa|via|viale|piazza|corso|n[.º°]|\d))|\s+(?=(?:tel|telf|telefono|telefone|tfno|fax|c\.?i\.?f|n\.?i\.?f|c\.f|p\.? ?iva|cnpj|cod)\b)/;

/** Schools, offices, clinics and clubs as Korean names them; 「…장」 behind it is the one who heads them. */
const KOREAN =
  /(?:^|\s)((?:[가-힣A-Za-z0-9]{1,12}\s){0,2}?[가-힣A-Za-z0-9]{1,18}?\s?(?:초등학교|중학교|고등학교|대학교|대학원|유치원|어린이집|학원|교육원|연수원|협회|학회|연합회|재단|공단|공사|위원회|진흥원|연구원|연구소|센터|구청|시청|군청|도청|교육지원청|교육청|세무서|경찰서|관리사무소|입주자대표회의|도서관|박물관|미술관|체육관|복지관|문화원|은행|신협|농협|새마을금고|카드|사업소|우체국|법원|등기소|주민센터|복지센터|출장소|본부|병원|의원|보건소|약국|조합))장?(?=$|[\s(:,])/;
const KOREAN_CLINIC = /(?:병원|의원|클리닉|보건소|의료원|치과|약국)$/;
/** 「방과후학교 신청 안내」, 「학교 홈페이지」, 「가까운 약국」: no name. */
const NOT_KOREAN = /방과후|홈페이지|안내|신청|문의|제출|가까운|본교|귀교|소속|해당|입금|이체|계좌|(?:신용|체크|교통|선불|적립|법인|회원)카드|고객센터|콜센터|서비스센터|상담센터|^(?:학교|학원|병원|의원|약국|센터|은행)/;

/** 「결제계좌: 보기은행 0417-**-****88」: the bank of an account does not send the paper. (A telephone or tax number stands behind the one who does.) */
const ACCOUNT_BEHIND = /\*|(?<![\d-])(?!0\d{1,2}-\d{3,4}-\d{4}(?![\d-])|\d{3}-\d{2}-\d{5}(?![\d-]))\d{2,6}-\d{2,6}-\d{2,8}(?![\d-])/;

type Kind = keyof typeof ROMANCE;

/** The house that a line names, as far as its name goes. */
export function houseIn(ctx: Ctx, line: DocLine, kind: Kind = "any"): Found<string> | undefined {
  if (ctx.speech === "ko") {
    const m = KOREAN.exec(line.text);
    const name = m && squash(m[1]!);
    if (!name || NOT_KOREAN.test(name) || (kind === "clinic" && !KOREAN_CLINIC.test(name)) || /[.!?]\s*$|(?:니다|바랍니다|세요)/.test(line.text) || ACCOUNT_BEHIND.test(line.text)) return undefined;
    const start = m.index + m[0].indexOf(m[1]!);
    return { value: name, conf: 0.84, spans: [{ line, start, end: start + m[1]!.length }] };
  }
  const { folded, text } = line;
  if (!ctx.speech || !ROMANCE[kind].test(folded)) return undefined;
  // "Comunidad de Propietarios Calle Modelo, 8" is called after its house.
  const ofHouse = /^\s*(?:(?:la|el|il)\s+)?(?:comunidad de propietarios|condominio)\b/.test(folded);
  const cut = [SAYS.exec(folded)?.index, ofHouse ? undefined : PLACE.exec(folded)?.index].filter((i) => i !== undefined);
  const end = Math.min(folded.length, ...cut);
  const own = text.slice(0, end);
  const name = squash(own);
  // A name has more than its first word, and one of the others is a name, too. ("Hospital: …" and "Clínica general" are something else.)
  const words = name.split(" ").filter((w) => w.length > 2);
  if (words.length < 2 || !words.slice(1).some((w) => /^[«"“(]?\p{Lu}/u.test(w)) || name.length > 90 || /[:;!?]|\d{3}/.test(own) || (/\.\s*$/.test(own) && !COMPANY_SUFFIX.test(folded)) || isPaperTitle(name) || isLabelText(name)) return undefined;
  const from = /^\s*(?:(?:el|la|los|las|o|a|il|lo|le)\s+|l['’]\s?)/.exec(folded);
  const start = from && !/^\s*\p{Lu}{2}/u.test(text) ? from[0].length : text.length - text.trimStart().length;
  return { value: titleCaseIfShouting(cleanName(text.slice(start, end))), conf: 0.84, spans: [{ line, start, end }] };
}

/** The one that a paper is from: its head first, then who signs at the foot, then the line that says "… certifica que". */
export function houseOf(ctx: Ctx, kind: Kind = "any", skip?: DocLine): Found<string> | undefined {
  if (!ctx.speech) return undefined;
  const lines = ctx.body.filter((l) => l !== skip);
  const [head, foot] = [lines.slice(0, 5), lines.slice(-5).reverse()];
  // Korean letters are signed with the name of the school, and headed with a telephone number and the name of an office in it.
  for (const l of ctx.speech === "ko" ? [...foot, ...head, ...lines] : [...head, ...foot, ...lines.filter((x) => kind === "clinic" || SAYS.test(x.folded))]) {
    const found = houseIn(ctx, l, kind);
    if (found) return found;
  }
  return undefined;
}

const SIGNS_HERE =
  /^\s*(?:(?:fdo|firmado|firmato|assinado)\.?\s*(?:por|da)?\s*:?|(?:firma|assinatura)(?: d(?:el|a|o|ella|ello)\.? ?\w+)?\s*:?|(?:(?:el|la|o|a|il)\s+)?(?:arrendador|arrendadora|propietari[oa]|locador|locadora|senhori[oa]|locatore|locatrice|proprietari[oa]|recebedor|recebedora|perceptor|perceptora)\s*:?|_{4,}|영\s?수\s?인\s*:?|수\s?령\s?인\s*:?|임\s?대\s?인\s*:?)\s*/;
/** "Il sottoscritto Paolo Gallo, …", "Yo, Óscar Vidal Peña, …" */
const I_WHO_SIGN = /^\s*(?:il sottoscritto|la sottoscritta|yo,?|eu,?|el que suscribe,?|la que suscribe,?|o abaixo assinado,?)\s+(?:(?:d(?:on|ona|na|\.)|sr\.?a?|sig\.?(?:ra)?)\.?\s+)?/;
/** Up to where a name goes on. */
const NAME = /^(?:(?:D|Dña|Dª|Don|Doña|Sr|Sra|Sig|Sig\.ra)\.?\s+)?(\p{Lu}[\p{L}'’-]+(?:\s+(?:(?:de|del|da|do|dos|das|di|la)\s+)*\p{Lu}[\p{L}'’-]+){1,4})/u;

/** Who has the money, on a receipt that a person wrote out: below "El arrendador", behind "Fdo.:", under the line to sign on. */
export function signerOf(ctx: Ctx): Found<string> | undefined {
  if (!ctx.speech) return undefined;
  const nameAt = (line: DocLine, from: number, conf: number): Found<string> | undefined => {
    const rest = line.text.slice(from);
    const lead = rest.length - rest.trimStart().length;
    const korean = ctx.speech === "ko" ? withoutKoreanTail(rest) : undefined;
    const value = korean !== undefined ? (isPersonName(korean) ? korean : undefined) : NAME.exec(rest.trim())?.[1];
    if (!value || isLabelText(value)) return undefined;
    const start = from + lead + rest.trimStart().indexOf(value);
    return { value: titleCaseIfShouting(value), conf, spans: [{ line, start, end: start + value.length }] };
  };
  for (const line of [...ctx.body].reverse()) {
    const m = SIGNS_HERE.exec(line.folded);
    if (!m || m[0].trim() === "") continue;
    const found = nameAt(line, m[0].length, 0.86) ?? linesBelow(ctx.body, line, 2).map((l) => nameAt(l, SIGNS_HERE.exec(l.folded)?.[0].length ?? 0, 0.84)).find(Boolean);
    if (found) return found;
  }
  for (const line of ctx.body) {
    const m = I_WHO_SIGN.exec(line.folded);
    const found = m && nameAt(line, m[0].length, 0.84);
    if (found) return found;
  }
  // The line to sign on was not read, only the name below it.
  const last = ctx.body.slice(-3).reverse().find((l) => isPersonName(l.text));
  return last && nameAt(last, 0, 0.78);
}
