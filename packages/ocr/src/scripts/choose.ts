/**
 * Which reader for which line. The base reader does not make up letters for a script it was never
 * shown: it leaves the ink unread (Korean, Russian, Arabic) or says that it is unsure (Thai, Hindi).
 * On pages in languages it knows that hardly ever happens (7 of 7761 lines of the bench), so those come out exactly as
 * without the other readers, and only lines in doubt cost any time.
 */
import type { Decoded } from "../recognize.ts";
import { OWN, ownLetters } from "./letters-of.ts";
import type { ScriptId } from "./models.ts";

/** A line as the base reader left it. `long`: its length in heights. */
export interface Line {
  read: Decoded;
  long: number;
}

/** Below this the base reader is unsure of a line. */
const UNSURE = 0.8;
/** Room for two characters without any, in heights of the line. */
const UNREAD = 1.9;
/** Mean score of a script's own letters to be believed … */
const BELIEVED = 0.8;
/** … and on a page that is known to be in the script, where the base reader has nothing better. */
const AT_HOME = 0.5;
/** So many of them, well read, prove that a page is written in the script … */
const PROOF = 4;
/** … and these lines are asked first: the longest say the most. */
const PROBES = 4;

/** Longest stretch without a character, in heights of the line. */
export function longestGap({ read, long }: Line): number {
  let gap = 0;
  let from = 0;
  for (let i = 0; i < read.spans.length; i += 2) {
    gap = Math.max(gap, read.spans[i]! - from);
    from = Math.max(from, read.spans[i + 1]!);
  }
  return Math.max(gap, 1 - from) * long;
}

/** The base reader could not make sense of the line, or of a part of it. */
export const inDoubt = (l: Line): boolean => l.read.confidence < UNSURE || longestGap(l) > UNREAD;

const GREEK = new RegExp(OWN.grek.source, "g");
/** Greek is half known to the base reader: it is sure of the plain letters, and leaves out the others or takes them for Latin ones ("Xημεía"). */
export const halfGreek = (text: string, least = 3): boolean => {
  const n = text.match(GREEK)?.length ?? 0;
  return n >= least && n >= 0.3 * text.length;
};
/** Lines the reader for `id` is asked about before the page is known to be in its script. */
const worthATry = (id: ScriptId, l: Line): boolean => inDoubt(l) || (id === "grek" && halfGreek(l.read.text));

/** Characters a line of this length has room for, roughly (a syllable of Hangul is wider than a letter). */
const filled = (l: Line): number => {
  let sum = 0;
  for (let i = 0; i < l.read.spans.length; i += 2) sum += l.read.spans[i + 1]! - l.read.spans[i]!;
  return Math.min(1, sum);
};

/** Better than what the base reader has? `atHome`: the page is mostly in this script, or somebody said so. */
function better(id: ScriptId, now: Line, other: Decoded, atHome: boolean): boolean {
  const own = ownLetters(id, other);
  if (!own.n || own.score < (atHome ? AT_HOME : BELIEVED)) return false;
  if (worthATry(id, now)) return own.score > now.read.confidence * filled(now);
  // "1122-000 :فتاه": the number is read again anyway, only the word would be missing.
  if (id === "arab" && atHome && own.n > 1 && own.score >= BELIEVED) return true;
  // Read well from end to end: only on a page of that script, where "전화:" may have been taken for "站:".
  return atHome && other.confidence > now.read.confidence - 0.05;
}

export interface Chosen {
  /** Which reader each line's text comes from; undefined: the base reader. */
  by: (ScriptId | undefined)[];
  read: Decoded[];
  /** The scripts found on the page, the most used first. */
  scripts: ScriptId[];
}

export interface ChooseOptions {
  /** Which of the readers are worth a try on some lines, the best guess first. Default: all, as given. */
  likely?: (which: readonly number[], there: readonly ScriptId[]) => readonly ScriptId[];
  /** Somebody said that the page is in this script: its reader looks at every line. */
  main?: ScriptId;
}

/**
 * Has lines in doubt read by the other readers there are, and keeps what is better. `ask` reads lines
 * by index.
 */
export async function chooseReaders(lines: readonly Line[], there: readonly ScriptId[], ask: (id: ScriptId, which: readonly number[]) => Promise<Decoded[]>, { likely = (_, all) => all, main }: ChooseOptions = {}): Promise<Chosen> {
  const read = lines.map((l) => l.read);
  const by: (ScriptId | undefined)[] = lines.map(() => undefined);
  const letters = new Map<ScriptId, number>();
  const keep = (id: ScriptId, i: number, other: Decoded): void => {
    by[i] = id;
    read[i] = other;
    letters.set(id, (letters.get(id) ?? 0) + ownLetters(id, other).n);
  };
  if (main && there.includes(main) && lines.length) {
    const all = lines.map((_, i) => i);
    (await ask(main, all)).forEach((other, i) => {
      if (better(main, lines[i]!, other, true)) keep(main, i, other);
    });
  }
  let left = lines.flatMap((l, i) => (!by[i] && there.some((id) => worthATry(id, l)) ? [i] : []));
  let open = there.filter((id) => id !== main);
  while (left.length && open.length) {
    const some = left.slice().sort((a, b) => lines[b]!.long - lines[a]!.long).slice(0, PROBES);
    const tries: { id: ScriptId; got: Decoded[]; own: number }[] = [];
    for (const id of likely(some, open)) {
      const got = await ask(id, some);
      const own = got.map((r, k) => (better(id, lines[some[k]!]!, r, false) ? ownLetters(id, r).n : 0)).reduce((a, b) => a + b, 0);
      tries.push({ id, got, own });
      // (Two scripts are never both read well: no need to ask the others.)
      if (own >= 5 * PROOF) break;
    }
    const best = tries.sort((a, b) => b.own - a.own)[0];
    if (!best || best.own < PROOF) break;
    const { id } = best;
    const known = new Map(some.map((i, k) => [i, best.got[k]!]));
    const more = async (which: readonly number[]): Promise<void> => {
      const rest = which.filter((i) => !known.has(i));
      if (rest.length) (await ask(id, rest)).forEach((r, k) => known.set(rest[k]!, r));
    };
    await more(left);
    const take = (which: readonly number[], atHome: boolean): void => {
      for (const i of which) {
        const other = known.get(i)!;
        if (!by[i] && better(id, lines[i]!, other, atHome)) keep(id, i, other);
      }
    };
    take(left, false);
    // The page is in this script: "37,880원" was read as "37,880" without any doubt.
    const long = (which: readonly number[]): number => which.reduce((n, i) => n + lines[i]!.long, 0);
    const all = lines.map((_, i) => i);
    if (long(all.filter((i) => by[i] === id)) > 0.3 * long(all)) {
      const others = all.filter((i) => !by[i]);
      await more(others);
      take(others, true);
    }
    left = left.filter((i) => !by[i]);
    open = open.filter((o) => o !== id);
  }
  return { by, read, scripts: [...letters].sort((a, b) => b[1] - a[1]).map(([id]) => id) };
}
