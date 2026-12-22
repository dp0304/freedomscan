import { DocumentType, type FieldFilter, type Field } from "@freedomscan/schema";
import type { ParsedQuery, IndexedDocument } from "@freedomscan/core";

/**
 * One search box, three ways (§8.8.4). Local fallback for @freedomscan/core's
 * `parseSearchQuery` / `matchesFilters` with the same `ParsedQuery` shape:
 *   lease "notice period" type:receipt vendor:Costco amount>100 expires:2027 tag:tax #tax folder:Finance
 */

const TYPE_VALUES = new Set<string>(DocumentType.options);
const OPS = [">=", "<=", "!=", ">", "<", "="] as const;

/** Field-name aliases used by filters (`amount>100` matches total, amountDue, …). */
export const FIELD_ALIASES: Record<string, string[]> = {
  amount: ["amount", "total", "amountDue", "monthlyRent", "premium", "grossPay", "netPay", "closingBalance"],
  expires: ["expiryDate", "warrantyExpiry", "validUntil", "renewalDate", "endDate", "noticeDeadline", "dueDate", "returnBy"],
  date: ["date", "issueDate", "payDate", "purchaseDate", "effectiveDate", "startDate"],
  vendor: ["vendor", "issuer", "institution", "insurer", "employer", "payer", "landlord", "brand"],
  name: ["name", "holder", "insured"],
};

function tokenizeQuery(q: string): string[] {
  const tokens: string[] = [];
  const re = /(\S+?[:<>=!]+"[^"]*"?)|("[^"]*"?)|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) tokens.push(m[0]);
  return tokens;
}

function unquote(s: string): string {
  return s.replace(/^"/, "").replace(/"$/, "");
}

function toValue(raw: string): string | number {
  const v = unquote(raw);
  const n = Number(v.replace(/,/g, ""));
  return v !== "" && !Number.isNaN(n) && /^-?[\d.,]+$/.test(v) ? n : v;
}

export interface ParseOptions {
  /** Localized type names → type (e.g. { "收據": "receipt", "receipts": "receipt" }). */
  typeAliases?: Record<string, DocumentType>;
}

export function parseSearchQueryLocal(q: string, opts: ParseOptions = {}): ParsedQuery {
  const out: ParsedQuery = { text: "", terms: [], phrases: [], filters: [], types: [], folders: [], tags: [] };
  const words: string[] = [];
  for (const token of tokenizeQuery(q.trim())) {
    if (token.startsWith('"')) {
      const phrase = unquote(token).trim();
      if (phrase) out.phrases.push(phrase);
      continue;
    }
    if (token.startsWith("#") && token.length > 1) {
      out.tags.push(token.slice(1));
      continue;
    }
    const colon = /^([\p{L}\p{N}_-]+):(.+)$/u.exec(token);
    if (colon) {
      const key = colon[1]!.toLowerCase();
      const value = unquote(colon[2]!);
      if (key === "type") {
        const lower = value.toLowerCase();
        const alias = opts.typeAliases?.[lower] ?? opts.typeAliases?.[value];
        if (TYPE_VALUES.has(lower)) out.types.push(lower as DocumentType);
        else if (alias) out.types.push(alias);
        else words.push(value);
      } else if (key === "tag") out.tags.push(value);
      else if (key === "folder" || key === "in") out.folders.push(value);
      else out.filters.push({ key: colon[1]!, op: "~", value: toValue(value) });
      continue;
    }
    const cmp = /^([\p{L}\p{N}_-]+)(>=|<=|!=|>|<|=)(.+)$/u.exec(token);
    if (cmp && (OPS as readonly string[]).includes(cmp[2]!)) {
      out.filters.push({ key: cmp[1]!, op: cmp[2] as FieldFilter["op"], value: toValue(cmp[3]!) });
      continue;
    }
    words.push(token);
  }
  out.terms = words.map((w) => w.toLowerCase());
  out.text = words.join(" ");
  return out;
}

/** True when the query has any structure beyond free text. */
export function hasStructure(p: ParsedQuery): boolean {
  return p.filters.length + p.types.length + p.folders.length + p.tags.length + p.phrases.length > 0;
}

function fieldCandidates(doc: Pick<IndexedDocument, "fields" | "documentDate">, key: string): (string | number)[] {
  const keys = FIELD_ALIASES[key.toLowerCase()] ?? [key];
  const values: (string | number)[] = [];
  for (const f of doc.fields as Field[]) {
    if (!keys.some((k) => k.toLowerCase() === f.key.toLowerCase())) continue;
    if (typeof f.value === "string" || typeof f.value === "number") values.push(f.value);
    else if (Array.isArray(f.value)) values.push(...f.value);
  }
  if ((key === "date" || key === "documentDate") && doc.documentDate) values.push(doc.documentDate);
  return values;
}

function compare(actual: string | number, op: FieldFilter["op"], expected: string | number): boolean {
  if (op === "~") return String(actual).toLowerCase().includes(String(expected).toLowerCase());
  const bothNumbers = typeof expected === "number" && (typeof actual === "number" || !Number.isNaN(Number(actual)));
  const a = bothNumbers ? Number(actual) : String(actual).toLowerCase();
  const e = bothNumbers ? Number(expected) : String(expected).toLowerCase();
  switch (op) {
    case "=":
      return a === e;
    case "!=":
      return a !== e;
    case ">":
      return a > e;
    case ">=":
      return a >= e;
    case "<":
      return a < e;
    case "<=":
      return a <= e;
    default:
      return false;
  }
}

export function matchesFiltersLocal(doc: IndexedDocument, q: ParsedQuery): boolean {
  if (q.types.length && !q.types.includes(doc.type)) return false;
  for (const tag of q.tags) if (!doc.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return false;
  for (const folder of q.folders) if (!doc.folder.toLowerCase().includes(folder.toLowerCase())) return false;
  for (const f of q.filters) {
    const values = fieldCandidates(doc, f.key);
    if (f.op === "!=") {
      if (values.some((v) => !compare(v, "!=", f.value) === true)) return false;
      continue;
    }
    if (!values.some((v) => compare(v, f.op, f.value))) return false;
  }
  return true;
}
