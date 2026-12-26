/** Whether a text reads like a form that waits to be filled in: what it asks for stands there without an answer. */
import { formLanguage, readLabel } from "./label.ts";
import type { Asked } from "./types.ts";

/** Room to write in as a recognizer sees it: 「　年　月　日」 without numbers, a leader, underscores. */
const ROOM = /(?:^|[^\d〇零一二三四五六七八九十])\s*年\s*月\s*日|_{4,}|＿{3,}|\.{8,}|…{3,}|(?:_\s*\/\s*){2}/;
/** A form has asked for enough by then; a contract of thirty pages has not to be read to its end. */
const ENOUGH = 6000;

export function isOpenForm(text: string): boolean {
  const lines = text.slice(0, ENOUGH).split("\n").map((l) => l.trim()).filter(Boolean);
  const parts = lines.flatMap((l) => l.split(/\s{3,}|\t|　{2,}|[□☐○◯]/)).map((p) => p.trim()).filter(Boolean);
  const lang = formLanguage(parts);
  /** What is asked for, and whether anything was answered. */
  const asked = new Map<Asked, boolean>();
  const isLabel = parts.map((p) => {
    if (p.length > 60 || /\d{3}/.test(p)) return null;
    const read = readLabel(p, lang);
    const own = read.asks.find((a) => a.unknown === 0);
    return own ? own.ask : read.other || read.office || read.own || read.units.length ? "about" : null;
  });
  parts.forEach((p, i) => {
    const ask = isLabel[i];
    if (!ask || ask === "about") return;
    // The answer would stand behind it: a label, room, a colon or the end there means there is none.
    const next = parts[i + 1];
    const open = next === undefined || isLabel[i + 1] !== null || ROOM.test(p) || ROOM.test(next);
    asked.set(ask, (asked.get(ask) ?? false) || open);
  });
  const open = [...asked.values()].filter(Boolean).length;
  const least = asked.has("signature") ? 3 : 4;
  return open >= least && open >= 0.45 * asked.size;
}
