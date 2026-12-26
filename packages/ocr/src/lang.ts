/**
 * Languages from the characters used. Simplified and Traditional Chinese are told apart by common
 * characters that exist in only one of them; Japanese by kana; languages that share a script by the
 * letters only they have. Latin text is reported as English unless its diacritics or function words
 * point elsewhere (good enough for filing and search).
 */

// Pairs of frequent characters written differently in the two scripts (simplified, traditional).
const PAIRS =
  "们們这這说說时時对對为為会會来來个個国國学學后後过過长長开開关關问問没沒还還发發经經现現实實机機样樣见見听聽东東门門车車书書习習买買卖賣电電话話头頭写寫应應当當动動请請让讓谁誰师師气氣爱愛岁歲业業务務号號页頁图圖办辦权權证證件件单單据據总總额額费費税稅银銀账賬联聯系系统統网網维維术術义義数數学學试試题題选選录錄报報纸紙笔筆记記录錄签簽订訂货貨质質资資产產负負责責际際护護卫衛医醫药藥检檢验驗诊診疗療结結论論标標准準规規则則项項级級别別类類组組织織节節约約条條协協议議变變设設备備计計划劃预預进進达達远遠运運转轉输輸码碼链鏈连連线線导導简簡评評审審读讀译譯语語词詞课課讲講红紅绿綠蓝藍黄黃灵靈双雙夹夾亲親谢謝谈談认認识識确確讨討访訪释釋谋謀调調谱譜";
const SIMPLIFIED = new Set<string>();
const TRADITIONAL = new Set<string>();
{
  const c = [...PAIRS];
  for (let i = 0; i + 1 < c.length; i += 2) {
    if (c[i] === c[i + 1]) continue;
    SIMPLIFIED.add(c[i]!);
    TRADITIONAL.add(c[i + 1]!);
  }
}

const LATIN: [string, RegExp][] = [
  ["de", /[äöüß]|\b(?:und|der|die|das|nicht|mit|für|ist|von|den)\b/gi],
  ["fr", /[éèêàçûîô]|\b(?:le|la|les|des|et|est|une|pour|dans|vous)\b/gi],
  ["es", /[ñ¿¡áíóú]|\b(?:el|los|las|una|para|por|con|que|del)\b/gi],
  ["it", /\b(?:il|gli|della|che|per|con|sono|una|nel|alla)\b/gi],
  ["pt", /[ãõ]|\b(?:os|das|dos|uma|para|não|com|em|você|são)\b/gi],
  ["en", /\b(?:the|and|of|to|in|for|is|with|this|that|you|are)\b/gi],
];

/** Letters that only one of the languages of a script has, or hardly any other. Without them it is the most common one. */
type Marks = readonly (readonly [lang: string, marks: RegExp, without?: RegExp])[];
const CYRILLIC: Marks = [
  ["kk", /[әғқңұһӘҒҚҢҰҺ]/g],
  ["mn", /[өүӨҮ]/g],
  ["sr", /[ђћјљњџЂЋЈЉЊЏ]/g],
  ["be", /[ўЎ]/g],
  ["uk", /[іїєґІЇЄҐ]/g],
  ["bg", /[ъЪ]/g, /[ыэёЫЭЁ]/],
];
const ARABIC: Marks = [
  ["ur", /[ٹڈڑںےہھ]/g],
  ["fa", /[پچژگکی]/g],
];
const DEVANAGARI: Marks = [
  ["mr", /ळ|(?<![\u0900-\u097f])(?:आहे|आणि|आहेत|नाही|येथे|साठी)(?![\u0900-\u097f])/g],
  ["ne", /(?<![\u0900-\u097f])(?:छ|हुन्छ|छन्|गर्न|पनि|भएको)(?![\u0900-\u097f])/g],
];
/** Latin languages with letters of their own. (Vietnamese shares "ă" with Romanian.) */
const MARKED: Marks = [
  ["vi", /[đơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/gi],
  ["pl", /[ąćęłńśźż]/gi],
  ["cs", /[ěřů]/gi],
  ["tr", /[ğıİ]/g],
  ["ro", /[ășțşţ]/gi],
  ["hu", /[őű]/gi],
];
/** The language whose letters are there more often than somebody's misreading puts them there. */
const marked = (list: Marks, text: string, letters: number): string | undefined => list.find(([, marks, without]) => (text.match(marks)?.length ?? 0) >= Math.max(3, 0.007 * letters) && !without?.test(text))?.[0];

/** Languages by share of characters, most used first. Empty for numbers and symbols only. */
export function detectLanguages(text: string): string[] {
  let han = 0;
  let kana = 0;
  let hangul = 0;
  let latin = 0;
  let cyrillic = 0;
  let greek = 0;
  let thai = 0;
  let arabic = 0;
  let devanagari = 0;
  let simplified = 0;
  let traditional = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff)) {
      han++;
      if (SIMPLIFIED.has(ch)) simplified++;
      else if (TRADITIONAL.has(ch)) traditional++;
    } else if ((c >= 0x3041 && c <= 0x30ff) || (c >= 0x31f0 && c <= 0x31ff)) kana++;
    else if (c >= 0xac00 && c <= 0xd7a3) hangul++;
    else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0xc0 && c <= 0x24f) || (c >= 0x1e00 && c <= 0x1eff)) latin++;
    else if (c >= 0x400 && c <= 0x52f) cyrillic++;
    else if ((c >= 0x370 && c <= 0x3ff) || (c >= 0x1f00 && c <= 0x1fff)) greek++;
    else if (c >= 0xe00 && c <= 0xe7f) thai++;
    else if ((c >= 0x621 && c <= 0x64a) || (c >= 0x66e && c <= 0x6d3) || (c >= 0x750 && c <= 0x77f) || (c >= 0xfb50 && c <= 0xfeff)) arabic++;
    else if (c >= 0x900 && c <= 0x97f) devanagari++;
  }
  const found: { lang: string; n: number }[] = [];
  // Kana mark Japanese even when most characters are kanji.
  if (kana >= 3 && kana >= 0.1 * han) found.push({ lang: "ja", n: han + kana });
  else if (han > 0) found.push({ lang: traditional > simplified ? "zh-Hant" : "zh-Hans", n: han });
  if (hangul > 0) found.push({ lang: "ko", n: hangul });
  if (cyrillic > 0) found.push({ lang: marked(CYRILLIC, text, cyrillic) ?? "ru", n: cyrillic });
  // (Single ones are symbols: α, Δ, Ω.)
  if (greek >= 12) found.push({ lang: "el", n: greek });
  if (thai > 0) found.push({ lang: "th", n: thai });
  if (arabic > 0) found.push({ lang: marked(ARABIC, text, arabic) ?? "ar", n: arabic });
  if (devanagari > 0) found.push({ lang: marked(DEVANAGARI, text, devanagari) ?? "hi", n: devanagari });
  if (latin >= 3) {
    // "com" in an address is no Portuguese.
    const words = text.replace(/\S+@\S+|\b(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|net|org)\b\S*/gi, " ");
    let best = marked(MARKED, words, latin) ?? "en";
    let score = 0;
    if (best === "en") for (const [lang, re] of LATIN) {
      const n = words.match(re)?.length ?? 0;
      // English wins ties: short labels ("No.", "Total") have no function words.
      if (n > score * (best === "en" ? 1.3 : 1) || (lang === "en" && n >= score)) {
        best = lang;
        score = n;
      }
    }
    // Latin letters in CJK documents are mostly names and codes: count them at a third.
    found.push({ lang: best, n: latin / (han + kana > 0 ? 3 : 1) });
  }
  const total = found.reduce((s, f) => s + f.n, 0);
  return found.filter((f) => f.n >= 0.02 * total).sort((a, b) => b.n - a.n).map((f) => f.lang);
}

const LEFTWARD = /[\u0590-\u05ff\u0620-\u065f\u066e-\u06d3\u06fa-\u06ff\u0750-\u077f\ufb1d-\ufdff\ufe70-\ufefc]/;
/** Most of its letters run from right to left (Arabic, Persian): its lines begin at the right edge. */
export function runsFromTheRight(text: string): boolean {
  let leftward = 0;
  let all = 0;
  for (const c of text) {
    if (LEFTWARD.test(c)) leftward++;
    else if (!/\p{L}/u.test(c)) continue;
    all++;
  }
  return leftward > 0.5 * all;
}
