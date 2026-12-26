/**
 * Letters outside Latin and CJK, measured in the fonts the Office writers name (Arial and Times New Roman; Tahoma for
 * Thai; a Devanagari system font), everything in 1/100 em: how wide each is, how far it reaches above and below the base
 * line. A heading of two words or a cell gets its type size from these; an average would make every short text another size.
 */
interface Table {
  letters: string;
  /** Sans, sans bold, serif, serif bold; the second pair is missing where one font serves for both. */
  widths: readonly string[];
  up: string;
  down: string;
}

const CYRILLIC: Table = { letters: "АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюяЁЄІЇҐЎЂЃЅЈЉЊЋЌЏҒҚҢӨҰҮҺӘёєіїґўђѓѕјљњћќџғқңөұүһә", widths: ["67 66 67 54 68 67 92 60 72 72 58 66 83 72 78 72 67 72 61 64 76 67 74 67 92 94 79 89 66 72 101 72 56 57 53 36 58 56 67 46 56 56 44 58 69 55 56 54 56 50 46 50 82 50 57 52 80 82 63 72 52 51 75 54 67 72 28 28 49 64 86 54 67 50 106 101 85 58 72 54 58 72 78 56 56 67 75 56 51 22 28 41 50 56 36 50 22 91 81 56 44 55 36 44 55 56 50 50 56 56", "72 72 72 57 71 67 90 63 72 72 61 70 83 72 78 72 67 72 61 62 85 67 73 70 100 102 87 98 72 71 103 72 56 62 61 42 63 56 71 50 61 61 50 64 74 60 61 60 61 56 49 56 88 56 61 58 83 84 73 85 61 55 85 58 67 71 28 28 49 62 89 57 67 56 109 106 88 61 72 57 61 72 78 56 56 70 73 56 55 28 28 45 56 61 42 56 28 97 91 61 50 60 42 50 60 61 56 56 61 56", "72 57 67 58 68 61 90 50 72 72 67 68 89 72 72 72 56 67 61 71 79 72 72 65 101 101 71 87 57 66 103 67 44 51 47 41 51 44 69 40 54 54 49 50 63 54 50 54 50 44 44 50 65 50 54 50 77 77 52 67 46 43 75 46 61 66 33 33 45 71 75 58 56 39 87 87 74 67 72 58 67 72 72 72 72 65 72 44 43 28 28 35 50 48 41 39 28 73 72 50 49 54 41 49 54 50 50 50 50 44", "72 66 67 64 69 67 99 53 78 78 73 75 94 78 78 78 61 72 67 73 86 72 78 73 110 110 77 98 66 68 113 72 50 50 54 45 51 44 73 40 58 58 58 56 68 58 50 58 56 44 49 50 69 50 58 56 84 84 58 78 53 43 76 54 67 68 39 39 52 73 80 64 56 50 100 100 80 73 78 64 73 78 78 72 72 73 74 44 43 28 28 39 50 54 45 39 33 78 80 56 58 58 45 58 58 50 50 50 56 44"], up: "72 72 72 72 72 72 72 73 72 89 72 72 72 72 73 72 72 73 72 72 72 72 72 72 72 72 72 72 72 73 73 72 53 73 52 52 52 53 52 53 52 71 52 52 52 52 53 52 53 53 52 52 72 52 52 52 52 52 52 52 52 53 53 52 86 73 72 86 91 89 72 90 73 72 72 72 72 90 72 72 72 72 73 72 72 72 73 72 53 72 72 72 71 72 72 53 72 52 52 72 72 52 52 52 52 53 52 52 72 53", down: "0 0 0 0 17 0 0 1 0 0 0 1 0 0 1 0 0 1 0 1 0 0 20 0 0 20 0 0 0 1 1 0 1 1 0 0 15 1 0 1 0 0 0 0 0 0 1 0 20 1 0 21 20 0 15 0 0 15 0 0 0 2 1 0 0 1 0 0 0 1 1 0 1 1 1 0 0 0 20 0 20 20 1 0 0 0 1 1 2 0 0 0 21 21 0 1 21 0 0 0 0 15 0 15 15 1 20 20 0 1" };
const GREEK: Table = { letters: "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩΆΈΉΊΌΎΏΪΫαβγδεζηθικλμνξοπρςστυφχψωάέήίόύώϊϋΐΰ", widths: ["67 67 55 67 67 61 72 78 28 67 67 83 72 65 78 72 67 62 61 67 80 67 84 75 67 78 84 38 77 86 75 28 67 58 58 50 56 45 44 56 56 22 50 50 58 50 45 56 69 57 48 62 40 55 65 52 71 78 58 45 56 22 56 55 78 22 55 22 55", "72 72 60 72 67 61 72 78 28 72 67 83 72 64 78 72 67 60 61 67 82 67 81 80 72 85 91 47 82 93 84 28 67 61 61 56 61 47 46 61 54 28 56 56 61 56 45 61 77 62 52 68 45 58 72 58 75 84 61 45 61 28 61 58 84 28 58 28 58", "72 67 58 64 61 61 72 72 33 72 73 89 72 64 72 72 56 58 61 72 73 72 74 74 72 69 81 41 72 82 74 33 72 52 51 44 47 42 41 52 48 27 50 48 54 45 45 50 50 50 40 54 40 50 58 44 63 66 52 42 52 27 50 50 66 27 50 27 50", "72 67 64 63 67 67 78 78 39 78 72 94 72 68 78 78 61 65 67 72 83 72 78 80 72 80 91 52 78 86 80 39 72 56 53 47 52 43 41 57 52 31 56 49 57 45 45 50 55 54 42 54 46 52 62 46 69 73 56 43 57 31 50 52 73 31 52 31 52"], up: "72 72 72 72 72 72 72 73 72 72 72 72 72 72 73 72 72 72 72 72 74 72 72 73 72 72 72 72 73 72 73 86 86 53 73 52 72 53 72 53 73 52 52 72 52 52 73 53 52 53 53 53 52 52 53 52 52 52 72 72 72 72 72 72 72 72 72 74 74", down: "0 0 0 0 0 0 0 1 0 0 0 0 0 0 1 0 0 0 0 0 3 0 0 0 0 0 0 0 1 0 0 0 0 1 20 20 1 1 21 20 1 0 0 0 20 0 21 1 0 20 21 1 0 1 20 20 20 1 1 1 20 0 1 1 1 0 1 0 1" };
const THAI: Table = { letters: "กขฃคฅฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรฤลฦวศษสหฬอฮฯะัาำิีึืฺุู฿เแโใไๅๆ็่้๊๋์ํ๎๏๐๑๒๓๔๕๖๗๘๙๚๛", widths: ["60 61 65 62 62 67 49 56 62 63 69 86 83 62 62 56 81 87 85 62 62 58 72 54 61 63 63 63 63 71 70 62 60 58 43 57 62 62 48 62 74 61 67 71 60 60 53 45 0 48 48 0 0 0 0 0 0 0 59 33 59 49 44 51 48 50 0 0 0 0 0 0 0 0 60 60 63 69 69 73 73 65 77 77 71 69 106", "68 70 72 69 69 73 54 62 67 74 77 95 96 70 70 60 84 101 103 69 69 68 73 60 68 68 68 73 73 80 80 70 67 67 52 68 64 70 53 69 71 64 71 82 63 63 56 48 0 53 53 0 0 0 0 0 0 0 69 34 63 48 48 52 53 54 0 0 0 0 0 0 0 0 62 63 72 78 71 78 78 68 97 77 85 78 104"], up: "56 56 56 56 56 56 56 56 56 62 62 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 81 56 81 56 81 56 56 56 56 56 56 56 56 62 56 62 56 78 56 62 56 56 79 56 74 76 80 80 80 56 56 56 78 55 55 81 81 81 56 56 87 76 76 76 76 78 74 99 56 56 56 56 56 62 62 62 56 62 56 56 56", down: "0 0 0 0 0 1 2 0 1 0 0 1 21 20 20 20 0 1 1 0 0 1 0 0 1 0 0 0 0 0 0 1 1 0 1 12 1 12 1 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 20 20 14 6 1 1 1 1 1 12 12 0 0 0 0 0 0 0 0 1 1 1 0 1 0 0 1 1 1 1 0 1" };
const DEVANAGARI: Table = { letters: "अआइईउऊऋएऐओऔकखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह़ऽािीुूृेैॉोौ्ॠॡ।॥०१२३४५६७८९॰", widths: ["73 100 53 53 48 68 82 55 55 100 100 77 79 56 64 62 64 68 74 77 70 50 57 54 53 76 56 65 52 63 51 56 79 57 58 58 61 40 71 55 72 57 68 51 0 49 27 27 27 0 0 0 0 0 27 27 27 0 82 72 48 74 47 48 49 49 51 54 53 65 48 48 50", "76 106 55 55 51 74 91 58 58 106 105 80 84 60 67 65 68 70 77 80 76 54 61 57 57 79 59 71 56 65 55 59 83 59 63 61 63 44 74 57 78 60 72 54 0 54 29 29 29 0 0 0 0 0 29 29 29 0 91 74 54 79 50 46 50 51 53 55 52 67 52 50 53"], up: "64 64 64 90 64 64 64 64 91 91 91 64 64 64 64 64 64 64 64 64 64 64 64 64 64 64 64 65 64 64 64 64 64 64 64 64 64 64 64 64 65 64 64 64 64 64 64 93 93 64 64 64 91 91 90 91 91 64 64 64 64 64 64 65 65 65 64 65 65 64 64 65 64", down: "0 0 12 12 0 0 0 10 10 0 0 0 0 0 0 0 0 0 0 12 0 0 0 0 0 0 1 0 4 0 0 0 0 0 0 0 0 0 1 0 1 0 1 8 3 0 0 0 0 29 28 24 0 0 0 0 0 24 4 11 0 0 0 0 0 5 0 1 6 0 0 0 0" };
/** At the end of a word and standing alone. */
const ARABIC: Table = { letters: "ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىيپچژکگی،؛؟٪٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", widths: ["41 22 22 43 22 61 22 71 33 71 71 54 54 54 34 34 49 49 82 82 110 110 58 58 50 50 79 58 60 51 34 53 33 43 61 61 71 54 49 87 87 61 32 32 36 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53", "47 25 23 45 23 61 23 65 38 65 65 57 57 57 34 34 43 43 90 90 106 106 52 52 50 50 76 61 54 45 36 54 38 45 60 61 65 57 43 82 82 60 32 32 36 53 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56", "41 22 22 43 22 61 22 71 33 71 71 54 54 54 34 34 49 49 82 82 110 110 58 58 50 50 79 58 60 51 34 53 33 43 61 61 71 54 49 87 87 61 32 32 36 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53 53", "47 25 23 45 23 61 23 65 38 65 65 57 57 57 34 34 43 43 90 90 106 106 52 52 50 50 76 61 54 45 36 54 38 45 60 61 65 57 43 82 82 60 32 32 36 53 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56 56"], up: "40 83 88 56 74 56 74 47 64 63 72 43 43 64 55 76 43 64 42 72 42 59 79 79 53 74 68 68 77 77 36 56 43 38 46 46 47 43 72 73 87 46 44 61 71 78 45 72 72 72 71 62 71 71 72 72 45 72 72 72 72 71 72 71 72 72", down: "0 0 0 8 9 4 0 5 0 0 0 21 21 21 0 0 9 9 7 7 7 7 0 0 21 21 0 7 0 0 21 7 0 8 4 21 18 21 9 0 0 4 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0" };
/** Joined to the next letter. */
const ARABIC_JOINED: Table = { letters: "ئبتثجحخسشصضطظعغفقكلمنهيپچکگی", widths: ["24 24 24 24 53 53 53 53 53 85 85 58 58 46 46 27 27 39 21 39 24 42 24 24 53 45 45 24", "27 27 27 27 52 52 52 61 61 77 77 52 52 45 45 31 31 36 23 42 27 46 27 27 52 45 45 27", "24 24 24 24 53 53 53 53 53 85 85 58 58 46 46 27 27 39 21 39 24 42 24 24 53 45 45 24", "27 27 27 27 52 52 52 61 61 77 77 52 52 45 45 31 31 36 23 42 27 46 27 27 52 45 45 27"], up: "67 46 67 75 43 43 64 40 72 41 59 79 79 42 64 71 73 73 77 41 64 43 46 46 43 73 88 46", down: "0 5 0 0 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 6 7 18 18 0 0 7" };
/** What is left of a Devanagari consonant before the next one. */
const HALF: Pick<Table, "letters" | "widths"> = { letters: "कखगघचजझञणतथदधनपफबभमयरलवशषसह", widths: ["58 57 33 37 41 48 54 50 49 31 43 52 38 27 31 58 35 34 33 37 0 45 32 46 32 42 51", "57 61 32 39 43 52 55 51 50 34 47 56 40 30 31 59 35 37 36 35 0 47 33 50 33 46 54"] };

/** One letter: widths by face, reach above and below the base line, all in em. */
export interface Letter {
  widths: readonly number[];
  up: number;
  down: number;
}

const em = (s: string): number[] => s.split(" ").map((v) => Number(v) / 100);

function index(...tables: readonly (Pick<Table, "letters" | "widths"> & Partial<Table>)[]): Map<number, Letter> {
  const all = new Map<number, Letter>();
  for (const t of tables) {
    const widths = t.widths.map(em);
    const up = em(t.up ?? "");
    const down = em(t.down ?? "");
    Array.from(t.letters).forEach((ch, i) => all.set(ch.codePointAt(0)!, { widths: [0, 1, 2, 3].map((f) => (widths[f] ?? widths[f % 2]!)[i]!), up: up[i] ?? 0, down: down[i] ?? 0 }));
  }
  return all;
}

const LETTERS = index(CYRILLIC, GREEK, THAI, DEVANAGARI, ARABIC);
const JOINED = index(ARABIC_JOINED);
const HALVES = index(HALF);

const VIRAMA = 0x94d;
const RA = 0x930;
const NONE = [0, 0, 0, 0] as const;
const isConsonant = (cp: number): boolean => cp >= 0x915 && cp <= 0x939;
/** Arabic letters join the next one, if it is a letter too; ا د ر و never do and stand only in the first table. */
const joins = (cp: number, next: number): boolean => ((next >= 0x622 && next <= 0x64a) || (next >= 0x671 && next <= 0x6d3)) && JOINED.has(cp);

/** A letter as it is drawn between its neighbours (0: none); undefined: not a letter of these scripts. */
export function letterForm(cp: number, before = 0, after = 0, afterThat = 0): Letter | undefined {
  if (cp < 0x386 || cp > 0xe5b) return undefined;
  const own = LETTERS.get(cp);
  if (!own) return undefined;
  if (joins(cp, after)) return JOINED.get(cp);
  if (isConsonant(cp)) {
    // "र" becomes a stroke above or below its neighbour.
    if (cp === RA && before === VIRAMA) return { widths: NONE, up: 0, down: 0.2 };
    if (cp === RA && after === VIRAMA) return { widths: NONE, up: 0.9, down: 0 };
    if (after === VIRAMA && isConsonant(afterThat) && afterThat !== RA) return { ...own, widths: HALVES.get(cp)?.widths ?? own.widths };
  }
  // Between two consonants the virama itself is not drawn.
  if (cp === VIRAMA && isConsonant(after)) return { widths: NONE, up: 0, down: 0 };
  return own;
}

const HAS = /[\u0386-\u0e5b]/;
/** Is there a letter in it that these tables may know? */
export const hasOtherLetters = (text: string): boolean => HAS.test(text);

/** How far a text reaches above and below the base line, em. */
export function reach(text: string): { up: number; down: number } {
  const cps = Array.from(text, (ch) => ch.codePointAt(0)!);
  let up = 0;
  let down = 0;
  cps.forEach((cp, i) => {
    const l = letterForm(cp, cps[i - 1], cps[i + 1], cps[i + 2]);
    if (l) [up, down] = [Math.max(up, l.up), Math.max(down, l.down)];
  });
  return { up, down };
}
