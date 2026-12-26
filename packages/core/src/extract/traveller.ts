/**
 * What a traveller fills in: arrival and departure cards, health declarations, the customs declaration
 * for passengers. Boxes with titles in two or three languages; what was written by hand stands behind
 * the title, in the box beside it or below it, and dates come as loose digits ("05 14 90").
 */
import type { Field } from "@freedomscan/schema";
import { best, cleanName, dateParser, idParser, labeled, labelHits, labelRe, makeField, textParser, type Ctx, type Found, type Parser } from "./shared.ts";
import { expandTwoDigitYear, isValidYmd, toIso } from "../util/dates.ts";
import { hasCjk, squash } from "../util/text.ts";
import { linesBelow, rightNeighbors, type DocLine } from "../util/ocr.ts";

/** What such a paper calls itself, on folded text. */
export const TRAVELLER_WORDS =
  /(?:arrival|departure|landing|(?:dis)?embarkation|incoming passenger|passenger arrival)[\s/&]*(?:and departure )?(?:card|record|form)(?![a-z])|(?:passenger|travell?er)'?s?\s+(?:customs |baggage |luggage |health |locator )*(?:declaration|form)|health declaration|(?:出\/?入|入出|入|出|抵|離|离)[國国境港]?(?:登[記记][表卡]|申[報报]表|卡(?!通)|記録)|旅客[^\s]{0,10}申[報报明]|行李物品申[報报]|健康申[明報报]|携帯品[・·.]?別送品|(?:입국|출입국|휴대품)\s?신고|입국\s?카드|\b6059b\b|\bi-94\b/;

/** 「姓」 and 「名」 where they stand alone; 「姓名」 asks for the whole name. */
const SUR = /(?<![\u3400-\u9fff])姓氏?(?!\s{0,4}[名\u3400-\u9fff])/;
const GIVEN_ZH = /(?<![\u3400-\u9fff]\s{0,4})名(?![\u3400-\u9fff])/;
const SURNAME = labelRe(["family name", "surname", "last name", "family name (surname)", SUR, "nom", "apellidos", "nachname"]);
const GIVEN = labelRe(["given names", "given name", "first name", "first (given)", "first and middle names", "given name(s)", GIVEN_ZH, "prenoms", "prenom", "nombres", "vorname"]);
const FULL = labelRe(["full name", "name in full", "passenger name", "姓名", "中文姓名", "旅客姓名", "氏名", "성명", "name", "이름"]);
const PASSPORT = labelRe([
  "passport no", "passport number", "passport #", "passport or travel document no", "travel document no", "travel document number", "護照號碼", "护照号码", "護照號", "护照号", "旅行證件號碼", "旅行证件号码",
  "证件号码", "證件號碼", "旅券番号", "旅券の番号", "여권번호", /[護护]照[（(][^（）()]{2,10}[)）]\s?[号號][码碼]/, "numero de passeport", "numero de pasaporte",
]);
const NATIONALITY = labelRe([
  "nationality", "citizenship", "country of citizenship", "nationality as shown on passport", "passport issued by (country)", "passport issued by", "國籍", "国籍", "國籍（地區）", "国籍（地区）", "国籍/地区", "國籍/地區", "国名", "国籍・地域", "국적",
]);
const BIRTH = labelRe(["date of birth", "birth date", "birthdate", "出生日期", "出生年月日", "生年月日", "생년월일", "date de naissance", "fecha de nacimiento", "geburtsdatum"]);
const FLIGHT = labelRe([
  "flight / vessel no", "flight/vessel no", "flight no./vessel", "flight no", "flight number", "flight", "airline/flight no. or vessel name", "airline and flight number", "last flight no./vessel", "vessel no",
  "航班號碼", "航班号码", "航班號", "航班号", "航班", "航班.船名", "入境班次", "出境班次", "搭乘班機", "班機", "班機號碼", "航空機便名", "航空機便名・船名", "便名", "편명", "입국편명", /航班[（(][^（）()]{2,12}[)）]\s?[号號]/,
]);
const ARRIVED = labelRe([
  "arrival date", "date of arrival", "date of entry", "入國日期", "入境日期", "进境日期", "進境日期", "抵達日期", "抵达日期", "抵港日期", "入国年月日", "入国日", "入国日期", "上陸年月日", "입국일", "입국일자",
]);
const SIGNED = labelRe(["date (month/day/year)", "date (day/month/year)", "date of signature", "date", "日期", "填表日期", "申報日期", "申报日期", "日付", "記入日", "작성일"]);
const NOT_ARRIVED = /birth|出生|生年|issue|expir|departure|出[國国境]日|[離离][境開开]|有效|簽發|签发|validity/;
const SIGNATURE = labelRe(["旅客簽名", "旅客签名", "旅客簽名 signature", "申報人簽名", "申报人签名", "簽名", "签名", "署名", "signature", "signature of passenger", "서명"]);
/** The other boxes of such papers: known, so that they are not taken for what somebody wrote. */
labelRe([
  "姓", "名", "地區", "地区", "sex", "gender", "male", "female", "男", "女", "性別", "性别", "occupation", "職業", "职业", "visa type", "visa no", "visa number", "簽證種類", "簽證號碼", "签证号码", "签证种类", "居留證", "purpose of visit", "旅行目的", "入境事由", "渡航目的",
  "address or hotel name in taiwan", "address in taiwan", "來臺住址或飯店名稱", "來台地址", "來臺地址", "在臺地址", "intended departure date", "預定出國日期", "from", "出發地", "出发地", "boarding port", "from/to", "起訖地點",
  "number of family members traveling with you", "隨行家屬人數", "隨行家屬", "middle", "middle name", "month", "day", "year", "月", "日", "年", "city", "state", "street address", "country of residence", "home address", "住所",
  "countries visited on this trip prior to u.s. arrival", "u.s. street address (hotel name/destination)", "座位號", "座位号", "seat no", "都市名", "city name", "country name", "intended address in japan", "日本の連絡先", "日本滞在予定期間",
  "tel", "電話", "电话", "聯絡電話", "联系电话", "來自何地", "来自何地", "來自何處",
]);

/** The order in which a box asks for its digits: "Month Day Year", 「日　月　年」. */
function askedOrder(line: DocLine): "MDY" | "DMY" | "YMD" | undefined {
  const at = [/\bmonth\b|\bmm\b|月/, /\bday\b|\bdd\b|日(?!期)/, /\byear\b|\byy(?:yy)?\b|年/].map((re) => line.folded.search(re));
  if (at.some((i) => i < 0)) return undefined;
  const [m, d, y] = at as [number, number, number];
  return y < m && m < d ? "YMD" : m < d && d < y ? "MDY" : d < m && m < y ? "DMY" : undefined;
}

/** Dates as people write them into boxes: "1990 / 05 / 14", "05 14 90", "09　08　1988". */
function boxedDate(ctx: Ctx, past: boolean): Parser<string> {
  const usual = dateParser(ctx, { past });
  let order: ReturnType<typeof askedOrder>;
  return (text, line, from) => {
    if (from > 0 || !order) order = askedOrder(line) ?? (from > 0 ? undefined : order);
    const got = usual(text, line, from);
    if (got) return got;
    const rest = text.slice(from);
    const m = /(?<!\d)(?:\d[\s/.-]{0,3}){5,7}\d(?!\d)/.exec(rest);
    if (!m) return null;
    const digits = m[0].replace(/\D/g, "");
    if (digits.length !== 6 && digits.length !== 8) return null;
    const long = digits.length === 8;
    const way = long && /^(?:19|20)/.test(digits) ? "YMD" : (order ?? askedOrder(line) ?? (ctx.order === "YMD" ? undefined : ctx.order));
    if (!way) return null;
    const n = (a: number, b: number): number => +digits.slice(a, b);
    const [y, mo, d] = way === "YMD" ? (long ? [n(0, 4), n(4, 6), n(6, 8)] : [n(0, 2), n(2, 4), n(4, 6)]) : way === "MDY" ? [n(4, 8), n(0, 2), n(2, 4)] : [n(4, 8), n(2, 4), n(0, 2)];
    const year = long ? y! : expandTwoDigitYear(y!, past ? ctx.now : undefined);
    const full = past && !long && year > ctx.now.getUTCFullYear() ? year - 100 : year;
    if (!isValidYmd(full, mo!, d!)) return null;
    return { value: toIso(full, mo!, d!), start: from + m.index, end: from + m.index + m[0].length, trust: order || long ? 0.97 : 0.8 };
  };
}

/**
 * Where a form does not keep to "beside or below": 「生年月日」 | 「Day 日 Month 月 Year 年」 has the digits below
 * the second box, and what is written on a line to sign on stands above its title ("Date (month/day/year)").
 */
function elsewhere(ctx: Ctx, labels: RegExp, parse: Parser<string>, conf: number): Found<string> | undefined {
  for (const line of ctx.body) {
    const hit = labelHits(line, labels)[0];
    if (!hit || !line.box) continue;
    const h = line.box[3] - line.box[1];
    const asked = rightNeighbors(ctx.body, line).find((r) => askedOrder(r));
    const over = ctx.body.filter((l) => l !== line && l.page === line.page && l.box && Math.abs(line.box![1] - l.box[3]) < 0.7 * h && Math.min(l.box[2], line.box![2]) > Math.max(l.box[0], line.box![0]));
    for (const [title, places] of [[asked, asked ? linesBelow(ctx.body, asked, 1) : []], [line, over]] as const) {
      if (!title) continue;
      parse(title.text, title, title.text.length); // for the order it asks for
      for (const at of places) {
        const v = parse(at.text, at, 0);
        if (v) return { value: v.value, conf: conf * (v.trust ?? 1), spans: [{ line, start: hit.start, end: hit.end }, { line: at, start: v.start, end: v.end }] };
      }
    }
  }
  return undefined;
}

/** Two letters or a letter and a digit for the airline, then up to four digits. */
const FLIGHT_NO = /(?<![A-Z0-9])(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?-?\s?\d{1,4}[A-Z]?(?![A-Z0-9])/;
const PASSPORT_NO = /(?<![A-Z0-9])[A-Z]{0,3}\s?\d{6,9}[A-Z]?(?![A-Z0-9])/;

const nameCase = (s: string): string => (/[a-z]/.test(s) ? s : s.toLowerCase().replace(/(?:^|[\s'’-])[a-z\u00df-\u024f]/g, (c) => c.toUpperCase()));
/** A person's name: letters, no digits, no box to tick. */
const person: Parser<string> = (text, line, from) => {
  const v = textParser({ max: 40 })(text, line, from);
  if (!v || /[\d□☐☑☒@]/.test(v.value)) return null;
  const value = cleanName(v.value);
  return value ? { ...v, value } : null;
};

function nameOf(ctx: Ctx): Found<string> | undefined {
  const box = { below: 1, conf: 0.92, exclude: /ship|vessel|hotel|船名|飯店|ホテル|city name|country name|都市名|国名/ } as const;
  const sur = best(labeled(ctx, SURNAME, person, box));
  const given = best(labeled(ctx, GIVEN, person, box));
  if (sur && given && sur.spans[1]?.line !== given.spans[1]?.line) {
    const [s, g] = [nameCase(sur.value), nameCase(given.value)];
    return { value: hasCjk(s) ? s + g : `${g} ${s}`, conf: Math.min(sur.conf, given.conf), spans: [...sur.spans.slice(1), ...given.spans.slice(1)] };
  }
  const full = best(labeled(ctx, FULL, person, box));
  if (full) return { ...full, value: nameCase(full.value), spans: full.spans.slice(1) };
  const signed = best(labeled(ctx, SIGNATURE, person, { below: 1, conf: 0.8 }));
  return signed && { ...signed, value: nameCase(signed.value), spans: signed.spans.slice(1) };
}

/** Papers that ask for a passport number are filled in by a traveller, whatever they are called. */
export function isTravellerPaper(ctx: Ctx): boolean {
  if (ctx.body.slice(0, 8).some((l) => TRAVELLER_WORDS.test(l.folded))) return true;
  const asks = (re: RegExp): boolean => ctx.body.some((l) => (re.lastIndex = 0) || re.test(l.folded));
  return asks(PASSPORT) && (asks(NATIONALITY) || asks(FLIGHT));
}

export function extractTraveller(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const put = (key: string, f: Found | undefined): void => {
    if (f) fields.push(makeField(key, { ...f, spans: f.spans.length > 1 ? f.spans.slice(1) : f.spans }));
  };
  const name = nameOf(ctx);
  if (name) fields.push(makeField("name", name));
  put("passportNumber", best(labeled(ctx, PASSPORT, idParser(PASSPORT_NO, { normalize: (s) => s.replace(/\s/g, "") }), { below: 1, conf: 0.93 })));
  const country: Parser<string> = (text, line, from) => {
    const v = person(text, line, from);
    // The next box, with its choices printed in it: 「性別 Sex 男 Male 女 Female」.
    return v && !/性[別别]|\b(?:sex|gender|male|female|occupation)\b/i.test(v.value) ? { ...v, value: squash(v.value) } : null;
  };
  put("nationality", best(labeled(ctx, NATIONALITY, country, { below: 1, conf: 0.9 })));
  const birth = boxedDate(ctx, true);
  put("birthDate", best(labeled(ctx, BIRTH, birth, { below: 1, conf: 0.92 })) ?? elsewhere(ctx, BIRTH, birth, 0.86));
  put("flight", best(labeled(ctx, FLIGHT, idParser(new RegExp(FLIGHT_NO.source, "i"), { normalize: (s) => squash(s.replace("-", " ")).toUpperCase() }), { below: 1, conf: 0.92 })));
  const arrived = best(labeled(ctx, ARRIVED, boxedDate(ctx, false), { below: 1, conf: 0.92 }));
  const signed = boxedDate(ctx, true);
  put("date", arrived ?? best(labeled(ctx, SIGNED, signed, { below: 1, conf: 0.86, exclude: NOT_ARRIVED })) ?? elsewhere(ctx, labelRe(["date (month/day/year)", "date (day/month/year)", "date (mm/dd/yyyy)", "date (dd/mm/yyyy)"]), signed, 0.86));
  return fields;
}
