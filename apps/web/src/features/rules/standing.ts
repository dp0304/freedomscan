/** What the rules mean for the documents that are there already: how many go by each of them, and what one would still move (§8.8.5). */
import { isUsualPlace, rulesInOrder, withNewRule, type FilingHabits } from "@freedomscan/core";
import type { DocumentSummary, FilingRule, Folder } from "@freedomscan/schema";
import type { DataSource } from "../../data/types.ts";
import { goesTo, isIdle } from "./apply.ts";

export interface Filing {
  /** In the order they are asked. */
  rules: FilingRule[];
  /** The documents each of them fits, whatever the others say. */
  matches: DocumentSummary[][];
  folders: Folder[];
  habits: FilingHabits;
}

export interface Standing {
  /** Documents that go by it: no rule above takes them first. */
  fits: number;
  /** Those it would still do something with; what somebody put where it is by hand is not counted. */
  open: number;
  /** None is left for it: so many fit, but a rule above takes them. */
  above: number;
}

export interface Trial {
  doc: DocumentSummary;
  /** Null: it stays where it is and only gets the tags. */
  to: string | null;
  tags: string[];
  /** Somebody put it there: not ticked unless somebody does. */
  hand: boolean;
}

/** The day a document says, or that it was scanned. */
export const dayOf = (doc: Pick<DocumentSummary, "documentDate" | "capturedAt">): string => doc.documentDate ?? doc.capturedAt;
const newestFirst = (docs: readonly DocumentSummary[]): DocumentSummary[] => [...docs].sort((a, b) => dayOf(b).localeCompare(dayOf(a)));

/** What one of them fits, the others left aside. */
export const fitting = async (data: DataSource, rule: FilingRule): Promise<DocumentSummary[]> => newestFirst((await data.matchRules([rule]))[0]!);

/** With a rule that is not kept yet at the place it would get, or in its old place when it was only changed. */
export function withDraft(rules: readonly FilingRule[], draft: FilingRule): FilingRule[] {
  return rules.some((r) => r.id === draft.id) ? rules.map((r) => (r.id === draft.id ? { ...draft, order: r.order } : r)) : withNewRule(rules, draft);
}

export async function filingOf(data: DataSource, draft?: FilingRule): Promise<Filing> {
  const [kept, folders, habits] = await Promise.all([data.listRules(), data.listFolders(), data.habits.get()]);
  const rules = rulesInOrder(draft ? withDraft(kept, draft) : kept);
  return { rules, folders, habits, matches: (await data.matchRules(rules)).map(newestFirst) };
}

/** It waits for another folder, whatever else it does meanwhile. */
export const isLost = (rule: FilingRule, folders: readonly Folder[]): boolean => (rule.action.moveToFolderId === undefined ? isIdle(rule, folders) : goesTo(rule, folders) === null);

/** What is chosen by hand is not moved again by anything. */
function byHand({ rules, matches, folders, habits }: Filing): (doc: DocumentSummary) => boolean {
  const hand = new Set(habits.hand);
  const at = new Map(folders.map((f) => [f.id, f]));
  const fitted = matches.map((docs) => new Set(docs.map((d) => d.id)));
  return (doc) => {
    if (hand.has(doc.id)) return true;
    const own = at.get(doc.folderId);
    if (habits.ruled[doc.id] === doc.folderId || isUsualPlace(doc.type, own, own?.parentId ? at.get(own.parentId) : undefined)) return false;
    // (a rule that files into this folder may have brought it, on the phone or on the server)
    return !rules.some((r, i) => r.action.moveToFolderId === doc.folderId && fitted[i]!.has(doc.id));
  };
}

/** Which rule takes a document: the first one that is switched on. */
function taken({ rules, matches }: Filing, on: (rule: FilingRule) => boolean): Map<string, string> {
  const by = new Map<string, string>();
  for (const [i, rule] of rules.entries()) if (on(rule)) for (const d of matches[i]!) if (!by.has(d.id)) by.set(d.id, rule.id);
  return by;
}

/** What it would do with one of its documents; null: nothing. */
function done(rule: FilingRule, doc: DocumentSummary, to: string | null, hand: (doc: DocumentSummary) => boolean): Trial | null {
  const moves = to !== null && to !== doc.folderId;
  const tags = (rule.action.addTags ?? []).filter((x) => !doc.tags.includes(x));
  return moves || tags.length ? { doc, to: moves ? to : null, tags, hand: moves && hand(doc) } : null;
}

/** What a rule would do with the documents that are there. Those that a rule above takes are not its own. */
export function trialOf(id: string, filing: Filing): Trial[] {
  const { rules, matches, folders } = filing;
  const i = rules.findIndex((r) => r.id === id);
  const rule = rules[i];
  if (!rule) return [];
  const by = taken(filing, (r) => (r.enabled && !isIdle(r, folders)) || r.id === id);
  const [to, hand] = [goesTo(rule, folders), byHand(filing)];
  return matches[i]!.flatMap((doc) => (by.get(doc.id) === id ? (done(rule, doc, to, hand) ?? []) : []));
}

/** Of every rule. One that is switched off says how many it would fit. */
export function standingOf(filing: Filing): Map<string, Standing> {
  const { rules, matches, folders } = filing;
  const on = (r: FilingRule) => r.enabled && !isIdle(r, folders);
  const by = taken(filing, on);
  const hand = byHand(filing);
  return new Map(
    rules.map((rule, i) => {
      const all = matches[i]!;
      if (!on(rule)) return [rule.id, { fits: all.length, open: 0, above: 0 }];
      const own = all.filter((d) => by.get(d.id) === rule.id);
      const to = goesTo(rule, folders);
      const open = own.filter((d) => done(rule, d, to, hand)?.hand === false).length;
      return [rule.id, { fits: own.length, open, above: own.length ? 0 : all.length }];
    }),
  );
}
