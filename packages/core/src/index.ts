/**
 * @freedomscan/core — the document "brain" (§8.3 steps 4–9, §8.8, §8.13, §8.6, §8.15).
 * Pure TypeScript, no I/O, runs on device (React Native / Hermes), in browsers and on the server.
 *
 * CONTRACT: the exported names and signatures below are relied on by other workstreams.
 * Implement them (you may add optional params and new exports; do not break signatures).
 */
import type {
  Box,
  CaptureMode,
  DefaultFolderKey,
  DocumentMeta,
  DocumentType,
  Field,
  FieldFilter,
  FilingRule,
  Locale,
  Mistake,
  PacketItem,
  PacketTemplate,
  RegionCode,
  ReminderSpec,
  Sensitivity,
  UseCase,
} from "@freedomscan/schema";

const todo = (name: string): never => {
  throw new Error(`@freedomscan/core: ${name} is not implemented yet`);
};

// ---------------------------------------------------------------------------
// OCR input — produced on device (Apple Vision / ML Kit / tesseract.js) and fed in here.
// ---------------------------------------------------------------------------
export interface OcrWord {
  text: string;
  box: Box;
  confidence?: number;
}
export interface OcrLine {
  text: string;
  box: Box;
  words: OcrWord[];
}
export interface OcrPage {
  /** 1-based. */
  page: number;
  text: string;
  lines: OcrLine[];
  languages?: string[];
}

// ---------------------------------------------------------------------------
// Classification & extraction
// ---------------------------------------------------------------------------
export interface Classification {
  type: DocumentType;
  confidence: number;
  alternatives: { type: DocumentType; confidence: number }[];
  /** Human-readable reasons, e.g. "keyword:receipt", "mrz:TD3". */
  signals: string[];
}

export function classifyDocument(input: { pages: OcrPage[]; mode?: CaptureMode; locale?: Locale }): Classification {
  return todo("classifyDocument");
}

/** Extract the App. A fields for `type` with confidence + page + box. */
export function extractFields(input: {
  type: DocumentType;
  pages: OcrPage[];
  locale?: Locale;
  region?: RegionCode;
  now?: Date;
}): Field[] {
  return todo("extractFields");
}

export interface MrzResult {
  format: "TD1" | "TD2" | "TD3";
  documentCode: string;
  issuingCountry: string;
  surname: string;
  givenNames: string;
  documentNumber: string;
  nationality: string;
  /** YYYY-MM-DD */
  birthDate: string | null;
  sex: "M" | "F" | "X";
  /** YYYY-MM-DD */
  expiryDate: string | null;
  personalNumber?: string;
  /** All ICAO 9303 check digits valid. */
  valid: boolean;
  checks: Record<string, boolean>;
}

/** Parse ICAO 9303 machine-readable zone lines (passports TD3, ID cards TD1/TD2). */
export function parseMrz(lines: string | string[]): MrzResult | null {
  return todo("parseMrz");
}

/** Find and parse an MRZ anywhere in OCR output. */
export function findMrz(pages: OcrPage[]): MrzResult | null {
  return todo("findMrz");
}

// ---------------------------------------------------------------------------
// Naming (App. B) — dates in file names are always YYYY-MM-DD; max 120 chars.
// ---------------------------------------------------------------------------
export interface NamingInput {
  type: DocumentType;
  fields: Field[];
  documentDate?: string | null;
  title?: string;
  mode?: CaptureMode;
  capturedAt?: string;
}

/** e.g. "2026-03-14 Receipt Costco 83.20" (no extension). Localized words for all 10 locales. */
export function buildDocumentName(input: NamingInput, opts: { locale: Locale; template?: string }): string {
  return todo("buildDocumentName");
}

/** Strip characters illegal on Windows/macOS/Android/drives, collapse spaces, cap length (default 120). */
export function sanitizeFileName(name: string, maxLength?: number): string {
  return todo("sanitizeFileName");
}

/** "x.pdf" → "x (2).pdf" when taken (§App. B). */
export function uniqueFileName(name: string, taken: Iterable<string>): string {
  return todo("uniqueFileName");
}

// ---------------------------------------------------------------------------
// Filing, folders, rules (§7.3, §8.8.5)
// ---------------------------------------------------------------------------
export function defaultFolderKeyFor(input: { type: DocumentType; mode?: CaptureMode }): DefaultFolderKey | null {
  return todo("defaultFolderKeyFor");
}

export interface PlannedFolder {
  key: DefaultFolderKey;
  parent: DefaultFolderKey | null;
  sensitive: boolean;
  shared: boolean;
  /** The folder is named after the year (e.g. Tax/2026). */
  isYear: boolean;
}

/** Folders to create for the chosen use cases (always: inbox + archive). Names are localized by callers via i18n. */
export function planDefaultFolders(uses: UseCase[], opts: { year: number }): PlannedFolder[] {
  return todo("planDefaultFolders");
}

export interface RuleSubject {
  type: DocumentType;
  title: string;
  folderId?: string;
  text?: string;
  fields: Field[];
  tags: string[];
}

/** First matching enabled rule by `order`, or null. */
export function evaluateRules(subject: RuleSubject, rules: FilingRule[]): FilingRule | null {
  return todo("evaluateRules");
}

export interface MoveEvent {
  subject: RuleSubject;
  toFolderId: string;
  at: string;
}

/** "You always move Costco receipts to Home — create a rule?" (§8.8.5). */
export function suggestRule(history: MoveEvent[], opts?: { minOccurrences?: number }): FilingRule | null {
  return todo("suggestRule");
}

// ---------------------------------------------------------------------------
// Sensitivity & PII (§9.1, §8.4 redaction)
// ---------------------------------------------------------------------------
export function defaultSensitivity(type: DocumentType, folderSensitive?: boolean): Sensitivity {
  return todo("defaultSensitivity");
}

/** "A123456789" → "•••••6789" (keep last `visible`, default 4). */
export function maskValue(value: string, visible?: number): string {
  return todo("maskValue");
}

export type PiiKind =
  | "us_ssn"
  | "cn_resident_id"
  | "tw_national_id"
  | "credit_card"
  | "iban"
  | "bank_account"
  | "passport_number"
  | "phone"
  | "email";

export interface PiiMatch {
  kind: PiiKind;
  text: string;
  /** Offsets within the page text. */
  start: number;
  end: number;
  page?: number;
  box?: Box;
}

/** Auto-detect personal data for redaction suggestions (validates checksums where they exist). */
export function detectPii(input: string | OcrPage[], opts?: { region?: RegionCode }): PiiMatch[] {
  return todo("detectPii");
}

// ---------------------------------------------------------------------------
// Duplicate detection (§8.3 step 8)
// ---------------------------------------------------------------------------
export function normalizeText(text: string): string {
  return todo("normalizeText");
}

/** 64-bit simhash as 16 hex chars; CJK-aware shingles. */
export function simhash(text: string): string {
  return todo("simhash");
}

export function hammingDistance(a: string, b: string): number {
  return todo("hammingDistance");
}

export interface DuplicateMatch {
  id: string;
  kind: "exact" | "near";
  distance: number;
}

export function findDuplicates(
  candidate: { fingerprint: string; contentHash?: string },
  existing: { id: string; fingerprint?: string; contentHash?: string }[],
  opts?: { maxDistance?: number },
): DuplicateMatch[] {
  return todo("findDuplicates");
}

// ---------------------------------------------------------------------------
// Reminders (§8.15)
// ---------------------------------------------------------------------------
export function generateReminders(
  doc: Pick<DocumentMeta, "type" | "fields" | "documentDate">,
  opts?: { now?: Date },
): ReminderSpec[] {
  return todo("generateReminders");
}

/** Next notification time for a reminder (earliest lead time still in the future), or null. */
export function nextFireDate(spec: ReminderSpec, now?: Date): Date | null {
  return todo("nextFireDate");
}

// ---------------------------------------------------------------------------
// Search (§8.8.4): one box — full text, field conditions, natural language
// ---------------------------------------------------------------------------
export interface ParsedQuery {
  /** Remaining free text. */
  text: string;
  terms: string[];
  phrases: string[];
  filters: FieldFilter[];
  types: DocumentType[];
  folders: string[];
  tags: string[];
}

/** `type:receipt vendor:Costco amount>100 expires:2027 "lease"` → ParsedQuery. */
export function parseSearchQuery(q: string): ParsedQuery {
  return todo("parseSearchQuery");
}

/** Latin word tokens + CJK bigrams, lowercased & accent-folded. */
export function tokenize(text: string): string[] {
  return todo("tokenize");
}

export interface IndexedDocument {
  id: string;
  title: string;
  type: DocumentType;
  folder: string;
  tags: string[];
  documentDate?: string | null;
  fields: Field[];
  pages: { page: number; text: string }[];
}

export interface LocalSearchHit {
  id: string;
  score: number;
  snippets: { page: number; text: string; highlights: [number, number][] }[];
}

/** In-memory index for on-device / in-browser search. Serializable for caching in `.freedomscan/index`. */
export class SearchIndex {
  get size(): number {
    return todo("SearchIndex.size");
  }
  add(doc: IndexedDocument): void {
    todo("SearchIndex.add");
  }
  remove(id: string): void {
    todo("SearchIndex.remove");
  }
  search(query: string | ParsedQuery, opts?: { limit?: number; folderPrefix?: string }): LocalSearchHit[] {
    return todo("SearchIndex.search");
  }
  toJSON(): unknown {
    return todo("SearchIndex.toJSON");
  }
  static fromJSON(data: unknown): SearchIndex {
    return todo("SearchIndex.fromJSON");
  }
}

/** Does a document satisfy the structured part of a query (types/filters/tags/folders)? */
export function matchesFilters(doc: IndexedDocument, q: ParsedQuery): boolean {
  return todo("matchesFilters");
}

// ---------------------------------------------------------------------------
// Packets (§8.13) & mistakes (§8.6)
// ---------------------------------------------------------------------------
export interface PacketCandidate {
  id: string;
  type: DocumentType;
  title: string;
  documentDate?: string | null;
  fields: Field[];
}

/** Mark each requirement found / missing / expired / partial (supports anyOfGroup alternatives). */
export function matchPacket(template: PacketTemplate, docs: PacketCandidate[], opts?: { now?: Date }): PacketItem[] {
  return todo("matchPacket");
}

export type ReviewOutcome = "again" | "good" | "mastered";

/** Spaced repetition 1/3/7/14/30 days. */
export function scheduleReview(
  m: Pick<Mistake, "status" | "step" | "nextReviewDate">,
  outcome: ReviewOutcome,
  now?: Date,
): Pick<Mistake, "status" | "step" | "nextReviewDate"> {
  return todo("scheduleReview");
}

export function dueMistakes<T extends Pick<Mistake, "status" | "nextReviewDate">>(mistakes: T[], today: string): T[] {
  return todo("dueMistakes");
}

// ---------------------------------------------------------------------------
// Pipeline, sidecars, export
// ---------------------------------------------------------------------------
export interface ProcessedCapture {
  meta: DocumentMeta;
  classification: Classification;
  /** Without extension. */
  fileName: string;
  folderKey: DefaultFolderKey | null;
  /** True when any field or the type is below "high" confidence → goes to "To review". */
  needsReview: boolean;
}

/** Steps 4–9 of §8.3 in one call: classify → extract → name → folder → reminders → document.json. */
export function processCapture(input: {
  pages: OcrPage[];
  mode?: CaptureMode;
  locale: Locale;
  region: RegionCode;
  device?: string;
  folderPath?: string;
  now?: Date;
  id?: string;
}): ProcessedCapture {
  return todo("processCapture");
}

/** `.md` sidecar: front matter (fields) + full text (§8.9.2). */
export function toSidecarMarkdown(meta: DocumentMeta, pages: { page: number; text: string }[]): string {
  return todo("toSidecarMarkdown");
}

/** CSV index for "export all" (§8.9.7). */
export function toCsvIndex(metas: DocumentMeta[]): string {
  return todo("toCsvIndex");
}

/** Monotonic ULID (26 chars). */
export function newId(now?: Date): string {
  return todo("newId");
}
