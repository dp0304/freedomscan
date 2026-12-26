/** Currencies and measures: what they are called in each language, to see whether a translation kept them. */
import { isEast, type Lang } from "./numbers.ts";

const LANGS = ["en", "zh", "ja", "ko", "es", "fr", "de", "it", "pt"] as const;

/** Per language as in LANGS; the first name of each is the one that is written (the second for a single one). */
const MEASURES: Record<string, string> = {
  percent: "%|percent|per cent; %|百分之; %|パーセント; %|퍼센트; %|por ciento; %|pour cent; %|Prozent; %|per cento; %|por cento",
  celsius: "°C|° C|degrees? Celsius|degrees?; °C|度; °C|度; °C|도; °C|grados?(?: Celsius)?; °C|degrés?(?: Celsius)?; °C|Grad(?: Celsius)?; °C|grad[io](?: Celsius)?; °C|graus?(?: Celsius)?",
  mg: "mg|milligrams?; 毫克|mg; mg|ミリグラム; mg|밀리그램; mg|miligramos?; mg|milligrammes?; mg|Milligramm; mg|milligramm[io]; mg|miligramas?",
  kg: "kg|kilograms?|kilos?; 公斤|千克|kg; kg|キロ(?:グラム)?; kg|킬로그램; kg|kilos?|kilogramos?; kg|kilos?|kilogrammes?; kg|Kilo(?:gramm)?; kg|chil[io]|chilogramm[io]; kg|quilos?|quilogramas?",
  g: "g|grams?|grammes?; 公克|克|g; g|グラム; g|그램; g|gramos?; g|grammes?; g|Gramm; g|gramm[io]; g|gramas?",
  ml: "ml|mL|millilit(?:er|re)s?; 毫升|ml|mL; ml|mL|ミリリットル; ml|mL|밀리리터; ml|mL|mililitros?; ml|mL|millilitres?; ml|mL|Milliliter; ml|mL|millilitr[io]; ml|mL|mililitros?",
  mm: "mm|millimet(?:er|re)s?; 公釐|毫米|公厘|mm; mm|ミリ(?:メートル)?; mm|밀리미터; mm|milímetros?; mm|millimètres?; mm|Millimeter; mm|millimetr[io]; mm|milímetros?",
  cm: "cm|centimet(?:er|re)s?; 公分|厘米|釐米|cm; cm|センチ(?:メートル)?; cm|센티미터; cm|centímetros?; cm|centimètres?; cm|Zentimeter; cm|centimetr[io]; cm|centímetros?",
  km: "km|kilomet(?:er|re)s?; 公里|千米|km; km|キロ(?:メートル)?; km|킬로미터; km|kilómetros?; km|kilomètres?; km|Kilometer; km|chilometr[io]; km|quil[óô]metros?",
  l: "l|L|lit(?:er|re)s?; 公升|升|L|l; L|l|リットル; L|l|리터; l|L|litros?; l|L|litres?; l|L|Liter; l|L|litr[io]; l|L|litros?",
  m: "m|met(?:er|re)s?; 公尺|米|m; m|メートル; m|미터; m|metros?; m|mètres?; m|Metern?; m|metr[io]; m|metros?",
  minute: "minutes?|mins?; 分鐘|分钟|分; 分; 분; minutos?|min; minutes?|min; Minuten|Minute|Min; minuti|minuto|min; minutos?|min",
  hour: "hours?|hrs?|h; 小時|小时|個小時|个小时|時|时; 時間; 시간; horas?|h; heures?|h; Stunden|Stunde|Std|h; ore|ora|h; horas?|h",
  day: "days?|business days?|working days?|calendar days?|daily; 天|日|個工作日|个工作日|個日曆天; 日; 일; días?|días? hábiles|días? laborables; jours?|jours? ouvrés|jours? ouvrables; Tage|Tag|Tagen|Werktagen?|Arbeitstagen?|tägig\\p{L}*; giorni|giorno|giorni lavorativi; dias?|dias? úteis",
  week: "weeks?|weekly; 週|周|個星期|个星期|個禮拜|星期; 週間|週; 주; semanas?; semaines?; Wochen|Woche|wöchig\\p{L}*; settimane|settimana; semanas?",
  month: "months?|monthly; 個月|个月|月; か月|ヶ月|カ月|ケ月|箇月|月; 개월|달|월; meses|mes; mois; Monate|Monat|Monaten|Monats|monatig\\p{L}*; mesi|mese; meses|mês|mes",
  year: "years?|yearly|yrs?; 年|歲|岁|年期; 年|歳|才; 년|세|살; años?; ans?|années?; Jahre|Jahr|Jahren|jährig\\p{L}*; anni|anno; anos?",
  time: "times?|x|doses?; 次|回|遍; 回|度; 번|회|차례; veces|vez; fois; Mal|mal; volte|volta; vezes|vez",
  tablet: "tablets?|pills?|capsules?|lozenges?; 錠|锭|片|顆|颗|粒|膠囊|胶囊|顆藥|片藥片; 錠|カプセル|粒; 정|알|캡슐; comprimidos?|tabletas?|cápsulas?|pastillas?; comprimés?|gélules?|cachets?|capsules?; Tabletten|Tablette|Kapseln?|Pillen?; compresse|compressa|capsul[ae]; comprimidos?|cápsulas?",
  person: "persons?|people|adults?|guests?|passengers?|participants?; 人|位|名; 人|名|名様; 명|인|사람; personas?|adultos?|huéspedes; personnes?|adultes?; Personen|Person|Erwachsenen?|Gäste; persone|persona|adult[io]; pessoas?|adultos?",
  night: "nights?; 晚|夜; 泊|晩; 박|밤; noches?; nuits?; Nächte|Nacht|Nächten; notti|notte; noites?",
  page: "pages?; 頁|页; ページ|頁; 페이지|쪽; páginas?; pages?; Seiten|Seite; pagine|pagina; páginas?",
  piece: "pieces?|pcs|units?; 個|个|件|個入|枚|支|塊; 個|枚|本|点; 개|조각; piezas?|unidades?; pièces?|unités?; Stück|Stücke; pezzi|pezzo; peças?|unidades?",
};
const NAMES = Object.fromEntries(Object.entries(MEASURES).map(([k, v]) => [k, Object.fromEntries(v.split("; ").map((names, i) => [LANGS[i]!, names]))])) as Record<string, Record<Lang, string>>;

const edge = (lang: Lang): string => (isEast(lang) ? "(?![a-zA-Z])" : "(?![\\p{L}\\d])");
const compiled = new Map<string, RegExp>();
/** At the start of what follows a number. */
export function measureAfter(measure: string, lang: Lang): RegExp {
  const key = `${measure}/${lang}`;
  let re = compiled.get(key);
  if (!re) compiled.set(key, (re = new RegExp(`^[ -]?(?:${NAMES[measure]![lang]})${edge(lang)}`, "u")));
  return re;
}
/** Which measure stands behind a number, and how long its name is. */
export function measureOf(rest: string, lang: Lang): { measure: string; length: number } | null {
  let best: { measure: string; length: number } | null = null;
  for (const measure of Object.keys(MEASURES)) {
    const m = measureAfter(measure, lang).exec(rest);
    if (m && m[0].length > (best?.length ?? 0)) best = { measure, length: m[0].length };
  }
  return best;
}
/** "2 tablets", "2錠". */
export function withMeasure(number: string, measure: string, lang: Lang): string {
  // "tablets?" without the question mark is the plural, and without the letter the singular; "Tage" has "Tag" behind it.
  const [many, one] = NAMES[measure]![lang].split("|") as [string, string?];
  const single = many.includes("?") ? many.replace(/\p{L}\?/gu, "") : !isEast(lang) && one && /\p{L}{3}/u.test(many) ? one : many;
  const name = number === "1" ? single : many.replaceAll("?", "");
  const tight = isEast(lang) || name === "%" || name.startsWith("°");
  return number + (tight ? "" : " ") + name;
}

export type Money = "TWD" | "USD" | "HKD" | "CNY" | "JPY" | "EUR" | "GBP" | "KRW" | "SGD" | "BRL" | "AUD" | "CAD" | "MXN" | "CHF" | "INR" | "THB" | "VND" | "$" | "¥" | "元";
/** In front of the number, behind it, and how it is written: en, zh, ja, ko, others. `~` is the number. */
const MONEY: Record<Money, [before: string, after: string, say: string]> = {
  TWD: ["NT\\$|NTD\\$?|TWD|新[臺台][幣币]|新台币|[臺台][幣币]", "元?新[臺台][幣币]|元?[臺台][幣币]|(?:New )?Taiwan(?:ese)? [Dd]ollars?|NT dollars?|NTD|TWD|(?:ニュー|新)?台湾ドル|(?:신)?(?:대만|타이완) ?달러", "NT$~|新臺幣~元|~台湾ドル|~대만 달러|NT$~"],
  USD: ["US\\$|USD\\$?|U\\.S\\.\\$|美[元金]", "美[元金]|USD|U\\.?S\\.? [Dd]ollars?|米ドル|(?:미국|미) ?달러|US-Dollar|dólares (?:estadounidenses|americanos)|dollars américains|dollari (?:USA|statunitensi)", "US$~|~美元|~米ドル|~미국 달러|US$~"],
  HKD: ["HK\\$|HKD\\$?|港[幣币元]", "港[幣币元]|HKD|Hong Kong [Dd]ollars?|香港ドル|홍콩 ?달러", "HK$~|港幣~元|~香港ドル|~홍콩 달러|HK$~"],
  CNY: ["RMB|CNY|人民[幣币]", "元?人民[幣币]|RMB|CNY|yuan|人民元|中国元|위안", "RMB ~|人民幣~元|~人民元|~위안|~ CNY"],
  JPY: ["JPY|JP¥|日[幣币圓元圆]", "円|日[圓元圆幣币]|JPY|[Yy]en(?:es|s)?|ienes|엔", "¥~|~日圓|~円|~엔|~ JPY"],
  EUR: ["€|EUR|歐元|欧元", "€|EUR|[Ee]uros?|歐元|欧元|ユーロ|유로", "€~|~歐元|~ユーロ|~유로|~ €"],
  GBP: ["£|GBP|英[鎊镑]", "£|GBP|[Pp]ounds?(?: [Ss]terling)?|英[鎊镑]|ポンド|파운드|livres(?: sterling)?|libras(?: esterlinas)?|sterline|Pfund", "£~|~英鎊|~ポンド|~파운드|£~"],
  KRW: ["₩|KRW|韓[元圓幣]|韩[元币]", "원|KRW|[Ww]on|ウォン|韓[元圓幣]|韩[元币]", "₩~|~韓元|~ウォン|~원|₩~"],
  SGD: ["S\\$|SGD|新加坡[幣币元]|新[幣币](?![臺台])", "SGD|Singapore [Dd]ollars?|新加坡[幣币元]|新元|新[幣币]|シンガポールドル|싱가포르 ?달러", "S$~|~新加坡元|~シンガポールドル|~싱가포르 달러|S$~"],
  BRL: ["R\\$|BRL", "BRL|R\\$|[Rr]eais|[Bb]razilian [Rr]ea(?:l|is)|巴西[雷里][亞亚][爾尔]|雷[亞亚][爾尔]|レアル|(?:브라질 ?)?헤알", "R$ ~|~巴西雷亞爾|~レアル|~헤알|R$ ~"],
  AUD: ["AU?\\$|AUD\\$?", "AUD|Australian [Dd]ollars?|澳[幣币元]|(?:豪|オーストラリア)ドル|호주 ?달러", "A$~|~澳幣|~豪ドル|~호주 달러|A$~"],
  CAD: ["CA?\\$|CAD\\$?", "CAD|Canadian [Dd]ollars?|加[幣币元]|カナダドル|캐나다 ?달러", "C$~|~加幣|~カナダドル|~캐나다 달러|C$~"],
  MXN: ["MX\\$|MXN\\$?", "MXN|[Mm]exican [Pp]esos?|pesos? mexicanos?|墨西哥[披比]索|メキシコペソ|멕시코 ?페소", "MX$~|~墨西哥披索|~メキシコペソ|~멕시코 페소|MX$~"],
  CHF: ["CHF", "CHF|[Ss]wiss [Ff]rancs?|瑞士法郎|スイスフラン|스위스 ?프랑|francs suisses|(?:Schweizer )?Franken|franchi svizzeri|francos suí[zç]os", "CHF ~|~瑞士法郎|~スイスフラン|~스위스 프랑|CHF ~"],
  INR: ["₹|INR", "INR|[Rr]upees?|[Rr]upias|[Rr]oupies|[盧卢]比|ルピー|루피", "₹~|~盧比|~ルピー|~루피|₹~"],
  THB: ["฿|THB", "THB|[Bb]aht|泰[銖铢]|バーツ|바트", "฿~|~泰銖|~バーツ|~바트|~ THB"],
  VND: ["₫|VND", "₫|VND|đ(?:ồng)?|[Dd]ong|越南盾|ドン|동", "~ VND|~越南盾|~ドン|~동|~ VND"],
  $: ["\\$", "[Dd]ollars?|ドル|달러|[Dd]ólares|[Dd]ollari", "$~|$~|$~|$~|$~"],
  "¥": ["¥", "(?!)", "¥~|¥~|¥~|¥~|¥~"],
  元: ["(?!)", "[元圓圆塊块]", "~ yuan|~元|~元|~위안|~ yuan"],
};
const KINDS = Object.keys(MONEY) as Money[];
const before = new RegExp(`(?:${KINDS.map((k, i) => `(?<k${i}>${MONEY[k][0]})`).join("|")}) ?$`, "u");
const after = new RegExp(`^ ?(?:${KINDS.map((k, i) => `(?<k${i}>${MONEY[k][1]})`).join("|")})(?![a-zA-Z])`, "u");
const kindOf = (m: RegExpExecArray | null): { money: Money; length: number } | null => {
  if (!m) return null;
  const i = KINDS.findIndex((_, n) => m.groups![`k${n}`] !== undefined);
  return { money: KINDS[i]!, length: m[0].length };
};
export const moneyBefore = (text: string): { money: Money; length: number } | null => kindOf(before.exec(text));
export const moneyAfter = (text: string): { money: Money; length: number } | null => kindOf(after.exec(text));
export function withMoney(number: string, money: Money, lang: Lang): string {
  const say = MONEY[money][2].split("|");
  return say[lang === "en" ? 0 : lang === "zh" ? 1 : lang === "ja" ? 2 : lang === "ko" ? 3 : 4]!.replace("~", number);
}
