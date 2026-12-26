import { KINDS, type Tongue, type TonguePage, tonguePage, type Words } from "./common.ts";
import * as east from "./east.ts";
import * as more from "./more.ts";
import * as west from "./west.ts";

export type { TonguePage } from "./common.ts";

const LATIN = { pack: "", serif: '"Times New Roman",serif', sans: "Arial,sans-serif", other: "Georgia,serif" };
const CYRILLIC = { ...LATIN, pack: "cyrl" };
const ARABIC = { pack: "arab", rtl: true, serif: '"Al Bayan","Times New Roman",serif', sans: '"Geeza Pro",Arial,sans-serif', other: '"Times New Roman","Damascus",serif' };
const DEVANAGARI = { pack: "deva", serif: '"Devanagari MT",serif', sans: '"Kohinoor Devanagari",sans-serif', other: '"ITF Devanagari","Devanagari Sangam MN",serif' };

const TONGUES: [Tongue, Partial<Words>][] = [
  [{ lang: "ko", pack: "kore", serif: '"AppleMyungjo","Apple SD Gothic Neo",serif', sans: '"Apple SD Gothic Neo",sans-serif', other: '"Nanum Myeongjo","AppleMyungjo","Apple SD Gothic Neo",serif' }, east.ko],
  [{ lang: "ru", ...CYRILLIC }, west.ru],
  [{ lang: "th", pack: "thai", serif: '"Ayuthaya",serif', sans: '"Thonburi",sans-serif', other: '"Sathu","Thonburi",sans-serif' }, east.th],
  [{ lang: "ar", ...ARABIC }, west.ar],
  [{ lang: "el", ...LATIN, pack: "grek" }, west.el],
  [{ lang: "hi", ...DEVANAGARI }, east.hi],
  [{ lang: "uk", ...CYRILLIC }, more.uk],
  [{ lang: "bg", ...CYRILLIC }, more.bg],
  [{ lang: "sr", ...CYRILLIC }, more.sr],
  [{ lang: "kk", ...CYRILLIC }, more.kk],
  [{ lang: "be", ...CYRILLIC }, more.be],
  [{ lang: "mk", ...CYRILLIC }, more.mk],
  [{ lang: "mn", ...CYRILLIC }, more.mn],
  [{ lang: "ky", ...CYRILLIC }, more.ky],
  [{ lang: "tg", ...CYRILLIC }, more.tg],
  [{ lang: "fa", ...ARABIC }, more.fa],
  [{ lang: "ur", ...ARABIC }, more.ur],
  [{ lang: "mr", ...DEVANAGARI }, more.mr],
  [{ lang: "ne", ...DEVANAGARI }, more.ne],
  [{ lang: "pl", ...LATIN }, more.pl],
  [{ lang: "cs", ...LATIN }, more.cs],
  [{ lang: "tr", ...LATIN }, more.tr],
  [{ lang: "vi", ...LATIN }, more.vi],
  [{ lang: "ro", ...LATIN }, more.ro],
  [{ lang: "hu", ...LATIN }, more.hu],
];

export const TONGUE_PAGES: TonguePage[] = TONGUES.flatMap(([t, words]) => KINDS.filter((k) => words[k]).map((k) => tonguePage(t, words, k)));
