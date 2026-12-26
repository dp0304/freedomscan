/** Font sizes and fonts for the Office writers. */
import { countLines, type Face, type TextStyle } from "@freedomscan/ocr";

/**
 * Largest size (half points) not above `size` at which the text still fits in `lines` lines of
 * `width` pt. OCR measures sizes to a few percent, fonts differ by as much; a paragraph that needs
 * one line more than on paper would push everything below it down.
 */
export function fitSize(text: string, face: Face, size: number, width: number, lines: number, first = 0): number {
  const start = Math.max(1, Math.round(size * 2) / 2);
  const least = Math.max(1, start * 0.8);
  let s = start;
  for (; s > least; s -= 0.5) if (countLines(text, face, width / s, first / s) <= lines) return s;
  return Math.max(1, Math.round(least * 2) / 2);
}

export type CjkLanguage = "zh-Hans" | "zh-Hant" | "ja" | "ko";

export function cjkLanguage(languages: readonly string[]): CjkLanguage {
  const l = languages.find((x) => /^(zh|ja|ko)/.test(x));
  if (!l) return "zh-Hans";
  return l.startsWith("ja") ? "ja" : l.startsWith("ko") ? "ko" : /hant|tw|hk|mo/i.test(l) ? "zh-Hant" : "zh-Hans";
}

export const LANG_TAG: Record<CjkLanguage, string> = { "zh-Hans": "zh-CN", "zh-Hant": "zh-TW", ja: "ja-JP", ko: "ko-KR" };

/** Fonts every Windows and Mac Office has; WPS and LibreOffice map them to what is installed. */
const EAST_ASIAN: Record<CjkLanguage, { serif: string; sans: string }> = {
  "zh-Hans": { serif: "SimSun", sans: "Microsoft YaHei" },
  "zh-Hant": { serif: "PMingLiU", sans: "Microsoft JhengHei" },
  ja: { serif: "MS Mincho", sans: "Yu Gothic" },
  ko: { serif: "Batang", sans: "Malgun Gothic" },
};

export interface OfficeFonts {
  latin: string;
  eastAsia: string;
}

/**
 * Arabic, Thai and Hindi are "complex scripts" to Office: every run has a second font and language for them, and a mark
 * that says to use these. (Times New Roman and Arial have Cyrillic, Greek and Arabic letters, but no Thai or Devanagari.)
 */
export interface ComplexScript {
  tag: string;
  serif: string;
  sans: string;
}
const COMPLEX: Record<string, ComplexScript> = {
  ar: { tag: "ar-SA", serif: "Times New Roman", sans: "Arial" },
  fa: { tag: "fa-IR", serif: "Times New Roman", sans: "Arial" },
  ur: { tag: "ur-PK", serif: "Times New Roman", sans: "Arial" },
  th: { tag: "th-TH", serif: "Tahoma", sans: "Tahoma" },
  hi: { tag: "hi-IN", serif: "Nirmala UI", sans: "Nirmala UI" },
  mr: { tag: "mr-IN", serif: "Nirmala UI", sans: "Nirmala UI" },
  ne: { tag: "ne-NP", serif: "Nirmala UI", sans: "Nirmala UI" },
};
export const complexScript = (languages: readonly string[]): ComplexScript | undefined => languages.map((l) => COMPLEX[l]).find((c) => c !== undefined);

/** Otherwise the spelling check underlines every word. */
const SPELLING: Record<string, string> = { ru: "ru-RU", uk: "uk-UA", be: "be-BY", bg: "bg-BG", sr: "sr-Cyrl-RS", mk: "mk-MK", kk: "kk-KZ", mn: "mn-MN", el: "el-GR", pl: "pl-PL", cs: "cs-CZ", tr: "tr-TR", vi: "vi-VN", ro: "ro-RO", hu: "hu-HU" };
/** Language of the words in Latin, Cyrillic and Greek letters. */
export const westernTag = (languages: readonly string[]): string => SPELLING[languages.find((l) => !/^(zh|ja|ko)/.test(l) && !COMPLEX[l]) ?? ""] ?? "en-US";

const FROM_THE_RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const STACKED = /[\u0900-\u0eff]/;
export const isFromTheRight = (text: string): boolean => FROM_THE_RIGHT.test(text);
export const isComplex = (text: string): boolean => FROM_THE_RIGHT.test(text) || STACKED.test(text);

/** Embedded PDF fonts are named "ABCDEF+SimSun,Bold" or "TimesNewRomanPS-BoldMT": keep what Office knows. */
const KNOWN_FONTS: [RegExp, OfficeFonts][] = [
  [/simsun|songti|宋体|stsong|song/i, { latin: "Times New Roman", eastAsia: "SimSun" }],
  [/simhei|黑体|heiti/i, { latin: "Arial", eastAsia: "SimHei" }],
  [/kaiti|楷体|simkai|stkai/i, { latin: "Times New Roman", eastAsia: "KaiTi" }],
  [/fangsong|仿宋/i, { latin: "Times New Roman", eastAsia: "FangSong" }],
  [/yahei|雅黑/i, { latin: "Microsoft YaHei", eastAsia: "Microsoft YaHei" }],
  [/dfkai|biaukai|標楷/i, { latin: "Times New Roman", eastAsia: "DFKai-SB" }],
  [/mingliu|細明體/i, { latin: "Times New Roman", eastAsia: "PMingLiU" }],
  [/jhenghei|正黑/i, { latin: "Microsoft JhengHei", eastAsia: "Microsoft JhengHei" }],
];

export function officeFonts(style: Pick<TextStyle, "family" | "font">, lang: CjkLanguage): OfficeFonts {
  const ea = EAST_ASIAN[lang];
  const name = (style.font ?? "").replace(/^[A-Z]{6}\+/, "");
  for (const [re, f] of KNOWN_FONTS) if (name && re.test(name)) return f;
  const latin = LATIN_FONTS.find(([re]) => re.test(name))?.[1];
  if (style.family === "mono") return { latin: latin ?? "Courier New", eastAsia: ea.sans };
  return style.family === "serif" ? { latin: latin ?? "Times New Roman", eastAsia: ea.serif } : { latin: latin ?? "Arial", eastAsia: ea.sans };
}

const LATIN_FONTS: [RegExp, string][] = [
  [/calibri|carlito/i, "Calibri"],
  [/cambria|caladea/i, "Cambria"],
  [/georgia/i, "Georgia"],
  [/verdana/i, "Verdana"],
  [/tahoma/i, "Tahoma"],
  [/garamond/i, "Garamond"],
  [/trebuchet/i, "Trebuchet MS"],
  [/segoe/i, "Segoe UI"],
  [/consolas/i, "Consolas"],
  [/courier/i, "Courier New"],
  [/times|tinos|liberation ?serif/i, "Times New Roman"],
  [/arial|helvetica|arimo|liberation ?sans/i, "Arial"],
];

/** "RRGGBB" for OOXML. */
export const hex = (c: readonly [number, number, number]): string => c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
