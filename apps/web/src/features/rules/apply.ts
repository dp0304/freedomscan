/** Filing rules at work on new documents (§8.8.5): between what somebody chose and the folder of its kind. */
import type { DocumentDetail, DocumentType, Field, FilingRule, Folder, Sensitivity } from "@freedomscan/schema";
import type { DataSource } from "../../data/types.ts";

interface NewPaper {
  type: DocumentType;
  title: string;
  folderId: string;
  fields?: Field[] | undefined;
  tags?: string[] | undefined;
  sensitivity?: Sensitivity | undefined;
  text?: { page: number; text: string }[] | undefined;
}

export interface Ruled<T> {
  rule: FilingRule;
  /** The document as the rule wants it. */
  paper: T;
  /** The rule says where it goes. (Some only add tags.) */
  placed: boolean;
}

/** The folder a rule files into; null: none, or one that is gone or out of reach. */
export const goesTo = ({ action }: FilingRule, folders: readonly Folder[]): string | null => folders.find((f) => f.id === action.moveToFolderId && !f.readOnly)?.id ?? null;

/** It can do nothing: its folder was deleted, or somebody has left the family it belongs to. The rules below it are asked instead. */
export const isIdle = (rule: FilingRule, folders: readonly Folder[]): boolean => goesTo(rule, folders) === null && !rule.action.addTags?.length && !rule.action.rename && !rule.action.setSensitivity;

/** What the rules say about a new document. Null: nothing, or they can't be had at the moment (a server applies them itself then). */
export async function ruledBy<T extends NewPaper>(data: DataSource, paper: T): Promise<Ruled<T> | null> {
  try {
    const rules = await data.listRules();
    if (!rules.some((r) => r.enabled)) return null;
    const [{ applyRule, evaluateRules }, folders] = await Promise.all([import("@freedomscan/core"), data.listFolders()]);
    const { type, title, folderId, fields = [], tags = [], text = [] } = paper;
    const rule = evaluateRules({ type, title, folderId, fields, tags, text: text.map((p) => p.text).join("\n") }, rules.filter((r) => !isIdle(r, folders)));
    if (!rule) return null;
    const to = goesTo(rule, folders);
    return { rule, paper: applyRule(paper, rule, () => to !== null), placed: to !== null };
  } catch {
    return null;
  }
}

/**
 * About a document where it lies: `has` is the rule that puts such documents there; without one, a rule could be made
 * from it. Null: the app puts them there anyway, or it says nothing to go by.
 */
export async function ruleAt(data: DataSource, doc: DocumentDetail): Promise<{ has: FilingRule | null } | null> {
  const [{ isUsualPlace, ruleLike, ruleMatches, rulesInOrder }, kept, folders] = await Promise.all([import("@freedomscan/core"), data.listRules(), data.listFolders()]);
  const rules = rulesInOrder(kept).filter((r) => r.enabled && !isIdle(r, folders));
  const text = rules.some((r) => r.conditions.some((c) => c.field === "text")) ? (await data.getDocumentText(doc.id)).map((p) => p.text).join("\n") : "";
  const has = rules.find((r) => ruleMatches({ ...doc, text }, r));
  if (has?.action.moveToFolderId === doc.folderId) return { has };
  const own = folders.find((f) => f.id === doc.folderId);
  const above = own?.parentId ? folders.find((f) => f.id === own.parentId) : undefined;
  return !own || own.readOnly || isUsualPlace(doc.type, own, above) || !ruleLike([doc], doc.folderId) ? null : { has: null };
}

/** Remembered: as long as it lies there, nobody has chosen its place by hand. */
export async function rememberRuled(data: DataSource, ids: readonly string[], folderId: string): Promise<void> {
  const { ruledAfter } = await import("@freedomscan/core");
  await data.habits.change((h) => ({ ...h, ruled: ruledAfter(h.ruled, ids.map((id) => ({ id, at: folderId }))) }));
}
