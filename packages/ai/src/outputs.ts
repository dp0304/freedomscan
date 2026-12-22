import { DocumentType as DocumentTypeSchema, type DocumentType } from "@freedomscan/schema";

/**
 * Parsers for the JSON-producing tasks. Model output is untrusted too: every parser copies only
 * whitelisted fields with the expected types, so e.g. an "answer" smuggled into a
 * split_questions result never reaches the app (§8.6: no answers, ever).
 */

/** First JSON object/array in the text (handles ```json fences and surrounding prose). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidates = fenced ? [fenced[1]!, text] : [text];
  for (const c of candidates) {
    const trimmed = c.trim();
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      /* look for an embedded value */
    }
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch !== "{" && ch !== "[") continue;
      const end = matchingBracket(trimmed, i);
      if (end < 0) continue;
      try {
        return JSON.parse(trimmed.slice(i, end + 1)) as unknown;
      } catch {
        /* keep scanning */
      }
    }
  }
  return undefined;
}

function matchingBracket(s: string, start: number): number {
  const open = s[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return i;
  }
  return -1;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const asString = (v: unknown, max = 2000): string | undefined =>
  typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : undefined;
const asStrings = (v: unknown, maxItems = 20, maxLen = 200): string[] =>
  Array.isArray(v) ? v.map((x) => asString(x, maxLen)).filter((x): x is string => !!x && x.trim() !== "").slice(0, maxItems) : [];

export interface SplitQuestion {
  number: string;
  page: number | null;
  text: string;
  subject?: string;
  knowledgePoints: string[];
}

/** Questions from a `split_questions` result. Only number/page/text/subject/knowledgePoints survive. */
export function parseSplitQuestions(text: string): SplitQuestion[] {
  const json = extractJson(text);
  const list = isObj(json) ? json.questions : json;
  if (!Array.isArray(list)) return [];
  const out: SplitQuestion[] = [];
  list.forEach((q, i) => {
    if (!isObj(q)) return;
    const body = asString(q.text, 10_000);
    if (!body || !body.trim()) return;
    const page = typeof q.page === "number" && Number.isInteger(q.page) && q.page >= 1 ? q.page : null;
    const item: SplitQuestion = {
      number: asString(q.number, 20) ?? String(i + 1),
      page,
      text: body.trim(),
      knowledgePoints: asStrings(q.knowledgePoints, 3),
    };
    const subject = asString(q.subject, 100);
    if (subject) item.subject = subject;
    out.push(item);
  });
  return out;
}

/** `classify` result → a known document type (falls back to "other" with confidence 0). */
export function parseClassification(text: string): { type: DocumentType; confidence: number } {
  const json = extractJson(text);
  if (isObj(json)) {
    const t = DocumentTypeSchema.safeParse(json.type);
    if (t.success) {
      const c = typeof json.confidence === "number" && Number.isFinite(json.confidence) ? Math.min(1, Math.max(0, json.confidence)) : 0.5;
      return { type: t.data, confidence: c };
    }
  }
  return { type: "other", confidence: 0 };
}

export interface OrganizationSuggestions {
  folders: { path: string; documentIds: string[]; reason?: string }[];
  rules: { name: string; description: string }[];
  duplicates: string[][];
  missing: string[];
}

/**
 * `suggest_organization` result. Document ids not in `knownIds` are removed (the model must not
 * invent documents). Suggestions are never applied automatically (§8.17: diff + confirm).
 */
export function parseOrganizationSuggestions(text: string, knownIds: Iterable<string>): OrganizationSuggestions {
  const known = new Set(knownIds);
  const json = extractJson(text);
  const res: OrganizationSuggestions = { folders: [], rules: [], duplicates: [], missing: [] };
  if (!isObj(json)) return res;
  const ids = (v: unknown) => asStrings(v, 500, 64).filter((id) => known.has(id));
  if (Array.isArray(json.folders)) {
    for (const f of json.folders) {
      if (!isObj(f)) continue;
      const path = asString(f.path, 200)?.trim();
      if (!path) continue;
      const entry: OrganizationSuggestions["folders"][number] = { path, documentIds: ids(f.documentIds) };
      const reason = asString(f.reason, 500);
      if (reason) entry.reason = reason;
      res.folders.push(entry);
    }
  }
  if (Array.isArray(json.rules)) {
    for (const r of json.rules) {
      if (!isObj(r)) continue;
      const name = asString(r.name, 100);
      const description = asString(r.description, 500);
      if (name && description) res.rules.push({ name, description });
    }
  }
  if (Array.isArray(json.duplicates)) {
    for (const group of json.duplicates) {
      const g = [...new Set(ids(group))];
      if (g.length >= 2) res.duplicates.push(g);
    }
  }
  res.missing = asStrings(json.missing, 50, 300);
  return res;
}
