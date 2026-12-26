/**
 * `@freedomscan/pdf/said` — does a text say a value?
 *
 * What is known about a document (a date of birth, an amount, a name) was read from its pages, and it is kept as
 * data: "1988-03-05" for what is printed as 民國77年3月5日. Whoever blackens the spot wants the data gone as well,
 * so it has to be recognized in the way it is printed.
 */
import type { Field } from "@freedomscan/schema";

type Value = Field["value"];

/** A text to look for values in. */
export interface Said {
  /** Lower case, words apart. */
  spaced: string;
  /** Letters and digits only: a value may be written with other blanks and dashes than on the page. */
  run: string;
  words: string[];
}

const fold = (s: string): string => s.normalize("NFKC").toLowerCase();
const bare = (s: string): string => fold(s).replace(/[^\p{L}\p{N}]+/gu, "");

/** `text`: the words as they follow one another, when it is known better than one blank between each two. */
export const said = (words: readonly { text: string }[], text = words.map((w) => w.text).join(" ")): Said => ({ spaced: fold(text), run: bare(text), words: words.map((w) => bare(w.text)) });

/** A date in any order, with or without the name of the month, also in years of the Republic (民國). */
function dateForms(iso: string): RegExp {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const two = (n: number) => String(n % 100).padStart(2, "0");
  const [Y, M, D] = [`(?:${[y, two(y), ...(y > 1911 ? [y - 1911] : [])].join("|")})`, `0?${m}`, `0?${d}`];
  const gap = "[^\\p{N}]{0,8}";
  const month = "[^\\p{N}]{2,14}";
  const orders = [Y + gap + M + gap + D, D + gap + M + gap + Y, M + gap + D + gap + Y, D + month + Y, `\\p{L}{3}[^\\p{N}]{0,8}${D}${gap}${Y}`];
  return new RegExp(`(?<!\\p{N})(?:${orders.join("|")})(?!\\p{N})`, "u");
}

/** An amount or a number with any separators: 1234.5 is "1,234.50" and "1.234,50 €". */
function numberForm(n: number): RegExp {
  const [whole, cents] = String(Math.abs(n)).split(".");
  const digits = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, "[.,’' ]?");
  return new RegExp(`(?<!\\p{N})${digits}${cents ? `[.,]${cents}0*` : ""}(?!\\p{N})`, "u");
}

const isDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** The value stands in the text. */
export function stands(v: string | number, in_: Said): boolean {
  if (typeof v === "number") return numberForm(v).test(in_.spaced);
  if (isDate(v)) return dateForms(v).test(in_.spaced);
  const s = bare(v);
  return s !== "" && in_.run.includes(s);
}

/** Words of the value that stand in the text: half of a name or of an address. */
function partly(v: string | number, in_: Said): string[] {
  if (typeof v === "number" || isDate(v)) return [];
  const s = bare(v);
  return in_.words.filter((w) => (w.length > 2 || /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(w)) && s.includes(w));
}

/**
 * Whether a value, or a part of it, stands in `under` (what was blackened) and nowhere in what can still be read.
 * `shown` asks page after page of the rest, so that they are read only if it matters. `here`: the value was read from
 * a blackened spot, or may have been, whether or not its words are found there.
 */
export async function isUnder(value: Value, under: readonly Said[], shown: (test: (page: Said) => boolean) => Promise<boolean>, here = false): Promise<boolean> {
  for (const v of Array.isArray(value) ? value : [value]) {
    if (typeof v !== "string" && typeof v !== "number") continue;
    const parts = under.flatMap((u) => partly(v, u));
    if (parts.length > 0 && !(await shown((page) => parts.every((w) => page.run.includes(w))))) return true;
    if ((here || under.some((u) => stands(v, u))) && !(await shown((page) => stands(v, page)))) return true;
  }
  return false;
}
