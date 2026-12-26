/** Script-aware text helpers shared by the text layer, extraction, layout and diff. */

/**
 * Scripts written without spaces between words: Han, Kana, CJK punctuation/fullwidth forms,
 * Thai, Lao, Khmer, Myanmar. (Hangul uses spaces, so it is not included.)
 */
export function isNoSpaceScript(cp: number): boolean {
  return (
    (cp >= 0x3000 && cp <= 0x303f) || // CJK symbols & punctuation
    (cp >= 0x3040 && cp <= 0x30ff) || // Hiragana, Katakana
    (cp >= 0x3100 && cp <= 0x312f) || // Bopomofo
    (cp >= 0x31f0 && cp <= 0x31ff) || // Katakana phonetic extensions
    (cp >= 0x3400 && cp <= 0x4dbf) || // CJK Ext A
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK Unified
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK Compatibility Ideographs
    (cp >= 0xfe30 && cp <= 0xfe4f) || // CJK compatibility forms
    (cp >= 0xff00 && cp <= 0xffef) || // Halfwidth & fullwidth forms
    (cp >= 0x20000 && cp <= 0x3134f) || // CJK Ext B–G
    (cp >= 0x0e00 && cp <= 0x0eff) || // Thai, Lao
    (cp >= 0x1000 && cp <= 0x109f) || // Myanmar
    (cp >= 0x1780 && cp <= 0x17ff) // Khmer
  );
}

/** Wide (East Asian full-width) characters — used for line breaking opportunities. */
export function isWideBreakable(cp: number): boolean {
  return (
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul syllables (break per syllable is acceptable)
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    (cp >= 0x20000 && cp <= 0x3134f)
  );
}

export function firstCodePoint(s: string): number {
  return s.codePointAt(0) ?? 0;
}

export function lastCodePoint(s: string): number {
  if (s.length === 0) return 0;
  const last = s.charCodeAt(s.length - 1);
  if (last >= 0xdc00 && last <= 0xdfff && s.length >= 2) return s.codePointAt(s.length - 2) ?? last;
  return last;
}

const LEFTWARD = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** Has letters that run from right to left (Arabic, Hebrew). */
export const runsLeftward = (s: string): boolean => LEFTWARD.test(s);

/** A word as its characters stand on the paper from left to right; done twice it is the word again. Numbers and Latin letters in it keep their order. */
export function onPaper(word: string): string {
  if (!runsLeftward(word)) return word;
  return (word.match(/[0-9\u0660-\u0669\u06f0-\u06f9A-Za-z](?:[^\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]*[0-9A-Za-z])?|[^]/gu) ?? []).reverse().join("");
}

/** Whether two adjacent words need a space between them when joined into running text. */
export function needsSpaceBetween(left: string, right: string): boolean {
  return !(isNoSpaceScript(lastCodePoint(left)) && isNoSpaceScript(firstCodePoint(right)));
}

/** Remove C0/C1 control characters (keeps tab/newline only when `keepNewlines`). */
export function stripControlChars(s: string, keepNewlines = false): string {
  // eslint-disable-next-line no-control-regex
  return keepNewlines ? s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "") : s.replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
}

export function isWhitespaceOnly(s: string): boolean {
  return /^\s*$/u.test(s);
}

export function codePointLength(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}
