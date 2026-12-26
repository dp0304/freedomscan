/** Characters as PDFs name them → characters people use. */

/** Marks of the symbol fonts that Word uses for lists and check boxes (private use U+F0xx). */
const SYMBOLS: Record<number, string> = {
  0x6c: "●", 0x6e: "■", 0x6f: "□", 0x71: "❑", 0x72: "❒", 0x75: "◆", 0x76: "❖", 0x77: "◆", 0x9e: "·", 0x9f: "•", 0xa1: "○", 0xa3: "□", 0xa7: "▪", 0xa8: "□",
  0xb7: "•", 0xd8: "➢", 0xe0: "→", 0xe8: "➔", 0xf0: "⇨", 0xfb: "✗", 0xfc: "✓", 0xfd: "☒", 0xfe: "☑", 0x2d: "–",
};
const SYMBOL_FONT = /wingding|webding|symbol|dingbat/i;

/**
 * Compatibility forms that only look like the real character: Kangxi and CJK radicals (Chrome and
 * Word write 人 as ⼈), ligatures, presentation forms (the shapes of Arabic letters between others; not
 * the sign of the rial). Full-width forms stay as they are.
 */
const COMPAT = /[\u2e80-\u2fdf\ufb00-\ufb06\ufb13-\ufb17\ufb50-\ufbb1\ufbd3-\ufd3d\ufd50-\ufdfb\ufe30-\ufe4f\ufe70-\ufefc]/;
/** Marks turned for columns that run down; Unicode takes them for ASCII ones. */
const TURNED: Record<number, string> = {
  0xfe10: "，", 0xfe11: "、", 0xfe12: "。", 0xfe13: "：", 0xfe14: "；", 0xfe15: "！", 0xfe16: "？", 0xfe17: "〖", 0xfe18: "〗", 0xfe19: "…", 0xfe35: "（", 0xfe36: "）", 0xfe37: "｛", 0xfe38: "｝",
};
/** Radicals that stand for a whole character but have no decomposition in Unicode (checked against its names list). */
const RADICALS: Record<number, string> = {
  0x2ea0: "民", 0x2ec1: "虎", 0x2ec4: "西", 0x2ec5: "见", 0x2ec6: "角", 0x2ec9: "贝", 0x2ecb: "车", 0x2ed1: "長", 0x2ed3: "长", 0x2ed4: "门", 0x2ed8: "青",
  0x2ed9: "韦", 0x2eda: "页", 0x2edb: "风", 0x2edc: "飞", 0x2edd: "食", 0x2ee2: "马", 0x2ee3: "骨", 0x2ee4: "鬼", 0x2ee5: "鱼", 0x2ee6: "鸟", 0x2ee7: "卤",
  0x2ee8: "麦", 0x2ee9: "黄", 0x2eea: "黾", 0x2eeb: "斉", 0x2eec: "齐", 0x2eed: "歯", 0x2eee: "齿", 0x2eef: "竜", 0x2ef0: "龙", 0x2ef2: "亀",
};

export function cleanGlyph(unicode: string, font: string): string {
  let out = "";
  for (const ch of unicode) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xf000 && c <= 0xf0ff) {
      const low = c - 0xf000;
      const mark = SYMBOLS[low];
      if (mark && (SYMBOL_FONT.test(font) || low > 0x7e)) out += mark;
      // Some fonts shift plain ASCII into the private area.
      else if (low >= 0x20 && low < 0x7f) out += String.fromCharCode(low);
    } else if (c < 0x20 || (c >= 0x7f && c < 0xa0) || (c >= 0xe000 && c <= 0xf8ff) || c === 0xfffd || c === 0xfeff || (c >= 0x200b && c <= 0x200f)) {
      if (c === 9) out += " ";
    } else if (c === 0xad) out += "-"; // a soft hyphen that is drawn is a hyphen
    else if (c === 0xa0 || (c >= 0x2000 && c <= 0x200a) || c === 0x202f) out += " ";
    else if (RADICALS[c] ?? TURNED[c]) out += RADICALS[c] ?? TURNED[c]!;
    else out += COMPAT.test(ch) ? ch.normalize("NFKC").trim() : ch;
  }
  return out;
}
