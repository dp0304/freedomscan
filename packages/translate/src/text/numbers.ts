/** Numbers as they are written in different places, and numbers written as words. */
export type Lang = "en" | "zh" | "ja" | "ko" | "es" | "fr" | "de" | "it" | "pt";

/** They write 1.234,56. */
const COMMA: ReadonlySet<string> = new Set(["de", "es", "fr", "it", "pt"]);
export const isEast = (l: string): boolean => l.startsWith("zh") || l === "ja" || l === "ko";

export interface Amount {
  whole: string;
  part: string;
  grouped: boolean;
}

/** What "1.234,56" says in this language; null when it isn't one number (a date, a list, a version). */
export function readAmount(s: string, lang: Lang): Amount | null {
  const seps = s.match(/[.,' ]/g) ?? [];
  if (/[^\d.,' ]/.test(s)) return null;
  if (seps.length === 0) return { whole: s, part: "", grouped: false };
  const last = seps[seps.length - 1]!;
  const groups = s.split(/[.,' ]/);
  const tail = groups[groups.length - 1]!;
  const inThrees = (g: string[]): boolean => g[0]!.length <= 3 && g[0] !== "0" && g.slice(1).every((x) => x.length === 3);
  const grouping = (sep: string): boolean => sep === "'" || sep === " " || (COMMA.has(lang) ? sep === "." : sep === ",");
  if (new Set(seps).size > 1) {
    const whole = groups.slice(0, -1);
    return seps.filter((c) => c === last).length === 1 && inThrees(whole) ? { whole: whole.join(""), part: tail, grouped: true } : null;
  }
  if (seps.length > 1 || (tail.length === 3 && grouping(last))) return inThrees(groups) ? { whole: groups.join(""), part: "", grouped: true } : null;
  // One separator that doesn't group: "1.5", and "1,5" where that is how it is written.
  return last === "." || COMMA.has(lang) ? { whole: groups[0]!, part: tail, grouped: false } : null;
}

export function writeAmount(a: Amount, lang: Lang): string {
  const sep = lang === "fr" ? " " : COMMA.has(lang) ? "." : ",";
  const whole = a.grouped ? a.whole.replace(/\B(?=(\d{3})+$)/g, sep) : a.whole;
  return whole + (a.part ? (COMMA.has(lang) ? "," : ".") + a.part : "");
}

const DIGITS = "〇一二三四五六七八九";
const BANK: Record<string, string> = { 零: "〇", 壹: "一", 貳: "二", 贰: "二", 參: "三", 叁: "三", 肆: "四", 伍: "五", 陸: "六", 陆: "六", 柒: "七", 捌: "八", 玖: "九", 拾: "十", 佰: "百", 仟: "千", 兩: "二", 两: "二", 万: "萬", 亿: "億", 億: "億", 廿: "二十" };
/** Chinese numerals, everyday ("二十四") and as on contracts ("貳萬捌仟伍佰"); NaN when it is none. */
export function readNumeral(s: string): number {
  const c = [...s].map((x) => BANK[x] ?? x).join("");
  if (/^[〇一二三四五六七八九]+$/.test(c)) return Number([...c].map((x) => DIGITS.indexOf(x)).join(""));
  const below = (t: string): number => {
    let sum = 0;
    let n = 0;
    for (const x of t) {
      const d = DIGITS.indexOf(x);
      const unit = { 十: 10, 百: 100, 千: 1000 }[x];
      if (d >= 0) n = d;
      else if (unit) (sum += (n || 1) * unit), (n = 0);
      else return NaN;
    }
    return sum + n;
  };
  let sum = 0;
  let rest = c;
  for (const [mark, factor] of [["億", 1e8], ["萬", 1e4]] as const) {
    const i = rest.indexOf(mark);
    if (i < 0) continue;
    sum += below(rest.slice(0, i)) * factor;
    rest = rest.slice(i + 1);
  }
  return sum + below(rest);
}
const NUMERAL = "[〇零一二兩两三四五六七八九十百千壹貳贰參叁肆伍陸陆柒捌玖拾佰仟廿]";

/** Small numbers as words, from 1 on, with a blank between them. In a translation they count as the number. */
const WORDS: Record<Lang, string> = {
  en: "one|once|first|an?|single|each two|twice|both|second|pair|double three|third four|fourth five|fifth six|sixth seven|seventh eight|eighth nine|ninth ten|tenth eleven twelve|twelfth",
  zh: "[一單单每] [二兩两雙双次] 三 四 五 六 七 八 九 十 十一 十二",
  ja: "[一毎片] [二両双] 三 四 五 六 七 八 九 十 十一 十二",
  ko: "한|하나|일|매 두|둘|이 세|셋|삼 네|넷|사 다섯|오 여섯|육 일곱|칠 여덟|팔 아홉|구 열|십 열한|십일 열두|십이",
  es: "una?|un dos|segund[oa]|ambos tres|tercer[oa]? cuatro|cuart[oa] cinco|quint[oa] seis siete ocho nueve diez once doce",
  fr: "une? deux|deuxième trois|troisième quatre cinq six sept huit neuf dix onze douze",
  de: "eine?[nmrs]?|einmal zwei|zweimal|beide[nr]? drei|dreimal vier|viermal fünf|fünfmal sechs sieben acht neun zehn elf zwölf",
  it: "un[oa]? due|entramb[ei] tre|terz[oa] quattro cinque sei sette otto nove dieci undici dodici",
  pt: "uma? dois|duas|ambos três|terceir[oa] quatro cinco seis sete oito nove dez onze doze",
};
const TEENS = "thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
/** From 13 to 99, where a network likes to write them out. */
function longWord(n: number, lang: Lang): string | undefined {
  const [ten, one] = [Math.floor(n / 10), n % 10];
  if (lang === "zh" || lang === "ja") return `${ten > 1 ? DIGITS[ten] : ""}十${one > 0 ? DIGITS[one] : ""}`;
  if (lang !== "en") return undefined;
  return n < 20 ? TEENS[n - 13] : TENS[ten - 2]! + (one > 0 ? `[- ](?:${WORDS.en.split(" ")[one - 1]!})` : "");
}
/** Finds small number `n` written as a word. */
export function wordFor(n: number, lang: Lang): RegExp | null {
  const word = n > 12 && n < 100 ? longWord(n, lang) : WORDS[lang].split(" ")[n - 1];
  if (!word) return null;
  return isEast(lang) ? new RegExp(n > 12 ? `(?<![十百])${word}(?![〇一二三四五六七八九十百])` : word) : new RegExp(`(?<!\\p{L})(?:${word})(?!\\p{L}|-(?:one|two|three|four|five|six|seven|eight|nine)(?!\\p{L}))`, "iu");
}

const EN: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const EN_ONE = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
const EN_NUMBER = `(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](?:one|two|three|four|five|six|seven|eight|nine)|${EN_ONE})`;
const EN_THINGS = "tablets?|capsules?|pills?|drops?|puffs?|teaspoons?|tablespoons?|teaspoonfuls?|doses?|sachets?|times|minutes?|hours?|(?:business |working |calendar )?days?|nights?|weeks?|months?|years?|copies|pages?|pieces?|persons?|people|adults?|children|ml|mg|g|kg|cm|mm|km|litres?|liters?|grams?|metres?|meters?|percent|per cent";
/** Numbers from two on that are still words after `digits`: they can be lost, too. */
export const enWords = (s: string): { at: number; end: number; n: number }[] => [...s.matchAll(new RegExp(`\\b(?!one\\b)${EN_NUMBER}\\b`, "gi"))].map((m) => ({ at: m.index, end: m.index + m[0].length, n: enNumber(m[0]) }));
const SCALE: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9 };
const enNumber = (w: string): number => w.toLowerCase().split(/[- ]/).reduce((sum, x) => sum + (EN[x] ?? 0), 0);

const FEW: Partial<Record<Lang, [words: string, things: string]>> = {
  es: ["dos tres cuatro cinco seis siete ocho nueve diez once doce", "comprimidos?|tabletas?|cápsulas?|pastillas?|gotas|veces|minutos|horas|días|noches|semanas|meses|años|copias|páginas|personas|adultos|niños"],
  fr: ["deux trois quatre cinq six sept huit neuf dix onze douze", "comprimés?|gélules?|capsules?|gouttes|fois|minutes|heures|jours|nuits|semaines|mois|ans|années|copies|exemplaires|pages|personnes|adultes|enfants"],
  de: ["zwei drei vier fünf sechs sieben acht neun zehn elf zwölf", "Tabletten|Kapseln|Tropfen|Mal|Minuten|Stunden|Tagen?|Nächten?|Wochen|Monaten?|Jahren?|Kopien|Seiten|Personen|Erwachsenen?|Kindern?"],
  it: ["due tre quattro cinque sei sette otto nove dieci undici dodici", "compresse|capsule|gocce|volte|minuti|ore|giorni|notti|settimane|mesi|anni|copie|pagine|persone|adulti|bambini"],
  pt: ["(?:dois|duas) três quatro cinco seis sete oito nove dez onze doze", "comprimidos?|cápsulas?|gotas|vezes|minutos|horas|dias|noites|semanas|meses|anos|cópias|páginas|pessoas|adultos|crianças"],
};

const plainNumber = (n: number): string => (n >= 10000 ? String(n).replace(/\B(?=(\d{3})+$)/g, ",") : String(n));

/** Years of Taiwan's and Japan's calendars as those of everyone. */
function years(s: string): string {
  return s
    .replace(/(?:中[華华])?民[國国]\s?(\d{2,3})\s?年/g, (_, y: string) => `${Number(y) + 1911}年`)
    .replace(/(令和|平成|昭和)\s?(\d{1,2}|元)\s?年/g, (_, era: string, y: string) => `${(y === "元" ? 1 : Number(y)) + { 令和: 2018, 平成: 1988, 昭和: 1925 }[era as "令和"]}年`);
}

/**
 * Numbers written as words become digits: "twice a day" → "2 times a day", "兩次" → "2次", "120萬" →
 * "1,200,000". The network writes them wrong far more often, and digits can be checked.
 */
export function digits(s: string, lang: Lang): string {
  if (lang === "en") {
    return s
      .replace(new RegExp(`\\b${EN_NUMBER} \\((\\d+)\\)`, "gi"), (all, n: string) => (enNumber(all.replace(/ \(.*/, "")) === Number(n) ? n : all))
      .replace(/\b(\d[\d,]*(?:\.\d+)?) (thousand|million|billion)\b/gi, (all, n: string, k: string) => {
        const v = Math.round(Number(n.replaceAll(",", "")) * SCALE[k.toLowerCase()]! * 1000) / 1000;
        return Number.isInteger(v) ? plainNumber(v) : all;
      })
      .replace(/\btwice(?=\s+(?:a|per|each|every|daily|weekly|monthly|yearly)\b)/gi, "2 times")
      .replace(new RegExp(`\\b(${EN_NUMBER})(?=(?:\\s*(?:or|to|and|-|–)\\s*${EN_NUMBER})?[ -](?:${EN_THINGS})\\b)`, "gi"), (_, w: string) => String(enNumber(w)));
  }
  if (lang === "zh" || lang === "ja") {
    const big = "[兆億亿萬万]";
    // "中華民國一一四年", "二〇二六年": as they stand at the end of a contract.
    const said = s.replace(new RegExp(`(民[國国] ?)(${NUMERAL}{2,6}) ?年|(?<!${NUMERAL})([〇零一二三四五六七八九]{4})年`, "g"), (_, era: string | undefined, y: string | undefined, plain: string | undefined) => `${era ?? ""}${readNumeral((y ?? plain)!)}年`);
    let t = years(said).replace(new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s?([億亿])(?:(\\d[\\d,]*(?:\\.\\d+)?)\\s?[萬万])?(?!${big})|(\\d[\\d,]*(?:\\.\\d+)?)\\s?[萬万]`, "g"), (all, a?: string, _u?: string, b?: string, c?: string) => {
      const v = (x: string | undefined): number => Number((x ?? "0").replaceAll(",", ""));
      const n = Math.round(c ? v(c) * 1e4 : v(a) * 1e8 + v(b) * 1e4);
      return Number.isSafeInteger(n) && n > 0 ? plainNumber(n) : all;
    });
    // A sum of money in words, as on receipts and contracts.
    t = t.replace(new RegExp(`(?:${NUMERAL}|[萬万億亿]){2,}(?=[元圓圆円])|(?<!${NUMERAL})${NUMERAL}(?=[元圓圆]零?${NUMERAL}[角分])`, "g"), (all) => {
      const n = readNumeral(all);
      return n > 0 ? plainNumber(n) : all;
    });
    // "8599元玖角壹分": tenths and hundredths belong to the same sum.
    if (lang === "zh") {
      const one = "[零〇一二兩两三四五六七八九壹貳贰參叁肆伍陸陆柒捌玖\\d]";
      const said1 = (x: string | undefined): string => (!x ? "0" : /\d/.test(x) ? x : String(readNumeral(x)));
      t = t.replace(new RegExp(`(?<![\\d.])(\\d[\\d,]*)([元圓圆])(?:(${one})角)?(?:零?(${one})分(?![鐘钟之]))?`, "g"), (all, n: string, unit: string, tenth?: string, hundredth?: string) => (tenth || hundredth ? `${n}.${said1(tenth)}${said1(hundredth)}${unit}` : all));
    }
    // 第十二條: a network counts to eleven there, or writes "Third".
    t = t.replace(new RegExp(`第\\s?(${NUMERAL}{1,6})\\s?(?=[條条章節节款項项編编篇頁页])`, "g"), (all, n: string) => (readNumeral(n) > 0 ? `第${readNumeral(n)}` : all));
    // "五月五日"; "三月份" alone is a name, no three months.
    if (lang === "zh") t = t.replace(new RegExp(`(?<!${NUMERAL})(${NUMERAL}{1,2})月(${NUMERAL}{1,3})(?=[日號号])`, "g"), (_, m: string, d: string) => `${readNumeral(m)}月${readNumeral(d)}`);
    // "共3日0時" on a leave form is how long, unless a month says that it is when.
    if (lang === "zh") t = t.replace(/(?<![\d月] ?)(\d{1,3}) ?日 ?(\d{1,2}) ?[時时](?![\d間间起至到前])/g, "$1天$2小時");
    // A clock, not a duration.
    t = t
      .replace(/(?<!\d)(\d{1,2}) ?[時时點点] ?(\d{1,2}) ?分/g, (_, h: string, m: string) => `${h}:${m.padStart(2, "0")}`)
      .replace(/(?<!\d)(\d{1,2}) ?[點点時时]半/g, "$1:30")
      .replace(/(?<=[上下中]午|早上|晚上|凌晨|午前|午後|深夜|半夜)(\d{1,2}) ?[點点時时]整?(?!間|间|\d)/g, "$1:00");
    // "9時から18時まで", "18時起"; 3時間 is a duration.
    t = t.replace(lang === "ja" ? /(?<![\d第])([01]?\d|2[0-4]) ?時(?![間期代点刻\d])(?:ちょうど)?/g : /(?<![\d第])([01]?\d|2[0-4]) ?[時时](?![間间期代候刻段常\d])|(?<![\d第])([01]?\d|2[0-4]) ?[點点](?=[至到前起~～-])/g, (_, h: string, k?: string | number) => `${h ?? (k as string)}:00`);
    if (lang === "zh") t = t.replace(/(?:末|後|后|尾)(?:[三四五六3-6])?(?:碼|码|位|號|号)(?:數字|数字|為|为|是)*[ :：]*(\d{3,6})的?/g, "以$1結尾的");
    const things = lang === "zh" ? "次|天|日|週|周|個月|个月|年|小時|小时|分鐘|分钟|錠|锭|粒|顆|颗|片|包|匙|茶匙|人|位|份|張|张|頁|页|件|倍|瓶|杯|晚|歲|岁" : "回|日|錠|週間|週|か月|ヶ月|カ月|年|時間|分|人|枚|個|本|冊|歳|倍|月|泊";
    return t.replace(new RegExp(`(?<![第\\d星期週周禮礼拜其統统唯${NUMERAL.slice(1, -1)}])(${NUMERAL}{1,4})(?=(?:${things}))`, "g"), (all, w: string, at: number) => {
      const n = readNumeral(w);
      // "一" is more often "a" than 1, except for doses.
      if (!(n > 0) || (n === 1 && !/^(?:錠|锭|粒|顆|颗|片|包|匙|茶匙|回)/.test(t.slice(at + w.length)))) return all;
      return String(n);
    });
  }
  const few = FEW[lang];
  if (!few) return s;
  let t = lang === "de" ? s.replace(/\b(zwei|drei|vier|fünf)mal\b/gi, (_, w: string) => `${{ zwei: 2, drei: 3, vier: 4, fünf: 5 }[w.toLowerCase() as "zwei"]} Mal`) : s;
  few[0].split(" ").forEach((w, i) => (t = t.replace(new RegExp(`(?<!\\p{L})${w}(?= (?:${few[1]})(?!\\p{L}))`, "giu"), String(i + 2))));
  return t;
}
