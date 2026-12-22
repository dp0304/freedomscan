import type { Citation } from "@freedomscan/schema";
import { sentences, termSet } from "./text.ts";
import type { DocContext } from "./types.ts";

/**
 * Citations (§8.17: "answers always cite document + page; tap to open and highlight").
 * The model writes `[[doc:ID p.N]]`. We keep only references to documents AND pages that were
 * actually in the model's context, number them `[1]`, `[2]` … in order of first use (the same
 * document+page always gets the same number) and remove everything else, so the UI never shows
 * a source the model did not see. Each citation gets a best-effort `quote`: the sentence of the
 * cited page that best matches the claim, for highlighting.
 */

const BLOCK_RE = /\[\[([^[\]]{1,400})\]\]/g;
const REF_RE = /doc\s*[:：]\s*([^\s,;|\]]+)(?:[\s,;|]*(?:p(?:age|g)?\.?\s*)(\d+))?/gi;
const HAS_DOC = /doc\s*[:：]/i;
const QUOTE_MAX = 200;

interface DocIndex {
  title: string;
  pages: Map<number, string>;
  firstPage: number;
}

function indexDocs(docs: DocContext[]): Map<string, DocIndex> {
  const m = new Map<string, DocIndex>();
  for (const d of docs) {
    const entry = m.get(d.id) ?? { title: d.title, pages: new Map<number, string>(), firstPage: Number.POSITIVE_INFINITY };
    for (const p of d.pages) {
      const prev = entry.pages.get(p.page);
      entry.pages.set(p.page, prev ? `${prev}\n${p.text}` : p.text);
      entry.firstPage = Math.min(entry.firstPage, p.page);
    }
    m.set(d.id, entry);
  }
  return m;
}

/** The sentence of `pageText` sharing the most terms with `claim` (undefined if nothing useful). */
export function bestQuote(claim: string, pageText: string): string | undefined {
  const want = termSet(claim);
  if (want.size === 0) return undefined;
  let best: { s: string; score: number } | undefined;
  for (const s of sentences(pageText)) {
    if (s.length < 4) continue;
    let score = 0;
    for (const t of termSet(s)) if (want.has(t)) score++;
    if (score > 0 && (!best || score > best.score || (score === best.score && s.length < best.s.length))) best = { s, score };
  }
  if (!best) return undefined;
  const needed = want.size <= 2 ? 1 : 2;
  if (best.score < needed) return undefined;
  return best.s.length > QUOTE_MAX ? `${best.s.slice(0, QUOTE_MAX - 1)}…` : best.s;
}

export interface ParsedCitations {
  text: string;
  citations: Citation[];
  /** References removed because their document or page was not in context. */
  dropped: number;
}

/** Like `parseCitations`, plus how many references were dropped. */
export function parseCitationsDetailed(text: string, docs: DocContext[]): ParsedCitations {
  const index = indexDocs(docs);
  const citations: Citation[] = [];
  const numberOf = new Map<string, number>();
  let dropped = 0;
  let out = "";
  let last = 0;
  let claimStart = 0;

  for (const m of text.matchAll(BLOCK_RE)) {
    const inner = m[1]!;
    if (!HAS_DOC.test(inner)) continue;
    const start = m.index;
    const claim = sentences(text.slice(claimStart, start)).pop() ?? "";
    const numbers: number[] = [];
    for (const r of inner.matchAll(REF_RE)) {
      const id = r[1]!;
      const d = index.get(id);
      const page = r[2] !== undefined ? Number(r[2]) : d?.firstPage;
      if (!d || page === undefined || !d.pages.has(page)) {
        dropped++;
        continue;
      }
      const key = `${id}\u0000${page}`;
      let n = numberOf.get(key);
      if (n === undefined) {
        const c: Citation = { documentId: id, title: d.title, page };
        const quote = bestQuote(claim, d.pages.get(page)!);
        if (quote) c.quote = quote;
        citations.push(c);
        n = citations.length;
        numberOf.set(key, n);
      } else if (!citations[n - 1]!.quote) {
        const quote = bestQuote(claim, d.pages.get(page)!);
        if (quote) citations[n - 1]!.quote = quote;
      }
      if (!numbers.includes(n)) numbers.push(n);
    }
    let before = text.slice(last, start);
    const end = start + m[0].length;
    if (numbers.length === 0) {
      // Removing the marker: don't leave "word ." behind.
      const next = text.charAt(end);
      if (next === "" || /[\s.,;:!?。，、；：！？)]/u.test(next)) before = before.replace(/[ \t]+$/, "");
      out += before;
    } else {
      out += before + numbers.map((n) => `[${n}]`).join("");
    }
    last = end;
    claimStart = end;
  }
  out += text.slice(last);
  return { text: out, citations, dropped };
}

/** Extract `[[doc:<id> p.<n>]]`-style references, drop citations to documents not in context. */
export function parseCitations(text: string, docs: DocContext[]): { text: string; citations: Citation[] } {
  const { text: t, citations } = parseCitationsDetailed(text, docs);
  return { text: t, citations };
}

const NOT_FOUND_LINE = /^\s*(?:\*\*)?\s*NOT[_ ]FOUND\s*(?:\*\*)?\s*[:：.。\-–—]?\s*$/;
const NOT_FOUND_PREFIX = /^\s*(?:\*\*)?\s*NOT[_ ]FOUND\s*(?:\*\*)?\s*[:：.。\-–—]?\s*/;

/**
 * Detect the exact `NOT_FOUND` marker the prompts ask for (case-sensitive, so ordinary prose such
 * as "not found" is not mistaken for it) and remove it, keeping the model's explanation.
 */
export function detectNotFound(text: string): { notFound: boolean; text: string } {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim().length > 0);
  if (first >= 0 && NOT_FOUND_PREFIX.test(lines[first]!)) {
    lines[first] = lines[first]!.replace(NOT_FOUND_PREFIX, "");
    return { notFound: true, text: lines.join("\n").trim() };
  }
  const at = lines.findIndex((l) => NOT_FOUND_LINE.test(l));
  if (at >= 0) {
    lines.splice(at, 1);
    return { notFound: true, text: lines.join("\n").trim() };
  }
  return { notFound: false, text };
}
