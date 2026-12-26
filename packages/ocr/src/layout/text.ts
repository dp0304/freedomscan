/** Text rules shared by the layout steps: scripts, numbers, joining wrapped lines. */
import { wordEnds } from "../scripts/korean.ts";

export const CJK_CHAR = /[\u2e80-\u9fff\uf900-\ufaff\u3000-\u30ff\uff00-\uffef]/;
/** Korean syllables: words stand apart, but a line may break inside one. */
export const HANGUL = /[\uac00-\ud7a3]/;
/** Thai puts blanks between phrases only. */
const THAI = /[\u0e01-\u0e4e]/;
/** What has to fit at the end of a line, of a text without blanks: a Thai line breaks between two words, and hardly a word is longer than this. */
const THAI_WORD = /^[\u0e01-\u0e4e]{1,8}/;

/** The first word of a text: up to the blank, or a Thai word's length. */
export const wordAtStart = (text: string): string => (THAI_WORD.exec(text) ?? /^\S+/.exec(text))?.[0] ?? "";

export const median = (v: readonly number[]): number => {
  if (!v.length) return 0;
  const s = v.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Amounts, counts, percentages, dates, times, codes: what stands in the number columns of a table. */
export const isNumeric = (s: string): boolean => {
  const t = s.replace(/\s/g, "");
  return /\d/.test(t) && /^(?:NT\$|US\$|HK\$|RMB|CNY|TWD|HKD|USD|EUR|JPY)?[¥￥$€£*＊+\-−–(（]*[\d０-９.,，:：/\-%％‰年月日時时分]+[)）%％元円日]?(?:CR|DR|EUR|€|USD)?$/i.test(t);
};

/** Marks that show an empty value. */
export const isBlankMark = (s: string): boolean => /^[-–—―/＊*…．.\s]+$/.test(s);

/** Join two consecutive lines of one paragraph. `words`: Korean lines that are known to break between words only. */
export function joinText(a: string, b: string, words = false): string {
  if (!a) return b;
  if (!b) return a;
  if (/[A-Za-zÀ-ÿ]-$/.test(a) && /^[a-zà-ÿ]/.test(b)) return a.slice(0, -1) + b;
  const end = a[a.length - 1]!;
  const start = b[0]!;
  if (THAI.test(end) && THAI.test(start)) return a + b;
  if (!words && HANGUL.test(end) && HANGUL.test(start)) return wordEnds(end, start) ? `${a} ${b}` : a + b;
  return CJK_CHAR.test(end) || CJK_CHAR.test(start) || /[/\-]$/.test(a) && /[A-Za-z0-9]/.test(start) && /\S[/\-]$/.test(a) ? a + b : `${a} ${b}`;
}
