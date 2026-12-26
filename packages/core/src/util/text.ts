/**
 * Unicode helpers that work on every JS runtime we target (Hermes, browsers, Node):
 * no `\p{…}` regex classes, no Intl.Segmenter — explicit code-point ranges instead.
 */

export function safeNormalize(s: string, form: "NFC" | "NFD" | "NFKC" | "NFKD"): string {
  try {
    return typeof s.normalize === "function" ? s.normalize(form) : s;
  } catch {
    return s;
  }
}

/** Combining diacritical marks removed by accent folding (Latin/Greek/Cyrillic accents). */
const COMBINING_RE = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/g;

const SPECIAL_FOLDS: Record<string, string> = {
  ß: "ss",
  ẞ: "ss",
  æ: "ae",
  Æ: "ae",
  œ: "oe",
  Œ: "oe",
  ø: "o",
  Ø: "o",
  đ: "d",
  Đ: "d",
  ł: "l",
  Ł: "l",
  ı: "i",
  þ: "th",
  Þ: "th",
};

/** Lowercase, NFKC-compatible, accent-free version of `s` (length may change). */
export function foldAccents(s: string): string {
  let out = safeNormalize(s, "NFKD").replace(COMBINING_RE, "");
  out = out.replace(/[ßẞæÆœŒøØđĐłŁıþÞ]/g, (c) => SPECIAL_FOLDS[c] ?? c);
  // Re-compose what NFKD split but we keep (Hangul syllables, kana voicing marks).
  return safeNormalize(out, "NFC").toLowerCase();
}

/**
 * Letters that one and the same word is written with, in scripts whose letters have no accents to strip: the two forms of
 * the Greek sigma, the Arabic alef with and without its signs, the final ya and the round ta, the letters that Persian
 * keyboards have of their own, what Kazakh, Kyrgyz, Mongolian, Uzbek and Serbian have more than Russian (a photo loses the
 * strokes, and many type "Казакстан"). And the digits of these scripts: whoever looks for 2026 finds ٢٠٢٦, २०२६ and ๒๐๒๖.
 */
const LETTER_FOLDS = new Map<string, string>([
  ["ς", "σ"], ["ґ", "г"], ["қ", "к"], ["ғ", "г"], ["ң", "н"], ["ө", "о"], ["ү", "у"], ["ұ", "у"], ["ә", "э"], ["һ", "х"], ["ҳ", "х"], ["ҷ", "ч"], ["љ", "л"], ["њ", "н"],
  ["أ", "ا"], ["إ", "ا"], ["آ", "ا"], ["ٱ", "ا"], ["ى", "ي"], ["ی", "ي"], ["ئ", "ي"], ["ے", "ي"], ["ؤ", "و"], ["ک", "ك"], ["ة", "ه"], ["ۀ", "ه"], ["ہ", "ه"], ["ھ", "ه"], ["ە", "ه"], ["ۃ", "ه"],
  ["ँ", "ं"], ["\u0958", "क"], ["\u0959", "ख"], ["\u095a", "ग"], ["\u095b", "ज"], ["\u095c", "ड"], ["\u095d", "ढ"], ["\u095e", "फ"], ["\u095f", "य"],
  ...[0x660, 0x6f0, 0x966, 0xe50].flatMap((zero) => [...Array(10).keys()].map((n): [string, string] => [String.fromCharCode(zero + n), String(n)])),
  ["٪", "%"], ["٫", "."], ["٬", ","], ["،", ","], ["؛", ";"], ["؟", "?"],
]);

const FOLD_CACHE = new Map<string, string>();

/**
 * Fold one UTF-16 unit (lowercase, strip accents, full-width → ASCII) while preserving length,
 * so offsets in the folded string map 1:1 onto the original. Characters whose folded form is
 * longer than one unit (ß, ligatures, ㍻) are kept as-is (lowercased if possible).
 */
export function foldChar(c: string): string {
  const code = c.charCodeAt(0);
  if (code < 0x80) return code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : c;
  let r = FOLD_CACHE.get(c);
  if (r === undefined) {
    let f = safeNormalize(c, "NFKD").replace(COMBINING_RE, "").toLowerCase();
    if (f.length !== 1) {
      const lower = c.toLowerCase();
      f = lower.length === 1 ? lower : c;
    }
    // Normalize exotic spaces and dashes to their ASCII forms.
    if (f === "\u3000" || f === "\u00a0" || f === "\u202f" || f === "\u2007" || f === "\u2009") f = " ";
    else if (f === "\u2010" || f === "\u2011" || f === "\u2012" || f === "\u2013" || f === "\u2014" || f === "\u2212" || f === "\uff0d") f = "-";
    else if (code >= 0x370) f = LETTER_FOLDS.get(f) ?? f;
    FOLD_CACHE.set(c, f);
    r = f;
  }
  return r;
}

/** Length-preserving fold of a whole string (see {@link foldChar}). */
export function fold1to1(s: string): string {
  let ascii = true;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) >= 0x80) {
      ascii = false;
      break;
    }
  }
  if (ascii) return s.toLowerCase();
  let out = "";
  for (let i = 0; i < s.length; i++) out += foldChar(s[i]!);
  return out;
}

/** Full-width ASCII → ASCII and ideographic space → space, length-preserving. */
export function toHalfWidth(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xff01 && c <= 0xff5e) out += String.fromCharCode(c - 0xfee0);
    else if (c === 0x3000) out += " ";
    else out += s[i];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Character classes by code point
// ---------------------------------------------------------------------------

export function isHan(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2ebef) ||
    (cp >= 0x30000 && cp <= 0x323af) ||
    cp === 0x3005 ||
    cp === 0x3006 ||
    cp === 0x3007
  );
}

export function isKana(cp: number): boolean {
  return (
    (cp >= 0x3041 && cp <= 0x3096) ||
    (cp >= 0x3099 && cp <= 0x309f) ||
    (cp >= 0x30a1 && cp <= 0x30fa) ||
    (cp >= 0x30fc && cp <= 0x30ff) ||
    (cp >= 0x31f0 && cp <= 0x31ff) ||
    (cp >= 0xff66 && cp <= 0xff9f)
  );
}

export function isHangul(cp: number): boolean {
  return (cp >= 0xac00 && cp <= 0xd7af) || (cp >= 0x1100 && cp <= 0x11ff) || (cp >= 0x3130 && cp <= 0x318f);
}

/** Han, kana, Hangul and bopomofo — scripts written without spaces between words (or bigram-indexed). */
export function isCjk(cp: number): boolean {
  return isHan(cp) || isKana(cp) || isHangul(cp) || (cp >= 0x3100 && cp <= 0x312f);
}

/** Letters and digits of space-delimited scripts (Latin, Greek, Cyrillic, Hebrew, Arabic, Thai…). */
export function isWordChar(cp: number): boolean {
  if (cp < 0x80) return (cp >= 48 && cp <= 57) || (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122);
  if (cp === 0xd7 || cp === 0xf7) return false; // × ÷
  return (
    (cp >= 0xc0 && cp <= 0x24f) ||
    (cp >= 0x250 && cp <= 0x2af) ||
    (cp >= 0x300 && cp <= 0x36f) ||
    (cp >= 0x370 && cp <= 0x3ff && cp !== 0x37e && cp !== 0x387) ||
    (cp >= 0x400 && cp <= 0x52f) ||
    (cp >= 0x531 && cp <= 0x587) ||
    (cp >= 0x5d0 && cp <= 0x5ea) ||
    (cp >= 0x620 && cp <= 0x65f) ||
    (cp >= 0x660 && cp <= 0x669) ||
    (cp >= 0x670 && cp <= 0x6d3) ||
    (cp >= 0x6f0 && cp <= 0x6f9) ||
    (cp >= 0x900 && cp <= 0x963) ||
    (cp >= 0x966 && cp <= 0x96f) ||
    (cp >= 0xe01 && cp <= 0xe3a) ||
    (cp >= 0xe40 && cp <= 0xe4e) ||
    (cp >= 0xe50 && cp <= 0xe59) ||
    (cp >= 0x1e00 && cp <= 0x1eff) ||
    (cp >= 0xff10 && cp <= 0xff19) ||
    (cp >= 0xff21 && cp <= 0xff3a) ||
    (cp >= 0xff41 && cp <= 0xff5a)
  );
}

export function isDigitCode(c: number): boolean {
  return c >= 48 && c <= 57;
}

export function hasCjk(s: string): boolean {
  for (const ch of s) if (isCjk(ch.codePointAt(0)!)) return true;
  return false;
}

/** Count characters per script family; used for language hints. */
export function scriptCounts(s: string): { han: number; kana: number; hangul: number; latin: number } {
  let han = 0;
  let kana = 0;
  let hangul = 0;
  let latin = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (isHan(cp)) han++;
    else if (isKana(cp)) kana++;
    else if (isHangul(cp)) hangul++;
    else if ((cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122) || (cp >= 0xc0 && cp <= 0x24f)) latin++;
  }
  return { han, kana, hangul, latin };
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** Collapse whitespace runs to one space and trim. */
/** At least `n` letters in a row. Hindi and Thai write vowels as signs between them ("सुनीता"), and these are no letters to a pattern. */
export const hasLetters = (s: string, n: 2 | 3 = 2): boolean => (n === 2 ? /\p{L}\p{M}*\p{L}/u : /(?:\p{L}\p{M}*){3}/u).test(s);

export function squash(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Grapheme clusters (simplified UAX #29: enough to never split what users see as one character)
// ---------------------------------------------------------------------------

function isExtend(cp: number): boolean {
  return (
    (cp >= 0x300 && cp <= 0x36f) ||
    (cp >= 0x483 && cp <= 0x489) ||
    (cp >= 0x591 && cp <= 0x5bd) ||
    (cp >= 0x610 && cp <= 0x61a) ||
    (cp >= 0x64b && cp <= 0x65f) ||
    (cp >= 0x900 && cp <= 0x903) ||
    (cp >= 0x93a && cp <= 0x94f) ||
    (cp >= 0x951 && cp <= 0x957) ||
    (cp >= 0x962 && cp <= 0x963) ||
    cp === 0xe31 ||
    (cp >= 0xe34 && cp <= 0xe3a) ||
    (cp >= 0xe47 && cp <= 0xe4e) ||
    (cp >= 0x1160 && cp <= 0x11ff) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    cp === 0x200c ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0x3099 && cp <= 0x309a) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    (cp >= 0xff9e && cp <= 0xff9f) ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
    (cp >= 0xe0020 && cp <= 0xe007f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

function isRegionalIndicator(cp: number): boolean {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
}

/** Split into user-perceived characters (combining marks, ZWJ emoji, flags, skin tones stay together). */
export function graphemes(s: string): string[] {
  const out: string[] = [];
  const cps = Array.from(s);
  let i = 0;
  while (i < cps.length) {
    let cluster = cps[i]!;
    const first = cluster.codePointAt(0)!;
    i++;
    if (first === 0x0d && cps[i] === "\n") {
      cluster += cps[i];
      i++;
      out.push(cluster);
      continue;
    }
    if (isRegionalIndicator(first) && i < cps.length && isRegionalIndicator(cps[i]!.codePointAt(0)!)) {
      cluster += cps[i];
      i++;
    }
    while (i < cps.length) {
      const cp = cps[i]!.codePointAt(0)!;
      if (isExtend(cp)) {
        cluster += cps[i];
        i++;
      } else if (cp === 0x200d) {
        cluster += cps[i];
        i++;
        if (i < cps.length) {
          cluster += cps[i];
          i++;
        }
      } else break;
    }
    out.push(cluster);
  }
  return out;
}

/** UTF-8 byte length (lone surrogates count as U+FFFD, 3 bytes). */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

/** UTF-8 encode without TextEncoder (not guaranteed on every runtime). */
export function utf8Bytes(s: string): Uint8Array {
  const out = new Uint8Array(utf8Length(s));
  let o = 0;
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      } else c = 0xfffd;
    } else if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out[o++] = c;
    else if (c < 0x800) {
      out[o++] = 0xc0 | (c >> 6);
      out[o++] = 0x80 | (c & 63);
    } else if (c < 0x10000) {
      out[o++] = 0xe0 | (c >> 12);
      out[o++] = 0x80 | ((c >> 6) & 63);
      out[o++] = 0x80 | (c & 63);
    } else {
      out[o++] = 0xf0 | (c >> 18);
      out[o++] = 0x80 | ((c >> 12) & 63);
      out[o++] = 0x80 | ((c >> 6) & 63);
      out[o++] = 0x80 | (c & 63);
    }
  }
  return out;
}

/** Title-case ALL-CAPS Latin words ("ACME INC" → "Acme Inc"); mixed-case and CJK text is kept. */
export function titleCaseIfShouting(s: string): string {
  const letters = s.replace(/[^A-Za-z]/g, "");
  if (letters.length < 2 || letters !== letters.toUpperCase()) return s;
  // One short word in capitals within Chinese, Japanese or Korean is an abbreviation ("样本ABC测试有限公司").
  if (letters.length <= 6 && /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(s) && s.match(/[A-Za-z][A-Za-z'’]*/g)?.length === 1) return s;
  const KEEP = new Set(["LLC", "LLP", "PLC", "USA", "UK", "AG", "SA", "NV", "BV", "AB", "SPA", "SRL", "KG", "II", "III", "IV"]);
  const SPECIAL: Record<string, string> = { LTD: "Ltd", CORP: "Corp", GMBH: "GmbH", MR: "Mr", MRS: "Mrs", DR: "Dr" };
  const SMALL = new Set(["OF", "AND", "THE", "FOR", "IN", "ON", "TO", "AT", "BY", "DE", "DEL", "LA", "DU", "DES", "VON", "VAN", "DER", "DI", "DA"]);
  let first = true;
  return s.replace(/[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’]*/g, (w) => {
    const bare = w.toUpperCase();
    const wasFirst = first;
    first = false;
    if (!wasFirst && SMALL.has(bare)) return w.toLowerCase();
    if (KEEP.has(bare)) return w;
    if (SPECIAL[bare]) return SPECIAL[bare]!;
    if (bare.length <= 3 && !/[AEIOUY]/.test(bare)) return w; // acronyms like CVS, PG (of PG&E)
    return w.charAt(0) + w.slice(1).toLowerCase();
  });
}
