/** Default folders (§7.3), filing rules and rule suggestions (§8.8.5). */
import {
  ALWAYS_CREATED_FOLDERS,
  SENSITIVE_FOLDER_KEYS,
  TYPE_DEFAULT_FOLDER,
  USE_CASE_FOLDERS,
  type CaptureMode,
  type DefaultFolderKey,
  type DocumentType,
  type FilingRule,
  type RuleCondition,
  type UseCase,
} from "@freedomscan/schema";
import type { MoveEvent, PlannedFolder, RuleSubject } from "./types.ts";
import { foldAccents, isCjk, isWordChar, safeNormalize, squash } from "./util/text.ts";
import { fnv1a32, hex32 } from "./util/hash.ts";

/** Capture modes that file into their own folder when the content is not otherwise recognized. */
const MODE_FOLDER: Partial<Record<CaptureMode, DefaultFolderKey>> = {
  kids_art: "family_artwork",
  old_photo: "family_shared",
};

/** Where to look when the preferred folder was not created (use case not chosen). */
const FALLBACK: Partial<Record<DefaultFolderKey, DefaultFolderKey[]>> = {
  finance_receipts: ["work_expense_receipts", "finance"],
  work_expense_receipts: ["finance_receipts", "work"],
  work_invoices: ["finance_bills", "finance", "work"],
  finance_bills: ["finance", "work_invoices"],
  finance_bank_statements: ["finance"],
  work_contracts: ["work", "home"],
  tax_year: ["tax", "finance"],
  insurance: ["finance", "home"],
  medical: ["home"],
  warranties: ["home"],
  id_photos: ["ids"],
  mistakes: ["study"],
  notes: ["study"],
  handouts: ["study"],
  family_artwork: ["family_shared"],
  applicants: ["packets"],
};

/**
 * Default folder for a document. `available` (optional) lists the folders that exist; when the
 * preferred one is missing, related folders are tried before falling back to the inbox.
 */
export function defaultFolderKeyFor(input: { type: DocumentType; mode?: CaptureMode; available?: Iterable<DefaultFolderKey> }): DefaultFolderKey | null {
  const modeFolder = input.mode && input.type === "other" ? MODE_FOLDER[input.mode] : undefined;
  const preferred = modeFolder ?? TYPE_DEFAULT_FOLDER[input.type] ?? null;
  if (!input.available || preferred === null) return preferred;
  const have = new Set(input.available);
  if (have.has(preferred)) return preferred;
  for (const alt of FALLBACK[preferred] ?? []) if (have.has(alt)) return alt;
  for (const spec of Object.values(USE_CASE_FOLDERS).flat()) if (spec.key === preferred && spec.parent && have.has(spec.parent)) return spec.parent;
  return have.has("inbox") ? "inbox" : null;
}

/** Folders to create for the chosen use cases (always: inbox + archive). Names are localized by callers via i18n. */
export function planDefaultFolders(uses: UseCase[], opts: { year: number }): PlannedFolder[] {
  const out = new Map<DefaultFolderKey, PlannedFolder>();
  const specs = [...ALWAYS_CREATED_FOLDERS, ...[...new Set(uses)].flatMap((u) => USE_CASE_FOLDERS[u] ?? [])];
  for (const s of specs) {
    const prev = out.get(s.key);
    const sensitive = !!s.sensitive || SENSITIVE_FOLDER_KEYS.has(s.key);
    if (prev) {
      prev.sensitive ||= sensitive;
      prev.shared ||= !!s.shared;
      continue;
    }
    const f: PlannedFolder = { key: s.key, parent: s.parent ?? null, sensitive, shared: !!s.shared, isYear: !!s.isYear };
    if (s.isYear) f.year = opts.year;
    out.set(s.key, f);
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

const fold = (s: string) => foldAccents(safeNormalize(s, "NFKC")).trim();

function lookup(subject: RuleSubject, field: string): unknown {
  switch (field) {
    case "type":
      return subject.type;
    case "title":
      return subject.title;
    case "text":
      return subject.text ?? "";
    case "folder":
    case "folderId":
      return subject.folderId;
    case "tag":
    case "tags":
      return subject.tags;
  }
  const key = field.replace(/^(?:field:|fields\.)/, "");
  return subject.fields.find((f) => f.key === key)?.value;
}

function asNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\s*-?\d+(?:\.\d+)?\s*$/.test(v)) return +v;
  return null;
}

function compareOne(actual: unknown, op: RuleCondition["op"], expected: RuleCondition["value"]): boolean {
  if (actual === undefined || actual === null) return op === "neq";
  if (typeof actual === "boolean" || typeof expected === "boolean") {
    const a = typeof actual === "boolean" ? actual : String(actual).toLowerCase() === "true";
    const e = typeof expected === "boolean" ? expected : String(expected).toLowerCase() === "true";
    return op === "eq" ? a === e : op === "neq" ? a !== e : false;
  }
  const an = asNumber(actual);
  const en = asNumber(expected);
  if (an !== null && en !== null && op !== "contains") {
    switch (op) {
      case "eq": return an === en;
      case "neq": return an !== en;
      case "gt": return an > en;
      case "gte": return an >= en;
      case "lt": return an < en;
      case "lte": return an <= en;
    }
  }
  const a = fold(String(actual));
  const e = fold(String(expected ?? ""));
  switch (op) {
    case "eq": return a === e;
    case "neq": return a !== e;
    case "contains": return e.length > 0 && a.includes(e);
    case "gt": return a > e;
    case "gte": return a >= e;
    case "lt": return a < e;
    case "lte": return a <= e;
  }
  return false;
}

export function conditionMatches(subject: RuleSubject, c: RuleCondition): boolean {
  const actual = lookup(subject, c.field);
  if (c.op === "exists") {
    const present = Array.isArray(actual) ? actual.length > 0 : actual !== undefined && actual !== null && actual !== "";
    return c.value === false ? !present : present;
  }
  if (Array.isArray(actual)) {
    if (c.op === "neq") return actual.every((x) => compareOne(x, "neq", c.value));
    return actual.some((x) => compareOne(x, c.op, c.value));
  }
  return compareOne(actual, c.op, c.value);
}

export function ruleMatches(subject: RuleSubject, rule: FilingRule): boolean {
  if (!rule.conditions.length) return false;
  return rule.match === "any" ? rule.conditions.some((c) => conditionMatches(subject, c)) : rule.conditions.every((c) => conditionMatches(subject, c));
}

/** First matching enabled rule by `order`, or null. */
export function evaluateRules(subject: RuleSubject, rules: FilingRule[]): FilingRule | null {
  const sorted = rules.map((r, i) => ({ r, i })).filter(({ r }) => r.enabled).sort((a, b) => a.r.order - b.r.order || a.i - b.i);
  for (const { r } of sorted) if (ruleMatches(subject, r)) return r;
  return null;
}

const PARTY_KEYS = ["vendor", "issuer", "institution", "bank", "employer", "insurer", "payer", "landlord", "company"];
const SUFFIX = /\b(?:inc|llc|ltd|limited|corp|corporation|co|company|gmbh|ag|sa|plc|wholesale|store|stores)\b\.?|株式会社|有限公司|股份有限公司|公司/g;

/** "COSTCO WHOLESALE #123" and "Costco" → "costco". */
export function normalizeVendor(s: string): string {
  const t = fold(s).toLowerCase().replace(/#\s*\d+/g, " ").replace(SUFFIX, " ");
  let out = "";
  for (const ch of t) out += ch === "&" || isWordChar(ch.codePointAt(0)!) || isCjk(ch.codePointAt(0)!) ? ch : " ";
  return squash(out);
}

function partyOf(subject: RuleSubject): { key: string; value: string; norm: string } | null {
  for (const key of PARTY_KEYS) {
    const v = subject.fields.find((f) => f.key === key)?.value;
    if (typeof v === "string" && v.trim()) {
      const norm = normalizeVendor(v);
      if (norm) return { key, value: v.trim(), norm };
    }
  }
  return null;
}

/** "You always move Costco receipts to Home — create a rule?" (§8.8.5). */
export function suggestRule(history: MoveEvent[], opts: { minOccurrences?: number; existing?: FilingRule[] } = {}): FilingRule | null {
  const min = Math.max(2, opts.minOccurrences ?? 3);
  const events = [...history].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  type Group = { type: DocumentType; party?: { key: string; value: string; norm: string }; moves: MoveEvent[] };
  const groups = new Map<string, Group>();
  for (const e of events) {
    const p = partyOf(e.subject);
    const k = `${e.subject.type}|${p?.norm ?? ""}`;
    const g = groups.get(k) ?? { type: e.subject.type, party: p ?? undefined, moves: [] };
    g.moves.push(e);
    groups.set(k, g);
  }
  let best: { group: Group; folder: string; count: number; last: string } | null = null;
  for (const g of groups.values()) {
    if (!g.party) continue;
    const counts = new Map<string, number>();
    for (const m of g.moves) counts.set(m.toFolderId, (counts.get(m.toFolderId) ?? 0) + 1);
    const lastFolder = g.moves[g.moves.length - 1]!.toFolderId;
    const count = counts.get(lastFolder) ?? 0;
    if (count < min || count / g.moves.length < 0.8) continue;
    const subject = g.moves[g.moves.length - 1]!.subject;
    const covered = (opts.existing ?? []).some((r) => r.enabled && r.action.moveToFolderId === lastFolder && ruleMatches(subject, r));
    if (covered) continue;
    const last = g.moves[g.moves.length - 1]!.at;
    if (!best || count > best.count || (count === best.count && last > best.last)) best = { group: g, folder: lastFolder, count, last };
  }
  if (!best) return null;
  const { group, folder } = best;
  const party = group.party!;
  const display = squash(party.value.replace(/#\s*\d+/g, " "));
  const conditions: RuleCondition[] = [
    { field: "type", op: "eq", value: group.type },
    { field: party.key, op: "contains", value: shortest(group.moves.map((m) => partyOf(m.subject)?.value ?? display), display) },
  ];
  const maxOrder = Math.max(-1, ...(opts.existing ?? []).map((r) => r.order));
  return {
    id: `rule_${hex32(fnv1a32(`${group.type}|${party.norm}|${folder}`))}`,
    name: `${display} · ${group.type}`,
    order: maxOrder + 1,
    enabled: true,
    match: "all",
    conditions,
    action: { moveToFolderId: folder },
  };
}

/** The common core of the vendor spellings seen ("Costco Wholesale #481", "COSTCO" → "Costco"). */
function shortest(values: string[], fallback: string): string {
  const norm = values.map((v) => fold(v).toLowerCase());
  const words = squash(values[values.length - 1] ?? fallback).split(" ");
  for (let n = 1; n <= words.length; n++) {
    const cand = words.slice(0, n).join(" ").replace(/[#,.]+$/, "");
    if (cand && norm.every((v) => v.includes(fold(cand).toLowerCase()))) return cand;
  }
  return fallback;
}
