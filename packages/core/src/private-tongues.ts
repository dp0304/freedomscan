/**
 * Who somebody is on papers in Korean, Spanish, Portuguese and Italian, for blacking out (`private.ts`): names, numbers of cards and of the
 * tax office, addresses, telephones and days of birth. A name stands behind a title or beside it, behind a form of address, over an address or
 * between two parties of a contract; in the Romance languages a given name that everybody knows is enough. A box too many costs a tap, one that is
 * missing gives somebody away, so what may be a name is taken for one.
 */
import type { PrivateKind } from "./private.ts";
import type { OcrPage } from "./types.ts";
import { birthDates, COMPANY_SUFFIX, datesIn, isLabelText, labeled, labelRe, makeCtx, textParser, type Ctx, type Span } from "./extract/shared.ts";
import { isNobody } from "./extract/nobody.ts";
import { joinedSpans, joinLines } from "./extract/joined.ts";
import { readProse } from "./extract/prose.ts";
import { isKoreanName, mayBeKoreanName, withoutKoreanTail } from "./util/hangul.ts";
import { isPaperTitle } from "./util/title.ts";
import { fold1to1, squash } from "./util/text.ts";
import { linesBelow, pageText, type DocLine } from "./util/ocr.ts";
import { speechOf } from "./util/speech.ts";

export interface TonguePrivate {
  names: string[];
  /** Days somebody was born on, YYYY-MM-DD. */
  births: string[];
  ranges: { kind: PrivateKind; line: DocLine; start: number; end: number }[];
}

export function privateInTongues(pages: OcrPage[], now?: Date): TonguePrivate | undefined {
  // Papers in all other languages are done with here, before anything is read out of them.
  if (!speechOf(pages.map(pageText).join("\n"))) return undefined;
  const ctx = makeCtx({ pages, ...(now ? { now } : {}) });
  if (!ctx.speech) return undefined;
  const names = new Set(ctx.speech === "ko" ? koreanNames(ctx) : romanceNames(ctx));
  for (const p of readProse(ctx)?.parties ?? []) if (ctx.speech === "ko" ? isKoreanName(p.name) : !isFirm(p.name)) names.add(p.name);
  const births = new Set(birthDates(ctx));
  const told = bornInText(ctx);
  // (One that goes over the end of a line is hidden in two pieces, not with all that stands on both lines.)
  for (const d of told) if (d.spans.length === 1) births.add(d.iso);
  // "01 01 1990" on a card is a day only here: whoever looks for days in a text wants points or strokes between the numbers.
  const born = ctx.lines.flatMap((line) => datesIn(ctx, line.text).filter((d) => births.has(d.iso)).map((d) => ({ kind: "birth_date" as const, line, start: d.start, end: d.end })));
  return { names: [...names], births: [...births], ranges: [...numbers(ctx), ...addresses(ctx), ...born, ...told.flatMap((d) => d.spans.map((s) => ({ kind: "birth_date" as const, ...s })))] };
}

const BORN = /\b(?:nascid[oa]s?|nacid[oa]s?|nat[oa]) (?=[^;]{1,60}\d)/g;
/** "… nascida a 17 de abril de | 1992": the line ends in the middle of the day. 「오하늘 (1992.04.17)」: behind a name no word is needed. */
function bornInText(ctx: Ctx): { iso: string; spans: Span[] }[] {
  const j = joinLines(ctx.body);
  const year = +(ctx.now ?? new Date()).toISOString().slice(0, 4);
  const days = datesIn(ctx, j.text).filter((d) => d.precision === "day" && +d.iso.slice(0, 4) < year);
  if (ctx.speech === "ko") return days.filter((d) => /(?:^|\s)[가-힣]{2,4}\s*[(（]\s*$/.test(j.text.slice(0, d.start)) && /^\s*[)）,]/.test(j.text.slice(d.end)) && mayBeKoreanName(/([가-힣]{2,4})\s*[(（]\s*$/.exec(j.text.slice(0, d.start))![1]!)).map((d) => ({ iso: d.iso, spans: joinedSpans(j, d.start, d.end) }));
  return [...j.folded.matchAll(BORN)].flatMap((m) => {
    const d = days.find((x) => x.start >= m.index + m[0].length && x.start - m.index - m[0].length < 70);
    return d ? [{ iso: d.iso, spans: joinedSpans(j, d.start, d.end) }] : [];
  });
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const KO_NAME_LABELS = labelRe([
  "환자의 성명", "환자 성명", "환자성명", "환자명", "처방 의료인의 성명", "의사 성명", "보호자 성명", "보호자", "성명", "이름", "성함", "예금주", "고객명", "고객성명", "가입자명", "가입자", "계약자", "보험계약자", "피보험자", "수익자", "대표자(성명)", "대표자", "대표이사", "대표", "담당자", "담당의", "주치의",
  "임대인", "임차인", "매도인", "매수인", "근로자", "사업주", "사원명", "직원명", "소득자", "신청인", "신고인", "세대주", "세대주명", "입주자", "입주자명", "사용자", "사용자명", "수용가", "회원명", "주문자", "주문자명", "구매자", "구매자명", "예약자", "예약자명", "투숙객", "탑승자", "승객명", "소유자", "운전자", "수신", "받는분", "받는 분", "받는사람", "보내는분", "수취인", "카드소유자", "납세자", "납세자명", "납부자", "납부자명", "학생명", "교사", "담임",
  "원아명", "원아", "아동명", "자녀명", "학부모", "발신", "발신인", "보내는사람", "보내는 사람", "신청자", "신청자명", "작성자", "수령인",
]);
/** 「김서연 고객님」, 「이도윤 님,」, 「한지우 (인)」, 「이도윤 귀하」 */
const KO_CALLED = /(?<![가-힣])([가-힣]{2,4})\s*(?=고객님|님(?![가-힣])|귀하|씨(?![가-힣])|선생님|[(（]\s*(?:인|印|서명|날인|직인|[\u4e00-\u9fff]{2,4})\s*[)）])/g;
const KO_CARD = /주민등록증|운전면허증|외국인등록증|학생증|신분증|사원증/;

/** Every line, and the text of the pages with its paragraphs: "Dña. Lucía Moreno | Vidal" is whole there. */
const texts = (ctx: Ctx): Set<string> => new Set([...ctx.body.map((l) => l.text), ...ctx.pages.flatMap((p) => (p.text ?? "").split(/[\n\t]/))].filter((t) => t.trim().length > 2));

function koreanNames(ctx: Ctx): string[] {
  const out: string[] = [];
  const take = (s: string): void => {
    const name = withoutKoreanTail(s);
    if (isKoreanName(name)) out.push(name);
  };
  /** Behind 「성명」 anything of that length is a name, also one that few people have. */
  const taken = (s: string): void => {
    const name = withoutKoreanTail(s);
    if (mayBeKoreanName(name) && !isLabelText(name)) out.push(name);
  };
  // What stands behind the title up to the next word: 「성명 : 김서연 사번 : 00417」, 「대표자 한지우」.
  const first = textParser({ max: 60 });
  for (const f of labeled(ctx, KO_NAME_LABELS, (text, line, from) => {
    const v = first(text, line, from);
    const m = v && /^\s*([가-힣]{2,4})(?![가-힣])/.exec(line.text.slice(v.start));
    return m && mayBeKoreanName(m[1]!) && !isLabelText(m[1]!) ? { value: m[1]!, start: v.start + m[0].length - m[1]!.length, end: v.start + m[0].length } : null;
  }, { below: 1 })) (/성\s?명|이름|예금주|고객명/.test(f.spans[0]!.line.text) ? taken : take)(f.value);
  for (const text of texts(ctx)) {
    for (const m of text.matchAll(KO_CALLED)) taken(m[1]!);
    // 「김서연(이하 “근로자”라 함)」
    for (const m of text.matchAll(/(?<![가-힣])([가-힣]{2,4})\s*[(（]\s*이하/g)) taken(m[1]!);
    for (const m of text.matchAll(/(?:성\s?명|이\s?름|예금주)\s*[:：]?\s*([가-힣]{2,4})(?![가-힣])/g)) taken(m[1]!);
    // 「3학년 2반 강민서」
    for (const m of text.matchAll(/\d\s?(?:학년|반|번)\s+([가-힣]{2,4})(?![가-힣])/g)) take(m[1]!);
  }
  for (const line of ctx.body) {
    // Several titles in one line: 「사업자번호 : 000-… 대표 : 한지우」, 「대표이사 한지우」
    for (const m of line.text.matchAll(/(?:성\s?명|이름|대표(?:자|이사)?|예금주|담당자?|임대인|임차인|환자|의사|보호자|신청인|계약자)\s*[:：]?\s*([가-힣]{2,4})(?![가-힣])/g)) take(m[1]!);
  }
  // On a card, or beside a number of a person, a name has no title.
  if (KO_CARD.test(ctx.text)) for (const line of ctx.body) if (/^[가-힣]{2,4}(?:\s*[(（].*)?$/.test(line.text.trim()) && !isLabelText(line.text) && !isPaperTitle(line.text)) taken(line.text);
  // 「월세 한지우」 among the bookings of an account: whom money went to.
  if (/거래\s?내역|입출금\s?내역|이월잔액/.test(ctx.text)) for (const line of ctx.body) for (const m of line.text.matchAll(/(?<![가-힣])([가-힣]{3})(?![가-힣])/g)) if (!isLabelText(m[1]!)) take(m[1]!);
  // 「김 서 연　영업팀 / 대리」 on a business card: the line that begins with a name of three syllables, where a telephone and a job stand.
  if (/@|010-/.test(ctx.text) && ctx.body.length <= 14) for (const line of ctx.body) {
    const m = /^\s*([가-힣]{3})(?=\s|$)/.exec(line.text);
    if (m && !isLabelText(m[1]!)) take(m[1]!);
  }
  return out;
}

const ROMANCE_NAME_LABELS = labelRe([
  "nombre completo", "nombre y apellidos", "apellidos y nombre", "nombre", "titular del contrato", "titular de la cuenta", "titular", "paciente", "asegurado", "asegurada", "tomador del seguro", "tomador", "beneficiario", "arrendador", "arrendadora", "arrendatario", "arrendataria", "trabajador", "trabajadora", "trabajador/a", "empleado", "empleada", "cliente", "destinatario", "remitente", "a nombre de", "representante", "firmado", "firma", "conductor", "propietario", "propietaria", "medico", "conyuge", "hijo", "alumno", "alumna",
  "nome completo", "nome do funcionario", "nome", "funcionario", "funcionaria", "utente", "segurado", "segurada", "tomador do seguro", "senhorio", "senhoria", "inquilino", "inquilina", "locador", "locadora", "locatario", "locataria", "empregado", "empregada", "trabalhador", "trabalhadora", "pagador", "adquirente", "responsavel", "condutor", "aluno", "aluna", "responsavel pelas informacoes",
  "nome e cognome", "cognome e nome", "intestatario", "intestato a", "titolare", "paziente", "contraente", "assicurato", "assicurata", "dipendente", "lavoratore", "lavoratrice", "locatore", "locatrice", "conduttore", "conduttrice", "destinatario", "mittente", "conducente", "alunno", "alunna", "firmatario",
]);
/** On cards each part of the name has a box of its own. */
const PART_LABELS = labelRe(["apellidos", "apellido", "primer apellido", "segundo apellido", "nombre", "nombres", "apelido[s]", "apelidos", "apelido", "sobrenome", "nome[s]", "nome proprio", "nomes", "nome", "cognome", "surname", "given names", "given name[s]", "given name", "name"]);
const TITLE_OF_PERSON = "(?:(?:D|Dña|Sr|Sra|Srta|Sres|Exmo|Exma|Sig|Gent|Egr|Dott|Dr|Dra|Ing|Avv|Prof|Profa|Lic)\\.(?:\\s?(?:ssa|ra|na|ma|mo|ª))?|(?:Dª|Dña|Don|Doña|Senhora?|Señora?|Signora?|Dottoressa|Dottore|Doctora?|Doutora?|Dra?|Sra?)(?=\\s))";
const WORD = "\\p{Lu}[\\p{L}'’-]+";
const RUN = `${WORD}(?:\\s+(?:(?:de|del|de la|de los|da|das|do|dos|di|della|la|e|y)\\s+)?${WORD}){0,4}`;
const CALLED = new RegExp(`(?<![\\p{L}])${TITLE_OF_PERSON}\\s*(?:${TITLE_OF_PERSON}\\s*)?(${RUN})`, "gu");
const NAME_ALONE = new RegExp(`^${RUN}$`, "u");

/** Given names that most people in Spain, Latin America, Portugal, Brazil and Italy have: with one of them in it a line is somebody's name. */
const GIVEN = new Set(
  `maria jose antonio juan manuel francisco luis javier carlos miguel angel lucia elena marta ana andres tomas laura carmen pablo sergio paula sara daniel david jorge alberto rafael pedro raul alba sofia isabel cristina rosa pilar teresa patricia rocio andrea diego fernando fernanda guadalupe alejandro alejandra ricardo eduardo roberto monica silvia raquel nuria beatriz irene julia claudia alicia victoria gloria dolores mercedes concepcion josefa jesus ramon enrique vicente ignacio alfonso adrian ivan ruben oscar hugo mateo martin leo alvaro marcos nicolas gabriel gabriela valentina camila mariana ximena regina renata leticia veronica norma margarita juana yolanda arturo hector gerardo gustavo guillermo cesar julio mario esteban emilio felipe ernesto rodrigo santiago sebastian emiliano leonardo
joao paulo lucas luiz luiza marcos bruno thiago tiago mateus rui duarte goncalo nuno hugo vasco henrique ines catarina joana marcia juliana adriana aline vanessa fabio andre antonia francisca sandra sonia susana helena larissa leticia amanda bruna jessica luana rafaela vitor vinicius caio otavio murilo cauã davi heitor manuela matilde carolina margarida simone regina edson wagner marcelo mauricio sergio
marco giulia luca anna paolo tommaso giuseppe giovanni francesco mario luigi alessandro matteo lorenzo davide simone federico riccardo stefano chiara francesca martina valentina silvia paola angela giorgia alice elisa federica giovanna roberta daniela salvatore vincenzo domenico pietro michele enrico claudio massimo nicola emanuele alessandra barbara cinzia donatella emma aurora ginevra greta noemi beatrice ilaria serena sabrina monica cristian christian gabriele edoardo filippo samuele diego alessio daniele giacomo leonardo antonella caterina lucia rita teresa carla giuliana ornella
sandro maurizio fabrizio gianluca gianni carlo renato luciano enzo franco eleonora valeria simona loredana patrizia concetta vittoria camilla arianna victor joaquin gonzalo samuel agustin julian lorena natalia eva esther noelia miriam rebeca lidia celia olga paulina filipa mafalda leonor afonso guilherme isabela yasmin livia cecilia sueli marli celso elaine eliane fabiana flavia flavio geraldo gilberto helio jaqueline leandro marcela nelson neusa osvaldo priscila raimundo raimunda reginaldo renan rogerio ronaldo rosangela rubens sebastiao severino silvana solange tania terezinha thais valdir vera viviane tatiana debora
ramiro facundo matias nestor mauro iker unai aitor hernan nerea ainhoa leire amaia itziar jimena ramona encarnacion montserrat inmaculada jacinto anselmo abel ismael octavio jaime viviana xavier telmo artur edgar gaspar gracinda judite lurdes madalena marisa micaela olivia palmira salome silvio simao soraia telma valdemar wilson zelia assunta cosimo dario ettore eugenio fausto gaetano gennaro gino giorgio graziella jacopo letizia marcella mariangela massimiliano mattia michela mirella nadia raffaele raffaella rocco romina rosanna stefania tiziana umberto vito walter bernardo agustina carlota mireia oriol jordi iago xoan brais uxia anxo iratxe koldo gorka maite
`.split(/\s+/),
);
/** Words with a capital that make a street, an office, a firm or a saint of what follows. */
const NOT_OF_PERSON =
  /\b(?:calle|c|avenida|avda|av|plaza|paseo|carrera|camino|via|viale|piazza|corso|largo|vicolo|rua|r|travessa|praca|estrada|alameda|san|santa|santo|sao|colegio|escuela|escola|scuola|instituto|istituto|hospital|ospedale|clinica|farmacia|restaurante|ristorante|trattoria|bar|cafe|hotel|banco|banca|universidad|universidade|universita|fundacion|fundacao|fondazione|parque|estacion|edificio|condominio|residencial|villa|barrio|colonia|ciudad|cidade|citta|comune|ayuntamiento|camara|supermercad\w*|carpinteria|falegnameria)\b/;
/** Words that stand with capitals on forms and are nobody. */
const FORM_WORD =
  /^(?:nombre|nombres|apellido|apellidos|nome|nomes|apelido|apelidos|sobrenome|cognome|arrendador|arrendadora|arrendatario|arrendataria|inquilino|inquilina|senhorio|senhoria|locador|locadora|locatario|locataria|locatore|locatrice|conduttore|conduttrice|trabajador|trabajadora|trabalhador|trabalhadora|lavoratore|lavoratrice|concede|locazione|contribuente|fecha|data|numero|calle|rua|via|total|importe|importo|valor|factura|fatura|fattura|contrato|contratto|periodo|codigo|codice|cliente|titular|firma|sello|domicilio|direccion|telefono|correo|email|banco|banca|cuenta|conta|conto|pago|forma|condiciones|condicoes|condizioni|declaro|dichiaro|observaciones|notas|note|servicio|servicos|servizio|empresa|azienda|sociedad|departamento|seccion|unidad|nacional|general|generale|publico|publica|registro|municipal|estado|ministerio|republica|repubblica|reino|union|europea|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|janeiro|fevereiro|maio|junho|julho|setembro|outubro|novembro|dezembro|gennaio|febbraio|aprile|maggio|giugno|luglio|settembre|ottobre|novembre|dicembre)$/;

const FIRM_FORM = /(?<![a-z])(?:ltda|lda|unipessoal|eireli|s\.?\s?l\.?(?:\s?u\.?)?|s\.?\s?a\.?(?:\s?[us]\.?)?|s\.?\s?r\.?\s?l\.?|s\.?\s?p\.?\s?a\.?|s\.?\s?n\.?\s?c\.?|s\.?\s?c\.?|e\.?\s?s\.?\s?p\.?)(?![a-z])/;
const GREETING = new RegExp(`^\\s*(?:Hola|Ol[áa]|Ciao|Gentile|Car[oa]|Querid[oa]|Estimad[oa]|Prezad[oa]|Egregi[oa]|Buenos días|Bom dia)\\s*,?\\s+(?:${TITLE_OF_PERSON}\\s*)*(${WORD}(?:\\s+${WORD}){0,3})\\s*[,:!.]?\\s*$`, "u");
/** What somebody is: under a signature, on a business card. */
const OF_PERSON =
  /(?<![a-z])(?:director|directora|diretor|diretora|direttore|direttrice|gerente|jef[ea]|chefe|responsable|responsavel|responsabile|secretari[oa]|segretari[oa]|president[ea]|instructora?|instrutora?|istruttore|istruttrice|profesora?|professora?|docente|coordinadora?|coordenadora?|administradora?|amministratore|tecnic[oa]|ufficiale|funzionari[oa]|dirigente|sindaco|alcalde|alcaldesa|notari[oa]|notaio|abogad[oa]|advogad[oa]|avvocato|medic[oa]|colegiad[oa]|crm|enfermeir[oa]|enfermer[oa]|traductora?|tradutora?|traduttore|traduttrice|arquitect[oa]|arquitet[oa]|architetto|ingenier[oa]|engenheir[oa]|ingegnere|consultora?|consulente|asesora?|comercial|vendite|vendas|ventas|firmado|firma|assinatura|assinado)(?![a-z])/;
/** "Certificamos que", "CERTIFICA CHE", "Exma. Senhora", "Gent.ma Sig.ra", "Facturar a:" */
const ASKS_WHO = /(?:\b(?:que|che|a favor de|facturar a|conferido a|conferito a|otorgado a|spett\.le)|^\W*(?:ex\.?m[oa]s?\.?\s?(?:\(?[as]?\)?\.?\s?)?(?:senhora?s?|sr\.?a?\.?)|gent\.m[oa]\s?sig\.?(?:ra)?|egr\.? sig\.?|sr\.?\s?d\.|senora?|senhora?|señora?))\s*[:,.]?\s*$/;

/** The line right over this one, where it begins at the same edge or stands on the same axis. */
function above(ctx: Ctx, line: DocLine): DocLine | undefined {
  const box = line.box!;
  const h = box[3] - box[1];
  return ctx.body.find((l) => l !== line && l.box && l.page === line.page && box[1] - l.box[3] > -0.4 * h && box[1] - l.box[3] < 1.8 * h && (Math.abs(l.box[0] - box[0]) < 0.02 || Math.abs(l.box[0] + l.box[2] - box[0] - box[2]) < 0.04));
}

const isFirm = (s: string): boolean => FIRM_FORM.test(fold1to1(s)) || COMPANY_SUFFIX.test(fold1to1(s)) || NOT_OF_PERSON.test(fold1to1(s)) || /\d/.test(s);
const wordsOf = (s: string): string[] => fold1to1(s).split(/[^a-z]+/).filter(Boolean);
const hasGiven = (s: string): boolean => wordsOf(s).some((w) => GIVEN.has(w));

function romanceNames(ctx: Ctx): string[] {
  const out = new Set<string>();
  /** `called`: "Dott. Sandro Villa" is a person, though a villa is a house. */
  const take = (raw: string, min = 2, called = false): void => {
    const s = squash(raw).replace(/[\s,.;:]+$/, "");
    const words = s.split(/\s+/);
    if (/^(?:el|la|los|las|o|a|os|as|il|lo|gli|le|i)\s/i.test(s)) return;
    if (words.length < min || words.length > 7 || (called && hasGiven(s) ? FIRM_FORM.test(fold1to1(s)) || /\d/.test(s) : isFirm(s)) || isLabelText(s) || (words.length > 1 && isPaperTitle(s)) || wordsOf(s).some((w) => FORM_WORD.test(w)) || (min > 1 && isNobody(s))) return;
    out.add(s);
  };
  const name = textParser({ max: 70 });
  const behind = new RegExp(`^(?:${TITLE_OF_PERSON}\\s*)*(${WORD}(?:,?\\s+(?:(?:de|del|de la|da|das|do|dos|di|la|e|y)\\s+)?${WORD}){1,5})`, "u");
  for (const f of labeled(ctx, ROMANCE_NAME_LABELS, (text, line, from) => {
    const v = name(text, line, from);
    const m = v && behind.exec(v.value);
    // ("Comercial Modelo S.A. de C.V." goes on behind what looks like a name.)
    return m && !isFirm(m[1]!) && !FIRM_FORM.test(fold1to1(v.value.slice(m[0].length, m[0].length + 14))) ? { value: m[1]!, start: v.start + m[0].length - m[1]!.length, end: v.start + m[0].length } : null;
  }, { below: 1, exclude: /razon social|nome empresarial|nome \/ razao|ragione sociale|nombre comercial|denominac|nome da empresa/ })) take(f.value);
  // The parts of a name on a card, as they are printed; a card has few lines.
  if (ctx.body.length <= 40 && /apellid|apelido|cognome|sobrenome|patente di guida|permiso de condu|carta de conducao|carteira nacional|cartao de cidadao|credencial para votar|passaporte|pasaporte|passaporto/.test(ctx.folded))
    for (const f of labeled(ctx, PART_LABELS, name, { below: 1 })) if (NAME_ALONE.test(f.value) && f.value.split(/\s+/).length <= 5) take(f.value, 1);
  const mail = /([\w.+-]+)@[\w.-]+/.exec(ctx.folded)?.[1] ?? "";
  for (const [i, line] of ctx.body.entries()) {
    // "Hola, Javier:", "Gentile Giulia,"
    const greeted = GREETING.exec(line.text);
    if (greeted) take(greeted[1]!, 1);
    // A line that is somebody's name: over an address, over what they are, at the foot of a letter.
    const t = squash(line.text);
    const alone = NAME_ALONE.test(t) && t.split(/\s+/).length >= 2 && !isFirm(t);
    const [over, under] = [line.box ? above(ctx, line) : ctx.body[i - 1], line.box ? linesBelow(ctx.body, line, 1)[0] : ctx.body[i + 1]];
    // … or under "Exma. Senhora", "Certificamos que", beside a job, or like the address for mail.
    const beside = [over, under].some((l) => l !== undefined && l.text.length <= 48 && OF_PERSON.test(l.folded));
    if (alone && (hasGiven(t) || beside || (under !== undefined && new RegExp(STREET.source).test(under.folded)) || (over !== undefined && ASKS_WHO.test(over.folded)) || wordsOf(t).some((w) => w.length > 3 && mail.includes(w)))) take(t);
    // "Moreno Vidal, Lucía"
    const turned = /^(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){0,2}),\s+(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)?)$/u.exec(t);
    if (turned && hasGiven(turned[2]!)) take(t);
  }
  // Anywhere in a sentence: "… que Dña. Lucía Moreno Vidal", "Rosa Martins". A given name, and one or more words with a capital behind it.
  for (const text of texts(ctx)) for (const m of text.matchAll(CALLED)) if (m[1]!.split(/\s+/).length > 1 || hasGiven(m[1]!)) take(m[1]!, 2, true);
  for (const text of texts(ctx)) for (const m of text.matchAll(new RegExp(`(?<![\\p{L}'’-])${WORD}(?:\\s+(?:(?:de|del|de la|da|das|do|dos|di)\\s+)?${WORD}){1,4}`, "gu"))) {
    const before = fold1to1(text.slice(Math.max(0, m.index - 14), m.index));
    if (/(?:\b(?:calle|c\/|avenida|avda\.?|av\.|plaza|via|viale|piazza|corso|rua|travessa|praca|largo)\s*)$/.test(before) || FIRM_FORM.test(fold1to1(text.slice(m.index + m[0].length, m.index + m[0].length + 12)))) continue;
    const words = m[0].split(/\s+/);
    // "La Arrendataria Lucía Moreno Vidal": the name begins with the given name.
    const at = words.findIndex((w) => GIVEN.has(fold1to1(w)));
    if (at < 0) continue;
    const own = at === 0 || at === words.length - 1 ? words : words.slice(at);
    if (own.length >= 2) take(own.join(" "));
  }
  return [...out];
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

type Rule = [PrivateKind, RegExp];
const KO_NUMBERS: Rule[] = [
  ["id_number", /(?<![\d-])\d{6}\s?[-–—]\s?[1-8][\d*●•xX○]{6}(?![\d-])/g],
  ["id_number", /(?<![\d-])(?:\d{2}|[가-힣]{2})\s?-\s?\d{2}\s?-\s?\d{6}\s?-\s?\d{2}(?![\d-])/g],
  ["passport_number", /(?<![A-Z\d])[MSRGD](?:\d{8}|\d{3}[A-Z]\d{4})(?![A-Z\d])/g],
  ["bank_account", /(?<=(?:계좌\s?번호|계좌|입금계좌)\s*[:：]?\s*(?:[가-힣]{2,8}\s*)?)\d[\d-]{8,20}\d/g],
  // Three groups or four, as every bank writes them: 000-000000-00-417.
  ["bank_account", /(?<![\d-])(?!(?:19|20)\d\d-[01]\d-[0-3]\d(?!\d)|\d{3}-\d{2}-\d{5}(?!\d)|0\d{1,2}-\d{3,4}-\d{4}(?!\d))\d{3,6}-\d{2,6}-\d{2,6}(?:-\d{1,3})?(?![\d-])/g],
  ["phone", /(?<![\d-])(?:\+82[\s-]?)?0?1[016789][-.\s]?(?:\d{3,4}|\*{3,4})[-.\s]?\d{4}(?![\d-])/g],
  ["phone", /(?<![\d-])0(?:2|[3-6]\d|70|50\d)[-.)\s]\s?\d{3,4}[-.\s]\d{4}(?![\d-])/g],
  ["credit_card", /(?<![\d-])\d{4}[\s_-][\d*]{4}[\s_-][\d*]{4}[\s_-][\d*]{3,4}(?![\d-])/g],
];
const ROMANCE_NUMBERS: Rule[] = [
  // DNI, NIE, codice fiscale, CPF, RG, cartão de cidadão, CURP, clave de elector, RFC of a person
  ["id_number", /(?<![A-Z\d])\d{8}\s?-?\s?[A-HJ-NP-TV-Z](?![A-Z\d])/g],
  ["id_number", /(?<![A-Z\d])\d{1,2}\.\d{3}\.\d{3}\s?-?\s?[A-HJ-NP-TV-Z](?![A-Z\d])/g],
  ["id_number", /(?<![A-Z\d])[XYZ]\s?-?\s?\d{7}\s?-?\s?[A-Z](?![A-Z\d])/g],
  ["id_number", /(?<![A-Z\d])[A-Z]{6}[\dLMNP-V]{2}[A-EHLMPRST][\dLMNP-V]{2}[A-Z][\dLMNP-V]{3}[A-Z](?![A-Z\d])/g],
  ["id_number", /(?<![\d.])\d{3}\s?\.\s?\d{3}\s?\.\s?\d{3}\s?-\s?\d{2}(?!\d)/g],
  ["id_number", /(?<![\d.])[\d*]{3}\.\d{3}\.\d{3}-[\d*]{2}(?!\d)/g],
  ["id_number", /(?<![\d.])\d{1,2}\.\d{3}\.\d{3}-[\dXx](?!\d)/g],
  ["id_number", /(?<!\d)\d{8}\s?\d\s?[A-Z]{2}\d(?![A-Z\d])/g],
  ["id_number", /(?<![A-Z\d])[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z\d]\d(?![A-Z\d])/g],
  ["id_number", /(?<![A-Z\d])[A-Z]{6}\d{8}[HM]\d{3}(?![A-Z\d])/g],
  ["id_number", /(?<![A-Z\d])[A-Z]{4}\d{6}[A-Z\d]{3}(?![A-Z\d])/g],
  ["id_number", /(?<![A-Z\d])C[A-Z]\d{5}[A-Z]{2}(?![A-Z\d])/g],
  ["id_number", /(?<![A-Z\d])U1[A-Z\d]{7}[A-Z](?![A-Z\d])/g],
];
const PHONES: Record<"es" | "pt" | "it", Rule[]> = {
  es: [
    ["phone", /(?<![\d.,-])(?:\+34[\s.-]?)?[6-9]\d{2}[\s.-]\d{3}[\s.-]\d{3}(?![\d.,])/g],
    ["phone", /(?<![\d.,-])(?:\+34[\s.-]?)?[6-9]\d{2}[\s.-]\d{2}[\s.-]\d{2}[\s.-]\d{2}(?![\d.,])/g],
    ["phone", /(?<![\d.,-])(?:\+5[2-9]\d?[\s.-]?)?\(?\d{2,3}\)?[\s.-]\d{3,4}[\s.-]\d{4}(?![\d.,-])/g],
  ],
  pt: [
    ["phone", /(?<![\d.,-])(?:\+351[\s.-]?)?[29]\d{2}[\s.-]\d{3}[\s.-]\d{3}(?![\d.,])/g],
    ["phone", /(?<!\d)(?:\+55\s?)?\(\d{2}\)\s?9?\s?\d{4}[-\s]?\d{4}(?!\d)/g],
    ["phone", /(?<![\d.,-])(?:\+55\s?)?\d{2}\s9?\d{4}-\d{4}(?!\d)/g],
  ],
  it: [["phone", /(?<![\d.,/-])(?:\+39[\s.-]?)?(?:3\d{2}[\s.-]?\d{3}[\s.-]?\d{3,4}|0\d{1,3}[\s.-]\d{3,4}[\s.-]?\d{3,4})(?![\d.,/])/g]],
};
/** Behind these a number is somebody's, whatever it looks like. The one of a firm has other titles, or a letter in front. */
const NUMBER_TITLES = labelRe([
  "dni", "nie", "nif", "contribuinte", "contribuinte n", "nº de contribuinte", "cartao de cidadao n.º", "cartao de cidadao", "cc n.º", "bilhete de identidade", "documento de identidad", "numero de documento", "nº documento", "n.º documento", "clave de elector", "curp", "rg", "doc. identidade", "nº registro", "n° registro", "cnh", "pis", "nis", "niss", "seguridad social", "nº afiliacion s.s.", "nº afiliacion", "numero de afiliacion", "nº ss", "seguranca social n.º", "tarjeta sanitaria", "nhc", "historia clinica", "numero utente", "codice fiscale", "c.f.", "carta d'identita n.", "carta di identita n", "patente n", "numero documento", "passaporto n", "pasaporte n", "passaporte nº", "n. accettazione",
]);

function numbers(ctx: Ctx): TonguePrivate["ranges"] {
  const out: TonguePrivate["ranges"] = [];
  const rules = ctx.speech === "ko" ? KO_NUMBERS : [...ROMANCE_NUMBERS, ...PHONES[ctx.speech!]];
  for (const line of ctx.lines) for (const [kind, re] of rules) for (const m of line.text.matchAll(re)) out.push({ kind, line, start: m.index, end: m.index + m[0].length });
  if (ctx.speech !== "ko") for (const f of labeled(ctx, NUMBER_TITLES, (text, _line, from) => {
    // (A00004176 and B12345674 are firms.)
    const m = /^[\s:.#nº°-]*((?:[A-Z]{1,3}[ -]?)?\d[\d .-]{3,20}[\dA-Z](?:[ -]?[A-Z]{1,2}\d?)?)(?![A-Za-z\d])/.exec(text.slice(from));
    return m && !/^[ABCDEFGHJUV]-?\d{8}$/.test(m[1]!) && m[1]!.replace(/\D/g, "").length >= 5 && !/^\d{2}[ .-]\d{2}[ .-]\d{4}$/.test(m[1]!) ? { value: m[1]!, start: from + m[0].length - m[1]!.length, end: from + m[0].length } : null;
  }, { below: 1 })) {
    const at = f.spans.at(-1)!;
    // "500000000" is the firm, "999999990" the person: only what is said tells. Behind "NIF" of a firm stands the firm.
    out.push({ kind: "id_number", line: at.line, start: at.start, end: at.end });
  }
  // "…, NIF 999999990, residente na …": within a sentence, and more than once in a line.
  if (ctx.speech === "pt") for (const line of ctx.lines) for (const m of line.text.matchAll(/\b(?:NIF|contribuinte|CC|C\.C\.|BI)\b\s*(?:n\.?[º°o]?\s*)?:?\s*(\d{9}|\d{3} \d{3} \d{3}|\d{8}\s?\d\s?[A-Z]{2}\d)(?!\d)/gi)) out.push({ kind: "id_number", line, start: m.index + m[0].length - m[1]!.length, end: m.index + m[0].length });
  // Accounts behind their titles; an IBAN is known by itself.
  if (ctx.speech !== "ko") for (const line of ctx.lines) for (const m of line.text.matchAll(/(?:cuenta|conta|conto(?: corrente)?|clabe)\s*(?:n[.º°o]*|numero|num\.)?\s*[:.]?\s*(\d[\d -]{5,24}\d)/gi)) out.push({ kind: "bank_account", line, start: m.index + m[0].length - m[1]!.length, end: m.index + m[0].length });
  return out;
}

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------

/** "Calle Ejemplo, 45", "Rua da Amostra, 45", "Via Campione 45", "C/ Mayor 12", "C MUESTRA 417": on accent-free text. */
const STREET = new RegExp(
  "(?<![a-z.])(?:(?:calle|avenida|avda|plaza|pza|paseo|carrera|diagonal|transversal|camino|carretera|ronda|travesia|poligono|urbanizacion|glorieta|rambla|bulevar|calzada|rua|travessa|largo|praca|estrada|alameda|rodovia|quinta|via|viale|piazza|piazzale|corso|vicolo|strada|contrada|localita|lungomare|borgo)(?![a-z])\\.?" +
    "|c\\/|(?:cl|av|avd|cra|cno|ctra|pol|urb|blvd|trav|pca|al|rod|r|v\\.le|p\\.za|p\\.zza|c\\.so|str|loc)\\.(?=\\s?[a-z\\d])|(?:c|cl|av|pz|ps)(?= [a-z]+ \\d))\\s*(?=[a-z\\d])[^\\n:;@]{2,70}?\\d+[^\\n;@]{0,70}",
  "g",
);
/** "28000 Madrid", "1000-000 Lisboa", "01000-000 São Paulo - SP", "20100 Milano (MI)" */
const TOWN = /^\s*(?:\d{4}-\d{3}|\d{5}-\d{3}|\d{5})\s+\p{Lu}[\p{L} .'’()/,-]{1,50}$/u;
/** Where the address ends in a sentence: the next thing that is said about somebody. */
const STREET_ENDS = /\s+(?:nif|cif|dni|cpf|cnpj|c\.f\.|p\.? ?iva|tel|telefono|telefone|fax|movil|e-?mail|codice fiscale)\b|,?\s+(?:adiante|en adelante|di seguito|in seguito|de ahora|doravante|que da|que accetta|con fecha|con dni|e mail)\b|\s+[·|]\s+(?!\d{4,5}|\d{4}-)/;
const KO_ADDRESS = new RegExp(
  "(?:[가-힣]+(?:특별시|광역시|특별자치시|특별자치도)|경기도|강원도|충청[남북]도|전라[남북]도|경상[남북]도|제주도|(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)시?)\\s+[가-힣]+(?:시|군|구|읍|면|동|로|길)[^\\n:：]{2,60}?\\d+(?:-\\d+)?(?:[^\\n:：]{0,24}?(?:동|호|층|번지|길|㎡)(?![가-힣]))?(?:\\s*[(（][^()（）\\n]{1,24}[)）])?",
  "g",
);

function addresses(ctx: Ctx): TonguePrivate["ranges"] {
  const out: TonguePrivate["ranges"] = [];
  const add = (line: DocLine, start: number, end: number): void => void out.push({ kind: "address", line, start, end });
  ctx.lines.forEach((line, i) => {
    const next = ctx.lines[i + 1];
    if (ctx.speech === "ko") {
      let last = -1;
      for (const m of line.text.matchAll(KO_ADDRESS)) {
        add(line, m.index, m.index + m[0].length);
        last = m.index + m[0].length;
      }
      // 「서울특별시 마포구 견본로 45,」 and below it 「201호 (견본동, 예시빌라)」
      if (last >= line.text.trimEnd().length - 2 && next && /^\s*(?:\d{1,4}\s?(?:동|호|층)|[가-힣]+(?:동|아파트|빌라)|[(（][가-힣]+동)/.test(next.text) && next.text.trim().length <= 34) add(next, 0, next.text.length);
      return;
    }
    // "residente na Rua do | Lago, 8, 3000-000 Coimbra": in a contract it runs over the end of the line.
    const wraps = next !== undefined && next.page === line.page && line.text.length > 60;
    const both = wraps ? `${line.folded} ${next.folded}` : line.folded;
    for (const m of both.matchAll(STREET)) {
      if (m.index >= line.folded.length) break;
      const cut = STREET_ENDS.exec(m[0])?.index ?? m[0].length;
      const value = m[0].slice(0, cut).replace(/[\s,.-]+$/, "");
      if (!/\d/.test(value) || /^via\s+(?:e-?mail|web|internet|fax)/.test(value)) continue;
      // The number of the house is what is looked for in the next line; where it is there already, the address ends with its line.
      const own = /\d/.test(both.slice(m.index, line.folded.length));
      const end = own ? Math.min(m.index + value.length, line.folded.length) : m.index + value.length;
      add(line, m.index, Math.min(end, line.folded.length));
      if (wraps && end > line.folded.length + 1) add(next, 0, end - line.folded.length - 1);
    }
    if (TOWN.test(line.text)) add(line, 0, line.text.length);
  });
  return out;
}
