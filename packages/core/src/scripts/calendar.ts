/**
 * Days in Cyrillic, Greek, Arabic, Persian, Hindi and Thai: the names of the months in all their forms (января, січня,
 * Ιανουαρίου, شباط and فبراير, غشت in Morocco), the Persian solar year (1405 begins in March 2026) and the Buddhist one
 * (2569 = 2026). Years of the Hijra are left alone: the paper has the other day beside them, and that one counts. So are
 * those of Nepal (2083 began in April 2026), whose months are as long as an astronomer says: better no day than a wrong one.
 */
import { bareRe, writingOf, type BareText, type ScriptId } from "./letters.ts";

export type Calendar = "solar" | "buddhist" | "sambat";

/** The years a paper counts with, as far as its language tells. */
export function calendarOf(text: string): Calendar | undefined {
  const { tongue } = writingOf(text);
  // One line is little to tell Persian from Arabic by, but the digits differ: ۴۵۶ and ٤٥٦.
  return tongue === "th" ? "buddhist" : tongue === "ne" ? "sambat" : tongue === "fa" || /[\u06f0-\u06f9]/.test(text) ? "solar" : undefined;
}

const div = (a: number, b: number): number => Math.floor(a / b);

/** 1405/09/14 → [2026, 12, 5]; `null` for a day that this calendar does not have. */
export function solarToGregorian(y: number, m: number, d: number): [number, number, number] | null {
  if (m < 1 || m > 12 || d < 1 || d > (m <= 6 ? 31 : 30)) return null;
  const toDays = (year: number, month: number, day: number): number => {
    const jy = year + 1595;
    return -355668 + 365 * jy + div(jy, 33) * 8 + div((jy % 33) + 3, 4) + day + (month < 7 ? (month - 1) * 31 : (month - 7) * 30 + 186);
  };
  let days = toDays(y, m, d);
  // The twelfth month has thirty days in leap years only.
  if (m === 12 && d === 30 && days >= toDays(y + 1, 1, 1)) return null;
  let gy = 400 * div(days, 146097);
  days %= 146097;
  if (days > 36524) {
    gy += 100 * div(--days, 36524);
    days %= 36524;
    if (days >= 365) days++;
  }
  gy += 4 * div(days, 1461);
  days %= 1461;
  if (days > 365) {
    gy += div(days - 1, 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const leap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
  let gm = 1;
  for (const n of [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]) {
    if (gd <= n) break;
    gd -= n;
    gm++;
  }
  return [gy, gm, gd];
}

export const solarMonthDays = (y: number, m: number): number => (m <= 6 ? 31 : m < 12 || solarToGregorian(y, 12, 30) ? 30 : 29);

/** Two digits of a year on a Thai paper are the last ones of 2569; whoever writes 26 means 2026. */
export function thaiShortYear(yy: number, now: number): number {
  const [buddhist, common] = [1957 + yy, 2000 + yy];
  return Math.abs(buddhist - now) < Math.abs(common - now) ? buddhist : common;
}

/** Names by month, "|" between months and " " between names. Abbreviations have their points in Thai only. */
const NAMES: Record<ScriptId, string[]> = {
  cyrl: [
    // Russian, Bulgarian
    "январь января январе янв януари яну|февраль февраля феврале февр фев февруари|март марта марте мар|апрель апреля апреле апр април|май мая мае маи|июнь июня июне июн юни|июль июля июле июл юли|август августа августе авг|сентябрь сентября сентябре сент сен септември септ сеп|октябрь октября октябре окт октомври|ноябрь ноября ноябре нояб ноя ноември ное|декабрь декабря декабре дек декември",
    // Ukrainian
    "січень січня січні січ|лютий лютого лютому лют|березень березня березні бер|квітень квітня квітні квіт кві|травень травня травні трав тра|червень червня червні черв чер|липень липня липні лип|серпень серпня серпні серп сер|вересень вересня вересні вер|жовтень жовтня жовтні жовт жов|листопад листопада листопаді лист лис|грудень грудня грудні груд гру",
    // Belarusian
    "студзень студзеня|люты лютага|сакавік сакавіка|красавік красавіка|май мая|чэрвень чэрвеня|ліпень ліпеня|жнівень жніўня|верасень верасня|кастрычнік кастрычніка|лістапад лістапада|снежань снежня",
    // Serbian, Macedonian
    "јануар јануара јануари јан|фебруар фебруара феб|март марта|април априла|мај маја|јун јуна јуни|јул јула јули|август августа|септембар септембра|октобар октобра|новембар новембра нов|децембар децембра дец",
    // Kazakh
    "қаңтар қаңтардан қаңтарға қаңтарда|ақпан ақпаннан ақпанға ақпанда|наурыз наурыздан наурызға наурызда|сәуір сәуірден сәуірге сәуірде|мамыр мамырдан мамырға мамырда|маусым маусымнан маусымға маусымда|шілде шілдеден шілдеге шілдеде|тамыз тамыздан тамызға тамызда|қыркүйек қыркүйектен қыркүйекке қыркүйекте|қазан қазаннан қазанға қазанда|қараша қарашадан қарашаға қарашада|желтоқсан желтоқсаннан желтоқсанға желтоқсанда",
    // Kyrgyz has the Russian ones with an ending of its own
    "январы|феврали|марты|апрели|майы|июну|июлу|августу|сентябры|октябры|ноябры|декабры",
  ],
  grek: ["ιανουάριος ιανουαρίου ιαν|φεβρουάριος φεβρουαρίου φεβ φεβρ|μάρτιος μαρτίου μαρ μαρτ|απρίλιος απριλίου απρ|μάιος μαΐου μαι μάης|ιούνιος ιουνίου ιουν|ιούλιος ιουλίου ιουλ|αύγουστος αυγούστου αυγ|σεπτέμβριος σεπτεμβρίου σεπ σεπτ|οκτώβριος οκτωβρίου οκτ|νοέμβριος νοεμβρίου νοε νοεμ|δεκέμβριος δεκεμβρίου δεκ"],
  arab: [
    "يناير|فبراير|مارس|أبريل إبريل ابريل|مايو|يونيو يونية|يوليو يولية|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر",
    // Syria, Lebanon, Iraq, Jordan
    "كانون_الثاني|شباط|آذار|نيسان|أيار|حزيران|تموز|آب|أيلول|تشرين_الأول|تشرين_الثاني|كانون_الأول",
    // Tunisia, Algeria, Morocco
    "جانفي|فيفري||أفريل|ماي|جوان|جويلية يوليوز|أوت غشت|شتنبر||نونبر|دجنبر",
    // The Gregorian months in Persian
    "ژانویه|فوریه|مارس|آوریل|مه|ژوئن|ژوئیه جولای|اوت|سپتامبر|اکتبر|نوامبر|دسامبر",
  ],
  deva: [
    "जनवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर सितम्बर|अक्टूबर अक्तूबर|नवंबर नवम्बर|दिसंबर दिसम्बर",
    "जानेवारी जन|फेब्रुवारी फर|मार्च|एप्रिल अप्रै|मे|जून|जुलै जुल|ऑगस्ट अग|सप्टेंबर सित सितं|ऑक्टोबर अक्टू अक्तू|नोव्हेंबर नोव्हंबर नव नवं|डिसेंबर डिसंबर दिस दिसं",
  ],
  thai: ["มกราคม ม.ค.|กุมภาพันธ์ ก.พ.|มีนาคม มี.ค.|เมษายน เม.ย.|พฤษภาคม พ.ค.|มิถุนายน มิ.ย.|กรกฎาคม ก.ค.|สิงหาคม ส.ค.|กันยายน ก.ย.|ตุลาคม ต.ค.|พฤศจิกายน พ.ย.|ธันวาคม ธ.ค."],
};
/** The months of the Persian year, which begins on the first day of spring. */
const SOLAR = "فروردین|اردیبهشت|خرداد|تیر|مرداد امرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند";

const FIRST = bareRe("|(?<![\\u0620-\\u064a])(?:فاتح|الأول|أول)").source;

interface MonthTable {
  /** The name as it stands in bare text, without points and spaces → month; Persian ones from 101 on. */
  month: Map<string, number>;
  dayFirst: RegExp;
  monthFirst: RegExp;
  monthOnly: RegExp;
  yearless: RegExp;
  range: RegExp;
  yearFirst?: RegExp;
}
const TABLES = new Map<ScriptId, MonthTable>();
/** The year first: "2026 жылғы 3 желтоқсан", "2026-жылдын 3-декабры". */
const YEAR_AHEAD = "(?<!\\d)(\\d{4})\\s?-?\\s?(?:жылғы|жылы|жылдың|жылдын|жыл|ж\\.|йил)\\s{0,2}(?:[«\"“]?(\\d{1,2})[»\"”]?\\s?-?\\s?)?";
/** "2026 оны 12 дугаар сарын 3", and without the day "2026 оны 12-р сар". */
const MONGOL = bareRe("(?<!\\d)(\\d{4})\\s?он(?:ы)?\\s{1,2}(\\d{1,2})\\s?-?\\s?(?:р|дугаар|дүгээр)?\\s?сар(?:ын)?(?:\\s{1,2}(\\d{1,2})(?!\\d))?", "g");
const nameKey = (s: string): string => s.replace(/[.\s]/g, "");

/** Between the day and the month, the month and the year: «14» марта, 14-го марта, 14η Μαρτίου, 14 เดือน มีนาคม พ.ศ. 2569. */
const JOINT: Record<ScriptId, [string, string]> = {
  cyrl: ["(?:\\s?-?\\s?(?:го|е|ого|тата|та|ти))?[\\s.»”\"'’/_-]{0,4}", "[\\s.,/_-]{0,3}"],
  grek: ["(?:η|ης|ησ)?[\\s./-]{0,3}(?:του\\s)?", "[\\s.,/-]{0,3}(?:του\\s)?"],
  arab: ["\\s{0,2}(?:(?:من|شهر)\\s{0,2}){0,2}[-/]?\\s?", "[\\s,/.-]{0,3}(?:(?:ماه|سال|من|عام|لعام|سنه|لسنه)\\s{0,2}){0,2}"],
  deva: ["[\\s./,-]{0,3}", "[\\s.,/-]{0,3}(?:सन्?\\s)?"],
  thai: ["[\\s./-]{0,3}(?:เดือน)?\\s{0,3}", "\\s{0,3}(?:พ\\.?\\s?ศ\\.?|ค\\.?\\s?ศ\\.?|ปี)?\\s{0,3}"],
};
/** Behind the year: "2026 г.", "2026 року". It belongs to the day, so that "… г. по 30 ноября" is one period. */
const YEAR_TAIL: Partial<Record<ScriptId, string>> = { cyrl: "(?:\\s?(?:года|году|год|г|рока|року|рік|р|године|година|жыл|жылы|жылғы|ж|йил)(?![\\u0400-\\u052f])\\.?)?", arab: "(?:\\s?(?:م|ميلادي|ميلاديه|خورشيدي|شمسي|ش)(?![\\u0620-\\u06d3])\\.?)?" };
const UNTIL: Record<ScriptId, string> = { cyrl: "по|до|па|да|-|–|—", grek: "έως|εως|ως|μέχρι|-|–|—", arab: "إلى|الى|حتى|لغاية|تا|ت|-|–|—", deva: "से|तक|ते|देखि|-|–|—", thai: "ถึง|-|–|—" };

function table(script: ScriptId): MonthTable {
  let t = TABLES.get(script);
  if (t) return t;
  const month = new Map<string, number>();
  const sources: string[] = [];
  const add = (list: string, from: number): void =>
    list.split("|").forEach((names, i) => {
      for (const name of names.split(" ").filter(Boolean)) {
        const src = bareRe(name.replace(/_/g, "\\s?").replace(/\./g, "\\.?\\s?")).source;
        const key = nameKey(src.replace(/\\s\?|\\\.\?/g, ""));
        if (month.has(key)) continue;
        month.set(key, from + i + 1);
        sources.push(src);
      }
    });
  for (const list of NAMES[script]) add(list, 0);
  if (script === "arab") add(SOLAR, 100);
  const L = script === "thai" ? "" : { cyrl: "\\u0400-\\u052f", grek: "\\u0370-\\u03ff", arab: "\\u0620-\\u064a\\u0671-\\u06d3", deva: "\\u0900-\\u0963" }[script];
  const any = sources.sort((a, b) => b.length - a.length).join("|");
  const name = L ? `(?<![${L}])(${any})${script === "arab" ? "(?:ماه)?" : ""}(?![${L}])\\.?` : `(${any})`;
  const [a, b] = JOINT[script].map((j) => bareRe(j).source) as [string, string];
  const tail = YEAR_TAIL[script] ? bareRe(YEAR_TAIL[script]).source : "";
  const until = bareRe(UNTIL[script]).source;
  t = {
    month,
    // "فاتح يناير", "أول يناير": the first of a month has a name of its own in Arabic and Persian.
    dayFirst: new RegExp(`(?<!\\d)(\\d{1,2}${script === "arab" ? FIRST : ""})${a}${name}${b}(\\d{4}|\\d{2})(?!\\d)(?!\\s?:)${tail}`, "g"),
    monthFirst: new RegExp(`${name}\\s{0,2}(\\d{1,2})\\s?,\\s?(\\d{4})(?!\\d)`, "g"),
    monthOnly: new RegExp(`${name}${b}(\\d{4}${script === "thai" ? "|\\d{2}" : ""})(?!\\d)${tail}`, "g"),
    yearless: new RegExp(`(?<![\\d.,/])(\\d{1,2})${a}${name}(?!${b}\\d{2})`, "g"),
    range: new RegExp(`(?<![\\d.,/])(\\d{1,2})\\s?(?:${until})\\s?(\\d{1,2})${a}${name}${b}(\\d{4}|\\d{2})(?!\\d)${tail}`),
    ...(script === "cyrl" ? { yearFirst: new RegExp(bareRe(YEAR_AHEAD).source + name, "g") } : {}),
  };
  TABLES.set(script, t);
  return t;
}

export interface NamedDay {
  y: number;
  m: number;
  d: number | null;
  /** The month is one of the Persian year. */
  solar: boolean;
  /** Offsets in the bare text. */
  start: number;
  end: number;
}

function yearOf(s: string, script: ScriptId, solar: boolean, now: number): number {
  if (s.length === 4) return +s;
  if (script === "thai") return thaiShortYear(+s, now);
  return solar ? (+s < 50 ? 1400 : 1300) + +s : 2000 + +s <= now + 20 ? 2000 + +s : 1900 + +s;
}

function each(re: RegExp, s: string, fn: (m: RegExpExecArray) => void): void {
  re.lastIndex = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) fn(m);
}

/** Days and, when asked for, months that are written with the name of the month. */
export function namedDays(bare: BareText, now: number, months: boolean): NamedDay[] {
  const t = table(bare.script);
  const out: NamedDay[] = [];
  const push = (y: string, name: string, d: string | null, m: RegExpExecArray): void => {
    const month = t.month.get(nameKey(name))!;
    const solar = month > 100;
    out.push({ y: yearOf(y, bare.script, solar, now), m: month % 100, d: d === null ? null : +d || 1, solar, start: m.index, end: m.index + m[0].length });
  };
  each(t.dayFirst, bare.text, (m) => push(m[3]!, m[2]!, m[1]!, m));
  each(t.monthFirst, bare.text, (m) => push(m[3]!, m[1]!, m[2]!, m));
  if (months) each(t.monthOnly, bare.text, (m) => push(m[2]!, m[1]!, null, m));
  if (t.yearFirst && /\d{4}\s?-?\s?(?:ж|йил|он)/.test(bare.text)) {
    each(t.yearFirst, bare.text, (m) => (m[2] || months) && push(m[1]!, m[3]!, m[2] ?? null, m));
    each(MONGOL, bare.text, (m) => (m[3] || months) && +m[2]! <= 12 && out.push({ y: +m[1]!, m: +m[2]!, d: m[3] ? +m[3] : null, solar: false, start: m.index, end: m.index + m[0].length }));
  }
  return out;
}

/** "до 20 декабря", "έως 20 Δεκεμβρίου": the year is the one the paper is from. Months of the Persian year are left out, they are not one of ours. */
export function namedDaysOfAnyYear(bare: BareText): { m: number; d: number; start: number; end: number }[] {
  const t = table(bare.script);
  const out: { m: number; d: number; start: number; end: number }[] = [];
  each(t.yearless, bare.text, (m) => {
    const month = t.month.get(nameKey(m[2]!))!;
    if (month <= 12) out.push({ m: month, d: +m[1]!, start: m.index, end: m.index + m[0].length });
  });
  return out;
}

/** "с 1 по 30 ноября 2026 г.", "1–30 พฤศจิกายน 2569", "۱ تا ۳۰ آبان ۱۴۰۵". */
export function namedRange(bare: BareText, now: number): { y: number; m: number; from: number; to: number; solar: boolean; start: number; end: number } | null {
  const t = table(bare.script);
  const m = t.range.exec(bare.text);
  if (!m) return null;
  const month = t.month.get(nameKey(m[3]!))!;
  return { y: yearOf(m[4]!, bare.script, month > 100, now), m: month % 100, from: +m[1]!, to: +m[2]!, solar: month > 100, start: m.index, end: m.index + m[0].length };
}
