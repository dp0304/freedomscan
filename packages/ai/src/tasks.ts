import type { AiTask, DocContext, Tier } from "./types.ts";

/** Above this many pages a summary or outline counts as a "long document" (§8.17 → large model). */
export const LONG_DOCUMENT_PAGES = 10;

/** Every document whose text goes into the prompt for this task. */
export function taskDocuments(task: AiTask): DocContext[] {
  switch (task.kind) {
    case "ask":
    case "explain":
    case "summarize":
      return task.documents;
    case "compare":
      return [task.a, task.b];
    case "translate":
    case "outline":
    case "table_extract":
    case "hq_convert":
    case "split_questions":
    case "draft_reply":
      return [task.document];
    case "classify":
    case "suggest_organization":
      return [];
  }
}

/** Tasks whose prompt carries page text (as opposed to a short string or a title list). */
export function hasPageInput(task: AiTask): boolean {
  return task.kind !== "classify" && task.kind !== "suggest_organization";
}

export function isBlankPage(p: { text: string }): boolean {
  return p.text.trim().length === 0;
}

/** Pages with text in the task (blank pages are never sent and never billed). */
export function contentPages(task: AiTask): number {
  let n = 0;
  for (const d of taskDocuments(task)) for (const p of d.pages) if (!isBlankPage(p)) n++;
  return n;
}

/**
 * Model tier (§8.17 table): small = classification, naming/organization suggestions, question
 * splitting, short summaries; large = Q&A, explanations, comparisons, long-document summaries,
 * translation, high-quality conversion. On-device use is decided separately (OnDeviceModel).
 */
export function tierFor(task: AiTask): Tier {
  switch (task.kind) {
    case "classify":
    case "split_questions":
    case "suggest_organization":
      return "small";
    case "summarize":
      return task.length === "long" || contentPages(task) > LONG_DOCUMENT_PAGES ? "large" : "small";
    case "outline":
      return contentPages(task) > LONG_DOCUMENT_PAGES ? "large" : "small";
    case "ask":
    case "explain":
    case "compare":
    case "translate":
    case "hq_convert":
    case "table_extract":
    case "draft_reply":
      return "large";
  }
}

/**
 * Pages billed for a cloud run (§8.3): pages actually sent to the model — Q&A counts the pages
 * read (after relevant-page selection, see `selectRelevantPages`), translation the pages
 * translated, high-quality conversion the pages converted. Minimum 1 for any cloud call;
 * tasks without page input (classify, organization suggestions) cost 1.
 */
export function billablePages(task: AiTask): number {
  if (!hasPageInput(task)) return 1;
  return Math.max(1, contentPages(task));
}

export function involvesSensitive(task: AiTask): boolean {
  return taskDocuments(task).some((d) => d.sensitive);
}

export function sensitiveDocumentIds(task: AiTask): string[] {
  return [...new Set(taskDocuments(task).filter((d) => d.sensitive).map((d) => d.id))];
}
