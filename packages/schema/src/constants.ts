import type { UseCase } from "./common.ts";
import type { CaptureMode, DocumentType, Field, LeadTime, ReminderKind } from "./document.ts";
import type { DefaultFolderKey, PlanId, Shortcut } from "./model.ts";

/**
 * Product constants straight from the design doc. Region-specific data (prices, providers,
 * specs) lives in @freedomscan/regions; translations live in @freedomscan/i18n.
 */

// ---------------------------------------------------------------------------
// Confidence (§8.3): high → apply; medium → apply + yellow "please confirm"; low → ask in review.
// ---------------------------------------------------------------------------
export const CONFIDENCE = { high: 0.85, low: 0.5 } as const;
export type ConfidenceLevel = "high" | "medium" | "low";
export function confidenceLevel(c: number): ConfidenceLevel {
  if (c >= CONFIDENCE.high) return "high";
  if (c >= CONFIDENCE.low) return "medium";
  return "low";
}

/** Below this the kind of a document is a guess. */
const SURE_OF_TYPE = 0.6;

/**
 * Whether a document belongs in "to review" when nobody has said so yet: its kind was guessed, or a value that was
 * read is uncertain and nobody has looked at it. One that nobody could name ("other") asks nothing.
 */
export function needsReviewOf(d: { type: DocumentType; typeConfidence?: number | undefined; fields: readonly Pick<Field, "needsReview" | "confirmed">[] }): boolean {
  return (d.type !== "other" && (d.typeConfidence ?? 1) < SURE_OF_TYPE) || d.fields.some((f) => f.needsReview && !f.confirmed);
}

// ---------------------------------------------------------------------------
// Plans & limits (§10). `null` = unlimited (fair use). Prices: @freedomscan/regions.
// ---------------------------------------------------------------------------
export const GB = 1024 ** 3;

export interface PlanLimits {
  storageBytes: number | null;
  aiPagesPerMonth: number | null;
  mcpCallsPerDay: number | null;
  activeShareLinks: number | null;
  shareLinkMaxDays: number | null;
  activeInboxLinks: number | null;
  inboxSubmissionsPerMonth: number | null;
  members: number;
}

export const PLAN_LIMITS: Record<PlanId, PlanLimits> = {
  free: {
    storageBytes: 5 * GB,
    aiPagesPerMonth: 50,
    mcpCallsPerDay: 100,
    activeShareLinks: 10,
    shareLinkMaxDays: 7,
    activeInboxLinks: 3,
    inboxSubmissionsPerMonth: 50,
    members: 1,
  },
  plus: {
    storageBytes: 100 * GB,
    aiPagesPerMonth: 300,
    mcpCallsPerDay: null,
    activeShareLinks: null,
    shareLinkMaxDays: 365,
    activeInboxLinks: null,
    inboxSubmissionsPerMonth: null,
    members: 1,
  },
  family: {
    storageBytes: 500 * GB,
    aiPagesPerMonth: 1000,
    mcpCallsPerDay: null,
    activeShareLinks: null,
    shareLinkMaxDays: 365,
    activeInboxLinks: null,
    inboxSubmissionsPerMonth: null,
    members: 6,
  },
  selfhost: {
    storageBytes: null,
    aiPagesPerMonth: null,
    mcpCallsPerDay: null,
    activeShareLinks: null,
    shareLinkMaxDays: null,
    activeInboxLinks: null,
    inboxSubmissionsPerMonth: null,
    members: 6,
  },
};

// ---------------------------------------------------------------------------
// What a server takes. The clients keep to it (a box takes no more, a long list goes in parts), so that nobody is
// refused something for its length.
// ---------------------------------------------------------------------------
export const LIMITS = {
  title: 300,
  tag: 64,
  tags: 100,
  folderName: 120,
  searchName: 100,
  /** Documents and hits in one answer, and documents in one request that changes many. */
  documentsAtOnce: 200,
  /** Whoever reads all of a long list may ask for more in one answer. */
  documentsInList: 1000,
  hitsAtOnce: 100,
  batch: 500,
  /** The text of a PDF that was read elsewhere, in bytes. Without it a server reads what the PDF says itself. */
  uploadText: 20 * 1024 * 1024,
  sharePassword: { min: 4, max: 128 },
  shareNote: 120,
  shareDocuments: 50,
  requestName: 200,
  requestItems: 30,
  requestItemName: 200,
  requestDays: 365,
  senderName: 100,
  purpose: { min: 2, max: 500 },
} as const;

export const AI_TOP_UP_PAGES = 500;
export const PLUS_TRIAL_DAYS = 14;
export const TRASH_RETENTION_DAYS = 30;
export const DEFAULT_VERSION_RETENTION = { keepLast: 10, maxAgeDays: 365 } as const;
export const SHARE_LINK_DEFAULT_DAYS = 7;
export const SHARE_EXTRACTION_CODE_LENGTH = 4;
/** Signed PDF URLs returned to AI clients expire after 10 minutes (§8.18.5). */
export const SIGNED_URL_TTL_SECONDS = 600;
/** Inbox uploads for users on their own drive are held at most 7 days (§8.12). */
export const INBOX_STAGING_MAX_DAYS = 7;
export const EMERGENCY_ACCESS_DEFAULT_WAIT_DAYS = 7;
export const FAMILY_MAX_MEMBERS = 6;
/** Free accounts inactive 12 months → cold storage, warned at 90/30/7 days (§8.9.1). */
export const COLD_STORAGE_INACTIVE_MONTHS = 12;
export const COLD_STORAGE_WARNING_DAYS = [90, 30, 7] as const;
/** Anomaly alert example from §8.18.6: 200 documents read within 1 minute. */
export const MCP_ANOMALY_DOCS_PER_MINUTE = 200;
export const MAX_FILE_NAME_LENGTH = 120;

// ---------------------------------------------------------------------------
// Reminders (§8.15) — default lead times, user-adjustable.
// ---------------------------------------------------------------------------
export const DEFAULT_REMINDER_LEAD_TIMES: Record<ReminderKind, LeadTime[]> = {
  passport_expiry: [{ months: 9 }, { months: 6 }],
  id_expiry: [{ days: 60 }, { days: 14 }],
  insurance_renewal: [{ days: 30 }, { days: 7 }],
  warranty_expiry: [{ days: 30 }],
  payment_due: [{ days: 7 }, { days: 1 }],
  contract_notice: [{ days: 14 }],
  contract_expiry: [{ days: 30 }, { days: 7 }],
  return_by: [{ days: 3 }],
  mistake_review: [{ days: 0 }],
  custom: [{ days: 1 }],
};
/** Receipt return-by reminders are off by default (§8.15). */
export const REMINDERS_OFF_BY_DEFAULT: ReadonlySet<ReminderKind> = new Set<ReminderKind>(["return_by"]);
/** Spaced repetition for mistakes: review after 1, 3, 7, 14, 30 days (§8.6). */
export const MISTAKE_REVIEW_INTERVAL_DAYS = [1, 3, 7, 14, 30] as const;
/** Packet items older than this are flagged (e.g. pay stubs > 3 months, §8.15). */
export const PACKET_STALE_DEFAULT_DAYS = 90;

// ---------------------------------------------------------------------------
// First run: use cases → home shortcuts, camera mode, folders (§3.1, §7.3, §7.4)
// ---------------------------------------------------------------------------
export const USE_CASE_SHORTCUTS: Record<UseCase, Shortcut[]> = {
  study: ["exam_clean", "book_scan", "extract_text", "mistake_book"],
  work: ["scan", "pdf_to_word", "table_to_excel", "sign"],
  household: ["scan_receipt", "scan_bill", "scan_id", "expiring"],
  applications: ["id_front_back", "id_photo", "packet", "compress_to_size"],
};

export const USE_CASE_CAMERA_MODE: Record<UseCase, CaptureMode> = {
  study: "document",
  work: "document",
  household: "document",
  applications: "id_card",
};

export interface DefaultFolderSpec {
  key: DefaultFolderKey;
  parent?: DefaultFolderKey;
  sensitive?: boolean;
  shared?: boolean;
  /** Folder name is the year (e.g. tax/2026). */
  isYear?: boolean;
}

export const ALWAYS_CREATED_FOLDERS: DefaultFolderSpec[] = [{ key: "inbox" }, { key: "archive" }];

export const USE_CASE_FOLDERS: Record<UseCase, DefaultFolderSpec[]> = {
  study: [{ key: "study" }, { key: "handouts" }, { key: "notes" }, { key: "mistakes" }],
  work: [
    { key: "work" },
    { key: "work_contracts", parent: "work" },
    { key: "work_invoices", parent: "work" },
    { key: "work_expense_receipts", parent: "work" },
  ],
  household: [
    { key: "ids", sensitive: true },
    { key: "finance" },
    { key: "finance_receipts", parent: "finance" },
    { key: "finance_bills", parent: "finance" },
    { key: "finance_bank_statements", parent: "finance", sensitive: true },
    { key: "tax", sensitive: true },
    { key: "tax_year", parent: "tax", sensitive: true, isYear: true },
    { key: "home" },
    { key: "insurance", sensitive: true },
    { key: "medical", sensitive: true },
    { key: "vehicles" },
    { key: "warranties" },
    { key: "family_shared", shared: true },
  ],
  applications: [{ key: "ids", sensitive: true }, { key: "id_photos" }, { key: "packets" }],
};

export const SENSITIVE_FOLDER_KEYS: ReadonlySet<DefaultFolderKey> = new Set<DefaultFolderKey>([
  "ids",
  "tax",
  "tax_year",
  "medical",
  "insurance",
  "finance_bank_statements",
]);

/** Capture mode → default document type (§8.2.2). Classification may override. */
export const MODE_DEFAULT_TYPE: Record<CaptureMode, DocumentType | null> = {
  document: null,
  id_card: "id_card",
  passport: "passport",
  customs: "form",
  id_photo: "id_photo",
  receipt: "receipt",
  invoice: "invoice",
  bill: "bill",
  business_card: "business_card",
  book: "other",
  exam_paper: "exam_paper",
  mistake: "mistake",
  whiteboard: "other",
  handwritten_notes: "notes",
  form: "form",
  contract: "contract",
  warranty: "warranty",
  insurance_card: "insurance_card",
  tax_form: "tax_form",
  certificate: "certificate",
  medical_record: "medical_record",
  old_photo: null,
  kids_art: null,
};

/** Document type → default folder key (§8.2.2). `null` = inbox. */
export const TYPE_DEFAULT_FOLDER: Record<DocumentType, DefaultFolderKey | null> = {
  id_card: "ids",
  passport: "ids",
  drivers_license: "ids",
  id_photo: "id_photos",
  receipt: "finance_receipts",
  invoice: "work_invoices",
  bill: "finance_bills",
  bank_statement: "finance_bank_statements",
  pay_stub: "finance",
  tax_form: "tax_year",
  contract: "work_contracts",
  lease: "home",
  insurance_policy: "insurance",
  insurance_card: "insurance",
  warranty: "warranties",
  medical_record: "medical",
  certificate: "archive",
  business_card: null,
  exam_paper: "study",
  mistake: "mistakes",
  notes: "notes",
  form: "inbox",
  other: "inbox",
};

/** Modes whose scans are saved to the phone's photo album by default (§8.9.6). */
export const MODES_SAVE_TO_PHOTOS_BY_DEFAULT: ReadonlySet<CaptureMode> = new Set<CaptureMode>([
  "old_photo",
  "kids_art",
  "id_photo",
]);

/** Standard ID-1 card size, printed 1:1 (§8.7). */
export const ID1_CARD_MM = { width: 85.6, height: 53.98 } as const;
export const PAPER_MM = { A4: { width: 210, height: 297 }, Letter: { width: 215.9, height: 279.4 } } as const;

/** File-size targets offered by "compress to size" (§8.4). */
export const COMPRESS_TARGETS_BYTES = [200 * 1024, 1024 ** 2, 2 * 1024 ** 2, 5 * 1024 ** 2, 10 * 1024 ** 2] as const;
