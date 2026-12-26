import { DocumentType, type DocumentMeta, type Field, type FieldFilter } from "@freedomscan/schema";
import { answerSentence, documentTypeWords, findWord, matchesFilters, readSentence, searchText, type ParsedQuery, type Sentence } from "@freedomscan/core";
import type { AppDeps } from "../context.ts";
import { parseJson, type DocumentRow } from "../db/rows.ts";
import type { Db, Param } from "../db/db.ts";
import { sha256Hex } from "../util/crypto.ts";

/**
 * Index & search (§8.8.4). The index is a cache rebuilt from the PDFs' text + document.json:
 * `document_pages` holds page 0 (metadata line) and pages 1..n; an FTS5 trigram index mirrors the
 * folded text when SQLite supports it. Terms shorter than 3 characters (e.g. 2-char CJK words)
 * and servers without FTS5 use substring scans restricted to the caller's documents.
 *
 * What a query means is core's to say, as in the browser and on the phone: the same words find the same papers.
 */

/** Written without spaces: a line that ends in the middle of 違約金 doesn't end the word, nor does "合 計" on a receipt. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}ー]/u;
const GAPS = /(?<=[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}ー]) (?=[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}ー])/gu;

/** The text matching works on. */
export function normalizeForSearch(s: string): string {
  return searchText(s).replace(/\s+/g, " ").replace(GAPS, "");
}

/** A letter with all its signs, which are folded together: "ガ" may be カ or ｶ and a sign, a Korean syllable two or three letters. */
const LETTERS = /[\u1100-\u115f][\u1160-\u11a7][\u11a8-\u11ff]?|\P{M}[\p{M}\uff9e\uff9f]*|\p{M}+/gu;
interface Piece {
  text: string;
  space: boolean;
  unspaced: boolean;
}
/** The letters of a page are the same few hundred again and again. */
const folded = new Map<string, Piece[]>();
function piecesOf(letter: string): Piece[] {
  let pieces = folded.get(letter);
  if (!pieces) {
    pieces = [...searchText(letter)].map((c) => (/\s/.test(c) ? { text: " ", space: true, unspaced: false } : { text: c, space: false, unspaced: UNSPACED.test(c) }));
    if (folded.size > 20_000) folded.clear();
    folded.set(letter, pieces);
  }
  return pieces;
}

/** The same with a map from its offsets back to the original ones (for highlights). */
export function normWithMap(s: string): { norm: string; start: number[]; end: number[] } {
  const out: Piece[] = [];
  const start: number[] = [];
  const end: number[] = [];
  for (const { 0: letter, index: i } of s.matchAll(LETTERS)) {
    for (const p of piecesOf(letter)) {
      if (out.at(-1)?.space) {
        if (p.space) continue;
        if (p.unspaced && out.at(-2)?.unspaced) {
          out.pop();
          start.pop();
          end.pop();
        }
      }
      for (let k = 0; k < p.text.length; k++) {
        start.push(i);
        end.push(i + letter.length);
      }
      out.push(p);
    }
  }
  return { norm: out.map((p) => p.text).join(""), start, end };
}

export interface IndexInput {
  title: string;
  type: string;
  folderPath: string;
  tags: string[];
  fields: { key: string; value: unknown }[];
  pages: { page: number; text: string }[];
}

export function metadataLine(i: Omit<IndexInput, "pages">): string {
  const fieldValues = i.fields
    .map((f) => (Array.isArray(f.value) ? f.value.join(" ") : f.value === null || f.value === undefined ? "" : String(f.value)))
    .filter(Boolean);
  return [i.title, i.folderPath, i.tags.join(" "), ...fieldValues].join("\n");
}

/** What page 0 is found by: also by what this kind of paper is called, in every language. */
const metadataNorm = (text: string, type: string) => normalizeForSearch(`${text}\n${documentTypeWords(type as DocumentType)}`);

/** (Re)builds the index rows of one document. Call inside a transaction. */
export function indexDocument(deps: AppDeps, documentId: string, input: IndexInput): void {
  deps.db.run("DELETE FROM document_pages WHERE document_id = ?", documentId);
  const insert = (page: number, text: string, norm: string) =>
    deps.db.run("INSERT INTO document_pages (document_id, page, text, norm) VALUES (?, ?, ?, ?)", documentId, page, text, norm);
  const about = metadataLine(input);
  insert(0, about, metadataNorm(about, input.type));
  for (const p of input.pages) {
    if (!Number.isInteger(p.page) || p.page < 1) continue;
    const text = p.text.slice(0, 200_000);
    if (text.trim()) insert(p.page, text, normalizeForSearch(text));
  }
}

let folding: number | undefined;
/** A number that is another one whenever text is folded in another way or a kind of paper gets another name. */
function foldingVersion(): number {
  if (folding === undefined) {
    const all: string[] = DocumentType.options.map(documentTypeWords);
    for (let cp = 0xa0; cp < 0xffff; cp++) if (cp < 0xd800 || cp > 0xf8ff) all.push(String.fromCharCode(cp));
    folding = parseInt(sha256Hex(`${normalizeForSearch(all.join("|"))}|${normalizeForSearch("合 計 a  b")}`).slice(0, 7), 16) + 1;
  }
  return folding;
}

/**
 * The index is folded like the queries; after an update that folds differently nothing would be found any more. So the
 * database says how it was folded, and is folded again when that isn't today's way. Returns how many pages changed.
 */
export function refreshSearchIndex(db: Db): number {
  const version = foldingVersion();
  if (db.get<{ user_version: number }>("PRAGMA user_version")!.user_version === version) return 0;
  return db.tx(() => {
    let changed = 0;
    let last = -1;
    for (;;) {
      const rows = db.all<{ id: number; page: number; text: string; norm: string; type: string }>(
        "SELECT p.id, p.page, p.text, p.norm, d.type FROM document_pages p JOIN documents d ON d.id = p.document_id WHERE p.id > ? ORDER BY p.id LIMIT 200",
        last,
      );
      if (!rows.length) break;
      last = rows.at(-1)!.id;
      for (const r of rows) {
        const norm = r.page === 0 ? metadataNorm(r.text, r.type) : normalizeForSearch(r.text);
        if (norm === r.norm) continue;
        db.run("UPDATE document_pages SET norm = ? WHERE id = ?", norm, r.id);
        changed++;
      }
    }
    if (changed && db.fts) {
      db.exec("INSERT INTO search_fts(search_fts) VALUES('delete-all')");
      db.exec("INSERT INTO search_fts(rowid, norm) SELECT id, norm FROM document_pages");
    }
    db.exec(`PRAGMA user_version = ${version}`);
    return changed;
  });
}

/** A document without what the caller must not learn from it. */
export interface Cover {
  text(s: string): string;
  fields(fields: Field[]): Field[];
}

export interface SearchSpec {
  parsed: ParsedQuery;
  /** Where to look, and what these folders are called (`folder:`). */
  folders: readonly { id: string; path: string }[];
  types?: string[];
  extraFilters?: FieldFilter[];
  dateFrom?: string;
  dateTo?: string;
  /** A question in a sentence: any of its words counts. "Last month" goes by the day it is for who asks. */
  sentence?: { today: string };
  /** In these folders a document is found by its title only: a hit must not tell what is in it. */
  titlesOnly?: ReadonlySet<string>;
  /** Documents the caller must not learn of, not even by the number or the order of the others. */
  allow?: (row: DocumentRow) => boolean;
  /** Documents that are found, and shown, only by what is left of them under the cover: what is hidden could be guessed one digit at a time. */
  cover?: (row: DocumentRow) => Cover | null;
}

export interface ScoredDoc {
  row: DocumentRow;
  score: number;
  needles: string[];
}

export function needlesOf(parsed: ParsedQuery): string[] {
  return [...new Set([...parsed.terms, ...parsed.phrases].map((t) => normalizeForSearch(t).trim()).filter(Boolean))].slice(0, 16);
}

/** Words are found by their beginning ("rent" is not in "current"), numbers anywhere ("001" is in "INV2026-001"). */
const byBeginning = (needle: string) => /^\p{L}/u.test(needle) && !/\d/.test(needle);

/** Documents looked at for one query; the newest ones, if there are more. */
const MAX_CANDIDATES = 5000;

export function runSearch(deps: AppDeps, spec: SearchSpec): ScoredDoc[] {
  const { parsed } = spec;
  const paths = new Map(spec.folders.map((f) => [f.id, f.path]));
  const types = [spec.types, parsed.types].filter((t) => t?.length).reduce<string[] | undefined>((a, b) => (a ? a.filter((t) => b!.includes(t)) : b), undefined);
  if (!paths.size || types?.length === 0) return [];
  const condition: ParsedQuery = { ...parsed, types: [], filters: [...parsed.filters, ...(spec.extraFilters ?? [])] };
  const inside = condition.filters.length > 0 || condition.tags.length > 0;
  const excluded = (parsed.exclude ?? []).map((x) => normalizeForSearch(x).trim()).filter(Boolean);

  const covers = new Map<string, Cover | null>();
  const coverOf = (row: DocumentRow): Cover | null => {
    let cover = covers.get(row.id);
    if (cover === undefined) covers.set(row.id, (cover = spec.cover?.(row) ?? null));
    return cover;
  };
  const titleOf = (row: DocumentRow) => coverOf(row)?.text(row.title) ?? row.title;
  const tagsOf = (row: DocumentRow) => {
    const tags = parseJson<string[]>(row.tags, []);
    return coverOf(row) ? tags.map(coverOf(row)!.text) : tags;
  };
  const fieldsOf = (row: DocumentRow) => {
    const { fields } = JSON.parse(deps.db.get<{ meta: string }>("SELECT meta FROM document_versions WHERE document_id = ? AND number = ?", row.id, row.current_version)!.meta) as DocumentMeta;
    return coverOf(row)?.fields(fields) ?? fields;
  };
  const covered = new Map<string, { page: number; norm: string }[]>();
  const pagesOf = (row: DocumentRow) => {
    const cover = coverOf(row);
    if (!cover) return deps.db.all<{ page: number; norm: string }>("SELECT page, norm FROM document_pages WHERE document_id = ? ORDER BY page", row.id);
    let pages = covered.get(row.id);
    if (!pages) {
      const about = metadataLine({ title: titleOf(row), type: row.type, folderPath: paths.get(row.folder_id)!, tags: tagsOf(row), fields: fieldsOf(row) });
      const text = deps.db.all<{ page: number; text: string }>("SELECT page, text FROM document_pages WHERE document_id = ? AND page > 0 ORDER BY page", row.id);
      pages = [{ page: 0, norm: metadataNorm(about, row.type) }, ...text.map((p) => ({ page: p.page, norm: normalizeForSearch(cover.text(p.text)) }))];
      covered.set(row.id, pages);
    }
    return pages;
  };
  const has = (norm: string, needle: string) => (byBeginning(needle) ? findWord(norm, needle).length > 0 : norm.includes(needle));

  /** The documents that meet every condition and have all of the needles; with `any` one of them, or are of a kind in it. */
  const candidates = (needles: string[], closed: boolean, any?: readonly string[]): DocumentRow[] => {
    const folderIds = [...paths.keys()].filter((id) => !!spec.titlesOnly?.has(id) === closed);
    if (!folderIds.length || (closed && inside)) return [];
    const where = ["d.trashed_at IS NULL", `d.folder_id IN (${folderIds.map(() => "?").join(", ")})`];
    const params: Param[] = [...folderIds];
    if (types) {
      where.push(`d.type IN (${types.map(() => "?").join(", ")})`);
      params.push(...types);
    }
    if (spec.dateFrom) {
      where.push("d.document_date >= ?");
      params.push(spec.dateFrom);
    }
    if (spec.dateTo) {
      where.push("d.document_date <= ?");
      params.push(spec.dateTo);
    }
    if (!closed && needles.length) {
      const found = needles.map((n): string => {
        if (deps.db.fts && [...n].length >= 3) {
          params.push(`"${n.replace(/"/g, '""')}"`);
          return "d.id IN (SELECT p.document_id FROM search_fts JOIN document_pages p ON p.id = search_fts.rowid WHERE search_fts MATCH ?)";
        }
        params.push(n);
        return "EXISTS (SELECT 1 FROM document_pages p WHERE p.document_id = d.id AND instr(p.norm, ?) > 0)";
      });
      if (any?.length) {
        found.push(`d.type IN (${any.map(() => "?").join(", ")})`);
        params.push(...any);
      }
      where.push(`(${found.join(any ? " OR " : " AND ")})`);
    }
    const rows = deps.db.all<DocumentRow>(`SELECT d.* FROM documents d WHERE ${where.join(" AND ")} ORDER BY d.captured_at DESC LIMIT ${MAX_CANDIDATES}`, ...params);
    return rows.filter((row) => {
      if (spec.allow && !spec.allow(row)) return false;
      // The index knows what is under a cover: a document it found by that is none.
      const again = !closed && needles.length > 0 && coverOf(row) !== null;
      const texts = closed ? [normalizeForSearch(titleOf(row))] : again || excluded.length ? pagesOf(row).map((p) => p.norm) : [];
      if (closed && !needles.every((n) => has(texts[0]!, n))) return false;
      if (again) {
        const there = (n: string) => texts.some((text) => text.includes(n));
        if (!(any ? needles.some(there) || any.includes(row.type) : needles.every(there))) return false;
      }
      if (excluded.some((x) => texts.some((text) => has(text, x)))) return false;
      return matchesFilters(
        {
          id: row.id,
          title: inside ? titleOf(row) : row.title,
          type: row.type as DocumentType,
          folder: paths.get(row.folder_id)!,
          tags: inside ? tagsOf(row) : [],
          documentDate: row.document_date,
          fields: condition.filters.length ? fieldsOf(row) : [],
          pages: [],
        },
        condition,
      );
    });
  };

  const answer = (s: Sentence): ScoredDoc[] =>
    answerSentence(s, candidates(s.words, false, s.types), (row) => {
      const pages = pagesOf(row);
      return {
        type: row.type as DocumentType,
        dates: [row.document_date, row.captured_at],
        title: normalizeForSearch(titleOf(row)),
        about: pages.find((p) => p.page === 0)?.norm ?? "",
        pages: pages.filter((p) => p.page > 0).map((p) => p.norm),
      };
    }).map(({ doc, score }) => ({ row: doc, score, needles: s.words }));

  if (spec.sentence) {
    const s = readSentence(parsed, spec.sentence.today);
    return answer({ ...s, words: s.words.map((w) => normalizeForSearch(w).trim()).filter(Boolean).slice(0, 40) });
  }

  const needles = needlesOf(parsed);
  const rows = [...candidates(needles, false), ...candidates(needles, true)];
  if (!needles.length) return rows.sort((a, b) => (b.document_date ?? b.captured_at).localeCompare(a.document_date ?? a.captured_at)).map((row) => ({ row, score: 1, needles }));

  const scored = rows.map((row) => {
    const title = normalizeForSearch(titleOf(row));
    const pages = spec.titlesOnly?.has(row.folder_id) ? [] : pagesOf(row);
    let score = 0;
    let whole = true;
    for (const n of needles) {
      const inPages = pages.filter((p) => p.page > 0 && has(p.norm, n)).length;
      const hits = (has(title, n) ? 5 : 0) + (pages[0]?.page === 0 && has(pages[0].norm, n) ? 2 : 0) + Math.min(inPages, 5);
      if (!hits) whole = false;
      score += hits;
    }
    return { row, score, whole, needles };
  });
  // In the middle of a word only if there is nothing better: "vertrag" in "Mietvertrag".
  const whole = scored.filter((s) => s.whole);
  const found = (whole.length ? whole : scored).sort((a, b) => b.score - a.score || b.row.captured_at.localeCompare(a.row.captured_at));
  // No paper has all of the words: the ones with most of them.
  return found.length || needles.length < 2 ? found.map(({ row, score }) => ({ row, score, needles })) : answer({ types: [], words: needles });
}

const MARKS = 20;

/** Up to `max` page snippets (±70 chars) with highlight ranges relative to the snippet. */
export function snippetsFor(
  deps: AppDeps,
  documentId: string,
  needles: string[],
  max = 3,
  cover?: Cover | null,
): { page: number; text: string; highlights: [number, number][] }[] {
  if (!needles.length) return [];
  const pages = deps.db
    .all<{ page: number; text: string; norm: string }>("SELECT page, text, norm FROM document_pages WHERE document_id = ? AND page > 0 ORDER BY page", documentId)
    .map((p) => {
      const text = cover?.text(p.text) ?? p.text;
      return text === p.text ? p : { page: p.page, text, norm: normalizeForSearch(text) };
    })
    .filter((p) => needles.some((n) => p.norm.includes(n)));
  const look = (places: (norm: string, needle: string) => [number, number][]) => {
    const out: { page: number; text: string; highlights: [number, number][] }[] = [];
    for (const p of pages) {
      if (out.length >= max) break;
      const { norm, start, end } = normWithMap(p.text);
      const found = needles.flatMap((n) => places(norm, n)).sort((a, b) => a[0] - b[0]);
      if (!found.length) continue;
      const from = Math.max(0, start[found[0]![0]]! - 70);
      const to = Math.min(p.text.length, end[found[0]![0]]! + 110);
      const lead = from > 0 ? 1 : 0;
      const highlights: [number, number][] = [];
      for (const [a, b] of found) {
        const s = start[a]!;
        const e = end[b - 1]!;
        if (s < from || e > to || highlights.length >= MARKS) continue;
        const last = highlights.at(-1);
        if (last && s - from + lead <= last[1]) last[1] = Math.max(last[1], e - from + lead);
        else highlights.push([s - from + lead, e - from + lead]);
      }
      out.push({ page: p.page, text: (from > 0 ? "…" : "") + p.text.slice(from, to) + (to < p.text.length ? "…" : ""), highlights });
    }
    return out;
  };
  const anywhere = (norm: string, n: string) => {
    const at: [number, number][] = [];
    for (let i = norm.indexOf(n); i >= 0 && at.length < MARKS; i = norm.indexOf(n, i + n.length)) at.push([i, i + n.length]);
    return at;
  };
  const found = look((norm, n) => (byBeginning(n) ? findWord(norm, n) : anywhere(norm, n)));
  return found.length ? found : look(anywhere);
}
