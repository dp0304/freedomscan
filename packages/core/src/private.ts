/**
 * Everything on the pages that tells who somebody is, for blacking out (§8.4 塗黑). `detectPii` wants
 * proof, a check digit that fits; here what looks like such a number is enough. One misread digit must
 * not leave it standing, and a box too many is taken away with one tap.
 */
import type { Box, RegionCode } from "@freedomscan/schema";
import { findMrz, looksLikeMrz } from "./mrz.ts";
import { personNames } from "./people.ts";
import { detectPii } from "./pii.ts";
import { findAll } from "./proof/find.ts";
import { findWrittenDates } from "./proof/calendar.ts";
import type { OcrPage, PiiKind } from "./types.ts";
import { hasOwnSigns, westernDigits, writingOf } from "./scripts/letters.ts";
import { isNoPerson, privateInScripts } from "./scripts/private.ts";
import { privateInTongues } from "./private-tongues.ts";
import { boxForPageRange, pageText, toDocLines } from "./util/ocr.ts";
import { fold1to1, toHalfWidth } from "./util/text.ts";

export type PrivateKind = PiiKind | "id_number" | "mrz" | "birth_date" | "address" | "name";

/** In the order of how much harm they do in wrong hands. */
export const PRIVATE_KINDS: readonly PrivateKind[] = [
  "tw_national_id",
  "cn_resident_id",
  "us_ssn",
  "passport_number",
  "id_number",
  "mrz",
  "credit_card",
  "bank_account",
  "iban",
  "birth_date",
  "name",
  "address",
  "phone",
  "email",
];

const NUMBERS: ReadonlySet<PrivateKind> = new Set<PrivateKind>(["tw_national_id", "cn_resident_id", "us_ssn", "passport_number", "id_number", "credit_card", "bank_account", "iban", "phone"]);

/** One place in one line of a page. */
export interface PrivateMatch {
  kind: PrivateKind;
  page: number;
  /** Offsets within the text of the page. */
  start: number;
  end: number;
  text: string;
  box?: Box;
}

const HAN = "\\u3400-\\u9fff";
/** Two-character labels are often set wide apart, on Chinese ID cards for one: 「出　生」, 「住　址」. */
const BIRTH_LABEL = /出[ 　\t]{0,3}生(?:年月日|日期)?|生日|date\s+of\s+birth|birth\s*date|\bdob\b|born\b|geburtsdatum|geburtstag|date\s+de\s+naissance|ne\(e\)\s+le|fecha\s+de\s+nacimiento|data\s+di\s+nascita|data\s+de\s+nascimento|生年月日|생년월일/g;
const ADDRESS_LABEL =
  /(?:通訊|通讯|戶籍|户籍|聯絡|联系|收件|收貨|收货|送貨|寄件|居住|現居|现居|公司|家庭|住家|註冊|注册|帳單|账单)?(?:地[ 　\t]{0,3}址|住[ 　\t]{0,3}址|住[ 　]所)|주소|\b(?:(?:home|mailing|billing|shipping|street|postal)\s+)?address\b|anschrift|\badresse\b|\bdireccion\b|\bindirizzo\b|\bendereco\b|\bdomicilio\b/g;
/** Labels of numbers that belong to a person but have no form of their own. */
const NUMBER_LABEL =
  /(?:證件|证件|駕照|驾照|駕駛執照|驾驶证|居留證|居留证|健保卡|社保卡|社会保障|病歷|病历|就醫|学生证|學生證|會員|会员|簽證|签证|保單|保单|公民身份|身份證|身份证|身分證)(?:統一編號|字號|號碼|号码|編號|编号|卡號|卡号|號|号)|(?:driver'?s?\s+)?licen[cs]e\s*(?:no|number|#)\.?|\bid\s*(?:no|number|#)\.?|(?:policy|member|patient|medical\s+record|visa)\s*(?:id|no|number|#)\.?|\bmrn\b|ausweisnummer|personalausweis-?nr\.?|\bdni\b|\bnie\b|codice\s+fiscale|\bcpf\b|numero\s+de\s+securite\s+sociale/g;

/** 「臺北市信義區範例路 123 號 4 樓」: a place and a number on a street. */
const PLACE_CJK = new RegExp(
  `[${HAN}]{2,}?(?:省|市|縣|县|區|区|鄉|乡|鎮|镇|州)[${HAN}]*?(?:路|街|道|巷|弄|村|里|園|园|苑|段)[${HAN}\\d０-９一二三四五六七八九十、，, 　之-]*?[\\d０-９一二三四五六七八九十]+[ 　]?(?:號|号|弄|棟|栋)(?:之[\\d０-９一二三四五六七八九十]+|[ 　]?[\\dA-Za-z０-９一二三四五六七八九十]{1,5}[ 　]?(?:樓|楼|室|棟|栋|幢|單元|单元|層|层|號|号))*`,
  "g",
);
const STREET = "St(?:reet)?|Ave(?:nue)?|R(?:oa)?d|Blvd|Boulevard|La?ne?|Dr(?:ive)?|Way|C(?:our)?t|Pl(?:ace)?|Sq(?:uare)?|Terrace|Highway|Hwy|Parkway|Pkwy|Close|Crescent";
/** "55 Placeholder Avenue Springfield, TX 00000" */
const PLACE_EN = new RegExp(`(?<![\\w.,-])\\d{1,5}[A-Za-z]?,? (?:[A-Z][\\w'’.-]*,? ){1,4}(?:${STREET})\\b\\.?(?:,? (?:Suite|Ste|Apt|Unit|Floor|Fl|#)\\.? ?[\\w-]+)?(?:[, ]+[A-Z][\\w .'’-]{2,30},? [A-Z]{2}\\.? \\d{5}(?:-\\d{4})?)?`, "g");
const PLACE_DE = /\p{Lu}[\p{L}.-]*(?:straße|strasse|str\.|weg|platz|allee|gasse)\s+\d+\s?[a-z]?(?:,?\s+\d{5}\s+\p{Lu}[\p{L}-]+)?/gu;
const CITY_LINE = /^\s*[A-Z][\w .'’-]{1,30},? [A-Z]{2}\.? \d{5}(?:-\d{4})?\s*$/;
/** A line that goes on with the address above it: 「演示路 1 號 9 棟 101 室」. */
const GOES_ON = /^[^:：\t]{0,24}?[\d０-９一二三四五六七八九十]\s?(?:號|号|樓|楼|室|棟|栋|弄|幢|單元|单元|層|层)/;

/** On a European driving licence numbers say what is what: 1 the family name, 2 the first names, 3 the day of birth, 4d and 5 its numbers, 8 the address. */
const LICENCE = /driving licen[cs]e|fuhrerschein|permis de conduire|permiso de conduccion|patente di guida|carta de conducao|водительское удостоверение|посвідчення водія|пасведчанне вадзіцеля|свидетелство за управление|возачка дозвола|αδεια οδηγηση[ςσ]/;
const LICENCE_LINE = /^\s*([12358]|4\s?d)(?:[.)]+\s*|\s+)(?=\S)/i;

interface Range {
  kind: PrivateKind;
  start: number;
  end: number;
}

const matches = (re: RegExp, s: string): RegExpExecArray[] => [...s.matchAll(re)] as RegExpExecArray[];

function inText(text: string, isMrz: (line: string) => boolean): Range[] {
  const out: Range[] = [];
  const h = toHalfWidth(text);
  const f = fold1to1(h);
  const add = (kind: PrivateKind, start: number, end: number): void => {
    // Blanks at the ends are no part of it, and a box covers one line at most.
    let from = start;
    for (const part of text.slice(start, end).split(/[\n\t]/)) {
      const lead = part.length - part.trimStart().length;
      if (part.trim()) out.push({ kind, start: from + lead, end: from + lead + part.trim().length });
      from += part.length + 1;
    }
  };
  const lineEnd = (i: number): number => (text.indexOf("\n", i) < 0 ? text.length : text.indexOf("\n", i));

  let at = 0;
  for (const line of text.split("\n")) {
    if (isMrz(line)) add("mrz", at, at + line.length);
    at += line.length + 1;
  }

  // Numbers behind a label, whatever they look like.
  for (const m of matches(NUMBER_LABEL, f)) {
    const from = m.index + m[0].length;
    const v = /^[\s:：#.]*([A-Z]{0,3}[ -]?\d[\dA-Z]*(?:[ -]?[\dA-Z]*\d[\dA-Z]*)*(?:\(\w\))?)/i.exec(h.slice(from, from + 48));
    if (!v || v[1]!.replace(/\D/g, "").length < 5) continue;
    const start = from + v[0].length - v[1]!.length;
    add("id_number", start, start + v[1]!.length);
  }

  for (const m of matches(BIRTH_LABEL, f)) {
    const from = m.index + m[0].length;
    const [date] = findWrittenDates(h.slice(from, from + 48)).filter((d) => d.start <= 24);
    if (date) add("birth_date", from + date.start, from + date.end);
  }

  for (const m of matches(ADDRESS_LABEL, f)) {
    // "e-mail address", "IP address" and 「網址」 are other things.
    if (/(?:e-?mail|ip|web|mac)\s*$/.test(f.slice(Math.max(0, m.index - 8), m.index))) continue;
    let start = m.index + m[0].length;
    // 「地址、電話：」 on invoices, "Address / 地址" on forms.
    start += /^[ 　]*(?:[/、,及和][ 　]*[^\s:：\d]{1,10})?[ 　]*[:：]?[ 　]*[\t\n]?[ 　]*/.exec(f.slice(start))![0].length;
    const stop = lineEnd(start);
    const tab = text.slice(start, stop).indexOf("\t");
    let end = tab < 0 ? stop : start + tab;
    // 「…號　聯絡電話：…」, 「…號000-00000000」: the next label or a telephone number ends it.
    const next = /[ 　]+[^\s:：]{2,8}\s*[:：]|(?:\(?0\d{1,3}\)?-|\+)\d[\d -]{5,}/.exec(h.slice(start, end));
    if (next && next.index > 0) end = start + next.index;
    const value = text.slice(start, end).trim();
    if (value.length < 5 || /@|https?:|www\./.test(value) || !/[\d０-９一二三四五六七八九十]|[省市縣县區区鄉乡鎮镇路街]/.test(value)) continue;
    add("address", start, end);
    for (let from = lineEnd(start) + 1, n = 0; n < 2 && from < text.length; n++) {
      const to = lineEnd(from);
      const line = h.slice(from, to);
      if (!GOES_ON.test(line) && !CITY_LINE.test(line)) break;
      add("address", from, to);
      from = to + 1;
    }
  }
  if (LICENCE.test(f)) {
    let from = 0;
    let named = false;
    for (const line of text.split("\n")) {
      const m = LICENCE_LINE.exec(line);
      const start = from + (m?.[0].length ?? 0);
      const value = line.slice(m?.[0].length ?? 0).split("\t")[0]!.trimEnd();
      const letters = /^[\p{L}\p{M}\s'’.,-]{2,}$/u.test(value);
      // "1. ОРЛОВ" / "ORLOV": the same in Latin letters stands in the line below.
      if (letters && ((m && /[12]/.test(m[1]!)) || (named && !m && /^[A-Z\s'’-]+$/.test(value)))) add("name", start, start + value.length);
      else if (m?.[1] === "3") for (const d of findWrittenDates(value).slice(0, 1)) add("birth_date", start + d.start, start + d.end);
      else if (m?.[1] === "8") add("address", start, start + value.length);
      else if (m && !letters && value.replace(/\D/g, "").length >= 5) add("id_number", start, start + value.length);
      named = !!m && /[12]/.test(m[1]!);
      from += line.length + 1;
    }
  }
  // Without a label: a place with a number on a street.
  const labelled = out.filter((r) => r.kind === "address");
  const known = (m: RegExpExecArray): boolean => labelled.some((r) => r.start < m.index + m[0].length && m.index < r.end);
  for (const m of [...matches(PLACE_CJK, h), ...matches(PLACE_DE, h)]) if (!known(m)) add("address", m.index, m.index + m[0].length);
  for (const m of matches(PLACE_EN, h)) {
    if (known(m)) continue;
    add("address", m.index, m.index + m[0].length);
    const from = lineEnd(m.index) + 1;
    const to = lineEnd(from);
    if (from < text.length && CITY_LINE.test(h.slice(from, to))) add("address", from, to);
  }
  return out;
}

/**
 * Whether more of it goes unseen than usual: papers in Cyrillic, Greek, Arabic, Hindi or Thai. On photos of such papers
 * a third of the names and half of the numbers were missed, so whoever passes one on has to look at every page.
 */
export const privateMayHide = (pages: readonly OcrPage[]): boolean => pages.some((p) => writingOf(pageText(p)).main !== undefined);

/** All of it on all pages. `names`: people known from elsewhere, the fields of the document for one. */
export function detectPrivate(pages: OcrPage[], opts: { region?: RegionCode; now?: Date; names?: readonly string[] } = {}): PrivateMatch[] {
  const lines = toDocLines(pages);
  const mrz = findMrz(pages, opts);
  const found: (Range & { page: number })[] = [];
  const names = new Set((opts.names ?? []).filter((n) => !isNoPerson(n)));
  // Korean, Spanish, Portuguese and Italian have their own titles, numbers and ways to write an address.
  const tongue = privateInTongues(pages, opts.now);
  for (const n of tongue?.names ?? []) names.add(n);
  for (const page of pages) {
    const text = pageText(page);
    if (!text.trim()) continue;
    for (const m of detectPii([page], { ...opts, loose: true })) found.push({ kind: m.kind, page: page.page, start: m.start, end: m.end });
    // ٠١٠٠٠٠٠٤١٧٠ is a telephone number as well. The length stays the same.
    const western = hasOwnSigns(text) ? westernDigits(text) : text;
    if (western !== text) for (const m of detectPii(western, { ...opts, loose: true })) found.push({ kind: m.kind, page: page.page, start: m.start, end: m.end });
    for (const r of inText(text, mrz ? looksLikeMrz : () => false)) found.push({ ...r, page: page.page });
    for (const name of personNames(text)) names.add(name);
  }
  if (mrz) {
    for (const n of [`${mrz.surname} ${mrz.givenNames}`, `${mrz.givenNames} ${mrz.surname}`, mrz.surname, mrz.givenNames]) if (n && n.trim().length > 1) names.add(n.trim());
    if (mrz.birthDate) for (const d of findAll(pages, { kind: "date", value: mrz.birthDate }, opts)) found.push({ kind: "birth_date", page: d.page, start: d.start, end: d.end });
  }
  for (const value of names) for (const n of findAll(pages, { kind: "name", value }, opts)) found.push({ kind: "name", page: n.page, start: n.start, end: n.end });

  for (const iso of tongue?.births ?? []) for (const d of findAll(pages, { kind: "date", value: iso }, opts)) found.push({ kind: "birth_date", page: d.page, start: d.start, end: d.end });
  for (const { kind, line, start, end } of [...(tongue?.ranges ?? []), ...privateInScripts(pages, { ...opts, names: [...names] })]) {
    const text = line.text.slice(start, end);
    const lead = text.length - text.trimStart().length;
    if (line.pageOffset >= 0 && text.trim()) found.push({ kind, page: line.page, start: line.pageOffset + start + lead, end: line.pageOffset + start + text.trimEnd().length });
  }

  // One box for what lies in another: names in the zone at the foot of a passport and in addresses,
  // and one number that two rules found. A telephone number behind an address stays its own.
  const rank = new Map(PRIVATE_KINDS.map((k, i) => [k, i]));
  const kept: typeof found = [];
  for (const r of found.sort((a, b) => b.end - b.start - (a.end - a.start) || rank.get(a.kind)! - rank.get(b.kind)!)) {
    const inside = (k: (typeof found)[number]): boolean => k.page === r.page && k.start <= r.start && r.end <= k.end && (k.kind === r.kind || k.kind === "mrz" || r.kind === "name" || r.kind === "id_number" || (NUMBERS.has(k.kind) && NUMBERS.has(r.kind)));
    if (!kept.some(inside)) kept.push(r);
  }

  const order = new Map(pages.map((p, i) => [p.page, i]));
  const texts = new Map(pages.map((p) => [p.page, pageText(p)]));
  return kept
    .sort((a, b) => order.get(a.page)! - order.get(b.page)! || a.start - b.start)
    .map((r) => {
      const box = boxForPageRange(lines, r.page, r.start, r.end);
      return { ...r, text: texts.get(r.page)!.slice(r.start, r.end), ...(box ? { box } : {}) };
    });
}
