/** Moves by hand: remembered, and after the third of the same sort there is something to ask (§8.8.5). */
import { askedNow, handAfter, isUsualPlace, noteOf, proposalAfter, ruledAfter, ruleText, turnedDown, withMoves, withNewRule, withoutMoves, type FilingHabits, type MoveNote, type ProposedRule, type RuleWords } from "@freedomscan/core";
import type { DocumentSummary, DocumentType, FilingRule } from "@freedomscan/schema";
import type { DataSource } from "../../data/types.ts";
import { newLocalId } from "../../lib/id.ts";

/** Whoever moves hundreds of documents at once tidies up: these are enough to see what they have in common. */
const READ = 30;

type Moved = Pick<DocumentSummary, "id" | "type" | "sensitivity">;

/** Documents were put into a folder by hand. `proposal`: what to ask now; `forget`: the move was taken back. */
export async function noticeMove(data: DataSource, docs: readonly Moved[], folderId: string): Promise<{ proposal: ProposedRule | null; forget: () => Promise<void> }> {
  const [folders, rules, read] = await Promise.all([
    data.listFolders(),
    data.listRules(),
    // What is sensitive is neither remembered nor asked about.
    Promise.all(docs.filter((d) => d.sensitivity !== "sensitive").slice(0, READ).map((d) => data.getDocument(d.id).catch(() => null))),
  ]);
  const to = folders.find((f) => f.id === folderId);
  const above = to?.parentId ? folders.find((f) => f.id === to.parentId) : undefined;
  const usual = (type: DocumentType) => isUsualPlace(type, to, above);
  const at = new Date().toISOString();
  const notes = to?.sensitive ? [] : read.flatMap((d): MoveNote[] => (d ? [noteOf(d, folderId, at)] : []));
  let before: FilingHabits | null = null;
  let proposal: ProposedRule | null = null;
  await data.habits.change((now) => {
    before = now;
    const next = { ...now, moves: withMoves(now.moves, notes), hand: handAfter(now.hand, docs.map((d) => ({ id: d.id, usual: usual(d.type) }))), ruled: ruledAfter(now.ruled, docs.map((d) => ({ id: d.id, at: null }))) };
    proposal = notes.length ? proposalAfter(next, rules, usual) : null;
    return proposal ? askedNow(next, proposal) : next;
  });
  return { proposal, forget: async () => void (await data.habits.change((now) => (before ? withoutMoves(now, before, docs.map((d) => d.id)) : now))) };
}

/** Never asked again. */
export const decline = async (data: DataSource, p: ProposedRule): Promise<void> => void (await data.habits.change((now) => turnedDown(now, p)));

/** Always a rule of its own: the one proposed before may have been changed since. */
export async function take(data: DataSource, words: RuleWords, p: Pick<ProposedRule, "rule">): Promise<FilingRule> {
  const rule = { ...p.rule, id: newLocalId(), name: ruleText(words, p.rule) };
  await data.saveRules(withNewRule(await data.listRules(), rule));
  return rule;
}
