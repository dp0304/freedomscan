import type { DocumentType } from "@freedomscan/schema";
import type { IndexedDocument, LocalSearchHit, ParsedQuery } from "@freedomscan/core";
import { isNotImplemented } from "../lib/errors.ts";
import { matchesFiltersLocal, parseSearchQueryLocal, type ParseOptions } from "../lib/searchSyntax.ts";

/**
 * In-browser search for local mode (§8.8.4). Uses @freedomscan/core's SearchIndex when it is
 * implemented; otherwise a simple scorer with the same result shape (snippets + highlights + page).
 */

const STOPWORDS = new Set(
  "a an and are as at be by for from has have i in is it its me my of on or the this to was were what when where which who with my our your last that all any find show documents document 的 了 和 在 是 我 有 這 这 那 嗎 吗 呢 份 張 张 個 个 去年 今年".split(" "),
);

export interface SearchOptions extends ParseOptions {
  semantic?: boolean;
  limit?: number;
  folderPrefix?: string;
  types?: DocumentType[];
  /** Localized label per type, so "receipts" / "收據" in a sentence matches a type. */
  typeWords?: Record<string, DocumentType>;
}

export async function parseQuery(q: string, opts: ParseOptions = {}): Promise<ParsedQuery> {
  try {
    const core = await import("@freedomscan/core");
    const parsed = core.parseSearchQuery(q);
    // Apply localized type aliases the shared parser doesn't know about.
    return parsed;
  } catch (e) {
    if (!isNotImplemented(e) && !(e instanceof TypeError)) throw e;
    return parseSearchQueryLocal(q, opts);
  }
}

function snippetFor(text: string, needles: string[]): { text: string; highlights: [number, number][] } | null {
  const lower = text.toLowerCase();
  let first = -1;
  let firstNeedle = "";
  for (const n of needles) {
    const i = lower.indexOf(n);
    if (i >= 0 && (first < 0 || i < first)) {
      first = i;
      firstNeedle = n;
    }
  }
  if (first < 0) return null;
  let start = Math.max(0, first - 60);
  let end = Math.min(text.length, first + firstNeedle.length + 90);
  if (start > 0) {
    const space = text.lastIndexOf(" ", first - 1);
    if (space > start - 20 && space >= 0) start = space + 1;
  }
  if (end < text.length) {
    const space = text.indexOf(" ", end);
    if (space > 0 && space - end < 20) end = space;
  }
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  const body = text.slice(start, end).replace(/\s+/g, " ");
  const snippet = prefix + body + suffix;
  const lowerSnippet = snippet.toLowerCase();
  const highlights: [number, number][] = [];
  for (const n of needles) {
    let from = 0;
    for (;;) {
      const i = lowerSnippet.indexOf(n, from);
      if (i < 0) break;
      highlights.push([i, i + n.length]);
      from = i + n.length;
    }
  }
  highlights.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const h of highlights) {
    const last = merged[merged.length - 1];
    if (last && h[0] <= last[1]) last[1] = Math.max(last[1], h[1]);
    else merged.push([h[0], h[1]]);
  }
  return { text: snippet, highlights: merged };
}

function fieldText(doc: IndexedDocument): string {
  return doc.fields
    .map((f) => (Array.isArray(f.value) ? f.value.join(" ") : f.value == null ? "" : String(f.value)))
    .join(" ")
    .toLowerCase();
}

export function scoreDocuments(docs: IndexedDocument[], parsed: ParsedQuery, opts: SearchOptions = {}): LocalSearchHit[] {
  const semantic = Boolean(opts.semantic);
  let needles = [...parsed.phrases.map((p) => p.toLowerCase()), ...parsed.terms.map((t) => t.toLowerCase())].filter(Boolean);
  const extraTypes = new Set<DocumentType>();
  if (semantic) {
    needles = needles.filter((n) => !STOPWORDS.has(n));
    for (const n of [...needles]) {
      const type = opts.typeWords?.[n] ?? opts.typeWords?.[n.replace(/s$/, "")];
      if (type) {
        extraTypes.add(type);
        needles = needles.filter((x) => x !== n);
      }
    }
  }
  const hits: LocalSearchHit[] = [];
  for (const doc of docs) {
    if (opts.folderPrefix && !doc.folder.startsWith(opts.folderPrefix)) continue;
    if (opts.types?.length && !opts.types.includes(doc.type)) continue;
    if (!matchesFiltersLocal(doc, parsed)) continue;
    if (extraTypes.size && !extraTypes.has(doc.type) && needles.length === 0) continue;
    let score = extraTypes.has(doc.type) ? 4 : 0;
    const title = doc.title.toLowerCase();
    const tags = doc.tags.join(" ").toLowerCase();
    const fields = fieldText(doc);
    const folder = doc.folder.toLowerCase();
    let matched = 0;
    const snippets: LocalSearchHit["snippets"] = [];
    for (const n of needles) {
      let found = false;
      if (title.includes(n)) {
        score += 6;
        found = true;
      }
      if (tags.includes(n)) {
        score += 3;
        found = true;
      }
      if (fields.includes(n)) {
        score += 3;
        found = true;
      }
      if (folder.includes(n)) {
        score += 1;
        found = true;
      }
      for (const p of doc.pages) {
        const count = p.text.toLowerCase().split(n).length - 1;
        if (count > 0) {
          score += Math.min(4, count);
          found = true;
        }
      }
      if (found) matched++;
    }
    if (needles.length) {
      if (semantic ? matched === 0 : matched < needles.length) continue;
      for (const p of doc.pages) {
        const s = snippetFor(p.text, needles);
        if (s) snippets.push({ page: p.page, ...s });
        if (snippets.length >= 3) break;
      }
    } else {
      score += 1;
    }
    hits.push({ id: doc.id, score: score + matched * 2, snippets });
  }
  hits.sort((a, b) => b.score - a.score);
  return opts.limit ? hits.slice(0, opts.limit) : hits;
}

export async function searchDocuments(docs: IndexedDocument[], q: string, opts: SearchOptions = {}): Promise<LocalSearchHit[]> {
  const parsed = await parseQuery(q, opts);
  if (!opts.semantic) {
    try {
      const core = await import("@freedomscan/core");
      const index = new core.SearchIndex();
      for (const d of docs) index.add(d);
      const hits = index.search(parsed, { limit: opts.limit, folderPrefix: opts.folderPrefix });
      return opts.types?.length ? hits.filter((h) => opts.types!.includes(docs.find((d) => d.id === h.id)!.type)) : hits;
    } catch (e) {
      if (!isNotImplemented(e) && !(e instanceof TypeError)) throw e;
    }
  }
  return scoreDocuments(docs, parsed, opts);
}
