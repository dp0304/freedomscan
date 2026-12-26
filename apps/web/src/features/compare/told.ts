/** What the comparison says in words: how many of what, in which order, and the list as text for a message. */
import type { Change, ChangeSide, Comparison } from "@freedomscan/core/compare";
import type { I18nValue } from "../../i18n/index.tsx";
import type { DataChange } from "./data.ts";
import { type Paper, silentOf } from "./work.ts";

type T = I18nValue["t"];

/** What people look for first. */
export const SORTS = ["amount", "date", "number", "tick", "stamp", "text"] as const satisfies readonly Change["of"][];
export type Sort = Change["of"];

/** Below this share of common words they are two papers, not two versions of one: of 695 pairs that had nothing to do with each other none had more than 0.14. */
const APART = 0.2;
/** A receipt with ten words differs in most of them when its prices are others, and its list is short in any case. */
const FEW = { words: 40, apart: 0.1 };

/** Hardly a word in common: whoever sees this has rather picked the wrong file than wants to read a hundred differences. */
export function areApart({ alike, words, changes }: Pick<Comparison, "alike" | "words" | "changes">): boolean {
  const least = Math.min(words.a, words.b);
  return least > 0 && changes.length > 0 && alike < (least < FEW.words ? FEW.apart : APART);
}

/** `same`: doubtful ones that somebody has looked at. `real`: those that are none of the reader's mistakes. */
export interface Judged {
  same: ReadonlySet<string>;
  real: ReadonlySet<string>;
}

export interface Listed {
  sure: Change[];
  doubtful: Change[];
  /** 第七條 → 第六條: nobody wrote anything else, a clause before it came or went. No difference that would be counted. */
  numbers: Change[];
}

/** The list as it stands after somebody looked at the doubtful ones. In the order of the paper. */
export function listed(changes: readonly Change[], { same, real }: Judged): Listed {
  const left = changes.filter((c) => !c.numbering && !same.has(c.id));
  return { sure: left.filter((c) => !c.doubt || real.has(c.id)), doubtful: left.filter((c) => c.doubt && !real.has(c.id)), numbers: changes.filter((c) => c.numbering) };
}

export const countsOf = (changes: readonly Change[]): Map<Sort, number> => {
  const n = new Map<Sort, number>();
  for (const s of SORTS) {
    const count = changes.filter((c) => c.of === s).length;
    if (count) n.set(s, count);
  }
  return n;
};

/** "2 amounts, 1 date, 4 texts" */
export const countsSaid = (changes: readonly Change[], t: T, list: (items: string[]) => string): string => list([...countsOf(changes)].map(([sort, count]) => t(`compare.count.${sort}`, { count })));

/** The page a difference is found on: the second paper's, because that is the one to be checked. */
export const pageOf = (c: Change): { a: number; b: number } => ({ a: c.a.places[0]?.page ?? 1, b: c.b.places[0]?.page ?? 1 });

/** Several blanks as one; it stays wide where a cell of a table ends, or the 3 and the 4,500 beside it read as one number. */
export const blanksAsOne = (s: string): string => s.replace(/\s+/g, (m) => (m.includes("\u3000") ? "\u3000" : " "));
export const oneLine = (s: string): string => blanksAsOne(s).trim();

/** What belongs to a number: 條, a full stop, a bracket. */
const SIGN = /^\s*(?:[條条章节節款項项目編编]|[.)）、．:：])/;

/** The number of a clause as it is printed on either paper, and how the clause begins. */
export function numberOf({ a, b }: Change): { old: string; now: string; text: string } {
  const whole = (s: ChangeSide): string => oneLine(`${s.before}${s.text}${SIGN.exec(s.after)?.[0] ?? ""}`);
  return { old: whole(a), now: whole(b), text: oneLine(b.after.replace(SIGN, "")) };
}

/** Nobody reads more of them in a row. */
const MOST = 12;

/** All of them in one line; empty where there are none. */
export function numbersSaid(numbers: readonly Change[], t: T, join: (items: string[]) => string): string {
  if (!numbers.length) return "";
  const said = numbers.slice(0, MOST).map(numberOf).map(({ old, now }) => `${old} → ${now}`);
  return `${t("compare.numbers", { count: numbers.length })}${t("compare.colon")}${join(said)}${numbers.length > MOST ? "…" : ""}`;
}

/** 2, 5–9 */
export function spans(pages: readonly number[]): string[] {
  const out: [number, number][] = [];
  for (const n of pages) {
    const last = out.at(-1);
    if (last?.[1] === n - 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`));
}

/** What was not compared, a line for each: pages without words, and everything that is no word. */
export function leftOut(papers: { a: Pick<Paper, "pages" | "unread">; b: Pick<Paper, "pages" | "unread"> }, t: T, join: (items: string[]) => string): string[] {
  const silent = (["a", "b"] as const).flatMap((which) => {
    const pages = silentOf(papers[which]);
    return pages.length ? [t(`compare.silent.${which}`, { pages: join(spans(pages)) })] : [];
  });
  return [...silent, t("compare.notCompared")];
}

/** Everything for a message: a head, then every difference in the sentence it stands in. `notes`: what was not compared. */
export function asText(o: { names: { a: string; b: string }; list: Listed; data?: readonly DataChange[]; notes: readonly string[]; t: T; join: (items: string[]) => string }): string {
  const { t, list, names, data = [], notes, join } = o;
  const line = (c: Change, n: number): string => {
    const { a, b } = pageOf(c);
    const where = a === b ? t("compare.onPage", { page: b }) : t("compare.onPages", { a, b });
    const words = c.kind === "changed" ? `${oneLine(c.a.text)} → ${oneLine(c.b.text)}` : oneLine(c.kind === "removed" ? c.a.text : c.b.text);
    const side = c.kind === "removed" ? c.a : c.b;
    const around = `${side.before}[${words}]${side.after}`;
    return `${n}. ${t(`compare.kind.${c.kind}`)}${t("compare.sep")}${t(`compare.of.${c.of}`)}${t("compare.sep")}${where}\n   ${oneLine(around)}`;
  };
  const { sure, doubtful, numbers } = list;
  const total = sure.length;
  const parts = [
    [`${names.a} → ${names.b}`, total ? `${t("compare.found", { count: total })}${t("compare.colon")}${countsSaid(sure, t, join)}` : t(doubtful.length ? "compare.none.sure" : "compare.none")],
    sure.map((c, i) => line(c, i + 1)),
    doubtful.length ? [t("compare.doubt", { count: doubtful.length }), ...doubtful.map((c, i) => line(c, total + i + 1))] : [],
    numbers.length ? [numbersSaid(numbers, t, join)] : [],
    data.length ? [t("compare.data"), ...data.map((d) => `${d.label}${t("compare.colon")}${d.a ?? t("compare.data.none")} → ${d.b ?? t("compare.data.none")}`)] : [],
    [...notes],
  ];
  return parts
    .filter((p) => p.length)
    .map((p) => p.join("\n"))
    .join("\n\n");
}
