/** EAN-13 and Code 128. */
import { contextOf, makeCanvas } from "../kit/canvas.ts";
import { put, type } from "../kit/type.ts";
import type { BarcodeData, BarcodeStyle, Canvas } from "../types.ts";

const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"] as const;
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"] as const;

export function eanCheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

/** All 13 digits; adds the check digit to 12 digits, refuses a wrong one. */
export function ean13Digits(input: string): string {
  const d = input.replace(/\D/g, "");
  if (d.length === 12) return d + eanCheckDigit(d);
  if (d.length === 13) {
    if (Number(d[12]) !== eanCheckDigit(d)) throw new RangeError(`@freedomscan/studio: EAN-13 check digit should be ${eanCheckDigit(d)}`);
    return d;
  }
  throw new RangeError("@freedomscan/studio: EAN-13 needs 12 or 13 digits");
}

/** Bars as "1", spaces as "0", one character per module. */
export function ean13Modules(digits: string): string {
  const flip = (s: string): string => s.replace(/[01]/g, (c) => (c === "0" ? "1" : "0"));
  const parity = EAN_PARITY[Number(digits[0])] as string;
  let out = "101";
  for (let i = 1; i <= 6; i++) {
    const l = EAN_L[Number(digits[i])] as string;
    // G codes are the R codes (inverted L) read backwards.
    out += parity[i - 1] === "L" ? l : flip(l).split("").reverse().join("");
  }
  out += "01010";
  for (let i = 7; i <= 12; i++) out += flip(EAN_L[Number(digits[i])] as string);
  return `${out}101`;
}

/** Element widths of the 107 symbols. */
const C128 = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 " +
  "212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 " +
  "214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

/** Symbol values incl. start, check and stop. Digits in pairs (set C) where that is shorter. */
export function code128Values(text: string): number[] {
  if (!text) throw new RangeError("@freedomscan/studio: Code 128 needs some text");
  if (/[^\x20-\x7e]/.test(text)) throw new RangeError("@freedomscan/studio: Code 128 takes letters, digits and signs of ASCII only");
  const out: number[] = [];
  const run = (i: number): number => /^\d*/.exec(text.slice(i))![0].length;
  let set: "B" | "C" = run(0) >= 4 || (run(0) === text.length && text.length % 2 === 0) ? "C" : "B";
  out.push(set === "C" ? 105 : 104);
  for (let i = 0; i < text.length; ) {
    const digits = run(i);
    if (set === "C") {
      if (digits >= 2) {
        out.push(Number(text.slice(i, i + 2)));
        i += 2;
        continue;
      }
      out.push(100);
      set = "B";
      continue;
    }
    // Worth switching for six digits inside a text, four at its end; an odd digit goes first.
    if (digits >= 6 || (digits >= 4 && i + digits === text.length)) {
      if (digits % 2 === 1) {
        out.push(text.charCodeAt(i) - 32);
        i++;
      }
      out.push(99);
      set = "C";
      continue;
    }
    out.push(text.charCodeAt(i) - 32);
    i++;
  }
  const sum = out.reduce((a, v, i) => a + v * Math.max(1, i), 0);
  return [...out, sum % 103, 106];
}

export function code128Modules(text: string): string {
  return code128Values(text)
    .map((v) => (C128[v] as string).split("").map((w, i) => (i % 2 === 0 ? "1" : "0").repeat(Number(w))).join(""))
    .join("");
}

export function barcode(data: BarcodeData, style: BarcodeStyle = {}): Canvas {
  const bar = Math.max(1, Math.round(style.bar ?? 4));
  const color = style.color ?? "#000000";
  const showText = style.text !== false;
  const ean = data.type === "ean13" ? ean13Digits(data.digits) : null;
  const modules = ean ? ean13Modules(ean) : code128Modules((data as { text: string }).text);
  // Quiet zones: 11 and 7 modules for EAN-13, 10 for Code 128.
  const left = 11;
  const right = ean ? 9 : 11;
  const w = (left + modules.length + right) * bar;
  const height = Math.round(style.height ?? (ean ? 70 : 52) * bar);
  const font = (ean ? 9.2 : 8) * bar;
  const titleSize = 7.5 * bar;
  const top = style.title ? titleSize * 2.1 : 6 * bar;
  const guard = ean && showText ? font * 0.55 : 0;
  const h = Math.round(top + height + (showText ? font * 1.35 : guard) + 5 * bar);
  const canvas = makeCanvas(w, h);
  const ctx = contextOf(canvas);
  if (style.background !== null) {
    ctx.fillStyle = style.background ?? "#ffffff";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.fillStyle = color;
  const isGuard = (i: number): boolean => ean !== null && (i < 3 || (i >= 45 && i < 50) || i >= 92);
  for (let i = 0; i < modules.length; i++) {
    if (modules[i] !== "1") continue;
    let n = 1;
    while (modules[i + n] === "1" && isGuard(i + n) === isGuard(i)) n++;
    ctx.fillRect((left + i) * bar, Math.round(top), n * bar, height + (isGuard(i) ? guard : 0));
    i += n - 1;
  }
  if (style.title) {
    const t = type(style.title, { face: "sans", size: titleSize, weight: 600, lang: "zh-Hant", maxLines: 1, maxWidth: w - 8 * bar, breaks: "fill", align: "center" });
    put(ctx, t, w / 2, titleSize * 0.55, color);
  }
  if (showText) {
    const y = top + height + font * 0.2;
    if (ean) {
      // Digits stand under their bars, seven modules each.
      const digit = (s: string, center: number) => put(ctx, type(s, { face: "din", size: font, lang: "en" }), center * bar, y, color, { anchor: "center" });
      digit(ean[0] as string, left - 5);
      for (let i = 1; i <= 6; i++) digit(ean[i] as string, left + 3 + (i - 1) * 7 + 3.5);
      for (let i = 7; i <= 12; i++) digit(ean[i] as string, left + 50 + (i - 7) * 7 + 3.5);
    } else {
      const text = (data as { text: string }).text;
      let size = font;
      let t = type(text, { face: "din", size, lang: "en", tracking: 0.08 });
      while (t.w > modules.length * bar && size > font * 0.4) t = type(text, { face: "din", size: (size *= 0.92), lang: "en", tracking: 0.08 });
      put(ctx, t, (left + modules.length / 2) * bar, y, color, { anchor: "center" });
    }
  }
  return canvas;
}
