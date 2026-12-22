import { isBlankPage } from "./tasks.ts";
import { termSet, tokenize } from "./text.ts";
import type { AiTask, DocContext } from "./types.ts";

export interface PageSelectionOptions {
  /** Most pages sent for one question (default 20). Billing = pages sent (§8.3). */
  maxPages?: number;
  /** Most characters of page text sent for one question (default 120 000). */
  maxChars?: number;
  /** When nothing matches the question, send this many pages in scope order (default 3). */
  fallbackPages?: number;
}

export const DEFAULT_PAGE_SELECTION: Required<PageSelectionOptions> = { maxPages: 20, maxChars: 120_000, fallbackPages: 3 };

interface Candidate {
  docIndex: number;
  order: number;
  doc: DocContext;
  page: { page: number; text: string };
  tf: Map<string, number>;
  len: number;
  score: number;
}

function withoutBlankPages(d: DocContext): DocContext {
  return d.pages.some(isBlankPage) ? { ...d, pages: d.pages.filter((p) => !isBlankPage(p)) } : d;
}

/** Drop blank pages from every document of the task (they are never sent nor billed). */
export function stripBlankPages<T extends AiTask>(task: T): T {
  return strip(task) as T;
}

function strip(task: AiTask): AiTask {
  switch (task.kind) {
    case "ask":
    case "explain":
    case "summarize":
      return { ...task, documents: task.documents.map(withoutBlankPages) };
    case "compare":
      return { ...task, a: withoutBlankPages(task.a), b: withoutBlankPages(task.b) };
    case "translate":
    case "outline":
    case "table_extract":
    case "hq_convert":
    case "split_questions":
    case "draft_reply":
      return { ...task, document: withoutBlankPages(task.document) };
    default:
      return task;
  }
}

/**
 * Large scopes ("this folder", "my whole library"): keep only the pages most relevant to the
 * question so the user is billed for the pages actually read, not the whole library.
 * Ranking: BM25 over page terms (+ a small bonus for title matches). Deterministic.
 * Other task kinds only lose their blank pages: they process whole documents by definition.
 */
export function selectRelevantPages<T extends AiTask>(task: T, opts: PageSelectionOptions = {}): T {
  return select(task, opts) as T;
}

function select(task: AiTask, opts: PageSelectionOptions): AiTask {
  const stripped = strip(task);
  if (stripped.kind !== "ask" && stripped.kind !== "explain") return stripped;
  const { maxPages, maxChars, fallbackPages } = { ...DEFAULT_PAGE_SELECTION, ...opts };

  const all: Candidate[] = [];
  stripped.documents.forEach((doc, docIndex) => {
    for (const page of doc.pages) {
      const terms = tokenize(page.text);
      const tf = new Map<string, number>();
      for (const t of terms) tf.set(t, (tf.get(t) ?? 0) + 1);
      all.push({ docIndex, order: all.length, doc, page, tf, len: Math.max(1, terms.length), score: 0 });
    }
  });
  const totalChars = all.reduce((s, c) => s + c.page.text.length, 0);
  if (all.length <= maxPages && totalChars <= maxChars) return stripped;

  const query = [...termSet(stripped.question)];
  const n = all.length;
  const avgLen = all.reduce((s, c) => s + c.len, 0) / Math.max(1, n);
  const k1 = 1.2;
  const b = 0.75;
  const idf = new Map<string, number>();
  for (const t of query) {
    let df = 0;
    for (const c of all) if (c.tf.has(t)) df++;
    idf.set(t, Math.log(1 + (n - df + 0.5) / (df + 0.5)));
  }
  const titleTerms = stripped.documents.map((d) => termSet(d.title));
  for (const c of all) {
    let s = 0;
    for (const t of query) {
      const f = c.tf.get(t) ?? 0;
      const w = idf.get(t) ?? 0;
      if (f > 0) s += (w * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * c.len) / avgLen));
      if (titleTerms[c.docIndex]!.has(t)) s += 0.3 * w;
    }
    c.score = s;
  }

  const ranked = all.filter((c) => c.score > 0).sort((x, y) => y.score - x.score || x.order - y.order);
  const pool = ranked.length > 0 ? ranked : all.slice(0, Math.min(fallbackPages, maxPages));
  const chosen: Candidate[] = [];
  let chars = 0;
  for (const c of pool) {
    if (chosen.length >= maxPages) break;
    if (chosen.length > 0 && chars + c.page.text.length > maxChars) continue;
    chosen.push(c);
    chars += c.page.text.length;
  }

  // Rebuild documents: most relevant document first, pages in reading order.
  const best = new Map<number, number>();
  for (const c of chosen) best.set(c.docIndex, Math.max(best.get(c.docIndex) ?? -1, c.score));
  const docIndexes = [...best.keys()].sort((x, y) => best.get(y)! - best.get(x)! || x - y);
  const documents: DocContext[] = docIndexes.map((i) => {
    const doc = stripped.documents[i]!;
    const pages = chosen
      .filter((c) => c.docIndex === i)
      .map((c) => {
        // A single huge page can exceed the budget on its own: cut it rather than drop it.
        const text = c.page.text.length > maxChars ? c.page.text.slice(0, maxChars) : c.page.text;
        return { page: c.page.page, text };
      })
      .sort((x, y) => x.page - y.page);
    return { ...doc, pages };
  });
  return { ...stripped, documents };
}
