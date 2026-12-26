/** Default folders (§7.3), filing rules and rule suggestions (§8.8.5). */
import {
  ALWAYS_CREATED_FOLDERS,
  DOCUMENT_FIELDS,
  SENSITIVE_FOLDER_KEYS,
  TYPE_DEFAULT_FOLDER,
  USE_CASE_FOLDERS,
  type CaptureMode,
  type DefaultFolderKey,
  type DocumentType,
  type FilingRule,
  type RuleCondition,
  type Sensitivity,
  type UseCase,
} from "@freedomscan/schema";
import type { MoveEvent, PlannedFolder, RuleSubject } from "./types.ts";
import { commonNames, isCompany, isName, personMatches, plainName, sameSender, senderKey, senderMatches, TextToFind } from "./senders.ts";
import { foldAccents, safeNormalize } from "./util/text.ts";
import { fnv1a32, hex32 } from "./util/hash.ts";

export { normalizeVendor } from "./senders.ts";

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

/**
 * What a condition can ask for besides a single value of the paper (`vendor`, `dueDate` …), so that one condition fits every
 * kind of paper. A condition names several things at once with "|" between them; one of them is enough.
 *
 * - `type`    "receipt|invoice"
 * - `party`   whom the paper comes from: the shop, the sender, the bank, whatever the kind calls it. Every spelling fits.
 * - `person`  whose paper it is: the name on a card, the insured, the recipient.
 * - `amount`  the sum that counts on this kind of paper, from "50..200", "50.." or "..200"; or `gte`, `lte` and the like.
 * - `text`    words of the title or the text.
 */
const PARTY_KEYS = ["vendor", "issuer", "institution", "bank", "employer", "insurer", "payer", "landlord", "company", "sender", "purchasePlace", "brand", "parties"];
const PERSON_KEYS = ["name", "holder", "insured", "recipient"];
const AMOUNT_KEYS = ["total", "amount", "amountDue", "netPay", "grossPay", "monthlyRent", "premium", "closingBalance"];

const fold = (s: string) => foldAccents(safeNormalize(s, "NFKC")).trim();
const keyOf = (field: string) => field.replace(/^(?:field:|fields\.)/, "");
const oneOf = (value: RuleCondition["value"]): string[] => String(value ?? "").split("|").map((s) => s.trim()).filter(Boolean);

function namesIn(subject: RuleSubject, keys: readonly string[]): string[] {
  return keys.flatMap((key) => {
    const v = subject.fields.find((f) => f.key === key)?.value;
    return (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && x.trim() !== "");
  });
}

/** Whom a paper comes from; null when nothing on it says so. Of two parties of a contract nobody can tell which one is the other. */
export function senderOf(subject: Pick<RuleSubject, "type" | "fields">): string | null {
  return namesIn(subject as RuleSubject, PARTY_KEYS.filter((k) => k !== "parties")).find(isName)?.trim() ?? null;
}

/** The names a rule may look at. Where a shop should stand and none could be read, the title may still say it ("Uber 機場"). */
function sendersIn(subject: RuleSubject): string[] {
  const names = namesIn(subject, PARTY_KEYS);
  return names.length > 0 || !DOCUMENT_FIELDS[subject.type].some((f) => PARTY_KEYS.includes(f.key)) ? names : [subject.title];
}

/** Whose paper it is. A business card names a stranger. */
export const peopleOf = (subject: Pick<RuleSubject, "type" | "fields">): string[] => (subject.type === "business_card" ? [] : namesIn(subject as RuleSubject, PERSON_KEYS).filter(isName));

/** A name to choose, and on how many papers it stands. */
export interface KnownName {
  name: string;
  count: number;
  /** How the papers spell it besides. */
  also?: string[];
}
const mostFirst = (names: KnownName[]): KnownName[] => names.sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));

/** Whom these papers come from: one name for all spellings of one. */
export function knownSenders(papers: readonly Pick<RuleSubject, "type" | "fields">[]): KnownName[] {
  const groups = new Map<string, string[]>();
  for (const p of papers) {
    const name = senderOf(p);
    if (name === null) continue;
    const g = groups.get(senderKey(name));
    if (g) g.push(name);
    else groups.set(senderKey(name), [name]);
  }
  return mostFirst(
    [...groups.values()].map((all) => {
      const name = commonNames(all)[0] ?? all[0]!;
      const also = [...new Set(all.map(plainName))].filter((n) => n !== name);
      return { name, count: all.length, ...(also.length ? { also } : {}) };
    }),
  );
}

/** Whose papers these are: `own` first (the people of the ID wallet). A company that stands on a single one is somebody the paper only speaks of. */
export function knownPeople(papers: readonly Pick<RuleSubject, "type" | "fields">[], own: readonly string[] = []): KnownName[] {
  const out: KnownName[] = [];
  const add = (name: string, count: number) => {
    const same = out.find((k) => personMatches(k.name, name) || personMatches(name, k.name));
    if (same) same.count += count;
    else out.push({ name, count });
  };
  for (const name of own) if (isName(name)) add(name.trim(), 0);
  const owned = out.length;
  for (const p of papers) for (const name of new Set(peopleOf(p))) add(name.trim(), 1);
  return [...out.slice(0, owned), ...mostFirst(out.slice(owned).filter((k) => k.count > 1 || !isCompany(k.name)))];
}

/** The sum that counts on it. */
export function amountOf(subject: Pick<RuleSubject, "fields">): number | null {
  for (const key of AMOUNT_KEYS) {
    const n = asNumber(subject.fields.find((f) => f.key === key)?.value);
    if (n !== null) return n;
  }
  return null;
}

const words = new WeakMap<RuleSubject, TextToFind>();
/** Every rule looks into the same text. */
function textOf(subject: RuleSubject): TextToFind {
  let t = words.get(subject);
  if (!t) {
    t = new TextToFind(`${subject.title}\n${subject.text ?? ""}`);
    words.set(subject, t);
  }
  return t;
}

const RANGE = /^\s*(-?\d+(?:\.\d+)?)?\s*\.\.\s*(-?\d+(?:\.\d+)?)?\s*$/;

/** The conditions that ask in terms of a paper; null for those about a single value. */
function asks(subject: RuleSubject, c: RuleCondition): boolean | null {
  if (c.op !== "eq" && c.op !== "contains") return null;
  switch (keyOf(c.field)) {
    case "type":
      return oneOf(c.value).includes(subject.type);
    case "party":
      return sendersIn(subject).some((have) => oneOf(c.value).some((want) => senderMatches(have, want)));
    case "person":
      return peopleOf(subject).some((have) => oneOf(c.value).some((want) => personMatches(have, want)));
    case "text":
      return oneOf(c.value).some((want) => textOf(subject).has(want));
    case "amount": {
      const range = RANGE.exec(String(c.value ?? ""));
      const n = amountOf(subject);
      if (!range) return null;
      return n !== null && (range[1] === undefined || n >= +range[1]) && (range[2] === undefined || n <= +range[2]);
    }
  }
  return null;
}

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
    case "party":
      return namesIn(subject, PARTY_KEYS);
    case "person":
      return peopleOf(subject);
    case "amount":
      return amountOf(subject);
  }
  return subject.fields.find((f) => f.key === keyOf(field))?.value;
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
  const asked = asks(subject, c);
  if (asked !== null) return asked;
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

/** The order rules are asked in. */
export const rulesInOrder = (rules: readonly FilingRule[]): FilingRule[] => rules.map((r, i) => ({ r, i })).sort((a, b) => a.r.order - b.r.order || a.i - b.i).map(({ r }) => r);

/** First matching enabled rule by `order`, or null. */
export function evaluateRules(subject: RuleSubject, rules: FilingRule[]): FilingRule | null {
  return rulesInOrder(rules).find((r) => r.enabled && ruleMatches(subject, r)) ?? null;
}

/** What a rule makes of a new paper. `there`: whether a folder is still there and papers may go into it. */
export function applyRule<T extends { title: string; folderId: string; tags?: string[] | undefined; sensitivity?: Sensitivity | undefined }>(paper: T, { action }: Pick<FilingRule, "action">, there: (folderId: string) => boolean): T {
  return {
    ...paper,
    ...(action.moveToFolderId && there(action.moveToFolderId) ? { folderId: action.moveToFolderId } : {}),
    ...(action.addTags?.length ? { tags: [...new Set([...(paper.tags ?? []), ...action.addTags])] } : {}),
    ...(action.rename ? { title: action.rename } : {}),
    ...(action.setSensitivity ? { sensitivity: action.setSensitivity } : {}),
  };
}

// ---------------------------------------------------------------------------
// What people see of a rule: the lines of a form (the sentence made from them: filing-words.ts)
// ---------------------------------------------------------------------------

/** What a rule asks for. Every line that is filled in is one condition. */
export interface RuleAsks {
  kinds: DocumentType[];
  senders: string[];
  words: string[];
  people: string[];
  /** The amount, in whatever currency stands on the paper. */
  from: number | null;
  to: number | null;
  /** Conditions that were made over the API and have no line: they are kept as they are. */
  others: RuleCondition[];
}

export const NOTHING_ASKED: RuleAsks = { kinds: [], senders: [], words: [], people: [], from: null, to: null, others: [] };

export function ruleAsks(rule: Pick<FilingRule, "conditions" | "match">): RuleAsks {
  const out: RuleAsks = { kinds: [], senders: [], words: [], people: [], from: null, to: null, others: [] };
  // A second condition of the same sort is one more way in ("any"), or has to be true as well and has no line of its own.
  const add = <T>(list: T[], more: T[], c: RuleCondition) => {
    if (list.length > 0 && rule.match === "all") out.others.push(c);
    else for (const x of more) if (!list.includes(x)) list.push(x);
  };
  for (const c of rule.conditions) {
    const key = keyOf(c.field);
    const equal = c.op === "eq" || c.op === "contains";
    const range = key === "amount" && equal ? RANGE.exec(String(c.value ?? "")) : null;
    const n = asNumber(c.value);
    if (key === "type" && equal) add(out.kinds, oneOf(c.value) as DocumentType[], c);
    else if ((key === "party" || PARTY_KEYS.includes(key)) && equal && typeof c.value === "string") add(out.senders, oneOf(c.value), c);
    else if (key === "person" && equal) add(out.people, oneOf(c.value), c);
    else if ((key === "text" || key === "title") && equal) add(out.words, oneOf(c.value), c);
    else if (range && out.from === null && out.to === null) [out.from, out.to] = [range[1] === undefined ? null : +range[1], range[2] === undefined ? null : +range[2]];
    else if (AMOUNT_KEYS.includes(key) && rule.match === "all" && n !== null && c.op === "gte" && out.from === null) out.from = n;
    else if (AMOUNT_KEYS.includes(key) && rule.match === "all" && n !== null && c.op === "lte" && out.to === null) out.to = n;
    else out.others.push(c);
  }
  return out;
}

/** The other way round. Empty when nothing was asked for: that is no rule. */
export function ruleConditions(a: RuleAsks): RuleCondition[] {
  const list = (values: readonly string[]) => values.map((v) => v.replace(/\|/g, " ").trim()).filter(Boolean).join("|");
  const out: RuleCondition[] = [];
  if (a.kinds.length > 0) out.push({ field: "type", op: "eq", value: list(a.kinds) });
  if (list(a.senders)) out.push({ field: "party", op: "contains", value: list(a.senders) });
  if (list(a.words)) out.push({ field: "text", op: "contains", value: list(a.words) });
  if (a.from !== null || a.to !== null) out.push({ field: "amount", op: "eq", value: `${a.from ?? ""}..${a.to ?? ""}` });
  if (list(a.people)) out.push({ field: "person", op: "contains", value: list(a.people) });
  return [...out, ...a.others];
}

/**
 * The rules with a new one at its place: before those that ask for less. Somebody who has "receipts" and then says
 * "receipts from Costco" means the exception, and the other way round the general case.
 */
export function withNewRule(rules: readonly FilingRule[], rule: FilingRule): FilingRule[] {
  const weight = (r: FilingRule) => (r.match === "any" ? 1 : r.conditions.length);
  const list = rulesInOrder(rules.filter((r) => r.id !== rule.id));
  const at = list.findIndex((r) => weight(r) <= weight(rule));
  list.splice(at < 0 ? list.length : at, 0, rule);
  return list.map((r, order) => (r.order === order ? r : { ...r, order }));
}

// ---------------------------------------------------------------------------
// Rules the app proposes (§8.8.5)
// ---------------------------------------------------------------------------

export interface FiledByHand extends MoveEvent {
  /** The document: whoever moves it three times has still filed one. */
  id?: string;
}

/** A rule that would have filed these papers there: by their kinds and, where they say so, whom they come from. */
export function ruleLike(papers: readonly Pick<RuleSubject, "type" | "fields">[], toFolderId: string): FilingRule | null {
  // "Other" is what the app does not know, not a kind to go by.
  const kinds = papers.some((p) => p.type === "other") ? [] : [...new Set(papers.map((p) => p.type))];
  const senders = commonNames(papers.map(senderOf).filter((s): s is string => s !== null));
  const conditions = ruleConditions({ ...NOTHING_ASKED, kinds, senders });
  if (conditions.length === 0) return null;
  return {
    id: `rule_${hex32(fnv1a32(`${kinds.join("|")}|${senders.map(senderKey).join("|")}|${toFolderId}`))}`,
    name: [...senders, ...kinds].join(" · "),
    order: 0,
    enabled: true,
    match: "all",
    conditions,
    action: { moveToFolderId: toFolderId },
  };
}

/** What a proposal is about. After "no" the same one is not made again; it may change its wording meanwhile. */
export function proposalKey(rule: Pick<FilingRule, "conditions" | "match" | "action">): string {
  const a = ruleAsks(rule);
  return [[...a.kinds].sort().join(","), a.senders.map(senderKey).sort().join(","), rule.action.moveToFolderId ?? ""].join("|");
}

/**
 * "You always move Costco receipts to Home — create a rule?" (§8.8.5). Papers of one sender and kind, those of one sender
 * whatever they are, or those of a kind that names no sender, all put into the same folder by hand. With `latest` only
 * what the last move is about: that is the moment to ask.
 */
export function suggestRule(history: FiledByHand[], opts: { minOccurrences?: number; existing?: FilingRule[]; declined?: readonly string[]; latest?: boolean } = {}): FilingRule | null {
  const min = Math.max(2, opts.minOccurrences ?? 3);
  const byTime = [...history].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  // The last word about each document.
  const events = byTime.filter((e, i) => e.id === undefined || !byTime.slice(i + 1).some((later) => later.id === e.id));
  type Group = { sender: string | null; type: DocumentType | null; moves: FiledByHand[] };
  const groups: Group[] = [];
  for (const e of events) {
    const sender = senderOf(e.subject);
    const { type } = e.subject;
    const join = (t: DocumentType | null) => {
      const g = groups.find((x) => x.type === t && (sender === null ? x.sender === null : x.sender !== null && sameSender(x.sender, sender)));
      if (g) g.moves.push(e);
      else groups.push({ sender, type: t, moves: [e] });
    };
    join(type);
    if (sender !== null) join(null);
  }
  const last = events[events.length - 1];
  let best: { rule: FilingRule; count: number; at: string; exact: boolean } | null = null;
  for (const g of groups) {
    const newest = g.moves[g.moves.length - 1]!;
    if (opts.latest && newest !== last) continue;
    const there = g.moves.filter((m) => m.toFolderId === newest.toFolderId);
    if (there.length < min || there.length / g.moves.length < 0.8 || g.type === "other") continue;
    // Without a sender the rule is about all papers of this kind: none of them may have gone somewhere else.
    if (g.sender === null && events.some((e) => e.subject.type === g.type && e.toFolderId !== newest.toFolderId)) continue;
    const papers = there.map((m) => m.subject);
    const rule = ruleLike(papers, newest.toFolderId);
    if (!rule || opts.declined?.includes(proposalKey(rule))) continue;
    if ((opts.existing ?? []).some((r) => r.enabled && r.action.moveToFolderId === newest.toFolderId && papers.every((p) => ruleMatches(p, r)))) continue;
    const exact = g.type !== null;
    // Bills and statements of the same bank in two folders: each kind for itself says more than the sender alone.
    if (!best || Number(exact) > Number(best.exact) || (exact === best.exact && (there.length > best.count || (there.length === best.count && newest.at > best.at)))) best = { rule, count: there.length, at: newest.at, exact };
  }
  return best ? { ...best.rule, order: Math.max(-1, ...(opts.existing ?? []).map((r) => r.order)) + 1 } : null;
}
