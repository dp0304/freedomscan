/**
 * Public types of @freedomscan/core. Kept in one module so every implementation file can import
 * them without importing `index.ts` (no cycles). Re-exported unchanged from `index.ts`.
 */
import type {
  Box,
  CaptureMode,
  DefaultFolderKey,
  DocumentMeta,
  DocumentType,
  Field,
  FieldFilter,
} from "@freedomscan/schema";

// ---------------------------------------------------------------------------
// OCR input — produced on device (Apple Vision / ML Kit / tesseract.js) and fed in here.
// ---------------------------------------------------------------------------
export interface OcrWord {
  text: string;
  box: Box;
  confidence?: number;
  /** The score of the worst character, 0..1, where the engine tells: a mean hides the one wrong digit of a number. */
  low?: number;
}
export interface OcrLine {
  text: string;
  box: Box;
  words: OcrWord[];
  /** All that is cut into one seal or stamp (`toComparePages` of `@freedomscan/ocr`). */
  stamp?: boolean;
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

// ---------------------------------------------------------------------------
// Naming (App. B)
// ---------------------------------------------------------------------------
export interface NamingInput {
  type: DocumentType;
  fields: Field[];
  documentDate?: string | null;
  title?: string;
  mode?: CaptureMode;
  capturedAt?: string;
}

// ---------------------------------------------------------------------------
// Filing (§7.3, §8.8.5)
// ---------------------------------------------------------------------------
export interface PlannedFolder {
  key: DefaultFolderKey;
  parent: DefaultFolderKey | null;
  sensitive: boolean;
  shared: boolean;
  /** The folder is named after the year (e.g. Tax/2026). */
  isYear: boolean;
  /** For `isYear` folders: the year to use as the folder name (from `opts.year`). */
  year?: number;
}

export interface RuleSubject {
  type: DocumentType;
  title: string;
  folderId?: string;
  text?: string;
  fields: Field[];
  tags: string[];
}

export interface MoveEvent {
  subject: RuleSubject;
  toFolderId: string;
  at: string;
}

// ---------------------------------------------------------------------------
// PII (§9.1, §8.4)
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
// Dedupe (§8.3 step 8)
// ---------------------------------------------------------------------------
export interface DuplicateMatch {
  id: string;
  kind: "exact" | "near";
  distance: number;
}

// ---------------------------------------------------------------------------
// Search (§8.8.4)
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
  /** Words prefixed with `-` (e.g. `-draft`): documents containing them are excluded. */
  exclude?: string[];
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

export type ReviewOutcome = "again" | "good" | "mastered";

// ---------------------------------------------------------------------------
// Pipeline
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
