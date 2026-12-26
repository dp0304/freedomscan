/**
 * How wide a text is in common fonts. Layout uses it to measure font sizes (a line's width is known
 * to a fraction of a percent, its height is not), the Office writers to keep line breaks.
 */
import { hasOtherLetters, letterForm } from "./letterforms.ts";
import type { TextStyle } from "./types.ts";

/** Han, kana, CJK marks, full-width forms, Hangul: set one em wide. */
const isWide = (cp: number): boolean =>
  (cp >= 0x1100 && cp <= 0x115f) ||
  (cp >= 0x2e80 && cp <= 0x9fff) ||
  (cp >= 0xac00 && cp <= 0xd7af) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0xfe30 && cp <= 0xfe4f) ||
  (cp >= 0xff00 && cp <= 0xffef) ||
  (cp >= 0x20000 && cp <= 0x3134f);

/** Advance widths of U+0020…U+007E in 1/1000 em. Arial and Times New Roman share these metrics. */
const table = (s: string): Uint16Array => Uint16Array.from(s.split(" "), Number);
const FACES = {
  sans: table("278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584"),
  sansBold: table("278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584"),
  serif: table("250 333 408 500 500 833 778 180 333 333 500 564 250 333 250 278 500 500 500 500 500 500 500 500 500 500 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 500 722 500 500 444 480 200 480 541"),
  serifBold: table("250 333 555 500 500 1000 833 278 333 333 500 570 250 333 250 278 500 500 500 500 500 500 500 500 500 500 333 333 570 570 570 500 930 722 667 722 722 667 611 778 778 389 500 778 667 944 722 778 611 778 722 556 667 722 722 1000 722 722 667 333 278 333 581 500 333 500 556 444 556 444 333 500 556 278 333 556 278 833 556 500 556 556 444 389 333 556 500 722 500 500 444 394 220 394 520"),
};

type FaceName = keyof typeof FACES;

/** Columns of the tables in letterforms.ts. */
const COLUMN: Record<FaceName, number> = { sans: 0, sansBold: 1, serif: 2, serifBold: 3 };
/** Letters that are in no table: what one of their script takes on average. */
const CYRILLIC = 0.56;
const GREEK = 0.55;
const ARABIC = 0.38;
const DEVANAGARI = 0.55;
/** Thai, Arabic and Devanagari marks above and below the letters, and what joins or turns them. */
const NO_WIDTH = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0900-\u0902\u093a\u093c\u0941-\u0948\u094d\u0951-\u0957\u0962\u0963\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u200c-\u200f]/;
const otherWidth = (cp: number): number => (cp >= 0x386 && cp <= 0x3ff ? GREEK : cp >= 0x400 && cp <= 0x52f ? CYRILLIC : cp >= 0x600 && cp <= 0x6ff ? ARABIC : cp >= 0x900 && cp <= 0x97f ? DEVANAGARI : 0.58);

export type Face = Pick<TextStyle, "family" | "bold">;

const faceName = (face: Face): FaceName => (face.family === "serif" ? (face.bold ? "serifBold" : "serif") : face.bold ? "sansBold" : "sans");

/** Width of one character in em, standing alone. */
export function charWidth(cp: number, face: Face): number {
  if (cp >= 0x610 && cp <= 0x200f && NO_WIDTH.test(String.fromCodePoint(cp))) return 0;
  if (face.family === "mono") return isWide(cp) ? 1 : 0.6;
  if (cp >= 0xff61 && cp <= 0xff9f) return 0.5; // half-width katakana
  if (isWide(cp)) return 1;
  const name = faceName(face);
  const w = FACES[name];
  if (cp >= 0x20 && cp < 0x7f) return w[cp - 0x20]! / 1000;
  if (cp >= 0xc0 && cp < 0x250) {
    const base = String.fromCodePoint(cp).normalize("NFD").codePointAt(0)!;
    return base >= 0x20 && base < 0x7f ? w[base - 0x20]! / 1000 : 0.56;
  }
  if (cp === 0x2014 || cp === 0x2026 || cp === 0x203b) return 1;
  // Curly quotes and dashes: full width in CJK fonts, a third to a half otherwise.
  return cp >= 0x2010 && cp <= 0x201f ? 0.45 : cp >= 0x2150 && cp <= 0x27bf ? 1 : (letterForm(cp)?.widths[COLUMN[name]] ?? otherWidth(cp));
}

/** Widths of a text's characters in em, one by one, as they are drawn between their neighbours. */
export function advances(chars: readonly string[], face: Face): number[] {
  const cps = chars.map((ch) => ch.codePointAt(0)!);
  if (face.family === "mono" || !hasOtherLetters(chars.join(""))) return cps.map((cp) => charWidth(cp, face));
  // Arabic and Devanagari letters change with their neighbours.
  const column = COLUMN[faceName(face)];
  return cps.map((cp, i) => letterForm(cp, cps[i - 1], cps[i + 1], cps[i + 2])?.widths[column] ?? charWidth(cp, face));
}

/** What everything but Han characters takes in fixed-pitch fonts: SimSun and MingLiU, Courier. */
const PITCHES = [0.5, 0.6];
const pitched = (chars: readonly string[], pitch: number): number[] => chars.map((ch) => (isWide(ch.codePointAt(0)!) ? 1 : pitch));

/**
 * The pitch of a font, from the widths its texts have in em. What a font says of itself counts for little: Chinese fonts
 * call themselves fixed pitch, and so do the hidden ones under scans, whatever the page is printed in.
 */
export function pitchOf(texts: readonly { chars: readonly string[]; em: number }[]): number | undefined {
  const telling = texts.filter((t) => new Set(t.chars.filter((ch) => /[A-Za-z0-9.,:]/.test(ch))).size > 1);
  const all = telling.reduce((n, t) => n + t.chars.length, 0);
  return PITCHES.find((pitch) => all > 0 && telling.reduce((n, t) => (Math.abs(sum(pitched(t.chars, pitch)) - t.em) < 0.001 * t.em ? n + t.chars.length : n), 0) > 0.8 * all);
}

/**
 * How much of a text's width each of its characters takes, for a font of which only the kind is known (they add up to 1).
 * Fonts without a pitch are close to Arial or Times.
 */
export function sharesOf(chars: readonly string[], serif: boolean, pitch?: number): number[] {
  const widths = pitch ? pitched(chars, pitch) : advances(chars, { family: serif ? "serif" : "sans", bold: false });
  const total = sum(widths);
  return total > 0 ? widths.map((w) => w / total) : widths.map(() => 1 / chars.length);
}

const sum = (all: readonly number[]): number => all.reduce((a, w) => a + w, 0);

/** Word and WPS put a quarter em between CJK characters and Latin letters or digits. */
const AUTO_SPACE = 0.25;
const isLatinOrDigit = (cp: number): boolean => (cp >= 0x30 && cp <= 0x39) || (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || (cp >= 0xc0 && cp < 0x250);
const isIdeograph = (cp: number): boolean => (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x3400 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff);

const gapBetween = (a: number, b: number, space = AUTO_SPACE): number => ((isIdeograph(a) && isLatinOrDigit(b)) || (isLatinOrDigit(a) && isIdeograph(b)) ? space : 0);

/** Width of a text in em, set on one line. `autoSpace`: blank between CJK characters and Latin letters or digits. */
export function textWidth(text: string, face: Face, autoSpace = AUTO_SPACE): number {
  let w = 0;
  if (hasOtherLetters(text) && face.family !== "mono") {
    const chars = Array.from(text);
    advances(chars, face).forEach((advance, i) => (w += advance + (i ? gapBetween(chars[i - 1]!.codePointAt(0)!, chars[i]!.codePointAt(0)!, autoSpace) : 0)));
    return w;
  }
  let prev = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    w += charWidth(cp, face) + gapBetween(prev, cp, autoSpace);
    prev = cp;
  }
  return w;
}

/** Characters that may not start a line. */
const NO_START = /[、。，．・：；？！）〕］｝〉》」』】〗〙ー々,.:;?!)\]}%‰°'"’”…]/;

/** Number of lines a text takes when wrapped at `width` em; `first` is the extra indent of line one. */
export function countLines(text: string, face: Face, width: number, first = 0): number {
  let total = 0;
  for (const part of text.split("\n")) {
    let lines = 1;
    let x = first;
    let prev = 0;
    // Units that stay together: Latin words, single CJK characters with the marks that follow them.
    for (const unit of part.match(/[\u1100-\u115f\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef][、。，．・：；？！）〕］｝〉》」』】〗〙ー々]*|\s+|[^\s\u1100-\u115f\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]+/gu) ?? []) {
      const w = textWidth(unit, face);
      const cp = unit.codePointAt(0)!;
      if (/^\s/.test(unit)) {
        x += w; // spaces hang over the edge
        prev = 0;
        continue;
      }
      const gap = x > 0 ? gapBetween(prev, cp) : 0;
      if (x + gap + w > width + 0.02 && x > first * (lines === 1 ? 1 : 0) + 0.01) {
        // One closing mark may hang (Word does that for CJK), so it does not force a break.
        const hang = NO_START.test(unit[unit.length - 1]!) && x + gap + w - 0.6 <= width;
        if (!hang) {
          lines++;
          x = 0;
        }
      }
      x += (x > 0 ? gap : 0) + w;
      // A word longer than the line is broken where it hits the edge.
      while (x > width + 0.02 && w > width) {
        lines++;
        x -= width;
      }
      prev = unit.codePointAt(unit.length - 1)!;
    }
    total += lines;
    first = 0;
  }
  return total;
}
