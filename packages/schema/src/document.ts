import { z } from "zod";
import { Box, Currency, Id, IsoDate, IsoDateTime, Locale, RegionCode } from "./common.ts";

/**
 * The document model and the public file format (§7.1, §8.9.2, App. A, App. C).
 *
 * A Freedomscan document is ONE PDF that contains page images, an invisible text layer,
 * XMP/Info metadata and an embedded `document.json` (this schema). Everything in our
 * indexes is a cache that can be rebuilt from the PDFs.
 */

export const DOCUMENT_SCHEMA_VERSION = "freedomscan.document/1.0" as const;

// ---------------------------------------------------------------------------
// Document types & their fields (App. A). `*` sensitive fields are masked in UI.
// ---------------------------------------------------------------------------

export const DocumentType = z.enum([
  "id_card",
  "passport",
  "drivers_license",
  "id_photo",
  "receipt",
  "invoice",
  "bill",
  "bank_statement",
  "pay_stub",
  "tax_form",
  "contract",
  "lease",
  "insurance_policy",
  "insurance_card",
  "warranty",
  "medical_record",
  "certificate",
  "business_card",
  "exam_paper",
  "mistake",
  "notes",
  "form",
  "other",
]);
export type DocumentType = z.infer<typeof DocumentType>;

export type FieldValueKind = "text" | "date" | "money" | "number" | "id" | "enum" | "list" | "period";

export interface FieldDef {
  key: string;
  kind: FieldValueKind;
  /** Masked in UI (e.g. "•••• 1234"), hidden from AI unless granted. */
  sensitive?: boolean;
  /** Fields that can create reminders (§8.15). */
  reminder?: ReminderKind;
}

const f = (key: string, kind: FieldValueKind, extra: Partial<FieldDef> = {}): FieldDef => ({ key, kind, ...extra });

/** Field catalog per document type (App. A). Keys are stable API identifiers. */
export const DOCUMENT_FIELDS: Record<DocumentType, FieldDef[]> = {
  id_card: [
    f("name", "text"),
    f("idNumber", "id", { sensitive: true }),
    f("birthDate", "date"),
    f("sex", "enum"),
    f("address", "text"),
    f("expiryDate", "date", { reminder: "id_expiry" }),
    f("issuer", "text"),
    f("country", "text"),
  ],
  passport: [
    f("name", "text"),
    f("passportNumber", "id", { sensitive: true }),
    f("nationality", "text"),
    f("birthDate", "date"),
    f("sex", "enum"),
    f("issueDate", "date"),
    f("expiryDate", "date", { reminder: "passport_expiry" }),
    f("issuingCountry", "text"),
  ],
  drivers_license: [
    f("name", "text"),
    f("licenseNumber", "id", { sensitive: true }),
    f("birthDate", "date"),
    f("expiryDate", "date", { reminder: "id_expiry" }),
    f("region", "text"),
    f("class", "text"),
  ],
  id_photo: [f("spec", "text"), f("size", "text"), f("background", "enum"), f("checks", "list")],
  receipt: [
    f("vendor", "text"),
    f("date", "date"),
    f("total", "money"),
    f("tax", "money"),
    f("currency", "text"),
    f("paymentMethod", "text"),
    f("cardLast4", "text"),
    f("category", "text"),
    f("returnBy", "date", { reminder: "return_by" }),
  ],
  invoice: [
    f("invoiceNumber", "text"),
    f("issuer", "text"),
    f("recipient", "text"),
    f("issueDate", "date"),
    f("dueDate", "date", { reminder: "payment_due" }),
    f("amount", "money"),
    f("currency", "text"),
    f("status", "enum"),
  ],
  bill: [
    f("institution", "text"),
    f("accountNumber", "id", { sensitive: true }),
    f("period", "period"),
    f("amountDue", "money"),
    f("dueDate", "date", { reminder: "payment_due" }),
  ],
  bank_statement: [
    f("bank", "text"),
    f("accountLast4", "text"),
    f("period", "period"),
    f("openingBalance", "money"),
    f("closingBalance", "money"),
  ],
  pay_stub: [
    f("employer", "text"),
    f("period", "period"),
    f("payDate", "date"),
    f("grossPay", "money"),
    f("netPay", "money"),
  ],
  tax_form: [
    f("formType", "text"),
    f("taxYear", "number"),
    f("payer", "text"),
    f("amount", "money"),
    f("taxpayerId", "id", { sensitive: true }),
  ],
  contract: [
    f("parties", "list"),
    f("title", "text"),
    f("effectiveDate", "date"),
    f("expiryDate", "date"),
    f("renewal", "text"),
    f("noticePeriodDays", "number"),
    f("noticeDeadline", "date", { reminder: "contract_notice" }),
    f("amount", "money"),
  ],
  lease: [
    f("landlord", "text"),
    f("address", "text"),
    f("startDate", "date"),
    f("endDate", "date"),
    f("monthlyRent", "money"),
    f("deposit", "money"),
    f("noticePeriodDays", "number"),
    f("noticeDeadline", "date", { reminder: "contract_notice" }),
    f("petClause", "text"),
  ],
  insurance_policy: [
    f("insurer", "text"),
    f("policyNumber", "id", { sensitive: true }),
    f("kind", "text"),
    f("insured", "text"),
    f("period", "period"),
    f("premium", "money"),
    f("renewalDate", "date", { reminder: "insurance_renewal" }),
  ],
  insurance_card: [
    f("insurer", "text"),
    f("memberId", "id", { sensitive: true }),
    f("insured", "text"),
    f("validUntil", "date", { reminder: "id_expiry" }),
  ],
  warranty: [
    f("product", "text"),
    f("brand", "text"),
    f("model", "text"),
    f("serialNumber", "text"),
    f("purchaseDate", "date"),
    f("warrantyExpiry", "date", { reminder: "warranty_expiry" }),
    f("purchasePlace", "text"),
  ],
  medical_record: [f("institution", "text"), f("date", "date"), f("kind", "text"), f("physician", "text")],
  certificate: [f("name", "text"), f("issuer", "text"), f("date", "date"), f("holder", "text")],
  business_card: [
    f("name", "text"),
    f("title", "text"),
    f("company", "text"),
    f("phone", "text"),
    f("email", "text"),
    f("address", "text"),
    f("website", "text"),
  ],
  exam_paper: [f("subject", "text"), f("date", "date"), f("score", "number"), f("questionCount", "number")],
  mistake: [
    f("subject", "text"),
    f("knowledgePoint", "text"),
    f("cause", "enum"),
    f("difficulty", "number"),
    f("reviewStatus", "enum"),
    f("nextReviewDate", "date", { reminder: "mistake_review" }),
  ],
  notes: [f("title", "text"), f("date", "date"), f("subject", "text")],
  form: [f("formName", "text"), f("issuer", "text"), f("fields", "list")],
  other: [f("title", "text"), f("date", "date"), f("sender", "text")],
};

/** Types that default to "sensitive" (§9.1): IDs, passports, medical, tax, bank statements, insurance cards. */
export const SENSITIVE_DOCUMENT_TYPES: ReadonlySet<DocumentType> = new Set<DocumentType>([
  "id_card",
  "passport",
  "drivers_license",
  "tax_form",
  "medical_record",
  "bank_statement",
  "insurance_card",
  // Filed into the sensitive "insurance" folder by default (App. A); stays sensitive if moved.
  "insurance_policy",
]);

export const Sensitivity = z.enum(["normal", "sensitive"]);
export type Sensitivity = z.infer<typeof Sensitivity>;

// ---------------------------------------------------------------------------
// Capture modes (§8.2.2) — 22 scene modes on the camera mode dial.
// ---------------------------------------------------------------------------

export const CaptureMode = z.enum([
  "document",
  "id_card",
  "passport",
  "id_photo",
  "receipt",
  "invoice",
  "bill",
  "business_card",
  "book",
  "exam_paper",
  "mistake",
  "whiteboard",
  "handwritten_notes",
  "form",
  "contract",
  "warranty",
  "insurance_card",
  "tax_form",
  "certificate",
  "medical_record",
  "old_photo",
  "kids_art",
]);
export type CaptureMode = z.infer<typeof CaptureMode>;

// ---------------------------------------------------------------------------
// Fields, reminders, versions
// ---------------------------------------------------------------------------

export const FieldValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);
export type FieldValue = z.infer<typeof FieldValue>;

/** An extracted, typed value with confidence and source location (§7.1 Field, App. C). */
export const Field = z.object({
  key: z.string().min(1),
  value: FieldValue,
  currency: Currency.optional(),
  /** 0..1. See CONFIDENCE in constants.ts: high → apply, medium → apply + "please confirm", low → ask. */
  confidence: z.number().min(0).max(1),
  /** 1-based page number where the value was found. */
  page: z.int().min(1).optional(),
  box: Box.optional(),
  needsReview: z.boolean().optional(),
  /** True once a human confirmed or edited the value. */
  confirmed: z.boolean().optional(),
});
export type Field = z.infer<typeof Field>;

export const ReminderKind = z.enum([
  "passport_expiry",
  "id_expiry",
  "insurance_renewal",
  "warranty_expiry",
  "payment_due",
  "contract_notice",
  "return_by",
  "mistake_review",
  "custom",
]);
export type ReminderKind = z.infer<typeof ReminderKind>;

/** "N days/months before". Passport uses months (9 and 6), the rest use days (§8.15). */
export const LeadTime = z.object({ days: z.int().min(0).optional(), months: z.int().min(0).optional() });
export type LeadTime = z.infer<typeof LeadTime>;

/** Reminder spec embedded in document.json (the server/app materializes `Reminder` objects from it). */
export const ReminderSpec = z.object({
  kind: ReminderKind,
  fieldKey: z.string().optional(),
  dueDate: IsoDate,
  leadTimes: z.array(LeadTime),
  enabled: z.boolean().default(true),
  /** Family member account ids to notify (shared folders, §8.16). */
  assignees: z.array(Id).optional(),
});
export type ReminderSpec = z.infer<typeof ReminderSpec>;

export const AuthorKind = z.enum(["user", "device", "ai", "member", "system", "inbox"]);
export type AuthorKind = z.infer<typeof AuthorKind>;

/** Who created a version: "我／iPhone", "AI／Claude", "家人／Anna" (§8.8.3). */
export const VersionAuthor = z.object({
  kind: AuthorKind,
  name: z.string().optional(),
  device: z.string().optional(),
  accountId: Id.optional(),
  aiClientId: Id.optional(),
});
export type VersionAuthor = z.infer<typeof VersionAuthor>;

export const VersionInfo = z.object({
  number: z.int().min(1),
  author: VersionAuthor,
  createdAt: IsoDateTime,
  reason: z.string().optional(),
  parentNumber: z.int().min(1).optional(),
  /** Named variants, e.g. exam paper "original" / "blank" (§8.6). */
  label: z.string().optional(),
});
export type VersionInfo = z.infer<typeof VersionInfo>;

export const SourceKind = z.enum([
  "camera",
  "photos",
  "share_extension",
  "upload",
  "inbox_link",
  "phone_handoff",
  "ai",
  "import",
  "email",
]);
export type SourceKind = z.infer<typeof SourceKind>;

export const DocumentSource = z.object({
  kind: SourceKind,
  mode: CaptureMode.optional(),
  device: z.string().optional(),
  aiClientId: Id.optional(),
  inboxLinkId: Id.optional(),
  submissionId: Id.optional(),
  /** e.g. "adobe_scan", "genius_scan", "evernote", "zip" (§8.21). */
  importedFrom: z.string().optional(),
  originalFileName: z.string().optional(),
});
export type DocumentSource = z.infer<typeof DocumentSource>;

export const PageInfo = z.object({
  index: z.int().min(1),
  widthPt: z.number().positive().optional(),
  heightPt: z.number().positive().optional(),
  ocrLanguages: z.array(z.string()).optional(),
  /** Hash of the page's text, lets sync re-OCR only changed pages (§8.9.3). */
  textHash: z.string().optional(),
  imageHash: z.string().optional(),
});
export type PageInfo = z.infer<typeof PageInfo>;

/**
 * `document.json` — embedded inside every PDF and optionally written as a `.json` sidecar.
 * This is a PUBLIC, versioned format (§11, App. C). Additive changes only within 1.x.
 */
export const DocumentMeta = z.object({
  schema: z.literal(DOCUMENT_SCHEMA_VERSION),
  id: Id,
  region: RegionCode,
  title: z.string(),
  type: DocumentType,
  /** BCP-47 language of the content, e.g. "zh-Hant", "en". */
  language: z.string().optional(),
  documentDate: IsoDate.nullable().optional(),
  capturedAt: IsoDateTime,
  source: DocumentSource,
  /** Human-readable folder path relative to the library root, "/" separated, e.g. "財務/收據/2026". */
  folder: z.string(),
  tags: z.array(z.string()).default([]),
  sensitivity: Sensitivity,
  pages: z.int().min(0),
  pageInfo: z.array(PageInfo).optional(),
  fields: z.array(Field).default([]),
  reminders: z.array(ReminderSpec).default([]),
  version: VersionInfo,
  /** SHA-256 of the normalized text / images, for duplicate detection (§8.3 step 8). */
  contentHash: z.string().optional(),
  /** Similarity fingerprint (e.g. 64-bit simhash hex) for near-duplicate detection. */
  fingerprint: z.string().optional(),
  /** Classification confidence 0..1 (§2.6 principle 6). */
  typeConfidence: z.number().min(0).max(1).optional(),
});
export type DocumentMeta = z.infer<typeof DocumentMeta>;
export type DocumentMetaInput = z.input<typeof DocumentMeta>;

export function parseDocumentMeta(input: unknown): DocumentMeta {
  return DocumentMeta.parse(input);
}

export function safeParseDocumentMeta(input: unknown) {
  return DocumentMeta.safeParse(input);
}

/** Sidecar file names next to `<name>.pdf` (§8.9.2). */
export const SIDECAR_EXTENSIONS = { json: ".json", markdown: ".md" } as const;

/** System folder at the library root (§7.3). Everything except versions can be rebuilt. */
export const SYSTEM_DIR = ".freedomscan" as const;
export const SYSTEM_SUBDIRS = {
  index: `${SYSTEM_DIR}/index`,
  versions: `${SYSTEM_DIR}/versions`,
  thumbnails: `${SYSTEM_DIR}/thumbnails`,
  settings: `${SYSTEM_DIR}/settings`,
  trash: `${SYSTEM_DIR}/trash`,
  /** Staging area for verified uploads (sync); safe to delete. */
  tmp: `${SYSTEM_DIR}/tmp`,
} as const;

/** Content of `.freedomscan/README.txt` (§7.3), per locale fallback to en. */
export const SYSTEM_DIR_README: Record<Locale, string> = {
  en: "This is a system folder. Please do not modify it by hand. If deleted, the index will be rebuilt, but version history will be lost.",
  "zh-Hant": "這是系統資料夾，請勿手動修改。刪除後索引會重建，但版本紀錄會遺失。",
  "zh-Hans": "这是系统文件夹，请勿手动修改。删除后索引会重建，但版本记录会丢失。",
  ja: "これはシステムフォルダーです。手動で変更しないでください。削除するとインデックスは作り直されますが、バージョン履歴は失われます。",
  ko: "시스템 폴더입니다. 직접 수정하지 마세요. 삭제하면 색인은 다시 만들어지지만 버전 기록은 사라집니다.",
  es: "Esta es una carpeta del sistema. No la modifiques a mano. Si la eliminas, el índice se volverá a crear, pero se perderá el historial de versiones.",
  pt: "Esta é uma pasta do sistema. Não a altere manualmente. Se for apagada, o índice será recriado, mas o histórico de versões será perdido.",
  fr: "Ceci est un dossier système. Ne le modifiez pas à la main. S’il est supprimé, l’index sera reconstruit, mais l’historique des versions sera perdu.",
  de: "Dies ist ein Systemordner. Bitte nicht von Hand ändern. Wird er gelöscht, wird der Index neu aufgebaut, aber der Versionsverlauf geht verloren.",
  it: "Questa è una cartella di sistema. Non modificarla a mano. Se viene eliminata, l’indice verrà ricostruito, ma la cronologia delle versioni andrà persa.",
};
