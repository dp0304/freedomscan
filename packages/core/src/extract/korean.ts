/**
 * What only Korean papers have: names of two to four syllables that nothing marks as names, the number of a person that says when
 * they were born, cards without titles, and tax invoices with the two sides next to each other.
 */
import { datesIn, isLabelText, type Ctx, type Found, type Span } from "./shared.ts";
import { isKoreanName, withoutKoreanTail } from "../util/hangul.ts";
import { squash } from "../util/text.ts";
import { rightNeighbors, sameRow, type DocLine } from "../util/ocr.ts";
import { toIso, isValidYmd } from "../util/dates.ts";

/** The number of a person, 900101-2000000, or as much of it as is shown: it says the day of birth and the sex. */
const PERSON_NO = /(?<![\d-])(\d{2})(\d{2})(\d{2})\s?[-–—]\s?([1-8])(\d{6}|[\d*●•xX○]{6})(?![\d-])/;
export interface PersonNo {
  line: DocLine;
  start: number;
  end: number;
  value: string;
  birth: string;
  sex: "M" | "F";
  /** Digits, no stars. */
  whole: boolean;
}
export function personNumber(ctx: Ctx): PersonNo | undefined {
  for (const line of ctx.body) {
    const m = PERSON_NO.exec(line.text);
    if (!m) continue;
    // 1, 2: born before 2000; 3, 4: since; 5 to 8 the same for foreigners.
    const century = /[1256]/.test(m[4]!) ? 1900 : 2000;
    const [y, mo, d] = [century + +m[1]!, +m[2]!, +m[3]!];
    if (!isValidYmd(y, mo, d)) continue;
    return { line, start: m.index, end: m.index + m[0].length, value: m[0].replace(/\s/g, "").replace(/[–—]/, "-"), birth: toIso(y, mo, d), sex: +m[4]! % 2 ? "M" : "F", whole: /^\d{6}$/.test(m[5]!) };
  }
  return undefined;
}

export const personNoSpan = (n: PersonNo): Span => ({ line: n.line, start: n.start, end: n.end });

/** Where an address begins: 「서울특별시 마포구 …」, 「경기도 성남시 …」. */
export const KOREAN_ADDRESS = /^\s*(?:[(（]?\d{5}[)）]?\s*)?(?:[가-힣]+(?:특별시|광역시|특별자치시|특별자치도)|경기도|강원도|충청[남북]도|전라[남북]도|경상[남북]도|제주도|서울시?|부산시?|대구시?|인천시?|광주시?|대전시?|울산시?|세종시?|경기|강원|충북|충남|전북|전남|경북|경남|제주)\s+[가-힣]+(?:시|군|구|읍|면|동|로|길)/;

export interface CardLines {
  name?: Found<string>;
  address?: Found<string>;
  issuer?: Found<string>;
}

/**
 * 주민등록증 and 운전면허증 say what they are and nothing about their lines: the name stands over the number or right by it, the address
 * below, and at the foot the day and the office.
 */
export function koreanCard(ctx: Ctx): CardLines {
  const out: CardLines = {};
  const whole = (line: DocLine, value: string, conf: number): Found<string> => ({ value, conf, spans: [{ line, start: 0, end: line.text.length }] });
  const no = personNumber(ctx);
  const names = ctx.body.filter((l) => isKoreanName(withoutKoreanTail(l.text)) && !isLabelText(l.text));
  const by = no ? names.sort((a, b) => Math.abs(ctx.body.indexOf(a) - ctx.body.indexOf(no.line)) - Math.abs(ctx.body.indexOf(b) - ctx.body.indexOf(no.line)))[0] : names[0];
  if (by) out.name = whole(by, withoutKoreanTail(by.text), 0.88);
  const i = ctx.body.findIndex((l) => KOREAN_ADDRESS.test(l.text) && !/(?:청장|시장|군수|구청장)\s*$/.test(l.text));
  const first = ctx.body[i];
  if (first) {
    const lines = [first];
    for (const next of ctx.body.slice(i + 1, i + 3)) {
      const day = datesIn(ctx, next.text).length > 0;
      if (next.page !== first.page || day || /(?:청장|시장|군수|구청장)\s*$|면허|적성|갱신|조건/.test(next.text) || PERSON_NO.test(next.text) || (next.box && first.box && Math.abs(next.box[0] - first.box[0]) > 0.03)) break;
      lines.push(next);
    }
    out.address = { value: squash(lines.map((l) => l.text).join(" ")), conf: 0.86, spans: lines.map((line) => ({ line, start: 0, end: line.text.length })) };
  }
  for (const line of ctx.body) {
    const m = /(?:^|\s)([가-힣]+(?:\s[가-힣]+){0,2}\s?(?:청장|시장|군수|구청장|도지사|출입국[가-힣·]*청장))\s*(?:[(（].*)?$/.exec(line.text);
    if (m) out.issuer = { value: squash(m[1]!), conf: 0.88, spans: [{ line, start: line.text.indexOf(m[1]!), end: line.text.indexOf(m[1]!) + m[1]!.length }] };
  }
  return out;
}

/** The titles under which a firm gives its name. */
const FIRM_TITLE = /(?:상\s?호\s*(?:[(（]\s*법인명\s*[)）])?|법인명\s*(?:[(（]\s*상호\s*[)）])?|회사명|업체명)\s*[:：]?\s*/;
/** 「공급자」 set upright beside its table comes out as three lines. */
const SUPPLIER = /공급하는\s?자|공급자|매출자|발행자/;
const BUYER = /공급받는\s?자|매입자|받는\s?자/;

/** The two sides of a 세금계산서 or 거래명세서: the supplier on the left or on top, the buyer on the right or below. */
export function koreanSides(ctx: Ctx): { seller?: Found<string>; buyer?: Found<string> } {
  if (!/세금계산서|거래\s?명세|전자계산서|공급받는\s?자/.test(ctx.text)) return {};
  interface Side { found: Found<string>; x: number; line: DocLine; said?: "seller" | "buyer" }
  const sides: Side[] = [];
  const sideAhead = (text: string): Side["said"] => {
    const [b, s] = [text.search(BUYER), text.search(SUPPLIER)];
    return b >= 0 && b >= s ? "buyer" : s >= 0 ? "seller" : undefined;
  };
  const firm = (s: string): string => withoutKoreanTail(s.split(/\s+(?=(?:성\s?명|대표|사업장|등록번호|주소|업태|종목|전화)(?:\s|[:：]|$))|\s{3,}/)[0]!);
  for (const line of ctx.body) {
    const re = new RegExp(FIRM_TITLE.source, "g");
    for (let m = re.exec(line.text); m; m = re.exec(line.text)) {
      const start = m.index + m[0].length;
      const own = firm(line.text.slice(start));
      const said = sideAhead(line.text.slice(0, m.index));
      if (own.length >= 2 && !isLabelText(own)) {
        sides.push({ found: { value: own, conf: 0.9, spans: [{ line, start, end: start + own.length }] }, x: line.box ? line.box[0] + (line.box[2] - line.box[0]) * (start / line.text.length) : start, line, ...(said ? { said } : {}) });
        re.lastIndex = start + own.length;
        continue;
      }
      // (Under 「상호」 stands 「(법인명)」, and the name beside both.)
      const beside = rightNeighbors(ctx.body, line).find((r) => !/^[(（]/.test(r.text.trim()));
      const value = beside && !isLabelText(beside.text) ? firm(beside.text) : "";
      if (beside && value.length >= 2) sides.push({ found: { value, conf: 0.9, spans: [{ line: beside, start: 0, end: value.length }] }, x: beside.box?.[0] ?? 0, line, ...(said ? { said } : {}) });
    }
  }
  // 「공급자: 예시상사」, 「공급받는자 견본디자인 귀하」 without a title for the name.
  if (!sides.length) for (const line of ctx.body) {
    const m = /^\s*(공급받는\s?자|공급하는\s?자|공급자)\s*[:：]?\s*(\S.*)$/.exec(line.text);
    const value = m ? firm(m[2]!) : "";
    if (m && value.length >= 2 && !isLabelText(value) && !/^\d/.test(value)) sides.push({ found: { value, conf: 0.88, spans: [{ line, start: line.text.indexOf(m[2]!), end: line.text.indexOf(m[2]!) + value.length }] }, x: 0, line, said: BUYER.test(m[1]!) ? "buyer" : "seller" });
  }
  const once = sides.filter((s, i) => sides.findIndex((o) => o.found.spans[0]!.line === s.found.spans[0]!.line && o.found.value === s.found.value) === i);
  const told = { seller: once.find((s) => s.said === "seller"), buyer: once.find((s) => s.said === "buyer") };
  const rest = once.filter((s) => !s.said);
  const [a, b] = rest;
  if (a && b && !told.seller && !told.buyer) {
    const beside = sameRow(a.line, b.line) || a.line === b.line;
    const [left, right] = beside && a.x > b.x ? [b, a] : [a, b];
    return { seller: left.found, buyer: right.found };
  }
  const seller = told.seller ?? (told.buyer || rest.length === 1 ? a : undefined);
  const buyer = told.buyer ?? (told.seller ? a : undefined);
  return { ...(seller ? { seller: seller.found } : {}), ...(buyer ? { buyer: buyer.found } : {}) };
}
