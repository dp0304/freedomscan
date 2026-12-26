/** What a script's letters are, and how sure its reader was of them. */
import type { Decoded } from "../recognize.ts";
import { LETTERS } from "./letters.ts";
import type { ScriptId } from "./models.ts";

/** Letters nothing but this script has. (Greek: the base reader knows the plain letters, too.) */
export const OWN: Record<ScriptId, RegExp> = {
  kore: /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/,
  cyrl: /[\u0400-\u052f]/,
  thai: /[\u0e01-\u0e3a\u0e40-\u0e4e]/,
  arab: /[\u0620-\u065f\u066e-\u06d3\u06fa-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufefc]/,
  grek: /[\u0370-\u03ff\u1f00-\u1fff]/,
  deva: /[\u0900-\u0963\u0970-\u097f]/,
};

const lists = new Map<ScriptId, string[]>();
/** The characters by class: class 0 is the blank, the last one a space. */
export function charsetOf(id: ScriptId): string[] {
  const known = lists.get(id);
  if (known) return known;
  const list = [""];
  for (const part of LETTERS[id]) {
    if (typeof part === "string") list.push(...part);
    else for (let c = part[0]; c <= part[1]; c++) list.push(String.fromCodePoint(c));
  }
  list.push(" ");
  lists.set(id, list);
  return list;
}

/** Letters of the script in a reading, and their mean score. */
export function ownLetters(id: ScriptId, read: Pick<Decoded, "text" | "scores">): { n: number; score: number } {
  let n = 0;
  let sum = 0;
  Array.from(read.text).forEach((c, i) => {
    if (!OWN[id].test(c)) return;
    n++;
    sum += read.scores[i] ?? 0;
  });
  return { n, score: n ? sum / n : 0 };
}

/** Inside a Thai word its reader sometimes puts a Latin letter that looks the same; a Latin word stands apart. */
export const inThai = (text: string): string => text.replace(/(?<=[\u0e01-\u0e4e])[sn]+(?=[\u0e01-\u0e4e])/g, (c) => c.replace(/s/g, "ร").replace(/n/g, "ท"));
