/**
 * Contracts and leases in Korean, Spanish, Portuguese and Italian. They are prose: who signs stands in the middle of a sentence ("… en
 * adelante el ARRENDADOR", 「임대인 최유진(이하 “갑”이라 한다)」), the last day at the end of another, and a clause about the deposit speaks
 * of the rent as well. So names go by the word for their part, and sums by the word next to them. `agreement.ts` asks here where
 * `clauses.ts` (the other scripts) has nothing to say, and fills up from titles and tables.
 */
import { cleanName, datesIn, isPlausibleAmount, type Ctx, type Found } from "./shared.ts";
import { aMonth, type Clauses, type OtherParty } from "./clauses.ts";
import { joinedSpans, joinLines, type Joined } from "./joined.ts";
import { addDays, addMonths, type DateMatch } from "../util/dates.ts";
import { isKoreanName, withoutKoreanTail } from "../util/hangul.ts";
import { findMoney, type MoneyMatch } from "../util/money.ts";
import { rightNeighbors, type DocLine } from "../util/ocr.ts";
import { squash, titleCaseIfShouting } from "../util/text.ts";

export function readProse(ctx: Ctx): Clauses | undefined {
  if (!ctx.speech) return undefined;
  const j = joinLines(ctx.body);
  const parties = ctx.speech === "ko" ? koreanParties(ctx, j) : [...namedAfter(j), ...inRows(ctx), ...signing(ctx)];
  const seen = new Set<string>();
  const known = parties.filter((p) => {
    const key = `${p.name.toLowerCase().replace(/[^\p{L}\d]/gu, "")}`;
    // The same one signs at the foot; of two landlords the first is the one in the sentence.
    return !seen.has(key) && (p.role === "party" || !seen.has(p.role)) && seen.add(key).add(p.role === "party" ? key : p.role);
  });
  const { rent, deposit } = sums(ctx, j);
  const [term, address, title, amount] = [termOf(ctx, j), addressOf(ctx, j), wrappedTitle(ctx), priceOf(ctx, j)];
  return { parties: known, ...term, ...(rent ? { rent } : {}), ...(deposit ? { deposit } : {}), ...(address ? { address } : {}), ...(title ? { title } : {}), ...(amount ? { amount } : {}) };
}

const at = <T extends string | number>(j: Joined, value: T, start: number, end: number, conf: number, currency?: string): Found<T> => ({ value, conf, spans: joinedSpans(j, start, end), ...(currency ? { currency } : {}) });

// ---------------------------------------------------------------------------
// Who signs: Spanish, Portuguese, Italian
// ---------------------------------------------------------------------------

const LANDLORD = "arrendador(?:a|es)?|locador(?:a|es)?|senhori[oa]s?|propietari[oa]|proprietari[oa]|locatore|locatrice|concedente";
const TENANT = "arrendatari[oa]s?|inquilin[oa]s?|locatari[oa]s?|conduttore|conduttrice|affittuari[oa]";
const PARTY =
  "empresa|empleador(?:a)?|empregador(?:a)?|entidade (?:patronal|empregadora)|datore di lavoro|patron(?:a)?|trabajador(?:a)?|trabalhador(?:a)?|emplead[oa]|empregad[oa]|lavoratore|lavoratrice|dipendente|cliente|contratante|contratad[oa]|contratista|committente|prestador(?:a)?|prestatore|proveedor(?:a)?|fornecedor(?:a)?|fornitore|vendedor(?:a)?|venditore|comprador(?:a)?|acquirente|mutuante|mutuari[oa]|prestamista|prestatari[oa]|mandante|mandatari[oa]|societa|gestore|operatore|abbonat[oa]|soci[oa]|alun[oa]|clube?|ginasio|gimnasio|abonad[oa]|assinante|operadora";
const ROLE = `(${LANDLORD})|(${TENANT})|(${PARTY})`;
/** "en adelante el", "adiante designada por", "di seguito denominato", "doravante denominado simplesmente" */
const HEREINAFTER = new RegExp(
  "(?:en (?:adelante|lo sucesivo)|de ahora en adelante|adiante|doravante|daqui em diante|d'ora in (?:poi|avanti)|(?:di|in|qui di) seguito|nel prosieguo|,\\s*(?=(?:como|come)\\s)|en calidad de|na qualidade de|in qualita di)" +
    `[\\s,]*(?:(?:se le |ser[aá] |anche |tambien |simplesmente |simplemente )*(?:denominad[oa]|designad[oa]|llamad[oa]|chamad[oa]|denominat[oa]|indicat[oa]|chiamat[oa]|denominara|como|come|por|per brevita|simplesmente|simplemente|sola?mente)[\\s,]*)*(?:(?:el|la|o|a|il|lo|l'|los|las|os|as|como|come|por)\\s+)*["“”«'‘(]*\\s*(?:(?:el|la|o|a|il|lo)\\s+)?(?:${ROLE})(?![a-z])`,
  "g",
);
/** Where in front of such words a name begins: behind "De una parte,", "Entre:", "PRIMEIRO OUTORGANTE:", or with the form of address. */
const BEGINS =
  /(?:^|[\s.;:,(–—-])(?:(?:y )?(?:de|por) (?:la )?(?:una|otra)(?: parte)?|(?:de|do) (?:um|outro) lado|da una parte|dall'altra(?: parte)?|(?:primeir|segund)[oa] (?:outorgante|contraente|contratante)|(?:primer|segund)[oa]? (?:compareciente|contratante)|entre|tra|fra|reunidos|comparecen|partes)[\s,:.–—-]+|(?:^|[\s.;:,(])(?:(?:il|la|el|o|a|al|alla|i|gli)\s+)?(?:sig(?:\.(?:ra|na)?|nor[ae]?)|sr(?:\.?ª|a?\.|es\.|ta\.)|senhor[a]?|senor[a]?|d\.(?:ª|a)?|dna\.|don|dona|dott(?:\.(?:ssa)?|ore|oressa)|dr[a]?\.|ing\.|avv\.)\s+/g;
/** The forms of firms stand behind a comma and belong to the name. */
const FIRM_FORM = /^,?\s*(?:s\.?\s?a\.?\s?de\s?c\.?\s?v\.?|s\.?\s?de\s?r\.?\s?l\.?(?:\s?de\s?c\.?\s?v\.?)?|s\.?\s?l\.?\s?u\.?|s\.?\s?l\.?|s\.?\s?a\.?\s?u\.?|s\.?\s?a\.?|unipessoal,?\s*lda\.?|lda\.?|ltda\.?|me|epp|s\.?\s?r\.?\s?l\.?\s?s?\.?|s\.?\s?p\.?\s?a\.?|s\.?\s?n\.?\s?c\.?|s\.?\s?a\.?\s?s\.?|e\.?\s?s\.?\s?p\.?)(?![a-z])/i;
/** Small words within a name: "Ana de la Cruz", "Rui dos Santos". */
const WITHIN = "de|del|de la|de las|de los|da|das|do|dos|di|della|delle|dei|degli|la|lo|y|e|i|d'";
const NAME = new RegExp(`^(\\p{Lu}[\\p{L}'’.&-]*(?:\\s+(?:(?:${WITHIN})\\s+)*(?:\\p{Lu}[\\p{L}'’.&-]*|&|\\d{1,4}(?=\\s\\p{Lu})))*)`, "u");
/** What is written large and is nobody: "CONTRATO DE …", "REUNIDOS", "CONCEDE IN LOCAZIONE". */
const NO_NAME = /^(?:contrat\w*|reunidos|acuerdan|exponen|clausulas?|articul[oi]|art|concede|dichiara\w*|premess[oa]|objeto|oggetto|en|em|in|primer[oa]?|primeir[oa]|segund[oa]|outorgante|terceir[oa]|tercera|el|la|los|as|os|il|lo|le|ley|lei|legge|nif|cif|dni|cpf|cnpj|rg|c\.f)\b/i;

const ROLE_AHEAD = new RegExp(`^\\W*(?:(?:el|la|o|a|il|lo)\\s+)?(?:${ROLE})(?![a-z])`);

/** The name that begins at `from`, without what is said about it ("mayor de edad", "nato a Torino"). */
function nameAt(j: Joined, from: number): { name: string; start: number; end: number } | undefined {
  const lead = /^[\s,:.;"“«(]*(?:(?:o|a|il|la|el)\s+)?(?:(?:sig(?:\.(?:ra|na)?|nora?)|sr(?:\.?ª|a?\.|ta\.)|senhora?|senora?|d\.(?:ª|a)?|dna\.|don|dona|dott(?:\.(?:ssa)?|ore|oressa)|dra?\.|ing\.|avv\.)\s+)*/i.exec(j.folded.slice(from))![0].length;
  const start = from + lead;
  const m = NAME.exec(j.text.slice(start, start + 120));
  if (!m) return undefined;
  let end = start + m[0].length;
  // "Locatore: Giovanni Esempio" over "Conduttore: Maria Prova": the next line begins with a title, not with more of the name.
  for (const line of j.starts) if (line > start && line < end && (/^\s*:/.test(j.text.slice(end)) || ROLE_AHEAD.test(j.folded.slice(line, line + 40)))) end = line - 1;
  const form = FIRM_FORM.exec(j.text.slice(end));
  if (form && (/[.,]/.test(form[0]) || /^\s*(?:lda|ltda|me|epp)/i.test(form[0]))) end += form[0].length;
  const name = cleanFirm(j.text.slice(start, end));
  if (NO_NAME.test(name) || (!/\s/.test(name) && !form) || name.length > 80) return undefined;
  return { name, start, end };
}
/** "S.L" keeps its last point, "Lima." loses it. */
const cleanFirm = (s: string): string => titleCaseIfShouting(/\.\p{Lu}\.$|\b(?:S\.\s?[LA]\.|C\.V\.|S\.r\.l\.|S\.p\.A\.|S\.a\.s\.)$/iu.test(squash(s)) ? squash(s) : cleanName(s));

function namedAfter(j: Joined): OtherParty[] {
  const out: OtherParty[] = [];
  let done = 0;
  const add = (role: OtherParty["role"], from: number, conf: number): boolean => {
    const n = nameAt(j, from);
    if (n) out.push({ name: n.name, role, conf, spans: joinedSpans(j, n.start, n.end) });
    return n !== undefined;
  };
  const roleOf = (m: RegExpExecArray): OtherParty["role"] => (m[1] ? "landlord" : m[2] ? "tenant" : "party");
  HEREINAFTER.lastIndex = 0;
  for (let m = HEREINAFTER.exec(j.folded); m; m = HEREINAFTER.exec(j.folded)) {
    // (Nothing about a party is longer than this: on page six the word stands for something else.)
    const from = Math.max(done, m.index - 600);
    BEGINS.lastIndex = 0;
    const own = j.folded.slice(from, m.index);
    let found = false;
    for (let b = BEGINS.exec(own); b && !found; b = BEGINS.exec(own)) {
      const honorific = /(?:sig|sr|senh|senor|d\.|dna|don|dott|dr|ing|avv)\S*\s+$/.test(b[0]);
      found = add(roleOf(m), from + b.index + (honorific ? 0 : b[0].length), 0.88);
      if (b[0].length === 0) BEGINS.lastIndex++;
      else BEGINS.lastIndex = Math.max(b.index + 1, BEGINS.lastIndex - 1);
    }
    // "…; e Mariana Costa Pereira, solteira, … adiante designada por INQUILINA": it goes on behind the first of them.
    if (!found) add(roleOf(m), from + (/^[\s;,.»”"')]*(?:e|y|ed)?\s+/.exec(own)?.[0].length ?? 0), 0.84);
    done = m.index + m[0].length;
  }
  // "LOCADOR: Carlos Eduardo Lima, brasileiro, casado, …"
  const titled = new RegExp(`(?:^|[\\s.;])(?:${ROLE})(?:\\s*\\([^()]{0,24}\\))?\\s*:\\s*`, "g");
  for (let m = titled.exec(j.folded); m; m = titled.exec(j.folded)) add(roleOf(m), m.index + m[0].length, 0.9);
  return out;
}

const ROLE_ALONE = new RegExp(`^\\W*(?:(?:el|la|o|a|il|lo|per il|per la|por el|por la|pelo|pela|firma del|firma della)\\s+)?(?:${ROLE})\\s*:?\\s*$`);
/** A table: "Locatore | Anna Ricci, Via del Test 3, 40100 Bologna". */
function inRows(ctx: Ctx): OtherParty[] {
  return ctx.body.flatMap((line) => {
    const m = ROLE_ALONE.exec(line.folded);
    const r = m && rightNeighbors(ctx.body, line)[0];
    const n = r && !ROLE_ALONE.test(r.folded) ? nameAt(joinLines([r]), 0) : undefined;
    return m && r && n && n.start < 6 ? [{ name: n.name, role: m[1] ? ("landlord" as const) : m[2] ? ("tenant" as const) : ("party" as const), conf: 0.87, spans: [{ line: r, start: n.start, end: n.end }] }] : [];
  });
}
/** "EL ARRENDADOR" and under it who signs. */
function signing(ctx: Ctx): OtherParty[] {
  const foot = ctx.body.slice(-14);
  return foot.flatMap((line) => {
    const m = line.box && ROLE_ALONE.exec(line.folded);
    if (!m) return [];
    const h = line.box![3] - line.box![1];
    const under = foot.find((l) => l.box && l !== line && l.page === line.page && l.box[1] > line.box![3] - 0.3 * h && l.box[1] - line.box![3] < 4 * h && Math.abs(l.box[0] - line.box![0]) < 0.04);
    const n = under && nameAt(joinLines([under]), 0);
    return n && !ROLE_ALONE.test(under!.folded) && !/\d|_/.test(under!.text) && n.end >= under!.text.trimEnd().length - 1 ? [{ name: n.name, role: m[1] ? ("landlord" as const) : m[2] ? ("tenant" as const) : ("party" as const), conf: 0.78, spans: [{ line: under!, start: n.start, end: n.end }] }] : [];
  });
}

// ---------------------------------------------------------------------------
// Who signs: Korean
// ---------------------------------------------------------------------------

const KO_ROLE = "임대인|임차인|매도인|매수인|사업주|사용자|근로자|도급인|수급인|위탁자|수탁자|양도인|양수인|대여인|차용인|채권자|채무자|의뢰인|발주자|발주처|공급자|갑|을";
const koRole = (word: string): OtherParty["role"] => (/임대/.test(word) ? "landlord" : /임차/.test(word) ? "tenant" : "party");
const KO_FIRM = "(?:주식회사|유한회사|\\(주\\)|㈜)";
const KO_NAME = `(?:${KO_FIRM}\\s?[가-힣A-Za-z0-9&·]+|[가-힣A-Za-z0-9&·]+\\s?${KO_FIRM}|[가-힣A-Za-z0-9&·]{2,20})`;

function koreanParties(ctx: Ctx, j: Joined): OtherParty[] {
  const out: OtherParty[] = [];
  const add = (role: OtherParty["role"], raw: string, spans: OtherParty["spans"], conf: number): void => {
    const name = withoutKoreanTail(raw);
    if (name.length >= 2 && (isKoreanName(name) || new RegExp(KO_FIRM).test(name) || conf >= 0.88)) out.push({ name, role, spans, conf });
  };
  // 「임대인 최유진(이하 “갑”이라 한다)」, 「예시상사 주식회사(이하 “사업주”라 함)」
  const called = new RegExp(`(?:(${KO_ROLE})\\s*[:：]?\\s*)?(${KO_NAME})\\s*[(（]\\s*이하\\s*[“”"'‘’「『\\s]*([가-힣]{1,5}?)[“”"'‘’」』\\s]*(?:이?라|로|으로)`, "g");
  for (let m = called.exec(j.text); m; m = called.exec(j.text)) {
    const start = m.index + m[0].indexOf(m[2]!, m[1]?.length ?? 0);
    add(koRole(m[1] ?? m[3]!), m[2]!, joinedSpans(j, start, start + m[2]!.length), 0.9);
  }
  for (const line of ctx.body) {
    // 「임대인 | 주소 | … | 성명 | 한지우 (인)」
    const alone = new RegExp(`^\\s*[(（]?(${KO_ROLE})[)）]?\\s*[:：]?\\s*$`).exec(line.text);
    if (alone) {
      const row = rightNeighbors(ctx.body, line);
      const label = row.findIndex((r) => /^\s*(?:성\s?명|이름|상\s?호|법인명|회사명)(?:\s*\([^()]*\))?\s*[:：]?\s*$/.test(r.text));
      const value = label >= 0 ? row[label + 1] : row.find((r) => isKoreanName(withoutKoreanTail(r.text.replace(/^\s*성\s?명\s*[:：]?\s*/, "").split(/\s{2,}|\s+(?=전화|주소|연락처)/)[0]!)));
      if (value) add(koRole(alone[1]!), value.text.replace(/^\s*성\s?명\s*[:：]?\s*/, "").split(/\s+(?=전화|주소|연락처)/)[0]!, [{ line: value, start: 0, end: value.text.length }], 0.88);
      continue;
    }
    // 「임대인 성명 : 최유진 (인)」, 「임차인 김예시」, 「(사업주) 사업체명 : 예시상사 주식회사」
    const said = new RegExp(`^\\s*[(（]?(${KO_ROLE})[)）]?\\s*[:：]?\\s*(?:(?:성\\s?명|사업체명|회사명|상\\s?호|법인명)\\s*[:：]?\\s*)?(${KO_NAME})(?=\\s*(?:[(（]|$|전화|주소|주민|연락처|대표))`).exec(line.text);
    if (said) add(koRole(said[1]!), said[2]!, [{ line, start: line.text.indexOf(said[2]!, said[1]!.length), end: line.text.indexOf(said[2]!, said[1]!.length) + said[2]!.length }], isKoreanName(said[2]!) ? 0.88 : 0.8);
  }
  return out;
}

// ---------------------------------------------------------------------------
// From when until when
// ---------------------------------------------------------------------------

const BEGIN_SAID = /\b(?:desde|del|dal|inici\w*|decorr\w*|a (?:partir|contar)|comienz\w*|comenz\w*|vigencia|plazo|prazo|durata|duracion|duracao|periodo)\b/;
const UNTIL_SAID =
  /^[\s,.)]*(?:(?:inclusive|incluid[oa]|compres[oa])[\s,]*)?(?:(?:y|e|ed|con|com)\s+)?(?:hasta|al?|ate|fino|termin\w*|termo|termine|finaliz\w*|venc\w*|scad\w*|fim|conclu\w*|encerr\w*|avra\s+termine|cess\w*)\b[^.;:]{0,40}$/;
const NUMBER = "\\d{1,3}|un[oa]?|uma?|dos|dois|duas|due|tres|tre|cuatro|quatro|quattro|cinco|cinque|seis|sei|ocho|oito|otto|diez|dez|dieci|doce|doze|dodici|quince|quinze|dieciocho|dezoito|diciotto|veinticuatro|vinte e quatro|ventiquattro|treinta|trinta|trenta|treinta y seis|trinta e seis|trentasei";
const VALUE: Record<string, number> = {
  un: 1, uno: 1, una: 1, um: 1, uma: 1, dos: 2, dois: 2, duas: 2, due: 2, tres: 3, tre: 3, cuatro: 4, quatro: 4, quattro: 4, cinco: 5, cinque: 5, seis: 6, sei: 6, ocho: 8, oito: 8, otto: 8, diez: 10, dez: 10, dieci: 10,
  doce: 12, doze: 12, dodici: 12, quince: 15, quinze: 15, dieciocho: 18, dezoito: 18, diciotto: 18, veinticuatro: 24, "vinte e quatro": 24, ventiquattro: 24, treinta: 30, trinta: 30, trenta: 30, "treinta y seis": 36, "trinta e seis": 36, trentasei: 36,
};
/** "un año", "30 (trinta) meses", "anni quattro" */
const LENGTH = new RegExp(`(?:\\b(${NUMBER})\\s*(?:\\([^()]{1,30}\\)\\s*)?(anos?|anni|anno|mes(?:es)?|mesi|mese)|\\b(anni|mesi)\\s+(${NUMBER}))\\b`);

function monthsOfLength(text: string): { months: number; start: number; end: number } | undefined {
  const m = LENGTH.exec(text);
  const n = m && (/^\d/.test((m[1] ?? m[4])!) ? +(m[1] ?? m[4])! : VALUE[(m[1] ?? m[4])!]);
  return n ? { months: /^an/.test((m![2] ?? m![3])!) ? 12 * n : n, start: m!.index, end: m!.index + m![0].length } : undefined;
}

function termOf(ctx: Ctx, j: Joined): Pick<Clauses, "start" | "end"> {
  const days = datesIn(ctx, j.text).filter((d) => d.precision === "day");
  return ctx.speech === "ko" ? koreanTerm(j, days) : romanceTerm(j, days);
}

function romanceTerm(j: Joined, days: DateMatch[]): Pick<Clauses, "start" | "end"> {
  const pairs = days.flatMap((d, i) => {
    const next = days[i + 1];
    return next && d.iso < next.iso && next.start - d.end < 70 && UNTIL_SAID.test(j.folded.slice(d.end, next.start)) ? [[d, next] as const] : [];
  });
  const said = (d: DateMatch): boolean => BEGIN_SAID.test(j.folded.slice(Math.max(0, d.start - 90), d.start));
  const [a, b] = pairs.find(([d]) => said(d)) ?? pairs[0] ?? [];
  if (a && b) return { start: at(j, a.iso, a.start, a.end, 0.9), end: at(j, b.iso, b.start, b.end, 0.9) };
  // "por el plazo de un año a partir del 1 de enero de 2027": the last day is counted, and shown for a look.
  const first = days.find((d) => /\b(?:a (?:partir|contar) d\w*|desde(?: el)?|dal|inicio(?: en| em| el)?|decorrenza(?: dal)?)\s*(?:dia\s+)?$/.test(j.folded.slice(Math.max(0, d.start - 30), d.start)));
  if (!first) return {};
  const [from, to] = [Math.max(0, first.start - 160), first.end + 120];
  const clause = j.folded.slice(from, to);
  const length = /\b(?:plazo|prazo|duracion|duracao|durata|periodo|termino)\b/.test(clause) ? monthsOfLength(clause) : undefined;
  if (!length) return {};
  return { start: at(j, first.iso, first.start, first.end, 0.88), end: at(j, addDays(addMonths(first.iso, length.months), -1), from + length.start, from + length.end, 0.76) };
}

/** 「임대차기간은 2027년 2월 1일부터 2029년 1월 31일까지로 한다」, 「… 2027년 1월 15일까지 임차인에게 인도하며, 임대차 기간은 인도일로부터 2029년 1월 14일까지로 한다」 */
function koreanTerm(j: Joined, days: DateMatch[]): Pick<Clauses, "start" | "end"> {
  for (const [i, last] of days.entries()) {
    const before = j.text.slice(Math.max(0, last.start - 170), last.start);
    // (「2027년 1월 15일까지 임차인에게 인도하며」 is the day one moves in.)
    if (!/^\s*까지(?!\s*(?:임차인에게\s*)?인도)/.test(j.text.slice(last.end)) || !/(?:임대차|전세|계약|존속|고용|근로계약|위탁|용역)\s?기간|기간/.test(before)) continue;
    const first = days.slice(0, i).reverse().find((d) => d.iso < last.iso && last.start - d.start < 170 && /^\s*(?:부터|[~～-]|까지[^.]{0,40}인도|에 인도|\s*\(?잔금)/.test(j.text.slice(d.end)));
    if (first) return { start: at(j, first.iso, first.start, first.end, 0.9), end: at(j, last.iso, last.start, last.end, 0.9) };
    return { end: at(j, last.iso, last.start, last.end, 0.86) };
  }
  // 「2027년 1월 1일부터 24개월로 한다」
  for (const d of days) {
    const m = /^\s*부터\s*(?:만\s*)?(\d{1,2})\s*(개월|년)/.exec(j.text.slice(d.end));
    if (m) return { start: at(j, d.iso, d.start, d.end, 0.9), end: at(j, addDays(addMonths(d.iso, +m[1]! * (m[2] === "년" ? 12 : 1)), -1), d.end, d.end + m[0].length, 0.8) };
  }
  return {};
}

// ---------------------------------------------------------------------------
// Rent and deposit
// ---------------------------------------------------------------------------

const RENT = /\b(?:rentas?|alquiler(?:es)?|canon|canone|canoni|mensualidad(?:es)?|arriendo|renda|aluguel|alugueis|aluguer|affitto|pigione)\b|차임|월세|월\s?임대료|임대료/g;
const DEPOSIT = /\b(?:fianza|depositos?|deposita|caucao|cauzione|cauzionale|garantia|garanzia)\b|보증금|전세금/g;
const MONTHLY = /\bmensua\w*|\bmensa\w*|\bmensil\w*|\b(?:al|por|ao|cada|ogni) mes(?:e)?\b|월세|매월|매달|월\s/g;
const YEARLY = /\banual\w*|\bannu[oa]\b|\b(?:al|por|ao) ano\b|all'anno|\banuais\b|연간|년간|(?<![가-힣])연\s?(?=차임|임대료)/g;
/** What stands behind these explains the sum: "€ 1.700,00, pari a due mensilità del canone". */
const EXPLAINED = /\b(?:pari a|equivalente\w*|corresponden\w*|corrispondent\w*|igual a|uguale a|ossia|vale a dire|ou seja|es decir|o sea)\b/;
/** Other sums of a lease: what is paid down, late or for something else. */
const OTHER_SUM = /\b(?:penal\w*|multa|mora|ritardo|atraso|condominio|condominiali|comunidad|gastos|spese|despesas|iva|suministros|seguro|assicuraz\w*)\b|계약금|중도금|잔금|관리비|위약금|연체/g;

const near = (re: RegExp, before: string, after: string): number => {
  re.lastIndex = 0;
  let d = Infinity;
  for (const m of before.matchAll(re)) d = Math.min(d, before.length - m.index - m[0].length);
  for (const m of after.matchAll(re)) d = Math.min(d, m.index + 12);
  return d;
};

/** "850,00", "€ 6.300", and "4.250 euros", where only the word says that it is money. */
const isMoney = (j: Joined, m: MoneyMatch): boolean =>
  m.explicit || m.decimals === 2 || /^\s*(?:\([^()]{3,60}\)\s*)?(?:euros?|reais|pesos|dolares)\b/.test(j.folded.slice(m.end, m.end + 80)) || /\b(?:euro|eur)\s*$/.test(j.folded.slice(Math.max(0, m.start - 8), m.start));

function sums(ctx: Ctx, j: Joined): Pick<Clauses, "rent" | "deposit"> {
  const line = { page: 1, index: 0, seq: 0, text: j.text, folded: j.folded, pageOffset: -1 } satisfies DocLine;
  const all = findMoney(j.text, { region: ctx.region, locale: ctx.locale, text: ctx.text }).filter((m) => m.amount > 0 && isMoney(j, m) && isPlausibleAmount(ctx, line, m));
  /** A sentence ends with a point and a capital, a number or the next article behind it. */
  const ends = [...j.text.matchAll(/(?<=\p{Ll}|[)"”%€\d]|[다함음])[.;](?=\s+(?:\p{Lu}|\p{Lo}|\d))|\s(?=제\s?\d+\s?조)/gu)].map((m) => m.index + 1);
  const rents: { found: Found<number>; monthly: boolean }[] = [];
  const deposits: Found<number>[] = [];
  for (const [i, m] of all.entries()) {
    const prev = all[i - 1];
    const from = Math.max(ends.filter((e) => e <= m.start).at(-1) ?? 0, prev && prev.end < m.start && prev.amount !== m.amount ? prev.end : 0, m.start - 220);
    const to = Math.min(ends.find((e) => e >= m.end) ?? j.text.length, all[i + 1]?.start ?? Infinity, m.end + 90);
    const before = j.folded.slice(from, m.start);
    const cut = EXPLAINED.exec(j.folded.slice(m.end, to));
    const after = j.folded.slice(m.end, cut ? m.end + cut.index : to);
    const [rent, deposit, other] = [near(RENT, before, after), near(DEPOSIT, before, after), near(OTHER_SUM, before, after)];
    const found = at(j, m.amount, m.start, m.end, 0.88, m.currency ?? ctx.currency);
    if (Math.min(rent, deposit) === Infinity || other < Math.min(rent, deposit)) continue;
    if (deposit <= rent) deposits.push(found);
    else rents.push({ found, monthly: near(YEARLY, before, after) >= near(MONTHLY, before, after) });
  }
  const rent = rents.find((r) => r.monthly)?.found ?? (rents[0] && aMonth(rents[0].found));
  return { ...(rent ? { rent } : {}), ...(deposits[0] ? { deposit: deposits[0] } : {}) };
}

/** "… por la cantidad de 4.250 | euros", "Il prezzo di vendita è fissato in € 6.300,00", 「매매대금 금 팔백오십만원정 (₩8,500,000)」: what a thing is sold for, or a work done for. */
const PRICE =
  /(?:\b(?:por (?:la cantidad|el precio|un precio|un importe|importe)|(?:pel[oa]|por o|ao) (?:preco|valor|quantia|montante)|o (?:preco|valor)(?: total)?|(?:el|un) precio|(?:il|al|un) (?:prezzo|corrispettivo)|per la somma|la somma)\b[^;]{0,70}?|(?:매매|양도|용역|공사|계약|거래)\s?(?:대금|금액|가격|가액|대가)[^;]{0,24}?)$/;
/** … but not what is paid down, by the month or as a penalty. */
const OTHER_SUM_NEAR = /\b(?:renta|alquiler|canone|aluguel|renda|fianza|cauzione|caucao|deposito|penal\w*|multa|mora)\b[^.;]{0,60}$|(?:계약금|중도금|잔금|위약금|보증금|차임|월세)[^.;]{0,20}$/;
function priceOf(ctx: Ctx, j: Joined): Found<number> | undefined {
  const line = { page: 1, index: 0, seq: 0, text: j.text, folded: j.folded, pageOffset: -1 } satisfies DocLine;
  for (const m of findMoney(j.text, { region: ctx.region, locale: ctx.locale, text: ctx.text })) {
    if (m.amount <= 0 || !isMoney(j, m) || !isPlausibleAmount(ctx, line, m)) continue;
    const before = j.folded.slice(Math.max(0, m.start - 110), m.start);
    if (PRICE.test(before) && !OTHER_SUM_NEAR.test(before)) return at(j, m.amount, m.start, m.end, 0.86, m.currency ?? ctx.currency);
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// What is let
// ---------------------------------------------------------------------------

const SITUATED =
  /\b(?:vivienda|inmueble|piso|finca|apartamento|departamento|local|casa|fracao(?: autonoma)?|imovel|habitacao|predio|sala|unita immobiliare|immobile|appartamento|abitazione|alloggio|locali?)\b[^.;:]{0,60}?\b(?:sit[oa]|situad[oa]|ubicad[oa]|localizad[oa]|ubicat[oa]|situat[oa]|post[oa])\s+(?:en(?: la| el)?|na|no|em|nel comune di|in|alla|al|a)\s+/;
/** Where an address ends: ", que …", ", composta di …", or the point of the sentence, but not that of "2.º" or "Esq.". */
const ADDRESS_ENDS = /,\s+(?:que|con|com|compuest\w*|compost\w*|propiedad|propriedade|inscrit\w*|identificad\w*|destinad\w*|de su|referencia|censit\w*|para)\b|;|\.(?=\s+(?:\p{Lu}[\p{Ll}]|\p{Lu}{4,}|\d{1,2}[.ªº]|$))|\.$/u;

function addressOf(ctx: Ctx, j: Joined): Found<string> | undefined {
  if (ctx.speech === "ko") return koreanAddress(j);
  const m = SITUATED.exec(j.folded);
  const alone = /^\W*(?:inmueble|direccion del inmueble|imovel|endereco do imovel|immobile|ubicazione(?: dell'immobile)?|unita immobiliare)\s*:?\s*$/;
  const row = ctx.body.flatMap((l) => (alone.test(l.folded) ? rightNeighbors(ctx.body, l).slice(0, 1) : [])).find((l) => /\d/.test(l.text));
  if (row) return { value: squash(row.text), conf: 0.88, spans: [{ line: row, start: 0, end: row.text.length }] };
  if (!m) return undefined;
  const start = m.index + m[0].length;
  const rest = j.text.slice(start, start + 170);
  // "2.º Esq., 1000-000": no sentence ends behind a short word with a number or a comma after it.
  const end = ADDRESS_ENDS.exec(rest)?.index ?? rest.length;
  const value = squash(rest.slice(0, end)).replace(/[,\s]+$/, "");
  return value.length > 5 && /\p{Lu}/u.test(value) ? at(j, value, start, start + end, 0.84) : undefined;
}

const KO_PLACE = "(?:[가-힣]+(?:특별시|광역시|특별자치시|특별자치도|도)|서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)\\s";
function koreanAddress(j: Joined): Found<string> | undefined {
  // 「소재지 | 서울특별시 …」, 「제1조 (목적물) 부산광역시 …」: that of the home, not where one of them lives.
  const titled = new RegExp(`(?:소\\s?재\\s?지|목적물|부동산의\\s?표시|임대\\s?목적물|임대할\\s?부분|물건지)\\s*[)）\\]]?\\s*[:：]?\\s*(${KO_PLACE}[^.\\n]{4,70}?)(?=\\s+(?:토지|건물|지목|면적|구조|제\\s?\\d|임대인|보증금|전세보증금|주거용)|[.。]|\\s{2,}|$)`).exec(j.text);
  if (titled) {
    const start = titled.index + titled[0].lastIndexOf(titled[1]!);
    return at(j, squash(titled[1]!), start, start + titled[1]!.length, 0.86);
  }
  return undefined;
}

/** "CONTRATTO DI LAVORO SUBORDINATO A TEMPO" and below it, in the same type, "DETERMINATO": a title too long for one line. */
function wrappedTitle(ctx: Ctx): Found<string> | undefined {
  if (ctx.speech === "ko") return undefined;
  const head = ctx.body.slice(0, 6);
  const line = head.find((l) => l.box && /^\s*(?:contrato|contratto|scrittura privata)\b/.test(l.folded));
  const next = line && head[head.indexOf(line) + 1];
  if (!line?.box || !next?.box || next.page !== line.page) return undefined;
  const [h, k] = [line.box[3] - line.box[1], next.box[3] - next.box[1]];
  const middle = (l: DocLine): number => (l.box![0] + l.box![2]) / 2;
  const goesOn = Math.abs(h - k) < 0.2 * h && next.box[1] - line.box[3] < 0.6 * h && Math.abs(middle(line) - middle(next)) < 0.03 && line.text === line.text.toUpperCase() && next.text === next.text.toUpperCase() && /\p{L}{3}/u.test(next.text) && !/[:\d]/.test(next.text);
  return goesOn ? { value: titleCaseIfShouting(squash(`${line.text} ${next.text}`)), conf: 0.86, spans: [line, next].map((l) => ({ line: l, start: 0, end: l.text.length })) } : undefined;
}
