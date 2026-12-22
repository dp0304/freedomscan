/**
 * Local search (§8.8.4): one box for full text, field conditions and filters.
 * Query syntax: `type:receipt vendor:Costco amount>100 expires:2027 date:2026-03 tag:x folder:"Tax/2026"
 * "quoted phrase" -excluded`. Latin text is accent-folded; CJK is indexed as bigrams and Traditional/
 * Simplified Chinese are folded together, so 帳單 finds 账单.
 */
import { DocumentType, type FieldFilter, type Field } from "@freedomscan/schema";
import type { IndexedDocument, LocalSearchHit, ParsedQuery } from "./types.ts";
import { TYPE_WORDS } from "./naming.ts";
import { hanFold } from "./util/hanfold.ts";
import { fold1to1, foldAccents, isCjk, isWordChar, squash } from "./util/text.ts";
import { partialDateRange } from "./util/dates.ts";

/** Length-preserving search fold: lower-case, accents stripped, full-width → ASCII, Traditional → Simplified. */
export function searchFold(s: string): string {
  return hanFold(fold1to1(s));
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

/** Latin word tokens + CJK bigrams, lowercased & accent-folded. */
export function tokenize(text: string): string[] {
  const s = hanFold(foldAccents(fold1to1(String(text ?? ""))));
  const out: string[] = [];
  let word = "";
  let run: string[] = [];
  const flushWord = () => {
    if (word) out.push(word);
    word = "";
  };
  const flushRun = () => {
    if (run.length === 1) out.push(run[0]!);
    for (let i = 0; i + 1 < run.length; i++) out.push(run[i]! + run[i + 1]!);
    run = [];
  };
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (isCjk(cp)) {
      flushWord();
      run.push(ch);
    } else if (isWordChar(cp)) {
      flushRun();
      word += ch;
    } else {
      flushWord();
      flushRun();
    }
  }
  flushWord();
  flushRun();
  return out;
}

// ---------------------------------------------------------------------------
// Query parsing
// ---------------------------------------------------------------------------

const TYPE_KEYS = new Set(["type", "types", "類型", "类型", "種類", "种类", "タイプ", "種別", "유형", "종류", "tipo", "typ"]);
const FOLDER_KEYS = new Set(["folder", "in", "資料夾", "文件夹", "フォルダ", "フォルダー", "폴더", "carpeta", "pasta", "dossier", "ordner", "cartella"]);
const TAG_KEYS = new Set(["tag", "tags", "標籤", "标签", "タグ", "태그", "etiqueta", "etiquette", "schlagwort", "etichetta"]);

/** Query keys that stand for several field keys. */
export const FIELD_ALIASES: Record<string, string[]> = {
  expires: ["expiryDate", "validUntil", "warrantyExpiry", "renewalDate"],
  amount: ["total", "amount", "amountDue", "netPay", "grossPay", "monthlyRent", "premium", "closingBalance"],
  vendor: ["vendor", "issuer", "institution", "bank", "employer", "insurer", "payer", "landlord", "company"],
  date: ["documentDate", "date", "issueDate", "payDate", "purchaseDate", "effectiveDate", "startDate"],
  due: ["dueDate", "returnBy", "noticeDeadline"],
  name: ["name", "insured", "holder"],
  year: ["documentDate", "taxYear"],
};
const KEY_ALIASES: Record<string, string> = {
  expiry: "expires", expire: "expires", exp: "expires", expiration: "expires", 到期: "expires", 到期日: "expires", 有效期: "expires",
  有効期限: "expires", 만료: "expires", vence: "expires", expire_le: "expires", ablauf: "expires", scadenza: "expires",
  total: "amount", 金額: "amount", 金额: "amount", 金額は: "amount", 금액: "amount", importe: "amount", montant: "amount", betrag: "amount", importo: "amount", valor: "amount",
  merchant: "vendor", store: "vendor", shop: "vendor", 商家: "vendor", 店家: "vendor", 店: "vendor", 상점: "vendor", tienda: "vendor", loja: "vendor", magasin: "vendor", handler: "vendor", negozio: "vendor",
  日期: "date", 日付: "date", 날짜: "date", fecha: "date", data: "date", datum: "date",
  年: "year", 年份: "year", 년: "year", ano: "year", annee: "year", jahr: "year", anno: "year", año: "year",
  姓名: "name", 名前: "name", 이름: "name", nombre: "name", nome: "name", nom: "name",
  繳費期限: "due", 截止: "due", 期限: "due", 마감: "due",
};

let TYPE_LOOKUP: Map<string, DocumentType> | null = null;

function typeLookup(): Map<string, DocumentType> {
  if (TYPE_LOOKUP) return TYPE_LOOKUP;
  const m = new Map<string, DocumentType>();
  const add = (k: string, t: DocumentType) => {
    const f = squash(searchFold(k));
    if (f && !m.has(f)) m.set(f, t);
  };
  for (const t of DocumentType.options) {
    add(t, t);
    add(t.replace(/_/g, " "), t);
    add(t.replace(/_/g, ""), t);
    add(`${t}s`, t);
  }
  for (const words of Object.values(TYPE_WORDS)) {
    for (const [k, w] of Object.entries(words)) {
      if ((DocumentType.options as readonly string[]).includes(k)) {
        add(w, k as DocumentType);
        add(`${w}s`, k as DocumentType);
      }
    }
  }
  for (const [k, t] of [["id", "id_card"], ["ids", "id_card"], ["license", "drivers_license"], ["licence", "drivers_license"], ["paystub", "pay_stub"], ["statement", "bank_statement"], ["policy", "insurance_policy"], ["exam", "exam_paper"], ["test", "exam_paper"], ["note", "notes"], ["身分證", "id_card"], ["身份证", "id_card"], ["發票", "invoice"], ["收据", "receipt"]] as [string, DocumentType][]) add(k, t);
  TYPE_LOOKUP = m;
  return m;
}

export function resolveDocumentType(word: string): DocumentType | null {
  return typeLookup().get(squash(searchFold(word))) ?? null;
}

interface Tok {
  raw: string;
  key?: string;
  op?: FieldFilter["op"] | ":";
  value?: string;
  quoted?: boolean;
  negated?: boolean;
}

const QUOTES: Record<string, string> = { '"': '"', "“": "”", "「": "」", "『": "』", "'": "'" };

function lex(q: string): Tok[] {
  const s = q.replace(/：/g, ":").replace(/＞/g, ">").replace(/＜/g, "<").replace(/＝/g, "=");
  const out: Tok[] = [];
  let i = 0;
  const readValue = (): { value: string; quoted: boolean } => {
    const open = s[i];
    if (open && open in QUOTES && open !== "'") {
      const close = QUOTES[open]!;
      const end = s.indexOf(close, i + 1);
      const value = s.slice(i + 1, end < 0 ? s.length : end);
      i = end < 0 ? s.length : end + 1;
      return { value, quoted: true };
    }
    const start = i;
    while (i < s.length && !/\s/.test(s[i]!)) i++;
    return { value: s.slice(start, i), quoted: false };
  };
  while (i < s.length) {
    if (/\s/.test(s[i]!)) {
      i++;
      continue;
    }
    const negated = s[i] === "-" && i + 1 < s.length && !/[\s\d]/.test(s[i + 1]!);
    if (negated) i++;
    const c = s[i]!;
    if (c in QUOTES && c !== "'") {
      const { value } = readValue();
      out.push({ raw: value, quoted: true, negated });
      continue;
    }
    const m = /^([^\s:<>=!"“「『]+?)(>=|<=|!=|:|>|<|=)(?=\S)/.exec(s.slice(i));
    if (m) {
      i += m[0].length;
      const { value, quoted } = readValue();
      out.push({ raw: m[0] + value, key: m[1]!, op: m[2] as Tok["op"], value, quoted, negated });
      continue;
    }
    const start = i;
    while (i < s.length && !/\s/.test(s[i]!)) i++;
    out.push({ raw: s.slice(start, i), negated });
  }
  return out;
}

function canonicalKey(k: string): string {
  const f = searchFold(k).replace(/\s+/g, "");
  return KEY_ALIASES[f] ?? KEY_ALIASES[k] ?? (f in FIELD_ALIASES ? f : k);
}

function filterValue(v: string): string | number {
  const t = v.trim();
  if (/^[-+]?\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?$|^[-+]?[$€£¥]?\d+(?:\.\d+)?$/.test(t)) return +t.replace(/[,$€£¥+]/g, "");
  return t;
}

/** Strip leading/trailing punctuation from a free-text word ("costco," → "costco"). */
function trimNonWord(w: string): string {
  const chars = [...squash(searchFold(w))];
  let a = 0;
  let b = chars.length;
  const word = (c: string) => isWordChar(c.codePointAt(0)!) || isCjk(c.codePointAt(0)!);
  while (a < b && !word(chars[a]!)) a++;
  while (b > a && !word(chars[b - 1]!)) b--;
  return chars.slice(a, b).join("");
}

/** `type:receipt vendor:Costco amount>100 expires:2027 "lease"` → ParsedQuery. */
export function parseSearchQuery(q: string): ParsedQuery {
  const out: ParsedQuery = { text: "", terms: [], phrases: [], filters: [], types: [], folders: [], tags: [], exclude: [] };
  const free: string[] = [];
  for (const t of lex(String(q ?? ""))) {
    if (t.key !== undefined && t.op && t.value !== undefined) {
      const key = canonicalKey(t.key);
      const lk = searchFold(t.key);
      if (TYPE_KEYS.has(lk) && (t.op === ":" || t.op === "=")) {
        const types = t.value.split(",").map(resolveDocumentType).filter((x): x is DocumentType => !!x);
        if (types.length) {
          for (const ty of types) if (!out.types.includes(ty)) out.types.push(ty);
          continue;
        }
      }
      if (FOLDER_KEYS.has(lk) && (t.op === ":" || t.op === "=")) {
        out.folders.push(t.value.replace(/^\/+|\/+$/g, ""));
        continue;
      }
      if (TAG_KEYS.has(lk) && (t.op === ":" || t.op === "=")) {
        out.tags.push(t.value.replace(/^#/, ""));
        continue;
      }
      const dateish = /date|expir|until|due|year|period|^expires$/i.test(key) || key in FIELD_ALIASES && ["expires", "date", "due", "year"].includes(key);
      const value = dateish && partialDateRange(t.value) ? t.value : filterValue(t.value);
      let op: FieldFilter["op"];
      if (t.op === ":") op = typeof value === "number" || partialDateRange(String(value)) ? "=" : "~";
      else op = t.op;
      if (t.negated) op = op === "=" || op === "~" ? "!=" : op === "!=" ? "=" : op;
      out.filters.push({ key, op, value });
      continue;
    }
    if (t.quoted) {
      if (t.negated) out.exclude!.push(t.raw);
      else if (t.raw.trim()) out.phrases.push(t.raw.trim());
      continue;
    }
    if (t.raw.startsWith("#") && t.raw.length > 1) {
      out.tags.push(t.raw.slice(1));
      continue;
    }
    if (t.negated) {
      out.exclude!.push(t.raw);
      continue;
    }
    free.push(t.raw);
  }
  out.text = free.join(" ");
  out.terms = free.map(trimNonWord).filter((w) => w && tokenize(w).length > 0);
  return out;
}

// ---------------------------------------------------------------------------
// Structured filters
// ---------------------------------------------------------------------------

function docValues(doc: IndexedDocument, key: string): unknown[] {
  const keys = FIELD_ALIASES[key] ?? [key];
  const out: unknown[] = [];
  for (const k of keys) {
    if (k === "documentDate") {
      if (doc.documentDate) out.push(doc.documentDate);
    } else if (k === "title") out.push(doc.title);
    else if (k === "type") out.push(doc.type);
    else if (k === "folder") out.push(doc.folder);
    else for (const f of doc.fields) if (f.key === k) out.push(f.value);
  }
  return out;
}

function cmpValue(actual: unknown, op: FieldFilter["op"], expected: string | number): boolean {
  if (actual === null || actual === undefined) return false;
  if (typeof expected === "number" && typeof actual === "string" && /^\d{4}(?:-\d{2}){0,2}(?:\/|$)/.test(actual) && Number.isInteger(expected) && expected >= 1000 && expected <= 9999) {
    expected = String(expected);
  }
  if (Array.isArray(actual)) return actual.some((a) => cmpValue(a, op, expected));
  if (typeof actual === "boolean") return op === "=" ? String(actual) === String(expected) : op === "!=" ? String(actual) !== String(expected) : false;
  if (typeof expected === "number" || (typeof actual === "number" && /^-?\d+(?:\.\d+)?$/.test(String(expected)))) {
    const a = typeof actual === "number" ? actual : Number(String(actual).replace(/,/g, ""));
    const e = Number(expected);
    if (!Number.isFinite(a) || !Number.isFinite(e)) return false;
    switch (op) {
      case "=": return a === e;
      case "!=": return a !== e;
      case ">": return a > e;
      case ">=": return a >= e;
      case "<": return a < e;
      case "<=": return a <= e;
      case "~": return String(a).includes(String(e));
    }
  }
  const range = partialDateRange(String(expected));
  const av = String(actual);
  const dm = /^(\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|\d{4})(?:\/(\d{4}-\d{2}-\d{2}))?/.exec(av);
  if (range && dm) {
    const lo = dm[1]!.length === 10 ? dm[1]! : partialDateRange(dm[1]!)!.start;
    const hi = dm[2] ?? (dm[1]!.length === 10 ? dm[1]! : partialDateRange(dm[1]!)!.end);
    switch (op) {
      case "=":
      case "~": return lo <= range.end && hi >= range.start;
      case "!=": return !(lo <= range.end && hi >= range.start);
      case ">": return hi > range.end;
      case ">=": return hi >= range.start;
      case "<": return lo < range.start;
      case "<=": return lo <= range.end;
    }
  }
  const a = squash(searchFold(av));
  const e = squash(searchFold(String(expected)));
  switch (op) {
    case "=": return a === e || a.includes(e);
    case "!=": return !(a === e || a.includes(e));
    case "~": return a.includes(e);
    case ">": return a > e;
    case ">=": return a >= e;
    case "<": return a < e;
    case "<=": return a <= e;
  }
  return false;
}

function folderMatches(folder: string, prefix: string): boolean {
  const f = searchFold(folder).replace(/^\/+|\/+$/g, "");
  const p = searchFold(prefix).replace(/^\/+|\/+$/g, "");
  return !p || f === p || f.startsWith(`${p}/`);
}

/** Does a document satisfy the structured part of a query (types/filters/tags/folders)? */
export function matchesFilters(doc: IndexedDocument, q: ParsedQuery): boolean {
  if (q.types.length && !q.types.includes(doc.type)) return false;
  if (q.folders.length && !q.folders.some((f) => folderMatches(doc.folder, f))) return false;
  if (q.tags.length) {
    const have = new Set(doc.tags.map((t) => searchFold(t)));
    if (!q.tags.every((t) => have.has(searchFold(t)))) return false;
  }
  for (const f of q.filters) {
    const values = docValues(doc, f.key);
    if (f.op === "!=") {
      if (values.some((v) => !cmpValue(v, "!=", f.value))) return false;
      continue;
    }
    if (!values.some((v) => cmpValue(v, f.op, f.value))) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------

interface Entry {
  doc: IndexedDocument;
  tf: Map<string, number>;
  len: number;
  /** Folded searchable text (title, fields, tags, pages) for phrase matching. */
  all: string;
}

const W_TITLE = 3;
const W_FIELDS = 2;
const W_TAGS = 2;
const W_TYPE = 1.5;
const K1 = 1.2;
const B = 0.75;

function fieldText(fields: Field[]): string {
  return fields
    .map((f) => (Array.isArray(f.value) ? f.value.join(" ") : f.value === null || typeof f.value === "boolean" ? "" : String(f.value)))
    .join(" ");
}

function typeWords(t: DocumentType): string {
  const words = new Set<string>([t.replace(/_/g, " ")]);
  for (const w of Object.values(TYPE_WORDS)) words.add((w as Record<string, string>)[t] ?? "");
  return [...words].join(" ");
}

/** In-memory index for on-device / in-browser search. Serializable for caching in `.freedomscan/index`. */
export class SearchIndex {
  private entries = new Map<string, Entry>();
  private postings = new Map<string, Set<string>>();
  private totalLen = 0;

  get size(): number {
    return this.entries.size;
  }

  add(doc: IndexedDocument): void {
    if (this.entries.has(doc.id)) this.remove(doc.id);
    const tf = new Map<string, number>();
    let len = 0;
    const put = (text: string, w: number) => {
      for (const t of tokenize(text)) {
        tf.set(t, (tf.get(t) ?? 0) + w);
        len += w;
      }
    };
    put(doc.title ?? "", W_TITLE);
    put(fieldText(doc.fields ?? []), W_FIELDS);
    put((doc.tags ?? []).join(" "), W_TAGS);
    put(typeWords(doc.type), W_TYPE);
    put((doc.folder ?? "").replace(/\//g, " "), 1);
    for (const p of doc.pages ?? []) put(p.text ?? "", 1);
    const all = searchFold([doc.title, fieldText(doc.fields ?? []), (doc.tags ?? []).join(" "), ...(doc.pages ?? []).map((p) => p.text)].join("\n")).replace(/\s+/g, " ");
    const entry: Entry = { doc, tf, len, all };
    this.entries.set(doc.id, entry);
    this.totalLen += len;
    for (const t of tf.keys()) {
      let s = this.postings.get(t);
      if (!s) this.postings.set(t, (s = new Set()));
      s.add(doc.id);
    }
  }

  remove(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    for (const t of e.tf.keys()) {
      const s = this.postings.get(t);
      s?.delete(id);
      if (s && s.size === 0) this.postings.delete(t);
    }
    this.totalLen -= e.len;
    this.entries.delete(id);
  }

  private idf(token: string): number {
    const n = this.entries.size;
    const df = this.postings.get(token)?.size ?? 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  /** Tokens for one query term: exact, else vocabulary words starting with it (Latin, ≥ 2 chars). */
  private expand(term: string): string[][] {
    const toks = tokenize(term);
    if (!toks.length) return [];
    if (toks.length === 1 && !this.postings.has(toks[0]!) && toks[0]!.length >= 2 && !isCjk(toks[0]!.codePointAt(0)!)) {
      const pre = toks[0]!;
      const alts: string[] = [];
      for (const k of this.postings.keys()) if (k.startsWith(pre)) alts.push(k);
      return [alts.length ? alts.slice(0, 50) : [pre]];
    }
    // CJK words → all bigrams required; Latin multi-token terms (e.g. "w-2") → all tokens required.
    return toks.map((t) => [t]);
  }

  search(query: string | ParsedQuery, opts: { limit?: number; folderPrefix?: string } = {}): LocalSearchHit[] {
    const q = typeof query === "string" ? parseSearchQuery(query) : query;
    const limit = opts.limit ?? 50;
    const groups = q.terms.flatMap((t) => this.expand(t));
    const phrases = q.phrases.map((p) => searchFold(p).replace(/\s+/g, " ").trim()).filter(Boolean);
    const exclude = (q.exclude ?? []).map((x) => tokenize(x)).filter((x) => x.length);
    const n = this.entries.size;
    const avg = n ? this.totalLen / n : 1;
    const scoreOf = (e: Entry, required: boolean): number | null => {
      let score = 0;
      let matched = 0;
      for (const alts of groups) {
        let best = 0;
        for (const t of alts) {
          const tf = e.tf.get(t);
          if (!tf) continue;
          const s = this.idf(t) * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * e.len) / avg)));
          if (s > best) best = s;
        }
        if (best > 0) matched++;
        else if (required) return null;
        score += best;
      }
      if (!required && groups.length && matched === 0) return null;
      return score + phrases.length * 2;
    };
    const candidates: Entry[] = [];
    for (const e of this.entries.values()) {
      if (opts.folderPrefix && !folderMatches(e.doc.folder, opts.folderPrefix)) continue;
      if (!matchesFilters(e.doc, q)) continue;
      if (phrases.some((p) => !e.all.includes(p))) continue;
      if (exclude.some((toks) => toks.every((t) => e.tf.has(t)))) continue;
      candidates.push(e);
    }
    let scored = candidates.map((e) => ({ e, s: scoreOf(e, true) })).filter((x): x is { e: Entry; s: number } => x.s !== null);
    if (!scored.length && groups.length > 1) {
      scored = candidates.map((e) => ({ e, s: scoreOf(e, false) })).filter((x): x is { e: Entry; s: number } => x.s !== null);
    }
    if (!groups.length) {
      scored = candidates.map((e) => ({ e, s: 1 + phrases.length }));
      scored.sort((a, b) => (b.e.doc.documentDate ?? "").localeCompare(a.e.doc.documentDate ?? ""));
    } else {
      scored.sort((a, b) => b.s - a.s || (b.e.doc.documentDate ?? "").localeCompare(a.e.doc.documentDate ?? ""));
    }
    const needles = [...q.terms.map((t) => searchFold(t)), ...phrases].filter(Boolean);
    return scored.slice(0, limit).map(({ e, s }) => ({ id: e.doc.id, score: Math.round(s * 1000) / 1000, snippets: snippets(e.doc, needles) }));
  }

  toJSON(): unknown {
    return { version: 1, docs: [...this.entries.values()].map((e) => e.doc) };
  }

  static fromJSON(data: unknown): SearchIndex {
    const idx = new SearchIndex();
    const docs = (data as { docs?: unknown })?.docs;
    if (Array.isArray(docs)) for (const d of docs) if (d && typeof (d as IndexedDocument).id === "string") idx.add(d as IndexedDocument);
    return idx;
  }
}

// ---------------------------------------------------------------------------
// Snippets
// ---------------------------------------------------------------------------

const SNIPPET = 120;

function findAll(hay: string, needle: string): [number, number][] {
  const out: [number, number][] = [];
  if (!needle) return out;
  const latin = !isCjk(needle.codePointAt(0)!);
  let from = 0;
  for (;;) {
    const i = hay.indexOf(needle, from);
    if (i < 0) break;
    const before = i > 0 ? hay.codePointAt(i - 1)! : 32;
    if (!latin || !isWordChar(before) || isCjk(before)) {
      let end = i + needle.length;
      if (latin) while (end < hay.length && isWordChar(hay.charCodeAt(end)) && !isCjk(hay.charCodeAt(end))) end++;
      out.push([i, end]);
    }
    from = i + needle.length;
  }
  return out;
}

function snippets(doc: IndexedDocument, needles: string[]): LocalSearchHit["snippets"] {
  const out: LocalSearchHit["snippets"] = [];
  for (const p of doc.pages ?? []) {
    const text = p.text ?? "";
    const folded = searchFold(text);
    let ranges: [number, number][] = [];
    for (const n of needles) ranges.push(...findAll(folded, n));
    if (!ranges.length) continue;
    ranges.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    }
    ranges = merged;
    const first = ranges[0]!;
    let start = Math.max(0, first[0] - 40);
    while (start > 0 && start < first[0] && !/\s/.test(text[start - 1]!) && first[0] - start < 50 && !isCjk(text.charCodeAt(start))) start--;
    const end = Math.min(text.length, start + SNIPPET);
    const slice = text.slice(start, end);
    const lead = slice.length - slice.trimStart().length;
    const body = slice.trim();
    const highlights = ranges
      .filter(([a, b]) => a >= start && b <= end)
      .map(([a, b]) => [a - start - lead, b - start - lead] as [number, number])
      .filter(([a, b]) => a >= 0 && b <= body.length);
    out.push({ page: p.page, text: body.replace(/[\n\r\t]/g, " "), highlights });
    if (out.length >= 3) break;
  }
  return out;
}
