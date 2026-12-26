import type { DocumentType, Locale } from "@freedomscan/schema";
import type { IndexedDocument, LocalSearchHit, ParsedQuery } from "@freedomscan/core";

/** In-browser search for local mode (§8.8.4), all of it @freedomscan/core's: a server answers in the same way. */

export interface SearchOptions {
  /** A question in a sentence: any of its words counts. */
  semantic?: boolean;
  limit?: number;
  folderPrefix?: string;
  types?: DocumentType[];
  /** Whose numbers these are: "1.234" is more than a thousand in German. */
  locale?: Locale;
}

export async function parseQuery(q: string, locale?: Locale): Promise<ParsedQuery> {
  return (await import("@freedomscan/core")).parseSearchQuery(q, locale);
}

/** What finds all documents of a kind, as the reader would type it: "類型:收據", `type:"ID card"`. */
export async function typeQuery(type: DocumentType, word: string, label: string): Promise<string> {
  const typed = `${word}:${/[\s,]/.test(label) ? `"${label}"` : label}`;
  const read = await parseQuery(typed);
  return read.types.length === 1 && read.types[0] === type && !read.terms.length ? typed : `type:${type}`;
}

const today = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

export async function searchDocuments(docs: (IndexedDocument & { capturedAt?: string })[], q: string, opts: SearchOptions = {}): Promise<LocalSearchHit[]> {
  const core = await import("@freedomscan/core");
  const parsed = core.parseSearchQuery(q, opts.locale);
  const wanted = opts.types?.length ? docs.filter((d) => opts.types!.includes(d.type)) : docs;
  if (opts.semantic) {
    const sentence = core.readSentence(parsed, today());
    const inside = wanted.filter((d) => (!opts.folderPrefix || d.folder === opts.folderPrefix || d.folder.startsWith(`${opts.folderPrefix}/`)) && core.matchesFilters(d, parsed));
    const values = (d: IndexedDocument) => d.fields.map((f) => (Array.isArray(f.value) ? f.value.join(" ") : f.value === null || typeof f.value === "boolean" ? "" : String(f.value)));
    return core
      .answerSentence(sentence, inside, (d) => ({
        type: d.type,
        dates: [d.documentDate, d.capturedAt],
        title: core.searchFold(d.title),
        about: core.searchFold([d.folder, ...d.tags, ...values(d)].join("\n")),
        pages: d.pages.map((p) => core.searchFold(p.text)),
      }))
      .slice(0, opts.limit ?? 50)
      .map(({ doc, score }) => ({ id: doc.id, score, snippets: core.searchSnippets(doc.pages, sentence.words) }));
  }
  const index = new core.SearchIndex();
  for (const d of wanted) index.add(d);
  return index.search(parsed, { limit: opts.limit, folderPrefix: opts.folderPrefix, all: true });
}
