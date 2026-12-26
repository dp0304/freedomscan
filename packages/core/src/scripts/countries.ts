/**
 * Whose paper and whose money it is, for papers in Cyrillic, Greek, Arabic, Devanagari and Thai: ₽ грн ج.م د.إ ₹ ฿, and
 * the names of cities, offices and tax numbers that only one country has. "ريال" is money in four countries and "درهم" in
 * two, so the paper is asked where it comes from first.
 */
import type { Place } from "../util/place.ts";
import { bareText, westernDigits, writingOf, type ScriptId } from "./letters.ts";
import { Book, words as wordsOf, type Words } from "./find.ts";
import { fold1to1 } from "../util/text.ts";

/** They are looked for in the whole text. */
const PLACES = new Book<Words>();
const words = (list: string): Words => wordsOf(list, PLACES);
const SIGNS: [Place, number, Words][] = [
  ["RU", 3, words("инн | огрн | огрнип | кпп | снилс | россия | российск* федераци* | руб. | рублей | рубля | рф | москва | санкт-петербург")],
  ["BY", 4, words("унп | беларус* | минск | бел. руб. | белорусск* рубл*")],
  ["KZ", 4, words("бин | иин | бсн | жсн | жшс | тоо | тенге | казахстан* | қазақстан* | алматы | астана | теңге")],
  ["KG", 4, words("осоо | кыргыз* | кыргызстан* | бишкек | сом")],
  ["MN", 4, words("ххк | төгрөг | монгол* | улаанбаатар | нөат")],
  ["TJ", 4, words("сомонӣ | сомони | тоҷикистон* | таджикистан* | душанбе | ҷдмм")],
  ["UZ", 4, words("сўм | ўзбекистон* | узбекистан* | тошкент | ташкент | мчж")],
  ["UA", 4, words("грн. | гривень | гривні | гривня | єдрпоу | рнокпп | іпн | україн* | київ | пдв")],
  ["BG", 3, words("еик | българи* | софия | лв. | лева | ддс | булстат")],
  ["RS", 3, words("пиб | србиј* | београд | дин. | динара | рсд")],
  ["MK", 4, words("едб | македониј* | скопје | ден. | денари | дооел")],
  ["GR", 2, words("α.φ.μ. | δ.ο.υ. | φ.π.α. | ελλάδα* | ελλάς | ελληνικ* δημοκρατί* | αθήνα* | θεσσαλονίκη*")],
  ["CY", 4, words("κύπρο* | κυπριακ* | λευκωσί* | λεμεσ*")],
  ["EG", 3, words("مصر | مصرية | مصري | القاهرة | الجيزة | الإسكندرية | جنيه | جنيها")],
  ["SD", 5, words("السودان | الخرطوم")],
  ["SA", 3, words("السعودية | سعودي | الرياض | جدة | الدمام | مكة المكرمة | هللة | هللات")],
  ["AE", 3, words("الإمارات | إماراتي | دبي | أبوظبي | أبو ظبي | الشارقة | عجمان")],
  ["QA", 4, words("قطر | الدوحة")],
  ["KW", 4, words("الكويت | كويتي")],
  ["BH", 4, words("البحرين | المنامة")],
  ["OM", 4, words("سلطنة عمان | مسقط | ريال عماني")],
  ["JO", 4, words("الأردن | أردني | المملكة الأردنية الهاشمية")],
  ["LB", 4, words("لبنان | بيروت")],
  ["SY", 4, words("سوريا | سورية | دمشق")],
  ["IQ", 4, words("العراق | بغداد")],
  ["MA", 4, words("المغرب | المغربية | مغربي | المغربي | فاس | مكناس | الدار البيضاء | الرباط | مراكش | طنجة | أكادير")],
  ["DZ", 4, words("الجزائر")],
  ["TN", 4, words("تونس | التونسية")],
  ["LY", 4, words("ليبيا | طرابلس | بنغازي")],
  ["YE", 4, words("اليمن | صنعاء | ريال يمني")],
  ["IR", 3, words("ایران | تهران | تومان | کد ملی | شماره ملی | اصفهان | مشهد")],
  ["IN", 2, words("रुपये | रुपए | रु. | जीएसटी | भारत | आधार")],
  ["NP", 5, words("नेपाल | काठमाडौं | रुपैयाँ | मू.अ.कर")],
];
/** The same in Latin letters and signs, which stand on such papers, too. An Arabic abbreviation needs its point: "جم" is a gram. */
const LATIN_SIGNS: [Place, number, RegExp][] = [
  ["EG", 3, /ج\s?\.\s?م(?![\u0620-\u064a])/], ["SA", 3, /ر\s?\.\s?س(?![\u0620-\u064a])/], ["AE", 3, /د\s?\.\s?إ(?![\u0620-\u064a])/], ["QA", 4, /ر\s?\.\s?ق(?![\u0620-\u064a])/], ["KW", 4, /د\s?\.\s?ك(?![\u0620-\u064a])/],
  ["BH", 4, /د\s?\.\s?ب(?![\u0620-\u064a])/], ["OM", 4, /ر\s?\.\s?ع(?![\u0620-\u064a])/], ["JO", 4, /د\s?\.\s?أ(?![\u0620-\u064a])/], ["LB", 4, /ل\s?\.\s?ل(?![\u0620-\u064a])/], ["SY", 4, /ل\s?\.\s?س(?![\u0620-\u064a])/],
  ["IQ", 4, /د\s?\.\s?ع(?![\u0620-\u064a])/], ["DZ", 4, /د\s?\.\s?ج(?![\u0620-\u064a])/], ["TN", 4, /د\s?\.\s?ت(?![\u0620-\u064a])/], ["LY", 4, /د\s?\.\s?ل(?![\u0620-\u064a])/],
  ["RU", 3, /₽|\bRUB\b|\+7[\s(-]{0,2}[3489]\d\d/],
  ["UA", 4, /₴|\bUAH\b|\+380/],
  ["KZ", 4, /₸|\bKZT\b/],
  ["MN", 4, /₮|\bMNT\b/],
  ["GR", 2, /\+30[\s-]?2|\bGR\d{2}(?: ?\d{4}){5}/],
  ["EG", 3, /\bEGP\b|\bEgypt\b|\+20\b/i],
  // The tax numbers of both have 15 digits; which begin and end with a 3 is the Saudis' rule.
  ["SA", 2, /(?<!\d)3\d{13}3(?!\d)/], ["AE", 2, /(?<!\d)100\d{12}(?!\d)/],
  ["SA", 3, /\bSAR\b|\bSaudi\b|\bRiyadh\b|\bJeddah\b|\+966\b/i],
  ["AE", 3, /\bAED\b|\bDubai\b|\bAbu Dhabi\b|\bSharjah\b|\bU\.?A\.?E\b|\+971\b|\bEmirates ID\b/i],
  ["QA", 4, /\bQAR\b|\bQatar\b|\bDoha\b/i],
  ["KW", 4, /\bKWD\b|\bKuwait\b/i],
  ["BH", 4, /\bBHD\b|\bBahrain\b/i],
  ["OM", 4, /\bOMR\b|\bOman\b|\bMuscat\b/i],
  ["JO", 4, /\bJOD\b|\bJordan\b/i],
  ["MA", 4, /\bMAD\b|\bMaroc\b|\bCasablanca\b|\bRabat\b|\bDH\b|\bICE\b|\+212\b/],
  ["DZ", 4, /\bDZD\b|\bAlg[ée]rie\b|\+213\b/],
  ["TN", 4, /\bTND\b|\bTunisie\b|\+216\b/],
];
/** What the language alone says: Thai is written in one country, Russian in several. */
const HOME: Record<string, [Place, number]> = { ru: ["RU", 1], uk: ["UA", 3], be: ["BY", 3], bg: ["BG", 3], sr: ["RS", 2], mk: ["MK", 3], kk: ["KZ", 3], ky: ["KG", 3], mn: ["MN", 4], tg: ["TJ", 3], uz: ["UZ", 3], el: ["GR", 2], fa: ["IR", 3], hi: ["IN", 2], mr: ["IN", 3], ne: ["NP", 3], th: ["TH", 4] };

/** What the signs of these scripts say about the country of a paper; empty for a paper in any other. */
export function otherPlaces(text: string): [Place, number][] {
  const { main, tongue } = writingOf(text);
  if (!main) return [];
  const bare = bareText(fold1to1(westernDigits(text)));
  const out: [Place, number][] = [];
  if (tongue && HOME[tongue]) out.push(HOME[tongue]);
  // A line in English may be the longer one, so the words of the script are looked for by their own name.
  // (VAT has the same three letters in Kyiv and in Belgrade.)
  if (bare) for (const [place, n, w] of SIGNS) if (!(place === "UA" && (tongue === "sr" || tongue === "mk")) && w.test({ ...bare, script: main })) out.push([place, n]);
  const west = westernDigits(text);
  for (const [place, n, re] of LATIN_SIGNS) if (re.test(west)) out.push([place, n]);
  const iban = /(?<![A-Za-z\d])([A-Z]{2})\d{2}(?: ?[\dA-Z]{4}){3}/.exec(text)?.[1] as Place | undefined;
  if (iban && OTHER_MONEY[iban]) out.push([iban, 3]);
  return out;
}

export const OTHER_MONEY: Partial<Record<Place, string>> = {
  RU: "RUB", BY: "BYN", KZ: "KZT", UA: "UAH", BG: "EUR", RS: "RSD", MK: "MKD", GR: "EUR", CY: "EUR", EG: "EGP", SD: "SDG", SA: "SAR", AE: "AED", QA: "QAR", KW: "KWD", BH: "BHD", OM: "OMR",
  JO: "JOD", LB: "LBP", SY: "SYP", IQ: "IQD", MA: "MAD", DZ: "DZD", TN: "TND", LY: "LYD", YE: "YER", IR: "IRR", NP: "NPR", TH: "THB", KG: "KGS", MN: "MNT", TJ: "TJS", UZ: "UZS",
};

/** Whose riyal, dirham, dinar, pound it is; the first is meant when the paper does not say. */
const SHARED: [RegExp, string, Partial<Record<Place, string>>][] = [
  [/^(?:ر[يی]ال|﷼)/, "SAR", { SA: "SAR", QA: "QAR", OM: "OMR", YE: "YER", IR: "IRR" }],
  [/^درهم|^دراهم|^DH/i, "AED", { AE: "AED", MA: "MAD" }],
  [/^دينار|^دنانير/, "KWD", { KW: "KWD", BH: "BHD", JO: "JOD", IQ: "IQD", TN: "TND", DZ: "DZD", LY: "LYD" }],
  [/^جني/, "EGP", { EG: "EGP", SD: "SDG" }],
  [/^лир|^ليرة/, "SYP", { SY: "SYP", LB: "LBP" }],
  [/^руб|^р\.?$|^P$/i, "RUB", { RU: "RUB", BY: "BYN" }],
];
const FIXED: [RegExp, string][] = [
  [/^(?:₽|RUB|RUR)/i, "RUB"], [/^(?:₴|грн|грив|UAH)/i, "UAH"], [/^(?:₸|тенге|теңге|тг|KZT)/i, "KZT"], [/^(?:лв|лева|BGN)/i, "BGN"], [/^(?:дин|РСД|RSD)/i, "RSD"], [/^(?:ден|MKD)/i, "MKD"], [/^BYN/i, "BYN"],
  [/^(?:сомон|смн|TJS)/i, "TJS"], [/^(?:сом|KGS)/i, "KGS"], [/^(?:₮|төг|MNT)/i, "MNT"], [/^(?:сўм|сум|UZS)/i, "UZS"],
  [/^(?:ευρω|евр[оа]|یورو|يورو|EUR|€)/i, "EUR"], [/^(?:долл|دولار|دلار|USD|\$)/i, "USD"],
  [/^(?:ج\.?\s?م|EGP|LE|L\.E)/i, "EGP"], [/^ر\.?\s?س/, "SAR"], [/^(?:SAR|SR)/i, "SAR"], [/^(?:د\.?\s?[إا]|AED)/i, "AED"], [/^ر\.?\s?ق|^QAR/i, "QAR"], [/^د\.?\s?ك|^KWD|^KD/i, "KWD"], [/^د\.?\s?ب|^BHD/i, "BHD"],
  [/^ر\.?\s?ع|^OMR/i, "OMR"], [/^د\.?\s?أ|^JOD/i, "JOD"], [/^د\.?\s?ع|^IQD/i, "IQD"], [/^د\.?\s?ج|^DZD/i, "DZD"], [/^د\.?\s?ت|^TND/i, "TND"], [/^د\.?\s?ل|^LYD/i, "LYD"], [/^ل\.?\s?ل|^LBP/i, "LBP"], [/^ل\.?\s?س|^SYP/i, "SYP"], [/^MAD/i, "MAD"],
  // The toman is ten rials; what is printed stays as it is.
  [/^(?:توم[ا]?ن|IRT)/, "IRT"], [/^IRR/, "IRR"],
  [/^(?:₹|रु|रू|र$|Rs|INR)/i, "INR"], [/^(?:฿|บาท|บ\.|THB)/i, "THB"],
];

export function otherCurrency(marker: string, place: Place | undefined): string | undefined {
  const m = marker.trim();
  if (place === "NP" && /^(?:रु|रू|र$|Rs)/i.test(m)) return "NPR";
  for (const [re, first, by] of SHARED) if (re.test(m)) return (place && by[place]) ?? first;
  for (const [re, code] of FIXED) if (re.test(m)) return code;
  return undefined;
}

/** The marker is one word for the money of several countries, and nothing on the paper says which. */
export function isSharedMarker(marker: string, place: Place | undefined): boolean {
  return SHARED.some(([re, , by]) => re.test(marker.trim()) && !(place && by[place]));
}

/** Words for money that stand behind the number only: a сом is a fish as well, a ден a day in Bulgaria. */
const CYRL_BEHIND = "|(?:[Сс][Оо][Мм](?:[Оо][Нн][ӣиӢИ]|ду|го|дон)?|[Сс][ЎўУу][Мм]|[Тт][Өө][Гг](?:[Рр][Өө][Гг])?)(?![\\u0400-\\u052f])\\.?|₮|BGN|RSD|BYN|MKD|KGS|MNT|TJS|UZS";
const CYRL = "(?:[РрPp][УуYy][Бб6](?:[Лл][а-яА-Я]{1,3})?|[Гг][Рр][Нн]|[Гг][Рр][Ии][Вв][а-яіА-ЯІ]{2,4}|[Тт][Ее][НнҢң][Гг][Ее](?:[Нн][ІіИи][ҢңНн]?|[Дд][Ее][Нн]|[Гг][Ее])?|[Тт][Гг]|[Лл][Вв]|[Лл][Ее][Вв][Аа]|[Дд][Ии][Нн](?:[Аа][Рр][Аа]?)?|РСД|[Дд][Ее][Нн](?:[Аа][Рр][Ии]?)?|[Ее][Вв][Рр][ОоАа]|[Дд][Оо][Лл][Лл][а-яА-Я]*)(?![а-яА-ЯіІ])\\.?";
const ARAB =
  "(?:جني[هة]ا?|ر[يی]الا?(?:ات)?|دراهم|درهما?|دينارا?|دنانير|ليرة|دولار|دلار|يورو|یورو|توم[ا]?ن)(?:\\s?(?:مصري[اةه]?|سعودي[اةه]?|إماراتي[اةه]?|اماراتي|مغربي[اةه]?|كويتي[اةه]?|قطري[اةه]?|عماني[اةه]?|أردني[اةه]?))?(?![\\u0620-\\u06d3])|(?:ج\\.\\s?م|ر\\.\\s?[سقع]|د\\.\\s?[إاكبعجتأل]|ل\\.\\s?[لس])(?![\\u0620-\\u06d3])\\.?|﷼|DH(?:s|S)?(?![A-Za-z])|SR(?![A-Za-z])|L\\.?E(?![A-Za-z])\\.?|KD(?![A-Za-z])";
const ROUBLE_R = "|[Рр]\\.|[РрP](?![\\wа-яА-Я])";
/** Signs and words for money, in front of the number or behind it. */
const MARKERS: Record<ScriptId, { before: string; behind: string }> = {
  cyrl: { before: `₽|₴|₸|₮|${CYRL}|BGN|BYN|RSD|MKD`, behind: `₽|₴|₸|${CYRL}${ROUBLE_R}|RUB|UAH|KZT${CYRL_BEHIND}` },
  grek: { before: "[ΕεE][ΥυY][ΡρP][ΩωώΏ]", behind: "[ΕεE][ΥυY][ΡρP][ΩωώΏO](?![Α-ωά-ώ])" },
  arab: { before: ARAB, behind: `${ARAB}|SAR|AED|EGP|MAD|QAR|KWD|BHD|OMR|JOD|DZD|TND|IRR` },
  // A camera takes "₹8,500" for "र8,500".
  deva: { before: "रु\\.?|रू\\.?|(?<![\\u0900-\\u097f])र(?=\\d)|रुपये|रुपए|Rs\\.?|INR", behind: "रुपये|रुपए|रुपया|रु\\.?|रू\\.?|/-" },
  thai: { before: "THB", behind: "บาท|บ\\." },
};
/** 1 331,40 and 1 331.40, 45 000, 1,20,000.00 in India, 12.500 in Kuwait. The first that fits is taken. */
const NUMBERS = "\\d{1,2}(?:,\\d{2})+,\\d{3}(?:\\.\\d{1,2})?(?!\\d)|\\d{1,3}(?:[,.'\\u00a0\\u202f]\\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d{1,3}(?: \\d{3})+(?:[.,]\\d{2})?(?![\\d.,]\\d|\\d)|\\d+(?:[.,]\\d{1,2})?";

const made = new Map<string, { before: string; behind: string; number: string }>();
/** What money looks like on a paper in one of these scripts; `null` for any other paper. */
export function otherMoney(text: string): { before: string; behind: string; number: string } | null {
  const { main, tongue } = writingOf(text);
  if (!main) return null;
  // "2026 р." is a year in Ukrainian, not 2026 roubles, and "1 р. бр." in Belgrade the first number of a list.
  const key = main === "cyrl" && tongue !== "ru" && tongue !== "be" ? "uk" : main;
  let m = made.get(key);
  if (!m) made.set(key, (m = { before: MARKERS[main].before, behind: key === "uk" ? MARKERS.cyrl.behind.replace(ROUBLE_R, "") : MARKERS[main].behind, number: NUMBERS }));
  return m;
}

/** The word for the money when no amount has it: in the title of a column ("المبلغ (درهم)"), in the amount in words. Arabic is written in twenty countries; every other language here has a money of its own. */
export function moneyWord(text: string, place: Place | undefined): string | undefined {
  if (writingOf(text).main !== "arab") return undefined;
  const word = MONEY_WORD.exec(text)?.[1];
  return word && otherCurrency(word, place);
}
const MONEY_WORD = new RegExp(`(?<![A-Za-z\\u0620-\\u06d3])(?:[بلو]?ال)?(${ARAB})`);

export const moneyOfTongue = (tongue: string | undefined): string | undefined => (tongue && HOME[tongue] ? (HOME[tongue][0] === "IN" ? "INR" : OTHER_MONEY[HOME[tongue][0]]) : undefined);

const MONEY_TITLE = words("валюта | валюта рахунку | валюта счета | νόμισμα | العملة | عملة الحساب | ارز | واحد پول | मुद्रा | สกุลเงิน");
const CODE = /^\W{0,3}(RUB|UAH|KZT|KGS|MNT|TJS|UZS|BYN|BGN|RSD|MKD|EUR|USD|EGP|SAR|AED|QAR|KWD|BHD|OMR|JOD|LBP|IQD|MAD|DZD|TND|LYD|IRR|INR|NPR|THB)\b/;
/** What stands behind the title "currency" on a statement: "Валюта: RUB", "العملة: ريال سعودي". */
export function namedMoney(text: string): string | undefined {
  const { main } = writingOf(text);
  if (!main) return undefined;
  const line = text.split("\n").find((l) => MONEY_TITLE.test(bareText(fold1to1(l))));
  const at = line && MONEY_TITLE.at(bareText(fold1to1(line)));
  if (!line || !at) return undefined;
  const rest = line.slice(at.end);
  const word = new RegExp(`^\\W{0,3}(${MARKERS[main].behind})`).exec(rest)?.[1];
  const country = SIGNS.find(([, , w]) => w.test(bareText(fold1to1(rest))))?.[0];
  return CODE.exec(rest)?.[1] ?? (word ? otherCurrency(word, country) : undefined);
}

/** Money with three decimals: 12.500 is twelve and a half. */
export const THOUSANDTHS = new Set(["KWD", "BHD", "OMR", "JOD", "TND", "LYD", "IQD"]);
