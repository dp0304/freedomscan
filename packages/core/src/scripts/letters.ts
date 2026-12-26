/**
 * Papers in Cyrillic, Greek, Arabic, Devanagari and Thai: which of these a text is written in, and how a word is found
 * in it. The ten languages of the app are matched with patterns on folded text (`fold1to1`); a word in one of these
 * scripts needs borders of its own. Russian changes the ends of its words, Arabic grows the article and small words
 * onto the front of them, Hindi writes its vowels as signs, and Thai has no spaces at all.
 *
 * Everything here runs only where such letters are: a paper in English or Chinese never pays for it.
 */
import { fold1to1 } from "../util/text.ts";

export type ScriptId = "cyrl" | "grek" | "arab" | "deva" | "thai";

const IDS: ScriptId[] = ["cyrl", "grek", "arab", "deva", "thai"];
/** Letters of all five, for the character classes of other patterns: `[A-Za-z${OTHER_LETTERS}]`. */
export const OTHER_LETTERS = "\\u0370-\\u052f\\u0620-\\u065f\\u0670-\\u06d3\\u0900-\\u0963\\u0970-\\u097f\\u0e01-\\u0e4e\\u1f00-\\u1fff";
const ANY = new RegExp(`[${OTHER_LETTERS}]`);
/** Letters, and the digits and points these scripts have of their own. */
const OWN_SIGNS = /[\u0370-\u052f\u060c\u0610-\u06ff\u0900-\u097f\u0e01-\u0e7f\u1f00-\u1fff\ufb50-\ufdff\ufe70-\ufefc]/;

/** The text has at least one letter, digit or point of these scripts. */
export function hasOwnSigns(s: string): boolean {
  return OWN_SIGNS.test(s);
}

export function hasOtherLetters(s: string): boolean {
  return ANY.test(s);
}

export function scriptOfChar(cp: number): ScriptId | undefined {
  if (cp < 0x370) return undefined;
  if (cp < 0x400) return "grek";
  if (cp < 0x530) return "cyrl";
  if (cp >= 0x620 && cp < 0x6d4) return cp >= 0x660 && cp <= 0x669 ? undefined : "arab";
  if (cp >= 0x900 && cp < 0x980) return cp >= 0x964 && cp <= 0x96f ? undefined : "deva";
  if (cp >= 0xe01 && cp <= 0xe4e) return cp === 0xe3f ? undefined : "thai";
  if (cp >= 0x1f00 && cp < 0x2000) return "grek";
  if ((cp >= 0xfb50 && cp < 0xfe00) || (cp >= 0xfe70 && cp < 0xfeff)) return "arab";
  return undefined;
}

/** What counts as part of a word on {@link bareText}: letters and vowel signs. */
export function isLetterOf(c: number, script: ScriptId): boolean {
  switch (script) {
    case "cyrl":
      return c >= 0x400 && c <= 0x52f;
    case "grek":
      return c >= 0x370 && c <= 0x3ff;
    case "arab":
      return (c >= 0x620 && c <= 0x64a) || (c >= 0x671 && c <= 0x6d3);
    case "deva":
      return (c >= 0x900 && c <= 0x963) || (c >= 0x970 && c <= 0x97f);
    default:
      return c >= 0xe01 && c <= 0xe4e;
  }
}

/** The script most letters of a text are from. */
export function scriptOfWord(s: string): ScriptId | undefined {
  const n: Partial<Record<ScriptId, number>> = {};
  let best: ScriptId | undefined;
  for (let i = 0; i < s.length; i++) {
    const id = scriptOfChar(s.charCodeAt(i));
    if (!id) continue;
    n[id] = (n[id] ?? 0) + 1;
    if (!best || n[id]! > n[best]!) best = id;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Digits
// ---------------------------------------------------------------------------

const DIGIT_ZEROS = [0x660, 0x6f0, 0x966, 0xe50];
/** ٣ ۳ ३ ๓ → "3", and the points that belong to such numbers: ١٬٢٣٤٫٥٠ → 1,234.50. The length stays the same. */
export function westernDigits(s: string): string {
  if (!/[\u060c\u0660-\u066c\u06f0-\u06f9\u0966-\u096f\u0e50-\u0e59]/.test(s)) return s;
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const zero = c >= 0x660 ? DIGIT_ZEROS.find((z) => c >= z && c <= z + 9) : undefined;
    if (zero !== undefined) out += c - zero;
    else if (c === 0x66a) out += "%";
    else if (c === 0x66b) out += ".";
    else if (c === 0x66c) out += ",";
    // The Arabic comma between two digits parts thousands or the days of a list; anywhere else it is a comma.
    else if (c === 0x60c && /\d/.test(out.at(-1) ?? "") && /[\d\u0660-\u0669\u06f0-\u06f9]/.test(s[i + 1] ?? "")) out += ",";
    else out += s[i];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Text without marks
// ---------------------------------------------------------------------------

/**
 * Signs that are written or left out as one likes, and that a camera loses first: vowel signs and the stretching stroke
 * of Arabic, the dot under Hindi letters, the tone marks of Thai, joiners. A word is the same word without them.
 */
const MARKS = /[\u0300-\u036f\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed\u093c\u0e47-\u0e4e\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;
const isMark = (c: string): boolean => c >= "\u0300" && MARKS.test(c);
/**
 * These signs in texts of any script, and accents that stand by themselves, the points of Hebrew, the selectors of one form
 * of a character ("葛󠄀城"). Never a vowel of Hindi or Thai (बिल is a bill, बल is strength), nor what makes が of か.
 */
const SIGNS = new RegExp(
  `${MARKS.source.slice(0, -1)}\\u0591-\\u05bd\\u05bf\\u05c1\\u05c2\\u05c4\\u05c5\\u05c7\\u09bc\\u0a3c\\u0abc\\u0b3c\\u1ab0-\\u1aff\\u1dc0-\\u1dff\\u2060-\\u2064\\u20d0-\\u20ff\\ufe00-\\ufe0f\\ufe20-\\ufe2f\\ufeff]|\\udb40[\\udd00-\\uddef]`,
  "g",
);
export const withoutSigns = (s: string): string => s.replace(SIGNS, "");

export interface BareText {
  script: ScriptId;
  /** The folded text without marks. */
  text: string;
  /** Where each of its characters stands in the text it was made from, and the end. `null`: at the same place. */
  at: number[] | null;
}

/** Capitals that look alike in two alphabets, folded: a photo of "МЕТРΗΤΑ" or "СУММА" may come back in Latin letters. */
const twins = (latin: string, own: string): Map<string, string> => new Map([...latin].map((c, i) => [c, [...own][i]!]));
const TWINS: Partial<Record<ScriptId, Map<string, string>>> = { cyrl: twins("abcehikmnoptxy", "авсенікмпортху"), grek: twins("abehikmnoptxyzq", "αβεηικμνορτχυζω") };
/** What stands for a letter only inside a word of the script: "BEZНАЛИЧНЫМИ", "БЕ3НАЛИЧНЫМИ", "ΑΛΕ三ΙΟΥ". ("ΟΝΟΜΑ∩ΑΤΡΟΣ" has lost a blank as well, so there the sign stays.) */
const MISREAD: Partial<Record<ScriptId, Map<string, string>>> = { cyrl: twins("zru3", "згиз"), grek: twins("vuw∏三△∆∑", "νυωπξδδσ") };

/** Words read in Latin letters although all of them are letters of the script, too, as the paper has them. Nothing else changes. */
export function ownLetters(folded: string, script: ScriptId | undefined): string {
  const pairs = script && TWINS[script];
  if (!pairs || !/[a-z3\u2200-\u22ff\u25a0-\u25ff三]/.test(folded)) return folded;
  const odd = MISREAD[script]!;
  return folded.replace(/(?:[a-z\u0370-\u052f∏三△∆∑]|(?<=[a-z\u0370-\u052f])3(?=[a-z\u0370-\u052f])){2,}/g, (word) => {
    const mixed = /[\u0370-\u052f]/.test(word);
    let out = "";
    for (const c of word) {
      const own = c >= "\u0370" && c <= "\u052f" ? c : (pairs.get(c) ?? (mixed ? odd.get(c) : undefined));
      if (own === undefined) return word;
      out += own;
    }
    return out;
  });
}

/** "H. B. Громова" → "Н. В. Громова": initials, and words read half in Latin letters. A word all in Latin letters may be a brand. */
export function withOwnLetters(s: string): string {
  const script = scriptOfWord(s);
  const pairs = script && TWINS[script];
  if (!pairs || !/[A-Za-z∏三△∆∑]/.test(s)) return s;
  const odd = MISREAD[script]!;
  return s.replace(/[A-Za-z\u0370-\u052f∏三△∆∑]+(\.?)/g, (word, point: string) => {
    if (!/[A-Za-z∏三△∆∑]/.test(word) || !(scriptOfWord(word) || (point && word.length === 2))) return word;
    let out = "";
    for (const c of word) {
      const own = c === "." || (c >= "\u0370" && c <= "\u052f") ? c : (pairs.get(c.toLowerCase()) ?? odd.get(c.toLowerCase()));
      if (own === undefined) return word;
      out += c !== own && c === c.toUpperCase() ? own.toUpperCase() : own;
    }
    return out;
  });
}

/** ำ is one sign or two (ํ + า); without the ring they are the same. The stroke of the Persian گ is lost on every second photo, and Arabic has no such letter. */
export const bareChar = (c: string): string => (c === "\u0e33" ? "\u0e32" : c === "\u06af" ? "\u0643" : c);

/** `null` for a text without letters of these scripts. */
export function bareText(folded: string): BareText | null {
  if (!ANY.test(folded)) return null;
  const script = scriptOfWord(folded)!;
  if (script !== "thai" && !MARKS.test(folded)) return { script, text: script === "arab" ? folded.replace(/\u06af/g, "\u0643") : folded, at: null };
  let text = "";
  const at: number[] = [];
  for (let i = 0; i < folded.length; i++) {
    if (isMark(folded[i]!)) continue;
    text += bareChar(folded[i]!);
    at.push(i);
  }
  at.push(folded.length);
  return { script, text, at };
}

// ---------------------------------------------------------------------------
// Places and patterns
// ---------------------------------------------------------------------------

/** A place in the bare text as offsets of the text it was made from. */
export function placeIn(bare: BareText, start: number, end: number): { start: number; end: number } {
  if (!bare.at) return { start, end };
  // The marks of the last letter belong to it.
  return { start: bare.at[start]!, end: end > start ? Math.max(bare.at[end - 1]! + 1, bare.at[end]!) : bare.at[end]! };
}

/** A pattern written by hand, for bare text: its letters are folded and lose their marks, everything else stays as it is. */
export function bareRe(source: string, flags = ""): RegExp {
  let out = "";
  for (const c of source) out += c < "\u0370" || (c >= "\u2000" && c < "\u2070") ? c : isMark(c) ? "" : bareChar(fold1to1(c));
  return new RegExp(out, flags);
}

// ---------------------------------------------------------------------------
// Which language
// ---------------------------------------------------------------------------

export interface Writing {
  /** The script the paper is written in, when it is one of these: a Greek letter in "µg/l" does not make it Greek. */
  main?: ScriptId;
  /** Its language as far as the letters and a few words tell: ru uk be bg sr mk kk ky mn tg uz el ar fa ur hi mr ne th. */
  tongue?: string;
}

const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

/** Words of Persian that no Arabic paper has; a reader may have given them the letters of Arabic. */
const PERSIAN = bareRe("(?<![\\u0620-\\u06d3])(?:شماره|است|شده|شد|نام|از|که|را|می|برای|این|رسید|خیابان|پلاک|شرکت|پرداخت|خرید|فروش|گردید|کد|اینجانب|طبق|پدر|خانوادگی)(?![\\u0620-\\u06d3])", "g");
const ARTICLE = /(?<![\u0620-\u06d3])ال/g;
/** As Persians write them: "بانك نمونه" → "بانک نمونه". The length stays the same. */
export const persianLetters = (s: string): string => s.replace(/ك/g, "ک").replace(/[يى]/g, "ی");

/** Words of languages that share their letters with a bigger one: a till receipt in Bulgarian may have no ъ in it, one from Skopje has "број" of Serbian. */
const spoken = (letters: string, list: string): RegExp => bareRe(`(?<![${letters}])(?:${list})(?![${letters}])`, "g");
const CYRL = "\\u0400-\\u052f";
const DEVA = "\\u0900-\\u0963";
const SPOKEN = {
  bg: spoken(CYRL, "еик|зддс|ддс|егн|обща|общо|ресто|брой|касов|фискален|бележка|булстат|еоод|оод|лева|лв|българи[а-я]*|плащане|валидност|презиме|днес|наем"),
  be: spoken(CYRL, "чэк|чэка|разам|аплаты|рэспубліка|рэспублікі|вуліца|падатак|кошт|даведка|выдадзена|пасведчанне|дагавор|дагавора|наймальнік|наймадаўца|спажывец|паслугі|тэрмін|нумар|рахунак|чалавек"),
  mk: spoken(CYRL, "договор|договорот|закуподавач|закупец|станот|ддв|вкуп[а-я]*|сметка|дооел|дпту|денари|македон[а-я]*|повраток|поврат|готово|даночен|фискална"),
  kk: spoken(CYRL, "үшін|және|теңге|жылғы|бойынша|төлем|мерзімі|мекенжайы|күні|жшс|бсн|жсн|қайтарым|барлығы|дейін|туралы|берілді"),
  ky: spoken(CYRL, "сом|жана|менен|осоо|кыргыз[а-я]*|кайтарым|накталай|жалпы|бардыгы|бишкек|үчүн|жылдын|дареги|мөөнөтү|эсеби|эсеп|төлөө|төлөнүүчү|керектөөчү|көч"),
  mn: spoken(CYRL, "нийт|дүн|огноо|хариулт|ххк|нөат|байна|баримт|төгрөг|монгол[а-я]*|улаанбаатар|бэлнээр|тоо|үнэ"),
  uz: spoken(CYRL, "сўм|жами|учун|билан|мчж|ўзбекистон[а-я]*|тошкент|ққс"),
  mr: spoken(DEVA, "भाडेकरार|भाडेकरारनामा|भाडेकरू|घरमालक|मालक|यांनी|सदनिका|आणि|आहे|आहेत|नाही|यांच्या|यांच्याकडून|यांचे|रक्कम|एकूण|पावती|करण्यात|मर्यादित|मिळाले|वीज|पुरवठा|ग्राहकाचे|महिन्याचे|देयकाचा|पत्ता|येथील|असून|तारखेनंतर|भरल्यास"),
  ne: spoken(DEVA, "सम्झौता|घरभाडा|रहेको|दिनुभएको|नगरपालिका|वडा नं|आफ्नो|नेपाल|नेपाली|काठमाडौं|रुपैयाँ|मिति|छ|छन्|भएको|गरिएको|गरेको|गर्नु|जम्मा|पान|ग्राहकको|भुक्तानी|सम्म|गते|हुनेछ|बमोजिम|परिमाण|को नाम"),
};
/** So many different ones of them are in the text. */
const speaks = (text: string, tongue: keyof typeof SPOKEN): number => new Set(bareText(fold1to1(text))?.text.match(SPOKEN[tongue])).size;

function tongueOf(text: string, script: ScriptId): string {
  switch (script) {
    case "grek":
      return "el";
    case "thai":
      return "th";
    case "deva":
      return speaks(text, "mr") >= 2 ? "mr" : speaks(text, "ne") >= 2 ? "ne" : "hi";
    case "arab": {
      if (count(text, /[ٹڈڑےں]/g) >= 3) return "ur";
      const own = count(text, /[پچژگ]/g);
      // Persian writes ی and ک for ي and ك, and has no article.
      if (count(text, /[یک]/g) >= 3 && !/[يكة]/.test(text) && count(text, ARTICLE) === 0) return "fa";
      if (new Set(bareText(fold1to1(text))?.text.match(PERSIAN)).size >= 3 && count(text, ARTICLE) <= 2) return "fa";
      return own >= 2 && own + count(text, /[یک]/g) >= 5 || count(text, /تاریخ|تاريخ صدور|مبلغ کل|ریال|تومان|شماره|شرکت|خیابان|است(?![\u0620-\u06d3])/g) >= 3 ? "fa" : "ar";
    }
    default: {
      const n = {
        uk: count(text, /[іїєґ]/gi), be: 4 * count(text, /ў/gi), kk: 2 * count(text, /[әғқңөұүһ]/gi), sr: 2 * count(text, /[ђјљњћџ]/gi), mk: 4 * count(text, /[ѓќѕ]/gi),
        ru: count(text, /[ыэё]/gi),
      };
      const [first, second] = (Object.entries(n) as [string, number][]).sort((a, b) => b[1] - a[1]);
      if (count(text, /[ӣӯҷ]/gi) >= 2) return "tg";
      // Russian has no і, Ukrainian no ы.
      if (n.kk === 0 && /і/i.test(text) && !/[їєґ]/i.test(text) && speaks(text, "be") >= 2) return "be";
      if (n.kk === 0 && count(text, /і/gi) >= 3 && count(text, /ы/gi) >= 3 && !/[їєґ]/i.test(text)) return "be";
      if (first![0] === "ru" || first![1] < 2) return n.ru >= 2 ? "ru" : speaks(text, "mk") >= 2 ? "mk" : /ъ[^яеёю]/i.test(text) || speaks(text, "bg") >= 2 ? "bg" : "ru";
      // Belarusian has the і of Ukrainian and the ы of Russian.
      if (first![0] === "uk" && (n.be > 0 || (n.ru >= 2 && !/[їєґ]/i.test(text)))) return n.kk >= 4 ? "kk" : "be";
      if (first![0] === "sr" && (n.mk > 0 || speaks(text, "mk") >= 2)) return "mk";
      if (first![0] === "kk" || (first![0] === "be" && n.kk > 0)) {
        if (/ў/i.test(text) || speaks(text, "uz") >= 2) return "uz";
        // Their letters are one another's twins on a photo, so words say more.
        const [kk, ky, mn] = [speaks(text, "kk"), speaks(text, "ky"), speaks(text, "mn")];
        if (count(text, /[әғқұһ]/gi) >= 2 && kk >= ky && kk >= mn) return "kk";
        return mn > ky && mn > kk ? "mn" : ky > kk || (ky === kk && /ң/i.test(text)) ? "ky" : "kk";
      }
      return first![1] >= 2 && (first![1] > second![1] || first![0] !== "uk") ? first![0] : "ru";
    }
  }
}

const memo: { text: string; writing: Writing }[] = [];

/** What a paper is written in. Kept for the last few: every line and every amount asks for the same one. */
export function writingOf(text: string): Writing {
  if (!ANY.test(text)) return {};
  const known = memo.find((m) => m.text === text);
  if (known) return known.writing;
  const n: Partial<Record<ScriptId, number>> = {};
  let letters = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const id = scriptOfChar(c);
    if (id) n[id] = (n[id] ?? 0) + 1;
    if (id || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 0xc0 && c <= 0x24f) || (c >= 0x3040 && c <= 0xd7af)) letters++;
  }
  const main = IDS.filter((id) => n[id]).sort((a, b) => n[b]! - n[a]!)[0];
  // A Moroccan bill says everything in French as well, a card says half of it in English.
  const enough = main && (n[main]! >= 0.3 * letters || (n[main]! >= 16 && n[main]! >= 0.12 * letters));
  const writing: Writing = enough ? { main, tongue: tongueOf(text, main) } : {};
  memo.unshift({ text, writing });
  memo.length = Math.min(memo.length, 4);
  return writing;
}
