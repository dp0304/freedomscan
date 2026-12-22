/**
 * Contracts and leases (App. A): parties, effective/expiry dates, renewal, notice period and the
 * derived notice deadline (§8.15 "contract_notice"), lease rent/deposit/premises/pet clause.
 */
import type { Field } from "@freedomscan/schema";
import {
  best,
  cleanName,
  dateParser,
  firstDate,
  labelHits,
  labeled,
  labelRe,
  makeField,
  moneyParser,
  type Ctx,
  type Found,
  type Span,
} from "./shared.ts";
import { findPeriod } from "./finance.ts";
import { addDays, addMonths } from "../util/dates.ts";
import { squash, titleCaseIfShouting } from "../util/text.ts";
import type { DocLine } from "../util/ocr.ts";

// ---------------------------------------------------------------------------
// Joined text (phrases that wrap across lines)
// ---------------------------------------------------------------------------

export interface Joined {
  text: string;
  folded: string;
  starts: number[];
  lines: DocLine[];
}

export function joinLines(lines: DocLine[]): Joined {
  let text = "";
  let folded = "";
  const starts: number[] = [];
  for (const l of lines) {
    if (text) {
      text += " ";
      folded += " ";
    }
    starts.push(text.length);
    text += l.text;
    folded += l.folded;
  }
  return { text, folded, starts, lines };
}

/** Map a range of joined text back to per-line spans. */
export function joinedSpans(j: Joined, start: number, end: number): Span[] {
  const out: Span[] = [];
  j.lines.forEach((line, i) => {
    const ls = j.starts[i]!;
    const s = Math.max(start, ls);
    const e = Math.min(end, ls + line.text.length);
    if (s < e) out.push({ line, start: s - ls, end: e - ls });
  });
  return out;
}

// ---------------------------------------------------------------------------
// "Label: value" at the start of a line (value on the same line or the next one)
// ---------------------------------------------------------------------------

export function colonLabeled(ctx: Ctx, re: RegExp, opts: { conf?: number; max?: number } = {}): Found<string>[] {
  const out: Found<string>[] = [];
  const conf = opts.conf ?? 0.9;
  ctx.body.forEach((line, i) => {
    for (const hit of labelHits(line, re)) {
      if (!/^[\s\d.()（）•*\-]*$/.test(line.text.slice(0, hit.start))) continue;
      const rest = /^\s*(?:[（(][^)）]{0,24}[)）])?\s*[:：]\s*/.exec(line.text.slice(hit.end));
      if (!rest) continue;
      const from = hit.end + rest[0].length;
      const value = cleanName(line.text.slice(from));
      if (value && /[^\d\s]/.test(value)) {
        out.push({ value: value.slice(0, opts.max ?? 120), conf, spans: [{ line, start: hit.start, end: hit.end }, { line, start: from, end: line.text.length }] });
      } else if (!value) {
        const next = ctx.body[i + 1];
        if (next && !/[:：]\s*\S/.test(next.text) && /[^\d\s]/.test(next.text)) {
          out.push({ value: cleanName(next.text).slice(0, opts.max ?? 120), conf: conf - 0.06, spans: [{ line, start: hit.start, end: hit.end }, { line: next, start: 0, end: next.text.length }] });
        }
      }
      break;
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Numbers & durations
// ---------------------------------------------------------------------------

const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30, "forty-five": 45, "forty five": 45, sixty: 60, ninety: 90,
};

function cjkNumber(s: string): number | null {
  const d: Record<string, number> = { 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (!/^[一二两兩三四五六七八九十]+$/.test(s)) return null;
  const i = s.indexOf("十");
  if (i < 0) return s.length === 1 ? d[s] ?? null : null;
  const tens = i === 0 ? 1 : d[s[0]!] ?? 1;
  const ones = i === s.length - 1 ? 0 : d[s[i + 1]!] ?? 0;
  return tens * 10 + ones;
}

export function parseNumberWord(s: string): number | null {
  const t = s.trim().toLowerCase();
  if (/^\d+$/.test(t)) return +t;
  if (t in WORD_NUM) return WORD_NUM[t]!;
  return cjkNumber(t);
}

type Unit = "day" | "week" | "month" | "year";

function unitOf(u: string): Unit {
  if (/^(?:week|週|周|semana|semaine|woche|settiman)/.test(u)) return "week";
  if (/^(?:month|個月|个月|月|か月|ヶ月|ケ月|カ月|箇月|ヵ月|개월|달|mes|mois|monat|mesi)/.test(u)) return "month";
  if (/^(?:year|yr|年|년|ano|an|jahr|anni|anno|año)/.test(u)) return "year";
  return "day";
}

const NUM = "(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty[- ]five|sixty|ninety|[一二两兩三四五六七八九十]{1,3})";
const PAREN = "(?:\\s*\\(\\d{1,3}\\))?";

const NOTICE_PATTERNS: RegExp[] = [
  new RegExp(`${NUM}${PAREN}\\s*[- ]?(days?|months?|weeks?)['’]?\\s+(?:advance\\s+|prior\\s+|advanced\\s+)?(?:written\\s+)?(?:notice|notification)`),
  new RegExp(`notice(?:\\s+period)?\\s*(?:of|:|is|shall be)?\\s*(?:at least|not less than|no less than)?\\s*${NUM}${PAREN}\\s*(days?|months?|weeks?)`),
  new RegExp(`(?:notice|notify|notification)[^.]{0,60}?${NUM}${PAREN}\\s*(days?|months?|weeks?)\\s+(?:prior to|before|in advance)`),
  new RegExp(`${NUM}${PAREN}\\s*(days?|months?|weeks?)\\s+(?:prior to|before)\\s+(?:the\\s+)?(?:end|expiration|expiry|termination)[^.]{0,60}?(?:notice|notify)`),
  new RegExp(`(?:提前|前)\\s*${NUM}\\s*(日|天|個月|个月|月|週|周)\\s*(?:以)?(?:書面|书面)?(?:方式)?(?:通知|告知)`),
  new RegExp(`${NUM}\\s*(日|天|個月|个月|月)\\s*前\\s*(?:以)?(?:書面|书面)?(?:通知|告知)`),
  new RegExp(`${NUM}\\s*(日|か月|ヶ月|ケ月|カ月|箇月|ヵ月)\\s*前(?:まで)?に?[^。]{0,20}?(?:通知|申し出|申出|予告|通告)`),
  new RegExp(`${NUM}\\s*(일|개월|달)\\s*전(?:까지)?[^.]{0,20}?(?:통지|통보|고지)`),
  new RegExp(`(?:preaviso|aviso previo|aviso)\\s+(?:previo\\s+)?(?:por escrito\\s+)?(?:de|con)\\s+(?:al menos\\s+)?${NUM}\\s*(dias|meses|semanas)`),
  new RegExp(`(?:con|com)\\s+(?:al menos\\s+|pelo menos\\s+)?${NUM}\\s*(dias|meses|semanas)\\s+de\\s+(?:antelacion|anticipacion|antecedencia|preaviso|aviso previo)`),
  new RegExp(`preavis\\s+(?:ecrit\\s+)?(?:de|d'au moins)\\s+${NUM}\\s*(jours|mois|semaines)`),
  new RegExp(`${NUM}\\s*(jours|mois|semaines)\\s+(?:de preavis|avant)`),
  new RegExp(`kundigungsfrist\\s*(?:von|betragt|:)?\\s*${NUM}\\s*(tagen?|monaten?|monate|wochen)`),
  new RegExp(`(?:mit einer frist von|unter einhaltung einer frist von)\\s+${NUM}\\s*(tagen?|monaten?|monate|wochen)`),
  new RegExp(`preavviso\\s+(?:scritto\\s+)?di\\s+(?:almeno\\s+)?${NUM}\\s*(giorni|mesi|settimane)`),
  new RegExp(`${NUM}\\s*(giorni|mesi|settimane)\\s+di\\s+preavviso`),
];

export interface NoticePeriod {
  days: number;
  amount: number;
  unit: Unit;
  found: Found<number>;
}

export function findNoticePeriod(ctx: Ctx): NoticePeriod | undefined {
  const j = joinLines(ctx.body);
  for (const re of NOTICE_PATTERNS) {
    const m = re.exec(j.folded);
    if (!m) continue;
    const n = parseNumberWord(m[1]!);
    if (!n || n > 365) continue;
    const unit = unitOf(m[2]!);
    const days = unit === "month" ? n * 30 : unit === "week" ? n * 7 : unit === "year" ? n * 365 : n;
    return { days, amount: n, unit, found: { value: days, conf: 0.86, spans: joinedSpans(j, m.index, m.index + m[0].length) } };
  }
  return undefined;
}

/** Last day to give notice before `end`, using calendar months when the period is in months. */
export function noticeDeadline(end: Found<string>, notice: NoticePeriod): Found<string> {
  const iso = notice.unit === "month" ? addMonths(end.value, -notice.amount) : addDays(end.value, -notice.days);
  return { value: iso, conf: Math.round(Math.min(end.conf, notice.found.conf) * 95) / 100, spans: [...end.spans, ...notice.found.spans] };
}

const TERM_LENGTH =
  /(?:term|period|duration)\s+of\s+(?:one|\d{1,3}|two|three|five|ten|twelve|twenty-four|thirty-six)?\s*(?:\(\d+\)\s*)?(\d{1,3}|one|two|three|five|ten|twelve)?\s*(years?|months?)|(?:期間|期限|租期)(?:為|为|は|：|:)?\s*(\d{1,2}|[一二两兩三四五六七八九十]{1,3})\s*(年|個月|个月|か月|ヶ月|ケ月|カ月)/;

function termEnd(ctx: Ctx, start: Found<string>): Found<string> | undefined {
  const j = joinLines(ctx.body);
  const m = TERM_LENGTH.exec(j.folded);
  if (!m) return undefined;
  const raw = (m[2] ?? m[4] ?? /(\d{1,3}|one|two|three|five|ten|twelve)/.exec(m[0])?.[1]) ?? "";
  const n = parseNumberWord(raw);
  if (!n) return undefined;
  const unit = unitOf(m[3] ?? m[5] ?? "");
  const months = unit === "year" ? n * 12 : unit === "month" ? n : 0;
  if (!months) return undefined;
  return { value: addDays(addMonths(start.value, months), -1), conf: 0.72, spans: joinedSpans(j, m.index, m.index + m[0].length) };
}

// ---------------------------------------------------------------------------
// Parties
// ---------------------------------------------------------------------------

const LANDLORD_ROLE = /landlord|lessor|owner|arrendador|locador|bailleur|vermieter|locatore|出租人|房東|房东|貸主|賃貸人|임대인/;
const TENANT_ROLE = /tenant|lessee|resident|arrendatario|inquilino|locataire|mieter|conduttore|locatario|承租人|房客|借主|賃借人|임차인/;

interface Party {
  name: string;
  role?: string;
  spans: Span[];
  conf: number;
}

const INTRO: [RegExp, RegExp][] = [
  [/\bbetween\s+/g, /\s+and\s+/g],
  [/\bentre\s+/g, /\s+(?:y|e|et)\s+/g],
  [/\bzwischen\s+/g, /\s+und\s+/g],
  [/\b(?:tra|fra)\s+/g, /\s+e\s+/g],
];
const CLAUSE_END = /;|:|\.(?=\s+[A-Z“"(]|\s*$)|\b(?:collectively|whereas|witnesseth|in consideration|for the (?:lease|rental|purpose|provision)|regarding|with respect to|ci-apres|en adelante colectivamente)\b/g;
const ABBREV = /\b(?:inc|ltd|llc|co|corp|jr|sr|st|no|dr|mr|mrs|ms|n\.v|s\.a|l\.l\.c|p\.c)$/i;

function parseParty(raw: string): Party | null {
  let role: string | undefined;
  const parens = raw.match(/\(([^)]*)\)/g) ?? [];
  for (const p of parens) {
    const q = /["“'‘]([^"”'’]+)["”'’]/.exec(p);
    role = (q ? q[1] : p.slice(1, -1)).trim().toLowerCase();
  }
  let name = raw.replace(/\([^)]*\)/g, " ");
  // Cut descriptors ("Jane Smith, an individual residing at …") but keep ", Inc." style suffixes.
  const comma = /,\s*(?!(?:inc|llc|l\.l\.c|ltd|corp|co|gmbh|s\.a|plc|lp|llp|n\.v|b\.v)\b)/i.exec(name);
  if (comma) name = name.slice(0, comma.index);
  name = cleanName(name.replace(/^(?:the\s+)(?=[a-z])/i, ""));
  if (!name || name.length > 80 || !/[A-Za-z\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(name)) return null;
  return { name: titleCaseIfShouting(name), role, spans: [], conf: 0.88 };
}

function betweenParties(ctx: Ctx): Party[] {
  const j = joinLines(ctx.body.slice(0, 40));
  for (const [intro, conj] of INTRO) {
    intro.lastIndex = 0;
    const m = intro.exec(j.folded);
    if (!m) continue;
    const from = m.index + m[0].length;
    const win = j.folded.slice(from, from + 400);
    let end = win.length;
    CLAUSE_END.lastIndex = 0;
    let e: RegExpExecArray | null;
    while ((e = CLAUSE_END.exec(j.text.slice(from, from + 400)))) {
      if (e[0] === "." && ABBREV.test(j.text.slice(from, from + e.index))) continue;
      end = e.index;
      break;
    }
    const clause = win.slice(0, end);
    conj.lastIndex = 0;
    let cut: RegExpExecArray | null = null;
    let c: RegExpExecArray | null;
    while ((c = conj.exec(clause))) {
      if (!cut) cut = c;
      if (/\)\s*,?$/.test(clause.slice(0, c.index))) {
        cut = c;
        break;
      }
    }
    if (!cut) continue;
    const rawA = j.text.slice(from, from + cut.index);
    const rawB = j.text.slice(from + cut.index + cut[0].length, from + end);
    const a = parseParty(rawA);
    const b = parseParty(rawB);
    if (!a || !b) continue;
    a.spans = joinedSpans(j, from, from + cut.index);
    b.spans = joinedSpans(j, from + cut.index + cut[0].length, from + end);
    return [a, b];
  }
  return [];
}

const CJK_PARTY = /([^\s（(）)「」“”"。、，,：:]{2,40}?)\s*[（(]\s*以下(?:簡稱|简称|稱|称|同じ)?[「“"]?\s*(甲方|乙方|丙方|甲|乙|丙)\s*[」”"]?(?:という)?。?\s*[）)]/g;

function cjkParties(ctx: Ctx): Party[] {
  const j = joinLines(ctx.body.slice(0, 40));
  const out: Party[] = [];
  CJK_PARTY.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CJK_PARTY.exec(j.text))) {
    let name = m[1]!;
    const lead = /^(?:.*[はと与與和及])?/.exec(name)![0];
    if (lead && lead.length < name.length && /[はと与與和及]$/.test(lead)) name = name.slice(lead.length);
    name = cleanName(name);
    if (name.length >= 2) out.push({ name, role: m[2], spans: joinedSpans(j, m.index, m.index + m[1]!.length), conf: 0.86 });
  }
  return out;
}

const PARTY_LABELS = labelRe([
  "party a", "party b", "client", "customer", "contractor", "consultant", "service provider", "provider", "supplier", "buyer",
  "purchaser", "seller", "vendor", "employer", "employee", "licensor", "licensee", "landlord", "tenant", "lessor", "lessee",
  "甲方", "乙方", "丙方", "委託人", "受託人", "委托方", "受托方", "出租人", "承租人", "委託者", "受託者", "発注者", "受注者", "賃貸人", "賃借人", "貸主", "借主",
  /甲(?=\s*[:：])/, /乙(?=\s*[:：])/, "갑", "을", "임대인", "임차인",
  "arrendador", "arrendatario", "cliente", "proveedor", "contratante", "contratado", "locador", "locatario", "bailleur", "locataire",
  "prestataire", "auftraggeber", "auftragnehmer", "vermieter", "mieter", "committente", "fornitore", "locatore", "conduttore",
]);

function labeledParties(ctx: Ctx): Party[] {
  return colonLabeled(ctx, PARTY_LABELS, { conf: 0.9, max: 80 }).map((f) => {
    const labelSpan = f.spans[0]!;
    const role = labelSpan.line.folded.slice(labelSpan.start, labelSpan.end);
    const name = cleanName(f.value.replace(/[（(][^)）]*[)）]/g, " ").split(/\s{2,}/)[0]!);
    return { name: titleCaseIfShouting(name), role, spans: f.spans.slice(1), conf: f.conf };
  }).filter((p) => p.name.length >= 2 && !/^(?:signature|sign|date|name|by)\b/i.test(p.name));
}

function allParties(ctx: Ctx): Party[] {
  const seen = new Set<string>();
  const out: Party[] = [];
  for (const p of [...labeledParties(ctx), ...betweenParties(ctx), ...cjkParties(ctx)]) {
    const k = squash(p.name).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const EFFECTIVE_LABELS = labelRe([
  "effective date", "effective as of", "effective on", "effective", "commencement date", "commencing on", "commencing", "start date",
  "starting on", "begins on", "beginning on", "dated as of", "made as of", "entered into as of", "as of", "lease start date", "move-in date",
  "生效日期", "生效日", "起租日", "租期起", "開始日期", "开始日期", "起始日", "契約開始日", "契約日", "締結日", "賃貸借開始日", "개시일", "시작일", "계약일",
  "fecha de inicio", "fecha de entrada en vigor", "en vigor desde", "data de inicio", "data de inicio da vigencia", "date d'effet",
  "date de debut", "prend effet le", "beginn", "mietbeginn", "vertragsbeginn", "gultig ab", "data di decorrenza", "decorrenza", "data di inizio",
]);
const SIGNED_LABELS = labelRe([
  "made on", "made and entered into on", "entered into on", "signed on", "dated", "date of agreement", "agreement date",
  "簽約日期", "签订日期", "簽訂日期", "签署日期", "立約日期", "契約締結日", "署名日", "체결일",
  "fecha de firma", "firmado el", "data da assinatura", "fait le", "unterzeichnet am", "datum", "firmato il",
]);
const EXPIRY_LABELS = labelRe([
  "expiration date", "expiry date", "termination date", "end date", "expires on", "expire on", "terminates on", "ending on", "ends on",
  "lease end date", "lease end", "move-out date",
  "到期日", "終止日", "终止日", "結束日期", "结束日期", "租期迄", "契約終了日", "満了日", "賃貸借終了日", "만료일", "종료일",
  "fecha de vencimiento", "fecha de terminacion", "fecha de finalizacion", "data de termino", "data de vencimento", "date d'expiration",
  "date de fin", "date d'echeance", "vertragsende", "mietende", "enddatum", "endet am", "data di scadenza", "scadenza", "data di fine",
]);
const TERM_LABELS = labelRe([
  "term of lease", "lease term", "contract term", "contract period", "term", "period", "rental period",
  "合約期間", "合同期限", "合同期間", "租賃期間", "租赁期间", "租期", "契約期間", "賃貸借期間", "계약기간", "임대차기간",
  "vigencia", "plazo", "duracion", "vigencia do contrato", "prazo", "duree", "laufzeit", "mietzeit", "durata",
]);

function datePair(ctx: Ctx): { start?: Found<string>; end?: Found<string> } {
  const start = best(labeled(ctx, EFFECTIVE_LABELS, dateParser(ctx), { below: 1, exclude: /birth|出生/ }));
  const end = best(labeled(ctx, EXPIRY_LABELS, dateParser(ctx), { below: 1 }));
  if (start && end && start.value <= end.value) return { start, end };
  const period = findPeriod(ctx, TERM_LABELS);
  if (period && period.value.includes("/")) {
    const [s, e] = period.value.split("/") as [string, string];
    const conf = Math.min(period.conf + 0.08, 0.9);
    return {
      start: start ?? { value: s, conf, spans: period.spans },
      end: end && end.value >= s ? end : { value: e, conf, spans: period.spans },
    };
  }
  let s = start;
  if (!s) {
    const signed = best(labeled(ctx, SIGNED_LABELS, dateParser(ctx), { below: 1 }));
    if (signed) s = { ...signed, conf: 0.8 };
  }
  const e = end ?? (s ? termEnd(ctx, s) : undefined);
  return { start: s, end: e };
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

const CONTRACT_WORDS =
  /agreement|contract|addendum|memorandum of understanding|合約|合同|協議|协议|契約書|契約|覚書|계약서|계약|contrato|convenio|acuerdo|contrat|accord|convention|vertrag|vereinbarung|contratto|accordo/;

const RENEW_AUTO =
  /automatically renew|auto-renew|auto renew|renew automatically|automatic renewal|自動續約|自动续约|自動續期|自动续期|自動更新|自動的に更新|자동\s*갱신|자동으로\s*갱신|renovacion automatica|se renovara automaticamente|renovacao automatica|renovado automaticamente|renouvellement automatique|tacite reconduction|reconduit tacitement|verlangert sich automatisch|automatische verlangerung|stillschweigend verlangert|rinnovo automatico|tacito rinnovo|si rinnova automaticamente/;
const RENEW_NONE =
  /(?:shall|will) not (?:automatically )?renew|no automatic renewal|non-renewable|not be renewed|不自動續約|不自动续约|不續約|不续约|更新しない|갱신되지 않|no se renovara|nao sera renovado|ne sera pas renouvele|keine automatische verlangerung|non si rinnova/;

const AMOUNT_LABELS = labelRe([
  "total contract price", "total contract value", "contract price", "contract amount", "contract value", "contract sum", "total fee",
  "total fees", "total amount", "fee", "fees", "compensation", "consideration", "price",
  "合約金額", "合约金额", "合同金额", "合同總價", "合同总价", "總價款", "总价款", "總價", "总价", "契約金額", "委託料", "報酬額", "報酬", "계약금액", "계약 금액",
  "importe total", "precio total", "importe", "precio", "valor total", "valor do contrato", "montant total", "montant", "prix",
  "vergutung", "gesamtpreis", "preis", "corrispettivo", "importo totale", "importo",
]);

function contractTitle(ctx: Ctx): Found<string> | undefined {
  for (const line of ctx.body.slice(0, 6)) {
    const t = squash(line.text);
    if (t.length < 4 || t.length > 90) continue;
    if (!CONTRACT_WORDS.test(line.folded)) continue;
    if (/^(?:this|the|el|la|le|der|die|das|il|本)(?![a-z0-9])/i.test(t) && t.length > 50) continue;
    return { value: titleCaseIfShouting(cleanName(t)), conf: 0.88, spans: [{ line, start: 0, end: line.text.length }] };
  }
  return undefined;
}

export function extractContract(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const parties = allParties(ctx).slice(0, 6);
  if (parties.length) {
    const conf = parties.length >= 2 ? Math.min(...parties.map((p) => p.conf)) : 0.7;
    fields.push(makeField("parties", { value: parties.map((p) => p.name), conf, spans: parties.flatMap((p) => p.spans) }));
  }
  const title = contractTitle(ctx);
  if (title) fields.push(makeField("title", title));
  const { start, end } = datePair(ctx);
  let effective = start;
  if (!effective) {
    const f = firstDate(ctx, { skip: /birth|出生|生年月日/ });
    if (f) effective = { ...f, conf: Math.min(f.conf, 0.6) };
  }
  if (effective) fields.push(makeField("effectiveDate", effective));
  if (end) fields.push(makeField("expiryDate", end));
  pushRenewal(ctx, fields);
  const notice = findNoticePeriod(ctx);
  if (notice) {
    fields.push(makeField("noticePeriodDays", notice.found));
    if (end) fields.push(makeField("noticeDeadline", noticeDeadline(end, notice)));
  }
  const amount = best(labeled(ctx, AMOUNT_LABELS, moneyParser(ctx), { below: 1, conf: 0.86, exclude: /late fee|penalty|違約金|违约金|deposit|押金/ }));
  if (amount) fields.push(makeField("amount", amount));
  return fields;
}

function pushRenewal(ctx: Ctx, fields: Field[]): void {
  const j = joinLines(ctx.body);
  const none = RENEW_NONE.exec(j.folded);
  const auto = RENEW_AUTO.exec(j.folded);
  const m = none ?? auto;
  if (!m) return;
  fields.push(makeField("renewal", { value: none ? "none" : "auto", conf: 0.85, spans: joinedSpans(j, m.index, m.index + m[0].length) }));
}

// ---------------------------------------------------------------------------
// Lease
// ---------------------------------------------------------------------------

const LANDLORD_LABELS = labelRe([
  "landlord", "lessor", "owner", "property manager", "managing agent",
  "出租人", "房東", "房东", "甲方", "貸主", "賃貸人", "임대인", "arrendador", "locador", "bailleur", "vermieter", "locatore",
]);
const ADDRESS_LABELS = labelRe([
  "premises address", "property address", "rental property", "leased premises", "address of premises", "premises", "property",
  "rental address", "unit address", "address",
  "租賃標的", "租赁标的", "房屋坐落", "房屋地址", "房屋座落", "租賃地址", "租赁地址", "地址", "物件所在地", "所在地", "物件名", "임대 주소", "소재지",
  "domicilio del inmueble", "direccion del inmueble", "inmueble", "endereco do imovel", "imovel", "adresse du logement", "adresse",
  "mietobjekt", "anschrift", "adresse", "indirizzo dell'immobile", "immobile", "indirizzo",
]);
const RENT_LABELS = labelRe([
  "monthly rent", "base rent", "rent amount", "rent per month", "rent",
  "月租金", "每月租金", "租金", "月租", "月額賃料", "賃料", "家賃", "월세", "월 차임", "차임",
  "renta mensual", "alquiler mensual", "renta", "alquiler", "aluguel mensal", "aluguel", "loyer mensuel", "loyer", "monatsmiete",
  "kaltmiete", "warmmiete", "miete", "canone mensile", "canone di locazione", "canone",
]);
const DEPOSIT_LABELS = labelRe([
  "security deposit", "damage deposit", "deposit", "押金", "保證金", "保证金", "押租金", "敷金", "保証金", "보증금",
  "deposito de garantia", "fianza", "deposito", "caucao", "depot de garantie", "caution", "mietkaution", "kaution",
  "deposito cauzionale", "cauzione",
]);
const PET_WORDS = /\bpets?\b|\banimals?\b|寵物|宠物|ペット|動物|반려동물|애완동물|mascota|animais de estimacao|animal de estimacao|animaux|haustier|tierhaltung|animali domestici|animali/;

export function extractLease(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const parties = allParties(ctx);
  let landlord: Found<string> | undefined;
  const byRole = parties.find((p) => p.role && LANDLORD_ROLE.test(p.role) && !TENANT_ROLE.test(p.role));
  if (byRole) landlord = { value: byRole.name, conf: byRole.conf, spans: byRole.spans };
  if (!landlord) {
    const l = colonLabeled(ctx, LANDLORD_LABELS, { conf: 0.88, max: 80 })[0];
    if (l) landlord = { ...l, value: titleCaseIfShouting(cleanName(l.value.replace(/[（(][^)）]*[)）]/g, " "))) };
  }
  if (landlord) fields.push(makeField("landlord", landlord));
  const address =
    colonLabeled(ctx, ADDRESS_LABELS, { conf: 0.88, max: 160 })[0] ??
    locatedAt(ctx);
  if (address) fields.push(makeField("address", address));
  const { start, end } = datePair(ctx);
  if (start) fields.push(makeField("startDate", start));
  if (end) fields.push(makeField("endDate", end));
  const rent = best(labeled(ctx, RENT_LABELS, moneyParser(ctx), { below: 1, exclude: /late|deposit|押金|敷金|prorat|first month.*last month|保證金|保证金|보증금|kaution|fianza/ }));
  if (rent) fields.push(makeField("monthlyRent", rent));
  const deposit = best(labeled(ctx, DEPOSIT_LABELS, moneyParser(ctx), { below: 1 }));
  if (deposit) fields.push(makeField("deposit", deposit));
  const notice = findNoticePeriod(ctx);
  if (notice) {
    fields.push(makeField("noticePeriodDays", notice.found));
    if (end) fields.push(makeField("noticeDeadline", noticeDeadline(end, notice)));
  }
  const pet = ctx.body.find((l) => PET_WORDS.test(l.folded));
  if (pet) {
    const m = /^\s*(?:\d+[.)]\s*)?(?:pets?|animals?|寵物|宠物|ペット|반려동물|mascotas?|animaux|haustiere|animali)\s*[:：.]\s*/i.exec(pet.text);
    const s = m ? m[0].length : 0;
    const value = squash(pet.text.slice(s)).slice(0, 160);
    if (value) fields.push(makeField("petClause", { value, conf: 0.8, spans: [{ line: pet, start: s, end: pet.text.length }] }));
  }
  return fields;
}

function locatedAt(ctx: Ctx): Found<string> | undefined {
  const j = joinLines(ctx.body.slice(0, 40));
  const m = /\b(?:located at|known as|situated at|premises at|ubicado en|situado en|localizado na|situe au|situe a|gelegen in|sito in)\s+(.{6,140}?)(?:\s*\(|[.;](?=\s|$)|,?\s+(?:for|to|under|and the|hereinafter)\b)/.exec(j.folded);
  if (!m) return undefined;
  const s = m.index + m[0].indexOf(m[1]!);
  const value = cleanName(j.text.slice(s, s + m[1]!.length));
  return value ? { value, conf: 0.8, spans: joinedSpans(j, s, s + m[1]!.length) } : undefined;
}

