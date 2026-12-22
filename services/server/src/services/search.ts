import type { FieldFilter } from "@freedomscan/schema";
import type { ParsedQuery } from "@freedomscan/core";
import type { AppDeps } from "../context.ts";
import type { DocumentRow } from "../db/rows.ts";
import type { Param } from "../db/db.ts";

/**
 * Index & search (§8.8.4). The index is a cache rebuilt from the PDFs' text + document.json:
 * `document_pages` holds page 0 (metadata line) and pages 1..n; an FTS5 trigram index mirrors the
 * normalized text when SQLite supports it. Terms shorter than 3 characters (e.g. 2-char CJK words)
 * and servers without FTS5 use substring scans restricted to the caller's documents.
 */

function normChar(ch: string): string {
  return ch.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").normalize("NFC");
}

/** Lowercase, accent-folded, width-folded (NFKD) text used for matching. */
export function normalizeForSearch(s: string): string {
  return s.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").normalize("NFC");
}

/** Normalized text plus a map from normalized offsets back to original offsets (for highlights). */
function normWithMap(s: string): { norm: string; start: number[]; end: number[] } {
  let norm = "";
  const start: number[] = [];
  const end: number[] = [];
  let i = 0;
  for (const ch of s) {
    const n = normChar(ch);
    for (let k = 0; k < n.length; k++) {
      start.push(i);
      end.push(i + ch.length);
    }
    norm += n;
    i += ch.length;
  }
  return { norm, start, end };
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
  return [i.title, i.folderPath, i.tags.join(" "), i.type.replace(/_/g, " "), ...fieldValues].join("\n");
}

/** (Re)builds the index rows of one document. Call inside a transaction. */
export function indexDocument(deps: AppDeps, documentId: string, input: IndexInput): void {
  deps.db.run("DELETE FROM document_pages WHERE document_id = ?", documentId);
  const insert = (page: number, text: string) =>
    deps.db.run("INSERT INTO document_pages (document_id, page, text, norm) VALUES (?, ?, ?, ?)", documentId, page, text, normalizeForSearch(text));
  insert(0, metadataLine(input));
  for (const p of input.pages) {
    if (!Number.isInteger(p.page) || p.page < 1) continue;
    const text = p.text.slice(0, 200_000);
    if (text.trim()) insert(p.page, text);
  }
}

const EXPIRY_FIELDS = ["expiryDate", "validUntil", "warrantyExpiry", "renewalDate", "passportExpiry", "driversLicenseExpiry", "endDate"];
const MONEY_FIELDS = ["amount", "total", "amountDue", "netPay", "grossPay", "premium", "monthlyRent", "closingBalance", "tax"];
const DATE_PREFIX = /^\d{4}(-\d{2}(-\d{2})?)?$/;

function fieldCondition(f: FieldFilter): { sql: string; params: Param[] } | null {
  const key = f.key;
  const lk = key.toLowerCase();
  const raw = f.value;
  const str = String(raw).trim();
  if (!str) return null;

  // Date-ish comparisons (document date or expiry aliases).
  const dateCmp = (col: string): { sql: string; params: Param[] } => {
    if (!DATE_PREFIX.test(str)) return { sql: `instr(lower(${col}), lower(?)) > 0`, params: [str] };
    switch (f.op) {
      case "=":
      case "~":
        return { sql: `${col} LIKE ?`, params: [`${str}%`] };
      case "!=":
        return { sql: `(${col} IS NULL OR ${col} NOT LIKE ?)`, params: [`${str}%`] };
      case ">":
        return { sql: `${col} > ?`, params: [`${str}-99`] };
      case ">=":
        return { sql: `${col} >= ?`, params: [str] };
      case "<":
        return { sql: `${col} < ?`, params: [str] };
      case "<=":
        return { sql: `${col} <= ?`, params: [`${str}-99`] };
    }
  };

  if (lk === "date" || lk === "documentdate") {
    const c = dateCmp("d.document_date");
    return c;
  }
  if (lk === "title") {
    return f.op === "!="
      ? { sql: "lower(d.title) != lower(?)", params: [str] }
      : f.op === "="
        ? { sql: "lower(d.title) = lower(?)", params: [str] }
        : { sql: "instr(lower(d.title), lower(?)) > 0", params: [str] };
  }

  const keys = lk === "expires" || lk === "expiry" ? EXPIRY_FIELDS : lk === "amount" ? MONEY_FIELDS : [key];
  const keySql = `lower(f.key) IN (${keys.map(() => "lower(?)").join(", ")})`;
  const num = typeof raw === "number" ? raw : Number(str);
  let cond: { sql: string; params: Param[] };
  if (DATE_PREFIX.test(str) && (lk === "expires" || lk === "expiry" || /date|expiry|until|deadline/i.test(key))) {
    cond = dateCmp("f.value_date");
  } else if (Number.isFinite(num) && f.op !== "~") {
    const op = f.op === "=" ? "=" : f.op;
    cond = { sql: `f.value_num ${op} ?`, params: [num] };
  } else if (f.op === "=") cond = { sql: "lower(f.value_text) = lower(?)", params: [str] };
  else if (f.op === "!=") cond = { sql: "lower(f.value_text) != lower(?)", params: [str] };
  else cond = { sql: "instr(lower(f.value_text), lower(?)) > 0", params: [str] };
  return {
    sql: `EXISTS (SELECT 1 FROM document_fields f WHERE f.document_id = d.id AND ${keySql} AND ${cond.sql})`,
    params: [...keys, ...cond.params],
  };
}

export interface SearchSpec {
  parsed: ParsedQuery;
  folderIds: string[];
  types?: string[];
  extraFilters?: FieldFilter[];
  dateFrom?: string;
  dateTo?: string;
  maxCandidates?: number;
}

export interface ScoredDoc {
  row: DocumentRow;
  score: number;
  needles: string[];
}

export function needlesOf(parsed: ParsedQuery): string[] {
  return [...new Set([...parsed.terms, ...parsed.phrases].map((t) => normalizeForSearch(t.trim())).filter((t) => t.length > 0))].slice(0, 16);
}

export function runSearch(deps: AppDeps, spec: SearchSpec): ScoredDoc[] {
  if (!spec.folderIds.length) return [];
  const where: string[] = ["d.trashed_at IS NULL", `d.folder_id IN (${spec.folderIds.map(() => "?").join(", ")})`];
  const params: Param[] = [...spec.folderIds];
  const types = [...new Set([...(spec.types ?? []), ...spec.parsed.types])];
  if (types.length) {
    where.push(`d.type IN (${types.map(() => "?").join(", ")})`);
    params.push(...types);
  }
  for (const tag of spec.parsed.tags) {
    where.push("EXISTS (SELECT 1 FROM document_tags t WHERE t.document_id = d.id AND lower(t.tag) = lower(?))");
    params.push(tag);
  }
  for (const f of [...spec.parsed.filters, ...(spec.extraFilters ?? [])]) {
    const c = fieldCondition(f);
    if (!c) continue;
    where.push(c.sql);
    params.push(...c.params);
  }
  if (spec.dateFrom) {
    where.push("d.document_date >= ?");
    params.push(spec.dateFrom);
  }
  if (spec.dateTo) {
    where.push("d.document_date <= ?");
    params.push(spec.dateTo);
  }
  const needles = needlesOf(spec.parsed);
  for (const n of needles) {
    if (deps.db.fts && [...n].length >= 3) {
      where.push(
        "d.id IN (SELECT p.document_id FROM search_fts JOIN document_pages p ON p.id = search_fts.rowid WHERE search_fts MATCH ?)",
      );
      params.push(`"${n.replace(/"/g, '""')}"`);
    } else {
      where.push("EXISTS (SELECT 1 FROM document_pages p WHERE p.document_id = d.id AND instr(p.norm, ?) > 0)");
      params.push(n);
    }
  }
  const rows = deps.db.all<DocumentRow>(
    `SELECT d.* FROM documents d WHERE ${where.join(" AND ")} ORDER BY d.captured_at DESC LIMIT ${spec.maxCandidates ?? 1000}`,
    ...params,
  );
  if (!needles.length) return rows.map((row) => ({ row, score: 1, needles }));

  const scored = rows.map((row) => {
    const pages = deps.db.all<{ page: number; norm: string }>("SELECT page, norm FROM document_pages WHERE document_id = ?", row.id);
    const title = normalizeForSearch(row.title);
    let score = 0;
    for (const n of needles) {
      if (title.includes(n)) score += 5;
      let pageHits = 0;
      for (const p of pages) {
        if (!p.norm.includes(n)) continue;
        if (p.page === 0) score += 2;
        else pageHits++;
      }
      score += Math.min(pageHits, 5);
    }
    return { row, score, needles };
  });
  return scored.sort((a, b) => b.score - a.score || b.row.captured_at.localeCompare(a.row.captured_at));
}

/** Up to `max` page snippets (±70 chars) with highlight ranges relative to the snippet. */
export function snippetsFor(
  deps: AppDeps,
  documentId: string,
  needles: string[],
  max = 3,
): { page: number; text: string; highlights: [number, number][] }[] {
  if (!needles.length) return [];
  const out: { page: number; text: string; highlights: [number, number][] }[] = [];
  const pages = deps.db.all<{ page: number; text: string }>(
    "SELECT page, text FROM document_pages WHERE document_id = ? AND page > 0 ORDER BY page",
    documentId,
  );
  for (const p of pages) {
    if (out.length >= max) break;
    const { norm, start, end } = normWithMap(p.text);
    let first = -1;
    for (const n of needles) {
      const i = norm.indexOf(n);
      if (i >= 0 && (first < 0 || i < first)) first = i;
    }
    if (first < 0) continue;
    const from = Math.max(0, start[first]! - 70);
    const to = Math.min(p.text.length, (end[Math.min(first + 1, end.length - 1)] ?? p.text.length) + 110);
    const text = p.text.slice(from, to);
    const highlights: [number, number][] = [];
    for (const n of needles) {
      let i = norm.indexOf(n);
      while (i >= 0 && highlights.length < 20) {
        const s = start[i]!;
        const e = end[i + n.length - 1]!;
        if (s >= from && e <= to) highlights.push([s - from, e - from]);
        i = norm.indexOf(n, i + n.length);
      }
    }
    highlights.sort((a, b) => a[0] - b[0]);
    out.push({ page: p.page, text: (from > 0 ? "…" : "") + text + (to < p.text.length ? "…" : ""), highlights: from > 0 ? highlights.map(([a, b]) => [a + 1, b + 1]) : highlights });
  }
  return out;
}
