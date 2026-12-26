/** Character widths without a canvas: for Node, and for the app, which places layers before anything can measure them. */

/** Characters set in a full em box: Han, kana, full-width forms, CJK symbols. */
export function isWide(c: number): boolean {
  return (
    (c >= 0x2e80 && c <= 0x303e) ||
    (c >= 0x3041 && c <= 0x33ff) ||
    (c >= 0x3400 && c <= 0x4dbf) ||
    (c >= 0x4e00 && c <= 0x9fff) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xfe10 && c <= 0xfe6f) ||
    (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0xffe0 && c <= 0xffe6) ||
    (c >= 0x20000 && c <= 0x3ffff)
  );
}

/** Rough width of a line in em, with the proportions of a grotesque. */
export function roughWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) as number;
    // Hangul and emoji are about as wide as Han.
    if (isWide(c) || (c >= 0xac00 && c <= 0xd7a3) || c >= 0x1f000) w += 100;
    else if (c >= 48 && c <= 57) w += 56;
    else if (ch === " " || "iljI|!.,:;'`".includes(ch)) w += 27;
    else if ("mwMW@%—…".includes(ch)) w += 88;
    else if (c >= 65 && c <= 90) w += 66;
    else w += 53;
  }
  return w / 100;
}
