/** Text from a scan as the network wants it: one line, plain letters, no capitals for show. */
import { isEast } from "./numbers.ts";
import { COUNTED, SWIFT } from "./protect.ts";

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー々〆";
const MARKS = "、。，；：！？（）「」『』";
/** Blanks around marks, and those that spread a word ("姓　名"). Others part two things ("足元注意　段差あり"). */
const BETWEEN = new RegExp(`(?<=[${MARKS}])[ \\t]+(?=[${CJK}])|(?<=[${CJK}])[ \\t]+(?=[${MARKS}])|(?<=(?<![${CJK}])[${CJK}])[ \\t]+(?=[${CJK}](?![${CJK}]))`, "gu");

/** Lines that were broken for the paper become one again. */
export function clean(text: string): string {
  return text
    .replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/(\p{Ll})[-‐]\s*\n\s*(?=\p{Ll})/gu, "$1")
    .replace(new RegExp(`(?<=[${CJK}、。，；：])\\s*\\n\\s*(?=[${CJK}、。，；：\\d])|(?<=\\d)\\s*\\n\\s*(?=[${CJK}、。，；：])`, "gu"), "")
    // "1½" is no 11/2.
    .replace(/(?<=\d) ?(?=[\u00bc-\u00be\u2150-\u215e])/g, " ")
    .normalize("NFKC")
    .replace(/\u2044/g, "/")
    .replace(/[‐‑]/g, "-")
    .replace(/\s+/g, " ")
    .replace(BETWEEN, "")
    .replace(BETWEEN, "")
    .replace(/^((?:\p{Lu} ){2,}\p{Lu})$/u, (s) => s.replaceAll(" ", ""))
    .trim();
}

/** A number as it is printed: "1,850.00", "3", "10:30", "03.05.2026". */
const PRINTED = /^(?:\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?|\d{1,2}(?::\d{2}){1,2}|\d{1,4}(?:\.\d{1,4}){2})[.,:]*$/;
/**
 * What a scanner takes for letters in a number: "$1,85o.oo", "3o days", "1O:30", "$2,l50". Old-style
 * figures look like that. "5l" stays (litres), and "1o" where it may be "1.º".
 */
export function figures(text: string, from: string): string {
  return text.replace(/(?<![\p{L}\d])(?:(?<=[$€£¥] ?)[oOlI]|[oO](?=[.,]\d)|\d)[\doOlI.,:]*(?![\p{Script=Latin}\d])/gu, (s) => {
    if (!/[oOlI]/.test(s) || !/\d/.test(s) || /[lI][.,:]*$/.test(s) || (/[lI]/.test(s) && !/[.,]/.test(s))) return s;
    if (/^\d{1,2}o[.,:]*$/.test(s) && /^(?:es|pt|it)/.test(from)) return s;
    const read = s.replace(/[oO]/g, "0").replace(/[lI]/g, "1");
    return PRINTED.test(read) ? read : s;
  });
}

const LIKE_KANA: Record<string, string> = { 夕: "タ", 力: "カ", 口: "ロ", 二: "ニ", 工: "エ", 卜: "ト", 八: "ハ", 一: "ー" };
/** "夕オル" is a towel and no evening: signs of Chinese a scanner takes for Katakana that look the same. */
export const kana = (text: string): string =>
  text
    .replace(/(?<![\p{Script=Han}\d々])[夕力二工卜八口](?=[ァ-ヴ])/gu, (c) => LIKE_KANA[c]!)
    .replace(/(?<=[ァ-ヴー])[夕力二工卜八口一](?=[ァ-ヴー])/gu, (c) => LIKE_KANA[c]!)
    .replace(/(?<=[ァ-ヴ])[一卜](?![\p{Script=Han}\d])/gu, (c) => LIKE_KANA[c]!);

/** "TERMS AND CONDITIONS" → "Terms and conditions": networks have hardly seen capitals. */
export function calm(text: string): { text: string; loud: boolean } {
  const letters = text.match(/\p{L}/gu) ?? [];
  const big = letters.filter((c) => c !== c.toLowerCase()).length;
  const words = text.match(/\p{Lu}{2,}/gu) ?? [];
  if (letters.length < 4 || big / letters.length < 0.8 || words.every((w) => w.length < 4)) return { text, loud: false };
  const low = text.toLowerCase().replace(/(^|[.!?] )(\P{L}*)(\p{L})/gu, (_, a: string, b: string, c: string) => a + b + c.toUpperCase());
  let quiet = low.replace(/(?<!\p{L})(?:i|nt\$|us\$|vat|id|pin|usb|atm|dna|usa|uk|eu|led|pdf|gps|iban|bic|swift)(?!\p{L})/giu, (w) => w.toUpperCase());
  // Codes stay as they are printed: "DE000123452", "INV-2026-0042", "BIC COBADEFFXXX".
  if (quiet.length === text.length)
    for (const re of [/(?<![\p{L}\d])(?=\p{L}*\d)(?=\d*\p{L})[\p{L}\d]+(?![\p{L}\d])/gu, /(?<![\p{L}\d-])\p{Lu}{1,5}[-/](?=[\p{L}\d/-]*\d{2})[\p{L}\d]+(?:[-/][\p{L}\d]+)*(?![\p{L}\d])/gu, SWIFT])
      for (const m of text.matchAll(re)) if (!COUNTED.test(m[0])) quiet = quiet.slice(0, m.index) + m[0] + quiet.slice(m.index + m[0].length);
  return { text: quiet, loud: true };
}

/** What a list item starts with stays outside. */
const BULLET = /^(?:[-–—•·●○◦▪■□◆◇※*✓✔☐☑➢►▶→]+|[(（]?(?:\d{1,2}|[a-zA-Z]|[ivxIVX]{1,4}|[一二三四五六七八九十]{1,3})[)）]|\d{1,2}[.、](?!\d)|[一二三四五六七八九十]{1,3}、|[①-⑳⓪❶-❿])\s*/u;
export function bullet(text: string): [mark: string, rest: string] {
  const m = BULLET.exec(text);
  return m && m[0].length < text.length ? [m[0], text.slice(m[0].length)] : ["", text];
}

/** Marks of the language: full width in Chinese and Japanese. */
export function finish(said: string, source: string, to: string): string {
  let t = said.trim();
  const west = !isEast(to);
  const end = /[.。!！?？…:：;；]["'”’」』)）]*$/u;
  const closed = end.test(source.trim());
  // "9:00 a.m.", "Sample Trading Co., Ltd.": this dot belongs to the word.
  if (!closed) t = t.replace(/(?<![.。]|\b(?:[ap]\.m|Ltd|Inc|Corp|Co|Jr|Sr|No))[.。]$/u, "");
  if (to === "en") t = t.replace(/\b(since|from|until|till|on|by|before|after) the (?=(?:January|February|March|April|May|June|July|August|September|October|November|December) \d)/gi, "$1 ");
  if (west || to === "ko") {
    t = t.replace(/\s+([,.;:!?%)\]])/g, "$1").replace(/ {2,}/g, " ");
    return /^\p{Ll}/u.test(t) && !/^\p{Ll}/u.test(source.trim()) ? t[0]!.toUpperCase() + t.slice(1) : t;
  }
  const c = `[${CJK}]`;
  const re = (s: string, flags = "gu"): RegExp => new RegExp(s, flags);
  t = t
    // Blanks belong between words of the Latin script only.
    .replace(re(`(?<=[${CJK}、。，；：！？（）「」『』%°])\\s+(?=[\\p{L}\\p{N}$€£¥(「『“"])|(?<=[\\p{L}\\p{N}%)」』”".])\\s+(?=[${CJK}、。，；：！？（）「」『』])`), "")
    .replace(/\s+([,.;:!?。，、；：！？)）])/gu, "$1")
    // "Sample Trading Co., Ltd." keeps the comma of its name.
    .replace(/,\s*(?!\d|\s|(?:Ltd|Inc|LLC|LLP|Corp|GmbH)(?!\p{L}))|(?<!\d),(?!\s*(?:Ltd|Inc|LLC|LLP|Corp|GmbH)(?!\p{L}))\s*/gu, to === "ja" ? "、" : "，")
    .replace(re(`(?<=${c}|[%)）」』”"])\\s*([:;!?])\\s*|([:;!?])\\s*(?=${c})`), (_, a?: string, b?: string) => ({ ":": "：", ";": "；", "!": "！", "?": "？" })[(a ?? b) as ":"])
    .replace(re(`(?<=${c}|[%)）」』”"\\d])\\.(?=\\s*$|\\s*${c})`), "。")
    .replace(/。\s+/gu, "。")
    .replace(re(`\\(([^()]*)\\)`), (all, inner: string, at: number) => (re(c, "u").test(inner) || re(`${c}$`, "u").test(t.slice(0, at)) ? `（${inner}）` : all));
  const [open, close] = to === "zh-Hans" ? ["“", "”"] : ["「", "」"];
  t = t.replace(/"([^"]*)"|“([^”]*)”|「([^」]*)」/gu, (_, a?: string, b?: string, d?: string) => open + (a ?? b ?? d ?? "") + close);
  if (!/[?？]/.test(source)) t = t.replace(/[嗎吗]?？?$/u, "");
  // The same mark at the end as on the paper.
  if (closed && !end.test(t) && /[.。]["'”’」』)）]*$/u.test(source.trim())) t += "。";
  return t;
}
