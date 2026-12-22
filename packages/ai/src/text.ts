/**
 * Language-agnostic term extraction used for relevant-page selection and citation quotes.
 * Latin/Cyrillic/… words are split on non-letters; Chinese, Japanese (kanji/katakana) and Korean
 * runs become overlapping character bigrams (no word segmenter needed). Hiragana runs are mostly
 * particles and inflections, so they act as separators.
 */

const STOPWORDS: ReadonlySet<string> = new Set([
  // en
  "the", "an", "and", "or", "of", "to", "in", "on", "for", "at", "by", "with", "from", "is", "are", "was",
  "were", "be", "been", "do", "does", "did", "what", "when", "where", "which", "who", "whom", "why", "how",
  "my", "me", "mine", "our", "your", "you", "we", "they", "it", "its", "this", "that", "these", "those",
  "there", "their", "can", "could", "should", "would", "much", "many", "any", "some",
  "about", "please", "tell", "show", "find", "give",
  // es / pt / fr / it / de (very common function words only)
  "el", "la", "los", "las", "un", "una", "que", "en", "de", "del", "por", "para", "con", "es", "mi", "cual",
  "os", "as", "um", "uma", "do", "da", "dos", "das", "no", "na", "meu", "minha", "qual",
  "le", "les", "des", "du", "et", "est", "au", "aux", "mon", "ma", "mes", "quel", "quelle",
  "il", "lo", "gli", "di", "che", "il", "mio", "quale",
  "der", "die", "das", "und", "ist", "ein", "eine", "mein", "meine", "wann", "wie", "was", "wo",
  // zh / ja question words as bigrams
  "什麼", "什么", "甚麼", "怎麼", "怎么", "多少", "哪裡", "哪里", "為什", "为什", "麼時", "么时", "時候",
  "时候", "我的", "是否", "可以", "請問", "请问",
]);

const CJK_RUN = /^[\p{Script=Han}\p{Script=Katakana}ー]+$/u;
const HANGUL_RUN = /^\p{Script=Hangul}+$/u;
const HIRAGANA_RUN = /^\p{Script=Hiragana}+$/u;
const TOKEN_RE =
  /[\p{Script=Han}\p{Script=Katakana}ー]+|\p{Script=Hangul}+|\p{Script=Hiragana}+|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{N}\p{M}])+/gu;

/** Lower-cased, NFKC-normalized terms (with duplicates, in order). */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  const norm = text.normalize("NFKC").toLowerCase();
  for (const m of norm.matchAll(TOKEN_RE)) {
    const run = m[0];
    if (HIRAGANA_RUN.test(run)) continue;
    if (CJK_RUN.test(run) || HANGUL_RUN.test(run)) {
      const chars = Array.from(run);
      if (chars.length === 1) {
        if (!STOPWORDS.has(run)) out.push(run);
        continue;
      }
      for (let i = 0; i + 1 < chars.length; i++) {
        const bi = chars[i]! + chars[i + 1]!;
        if (!STOPWORDS.has(bi)) out.push(bi);
      }
      continue;
    }
    if (run.length < 2 && !/\p{N}/u.test(run)) continue;
    if (STOPWORDS.has(run)) continue;
    out.push(run);
  }
  return out;
}

/** Distinct terms. */
export function termSet(text: string): Set<string> {
  return new Set(tokenize(text));
}

/** Split text into sentence-like segments (lines and sentence punctuation in many scripts). */
export function sentences(text: string): string[] {
  return text
    .split(/\r?\n|(?<=[.!?。！？；;])\s+|(?<=[。！？])/u)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0);
}
