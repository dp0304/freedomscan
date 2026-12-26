/**
 * What an app remembers of the papers somebody has put in their place, and what it proposes from that (§8.8.5): "You
 * always move Costco receipts to Home, make it a rule?" Each app keeps this for itself, beside the library it is about.
 * Folders go by whatever the app knows them by, an id or a path.
 */
import { TYPE_DEFAULT_FOLDER, type DefaultFolderKey, type DocumentType, type FilingRule } from "@freedomscan/schema";
import { evaluateRules, proposalKey, ruleAsks, ruleLike, ruleMatches, senderOf, suggestRule, type FiledByHand } from "./filing.ts";
import { senderKey } from "./senders.ts";
import type { RuleSubject } from "./types.ts";

/** One paper that somebody put somewhere, as much of it as a proposal needs. */
export interface MoveNote {
  id: string;
  type: DocumentType;
  sender: string | null;
  /** The folder. */
  to: string;
  at: string;
}

export interface FilingHabits {
  /** The last moves by hand, the oldest first. */
  moves: MoveNote[];
  /** Proposals that were turned down (`proposalKey`). */
  no: string[];
  /** Proposals nobody answered: how many papers there were at that time. */
  asked: Record<string, number>;
  /** Papers that somebody put by hand where the app would have put them, too: nothing else tells them from the others. */
  hand: string[];
  /** Papers a rule has filed, and into which folder. As long as one lies there nobody has chosen its place by hand. */
  ruled: Record<string, string>;
}

const MOVES = 200;
const HAND = 2000;
const RULED = 1000;

export const noHabits = (): FilingHabits => ({ moves: [], no: [], asked: {}, hand: [], ruled: {} });

/** From what was kept; what is damaged in it is left out. */
export function parseHabits(kept: unknown): FilingHabits {
  const out = noHabits();
  if (!kept || typeof kept !== "object") return out;
  const raw = kept as Partial<Record<keyof FilingHabits, unknown>>;
  const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const entries = (v: unknown): [string, unknown][] => (v && typeof v === "object" ? Object.entries(v) : []);
  out.moves = (Array.isArray(raw.moves) ? (raw.moves as (Partial<MoveNote> | null)[]) : [])
    .filter((m): m is MoveNote => typeof m?.id === "string" && typeof m.to === "string" && typeof m.at === "string" && typeof m.type === "string")
    .slice(-MOVES);
  out.no = texts(raw.no);
  out.hand = texts(raw.hand);
  for (const [key, n] of entries(raw.asked)) if (typeof n === "number") out.asked[key] = n;
  for (const [id, at] of entries(raw.ruled)) if (typeof at === "string") out.ruled[id] = at;
  return out;
}

export const noteOf = (paper: Pick<RuleSubject, "type" | "fields"> & { id: string }, to: string, at: string): MoveNote => ({ id: paper.id, type: paper.type, sender: senderOf(paper), to, at });

/** The history with new moves at its end: the last word about each paper. */
export const withMoves = (moves: readonly MoveNote[], more: readonly MoveNote[]): MoveNote[] => [...moves.filter((m) => !more.some((n) => n.id === m.id)), ...more].slice(-MOVES);

/** Which papers were placed by hand where the app would put them, after these were moved. */
export function handAfter(hand: readonly string[], moved: readonly { id: string; usual: boolean }[]): string[] {
  const those = new Set(moved.map((m) => m.id));
  return [...hand.filter((id) => !those.has(id)), ...moved.filter((m) => m.usual).map((m) => m.id)].slice(-HAND);
}

/** `ruled` with these papers in it (a folder) or without them (null), the newest at its end. */
export function ruledAfter(ruled: Readonly<Record<string, string>>, papers: readonly { id: string; at: string | null }[]): Record<string, string> {
  const next = { ...ruled };
  for (const { id, at } of papers) {
    delete next[id];
    if (at !== null) next[id] = at;
  }
  const all = Object.entries(next);
  return all.length > RULED ? Object.fromEntries(all.slice(-RULED)) : next;
}

/** A move was taken back: what `before` says about these papers counts again. */
export function withoutMoves<T extends FilingHabits>(now: T, before: FilingHabits, ids: readonly string[]): T {
  const those = new Set(ids);
  const theirs = <V>(of: Readonly<Record<string, V>>, are: boolean) => Object.entries(of).filter(([id]) => those.has(id) === are);
  return {
    ...now,
    moves: [...now.moves.filter((m) => !those.has(m.id)), ...before.moves.filter((m) => those.has(m.id))].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)),
    hand: [...now.hand.filter((id) => !those.has(id)), ...before.hand.filter((id) => those.has(id))],
    ruled: Object.fromEntries([...theirs(now.ruled, false), ...theirs(before.ruled, true)]),
  };
}

/** It lies where the app puts papers of its kind by itself (receipts: the folder of their year, too), or still in the inbox. `above`: the folder that one is in. */
export function isUsualPlace(type: DocumentType, own: { systemKey?: DefaultFolderKey | null | undefined } | undefined, above?: { systemKey?: DefaultFolderKey | null | undefined }): boolean {
  const usual = TYPE_DEFAULT_FOLDER[type] ?? "inbox";
  return [own, above].some((f) => f?.systemKey === usual) || own?.systemKey === "inbox";
}

// ---------------------------------------------------------------------------
// Proposals
// ---------------------------------------------------------------------------

export interface ProposedRule {
  key: string;
  /** Its folder stands in the action. */
  rule: FilingRule;
  /** How many papers speak for it. */
  papers: number;
  /** That folder is not there yet: made when the rule is taken. */
  fresh?: { name: string; under: string | null };
}

const noteSubject = (m: MoveNote): RuleSubject => ({ type: m.type, title: "", tags: [], fields: m.sender ? [{ key: "sender", value: m.sender, confidence: 1 }] : [] });
const history = (moves: readonly MoveNote[]): FiledByHand[] => moves.map((m) => ({ id: m.id, at: m.at, toFolderId: m.to, subject: noteSubject(m) }));

const COUNT_MORE = 2;
const TIMES = 3;
const timesAsked = (h: Pick<FilingHabits, "asked">, key: string): number[] => Object.entries(h.asked).flatMap(([k, n]) => (k.startsWith(`${key}#`) ? [n] : []));

/**
 * What to ask after a move; null: nothing. Whoever did not answer is asked again after two more papers, and three times
 * at most. `usual`: whether the app puts papers of a kind into this folder by itself ("other": anything it does not know).
 */
export function proposalAfter(habits: FilingHabits, existing: readonly FilingRule[], usual: (type: DocumentType) => boolean = () => false): ProposedRule | null {
  const events = history(habits.moves);
  const rule = suggestRule(events, { existing: [...existing], declined: habits.no, latest: true });
  if (!rule) return null;
  const { kinds } = ruleAsks(rule);
  if ((kinds.length > 0 ? kinds : (["other"] as const)).every(usual)) return null;
  const key = proposalKey(rule);
  const papers = events.filter((e) => e.toFolderId === rule.action.moveToFolderId && evaluateRules(e.subject, [rule])).length;
  const before = timesAsked(habits, key);
  if (before.length >= TIMES || before.some((n) => papers < n + COUNT_MORE)) return null;
  return { key, rule, papers };
}

/** It was shown: remembered until there is an answer. */
export const askedNow = <T extends FilingHabits>(habits: T, p: Pick<ProposedRule, "key" | "papers">): T => ({ ...habits, asked: { ...habits.asked, [`${p.key}#${timesAsked(habits, p.key).length}`]: p.papers } });

/** Never again. */
export const turnedDown = <T extends FilingHabits>(habits: T, p: Pick<ProposedRule, "key">): T => ({
  ...habits,
  no: [...habits.no.filter((k) => k !== p.key), p.key].slice(-MOVES),
  asked: Object.fromEntries(Object.entries(habits.asked).filter(([k]) => !k.startsWith(`${p.key}#`))),
});

// ---------------------------------------------------------------------------
// Examples
// ---------------------------------------------------------------------------

export interface FiledPaper extends Pick<RuleSubject, "type" | "title" | "fields" | "tags"> {
  id: string;
  capturedAt: string;
  folder: string;
}

export interface FilingPlace {
  /** What `FiledPaper.folder` calls it. */
  key: string;
  name: string;
  /** The key of the folder it is in. */
  parent: string | null;
  systemKey?: DefaultFolderKey | null | undefined;
}

/** Enough of the newest papers to see what somebody does with them; the numbers are counted in all of them. */
const RECENT = 500;

/**
 * Two or three rules made from what is there, for somebody who has none yet: first what they have sorted by hand, then a
 * folder of its own for the shop or the sender most papers come from. A folder that is not there yet stands in the rule
 * as "folder it is in/name".
 */
export function exampleRules(papers: readonly FiledPaper[], places: readonly FilingPlace[], o: { existing?: readonly FilingRule[]; declined?: readonly string[]; most?: number } = {}): ProposedRule[] {
  const { existing = [], declined = [], most = 3 } = o;
  const byKey = new Map(places.map((p) => [p.key, p]));
  const out: ProposedRule[] = [];
  const taken = (): FilingRule[] => [...existing, ...out.map((p) => p.rule)];
  const add = (rule: FilingRule, among: readonly FiledPaper[], fresh?: ProposedRule["fresh"]) => out.push({ key: proposalKey(rule), rule, papers: among.filter((p) => ruleMatches(p, rule)).length, ...(fresh ? { fresh } : {}) });

  const recent = [...papers].sort((a, b) => (a.capturedAt < b.capturedAt ? 1 : -1)).slice(0, RECENT);
  const usual = new Set(
    recent.filter((p) => {
      const own = byKey.get(p.folder);
      return isUsualPlace(p.type, own, own?.parent ? byKey.get(own.parent) : undefined);
    }),
  );
  const sorted = history(recent.filter((p) => !usual.has(p)).map((p) => noteOf(p, p.folder, p.capturedAt)));
  while (out.length < most) {
    const rule = suggestRule(sorted, { minOccurrences: 2, existing: taken(), declined: [...declined, ...out.map((p) => p.key)] });
    if (!rule) break;
    add(rule, papers.filter((p) => p.folder === rule.action.moveToFolderId));
  }

  const groups = new Map<string, { home: FilingPlace; papers: FiledPaper[] }>();
  for (const p of usual) {
    const sender = p.type === "other" ? null : senderOf(p);
    const home = byKey.get(p.folder);
    if (!sender || !home || home.systemKey === "inbox") continue;
    const key = `${p.type}|${senderKey(sender)}`;
    const g = groups.get(key);
    if (g) g.papers.push(p);
    else groups.set(key, { home, papers: [p] });
  }
  for (const { home, papers: theirs } of [...groups.values()].filter((g) => g.papers.length >= 2).sort((a, b) => b.papers.length - a.papers.length)) {
    if (out.length >= most) break;
    const like = ruleLike(theirs, "");
    const name = like && ruleAsks(like).senders[0]?.replace(/[\\/:*?"<>|]/g, " ").trim();
    if (!like || !name) continue;
    // Beside the folders of the years, not in one of them.
    const under = /^\d{4}$/.test(home.name) ? home.parent : home.key;
    const there = places.find((f) => f.parent === under && f.name.toLowerCase() === name.toLowerCase());
    const rule = { ...like, action: { moveToFolderId: there?.key ?? (under === null ? name : `${under}/${name}`) } };
    const said = proposalKey({ ...rule, action: {} });
    if (declined.includes(proposalKey(rule)) || taken().some((r) => proposalKey({ ...r, action: {} }) === said)) continue;
    add(rule, papers, there ? undefined : { name, under });
  }
  return out;
}
