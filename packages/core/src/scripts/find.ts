/**
 * Finds the words of `words.ts`, `kinds.ts` and `countries.ts` in a line. There are some four thousand of them, and as
 * patterns they would take a phone seconds: Arabic alone has a dozen ways to begin each. So all words that are looked for
 * together stand in one {@link Book}, sorted by their first two letters, and a text is gone through once for all of them.
 */
import { bareText, isLetterOf, placeIn, type BareText, type ScriptId } from "./letters.ts";
import { fold1to1 } from "../util/text.ts";

export interface Place {
  start: number;
  end: number;
}

// What a word is made of besides its letters, see `words()`.
const ANY_ENDING = -1;
const POINT = -2;
const NEEDED_POINT = -3;
const SLASH = -4;
const GAP = -5;
const APOSTROPHE = -6;
const ARTICLE = -7;

const SPACE = 32;
const DOT = 46;
const STROKE = 47;
const isSpace = (c: number): boolean => c === SPACE || (c >= 9 && c <= 13) || c === 0xa0;
/** Ім'я, Ім’я, Імʼя: one word, whatever the keyboard had, and the reader may miss the stroke. */
const isApostrophe = (c: number): boolean => c === 39 || c === 0x2019 || c === 0x2bc || c === 96 || c === 0xb4;

const code = (c: string): number => c.charCodeAt(0);
const ALEF = 0x627;
const BA = 0x628;
const FA = 0x641;
const KAF = 0x643;
const LAM = 0x644;
const WAW = 0x648;
/** Behind these letters an Arabic word has a gap, which a camera takes for a blank: "ا لعقد". */
const APART = new Set([..."اودذرزژ"].map(code));

/**
 * Letters that a photo mixes up: "เลชที่" for "เลขที่", "ANOΔEIEH" for "ΑΠΟΔΕΙΞΗ", dots gone from Arabic ones. A long word is
 * still the same one with any of them.
 */
const ALIKE: Partial<Record<ScriptId, string[]>> = {
  thai: ["ขฃชซ", "ดตคฅ", "ผฝพฟ", "บปษ", "ถกภ", "ฎฏ"],
  grek: ["νπ∩", "αλδ", "εξ", "οθω", "γτ"],
  cyrl: ["иі", "еє", "гт", "бв"],
  arab: ["بتثپني", "حجخچ", "دذ", "رزژ", "سش", "صض", "طظ", "عغ", "فق"],
  deva: ["बवधघ", "भम", "षप", "थय"],
};
const LONG = 6;
const shapes = new Map<ScriptId, Map<number, number>>();
function shapesOf(script: ScriptId): Map<number, number> {
  let map = shapes.get(script);
  if (!map) shapes.set(script, (map = new Map((ALIKE[script] ?? []).flatMap((group) => [...group].map((c): [number, number] => [code(c), code(group)])))));
  return map;
}

/** The lengths of what may stand in front of an Arabic word as part of it, the longest first: the article, "and", "in", "for", "as" (وبالإجمالي). */
function articlesAt(t: number[], i: number): number[] {
  const out: number[] = [];
  for (const and of t[i] === WAW || t[i] === FA ? [1, 0] : [0]) {
    const k = i + and;
    const small = t[k] === BA || t[k] === KAF ? 1 : 0;
    for (const s of small ? [1, 0] : [0]) if (t[k + s] === ALEF) {
      if (t[k + s + 1] === LAM) out.push(and + s + 2);
      else if (t[k + s + 1] === SPACE && t[k + s + 2] === LAM) out.push(and + s + 3);
    }
    if (t[k] === LAM && t[k + 1] === LAM) out.push(and + 2);
    if (small || t[k] === LAM) out.push(and + 1);
    if (and) out.push(1);
  }
  return [...new Set(out)].sort((a, b) => b - a);
}

/** Where a word that begins at `i` ends, or −1. */
function endOf(parts: number[], from: number, t: number[], i: number, script: ScriptId): number {
  for (let k = from; k < parts.length; k++) {
    const p = parts[k]!;
    if (p >= 0) {
      if (t[i] === p) i++;
      else if (script === "arab" && t[i] === SPACE && t[i + 1] === p && k > 0 && parts[k - 1]! >= 0 && APART.has(t[i - 1]!)) i += 2;
      else return -1;
    } else if (p === GAP) while (isSpace(t[i]!)) i++;
    else if (p === ANY_ENDING) while (isLetterOf(t[i]!, script)) i++;
    else if (p === APOSTROPHE) i += isApostrophe(t[i]!) ? 1 : 0;
    else if (p === SLASH) {
      if (isSpace(t[i]!)) i++;
      if (t[i] !== STROKE) return -1;
      i++;
      if (isSpace(t[i]!)) i++;
    } else if (p === ARTICLE) {
      for (const n of articlesAt(t, i)) {
        const end = endOf(parts, k + 1, t, i + n, script);
        if (end >= 0) return end;
      }
    } else {
      if (t[i] === DOT) i++;
      else if (p === NEEDED_POINT) return -1;
      if (k + 1 < parts.length && isSpace(t[i]!)) i++;
    }
  }
  return i;
}

interface Entry<T> {
  parts: number[];
  /** Compared by the shape of its letters. */
  long: boolean;
  owners: T[];
}
interface Index<T> {
  /** By the first two letters, and by the first where a sign follows. */
  two: Map<number, Entry<T>[]>;
  one: Map<number, Entry<T>[]>;
}

/** A letter that belongs to the word beside it. In "BEZНАЛИЧНЫМИ" the Latin ones do, too: "наличными" is no word there. */
const isGrown = (c: number, script: ScriptId): boolean => isLetterOf(c, script) || ((script === "cyrl" || script === "grek") && c >= 97 && c <= 122);

/** Words that are looked for together; each belongs to one or more owners. */
export class Book<T> {
  private readonly owners: [T, () => Iterable<string>][] = [];
  private readonly made = new Map<ScriptId, Index<T>>();
  private readonly read = new WeakMap<BareText, Map<T, Place[]>>();

  add(owner: T, list: () => Iterable<string>): void {
    this.owners.push([owner, list]);
    this.made.clear();
  }

  /** Every place of every word of this book in a bare text: by owner, in the order of the text, the longest at each place. */
  in(bare: BareText): Map<T, Place[]> {
    let found = this.read.get(bare);
    if (!found) this.read.set(bare, (found = this.find(bare)));
    return found;
  }

  private index(script: ScriptId): Index<T> {
    let index = this.made.get(script);
    if (index) return index;
    index = { two: new Map(), one: new Map() };
    const shape = shapesOf(script);
    const known = new Map<string, Entry<T>>();
    for (const [owner, list] of this.owners) {
      for (const word of list()) {
        let entry = known.get(word);
        if (!entry) {
          const bare = bareText(fold1to1(word));
          if (bare?.script !== script) continue;
          let parts = partsOf(bare.text.trim(), script);
          const long = shape.size > 0 && parts.filter((p) => p >= 0).length >= LONG;
          if (long) parts = parts.map((p) => shape.get(p) ?? p);
          entry = { parts, long, owners: [] };
          known.set(word, entry);
          const [a, b] = [parts[0]!, parts[1] ?? GAP].map((p) => shape.get(p) ?? p) as [number, number];
          const [map, key] = b >= 0 ? [index.two, a * 65536 + b] : [index.one, a];
          const list = map.get(key);
          if (list) list.push(entry);
          else map.set(key, [entry]);
        }
        if (entry.owners.at(-1) !== owner) entry.owners.push(owner);
      }
    }
    this.made.set(script, index);
    return index;
  }

  private find({ script, text }: BareText): Map<T, Place[]> {
    const { two, one } = this.index(script);
    const shape = shapesOf(script);
    const plain: number[] = [];
    for (let i = 0; i < text.length; i++) plain.push(text.charCodeAt(i));
    const shaped = shape.size ? plain.map((c) => shape.get(c) ?? c) : plain;
    const all = new Map<T, Place[]>();
    for (let i = 0; i < plain.length; i++) {
      // A word begins where no letter stands in front of it. Thai has no such borders.
      if (script !== "thai" && i > 0 && isGrown(plain[i - 1]!, script) && isLetterOf(plain[i]!, script)) continue;
      if (isSpace(plain[i]!)) continue;
      for (const at of script === "arab" ? [i, ...articlesAt(plain, i).map((n) => i + n)] : [i]) {
        for (const list of [two.get(shaped[at]! * 65536 + (shaped[at + 1] ?? 0)), one.get(shaped[at]!)]) {
          for (const { parts, long, owners } of list ?? []) {
            const end = endOf(parts, 0, long ? shaped : plain, at, script);
            if (end < 0 || (script !== "thai" && isLetterOf(plain[end - 1]!, script) && isGrown(plain[end] ?? 0, script))) continue;
            for (const owner of owners) {
              const places = all.get(owner);
              const last = places?.at(-1);
              if (!places) all.set(owner, [{ start: i, end }]);
              else if (last!.start === i) last!.end = Math.max(last!.end, end);
              else if (last!.end <= i) places.push({ start: i, end });
            }
          }
        }
      }
    }
    return all;
  }
}

/** A word or a phrase, taken to pieces. */
function partsOf(bare: string, script: ScriptId): number[] {
  const parts: number[] = [];
  bare.split(/\s+/).forEach((word, n) => {
    if (n) parts.push(GAP);
    const stem = script === "arab" && word.length > 4 && word.startsWith("ال") ? word.slice(2) : word;
    // The first word of a phrase is looked for with and without the article anyway.
    if (n && script === "arab" && isLetterOf(code(stem), script)) parts.push(ARTICLE);
    // Thai has nothing around "ต." that would tell it from any other ต, and "با" is a word in Persia, not "ب" + "أ.".
    const point = script === "thai" || (script === "arab" && stem.length <= 2) ? NEEDED_POINT : POINT;
    for (const c of stem) parts.push(c === "*" ? ANY_ENDING : c === "." ? point : c === "/" ? SLASH : isApostrophe(code(c)) ? APOSTROPHE : code(c));
  });
  return parts;
}

/** The words that are looked for in single lines. */
const LINES = new Book<Words>();

/** Words of one meaning in the five scripts: "итого", "σύνολο", "الإجمالي", "कुल राशि", "รวมทั้งสิ้น". */
export class Words {
  private made: readonly string[] | undefined;
  private readonly make: () => readonly string[];
  private readonly book: Book<Words>;
  constructor(make: () => readonly string[], book = LINES) {
    this.make = make;
    this.book = book;
    book.add(this, () => this.list);
  }

  get list(): readonly string[] {
    return (this.made ??= this.make());
  }

  /** All places in a bare text, as offsets of that text. */
  in(bare: BareText): Place[] {
    return this.book.in(bare).get(this) ?? [];
  }

  /** The first place, as offsets of the text the bare one was made from. */
  at(bare: BareText | null | undefined): Place | null {
    const first = bare && this.in(bare)[0];
    return first ? placeIn(bare, first.start, first.end) : null;
  }

  test(bare: BareText | null | undefined): boolean {
    return !!bare && this.in(bare).length > 0;
  }
}

export const either = (...lists: Words[]): Words => new Words(() => [...new Set(lists.flatMap((w) => w.list))]);

/**
 * "итого | к оплате | …" over several lines. `*` = any ending, "." = a point that may be missing, "/" with or without
 * spaces around it, a blank = any space or none; the Arabic article and the small words grown onto a word are found by
 * themselves.
 */
export function words(list: string, book?: Book<Words>): Words {
  return new Words(() => list.split(/\s*[|\n]\s*/).map((w) => w.trim()).filter(Boolean), book);
}

interface Line {
  folded: string;
  other?: BareText | undefined;
}
const WORDLESS = /^[^\p{L}\d]*$/u;
/** The line begins with one of the words. */
export function beginsWith(line: Line, words: Words): boolean {
  const at = words.at(line.other);
  return at !== null && WORDLESS.test(line.folded.slice(0, at.start));
}
/** The line is one of the words, and nothing else. */
export function consistsOf(line: Line, words: Words): boolean {
  const at = words.at(line.other);
  return at !== null && WORDLESS.test(line.folded.slice(0, at.start)) && WORDLESS.test(line.folded.slice(at.end));
}
