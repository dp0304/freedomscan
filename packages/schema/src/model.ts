import { z } from "zod";
import { Box, Edition, Id, IsoDate, IsoDateTime, Locale, Platform, RegionCode, UseCase } from "./common.ts";
import { CaptureMode, DOCUMENT_SCHEMA_VERSION, DocumentSource, DocumentType, Field, LeadTime, ReminderKind, ReminderSpec, Sensitivity, VersionInfo } from "./document.ts";

/**
 * Object model (§7.1). These are the shapes exchanged between clients, the server,
 * the sync engine and the MCP server. Persistence layouts are up to each implementation.
 */

// ---------------------------------------------------------------------------
// Accounts, devices, plans
// ---------------------------------------------------------------------------

export const PlanId = z.enum(["free", "plus", "family", "selfhost"]);
export type PlanId = z.infer<typeof PlanId>;

export const LoginMethod = z.enum(["apple", "google", "email_link", "passkey", "phone_sms", "wechat"]);
export type LoginMethod = z.infer<typeof LoginMethod>;

export const Account = z.object({
  id: Id,
  region: RegionCode,
  displayName: z.string(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  locale: Locale,
  /**
   * Where they live ("Asia/Taipei"): reminders come at nine in the morning there. null: nobody has told the server yet, so
   * the app that is open does (`PATCH /v1/me`). Missing: the server is older and doesn't ask.
   */
  timeZone: z.string().nullable().optional(),
  plan: PlanId,
  /** Plus trial end (14 days, no payment method needed, §10.3). */
  trialEndsAt: IsoDateTime.nullable().optional(),
  createdAt: IsoDateTime,
  /** Scheduled deletion (data on Freedomscan Cloud removed within 30 days, §8.9.7). */
  deletionScheduledAt: IsoDateTime.nullable().optional(),
});
export type Account = z.infer<typeof Account>;

export const Device = z.object({
  id: Id,
  name: z.string(),
  platform: Platform,
  createdAt: IsoDateTime,
  lastSeenAt: IsoDateTime,
  current: z.boolean().optional(),
});
export type Device = z.infer<typeof Device>;

export const Usage = z.object({
  /** Bytes stored on Freedomscan Cloud. */
  storageBytes: z.number().min(0),
  storageLimitBytes: z.number().nullable(),
  aiPagesUsed: z.number().min(0),
  aiPagesLimit: z.number().nullable(),
  /** Purchased top-up pages; never expire (§10.1). */
  aiTopUpPages: z.number().min(0),
  mcpCallsToday: z.number().min(0),
  mcpCallsLimit: z.number().nullable(),
  activeShareLinks: z.number().min(0),
  activeInboxLinks: z.number().min(0),
  inboxSubmissionsThisMonth: z.number().min(0),
  /** Over quota → read-only, nothing is deleted (§8.9.1). */
  readOnly: z.boolean(),
  periodStart: IsoDate,
});
export type Usage = z.infer<typeof Usage>;

// ---------------------------------------------------------------------------
// Use profile & home (§3.1, §7.4)
// ---------------------------------------------------------------------------

export const Shortcut = z.enum([
  // study
  "exam_clean",
  "book_scan",
  "extract_text",
  "mistake_book",
  // work
  "scan",
  "pdf_to_word",
  "table_to_excel",
  "sign",
  // household
  "scan_receipt",
  "scan_bill",
  "scan_id",
  "expiring",
  // applications
  "id_front_back",
  "id_photo",
  "packet",
  "compress_to_size",
]);
export type Shortcut = z.infer<typeof Shortcut>;

export const UseProfile = z.object({
  uses: z.array(UseCase),
  shortcuts: z.array(Shortcut),
  moreShortcuts: z.array(Shortcut),
  cameraDefaultMode: CaptureMode,
});
export type UseProfile = z.infer<typeof UseProfile>;

// ---------------------------------------------------------------------------
// Storage (§8.9)
// ---------------------------------------------------------------------------

export const StorageKind = z.enum([
  "device",
  "freedomscan_cloud",
  "google_drive",
  "icloud_drive",
  "dropbox",
  "onedrive",
  "baidu_netdisk",
  "aliyun_drive",
  "jianguoyun",
  "webdav",
  "s3",
  "self_hosted",
]);
export type StorageKind = z.infer<typeof StorageKind>;

export const SyncState = z.enum(["local", "syncing", "synced", "offline", "conflict", "failed"]);
export type SyncState = z.infer<typeof SyncState>;

export const StorageTarget = z.object({
  id: Id,
  kind: StorageKind,
  /** e.g. "name@example.com" or "Synology DS920+". */
  accountLabel: z.string().optional(),
  /** Root folder inside the provider, e.g. "/Freedomscan" or "/自由掃描". */
  rootPath: z.string(),
  /** e.g. Dropbox "app_folder" vs "full"; Google Drive "drive.file". */
  scope: z.string().optional(),
  syncState: SyncState,
  lastSyncedAt: IsoDateTime.nullable().optional(),
  /** Server may read this drive for web + remote MCP (§8.9.5). Off by default. */
  remoteAccessEnabled: z.boolean(),
  saveCopyToPhotos: z.boolean().optional(),
  writeSidecars: z.boolean().optional(),
  versionRetention: z.object({ keepLast: z.int().min(1), maxAgeDays: z.int().min(1) }).optional(),
});
export type StorageTarget = z.infer<typeof StorageTarget>;

// ---------------------------------------------------------------------------
// Library, folders, documents
// ---------------------------------------------------------------------------

export const Library = z.object({
  id: Id,
  kind: z.enum(["personal", "family"]),
  ownerAccountId: Id,
  storageTargetIds: z.array(Id),
  createdAt: IsoDateTime,
});
export type Library = z.infer<typeof Library>;

/** Stable keys for the default folders created per use case (§7.3). Names are localized at creation. */
export const DefaultFolderKey = z.enum([
  "inbox",
  "archive",
  "study",
  "handouts",
  "notes",
  "mistakes",
  "work",
  "work_contracts",
  "work_invoices",
  "work_expense_receipts",
  "ids",
  "finance",
  "finance_receipts",
  "finance_bills",
  "finance_bank_statements",
  "tax",
  "tax_year",
  "home",
  "insurance",
  "medical",
  "vehicles",
  "warranties",
  "family_shared",
  "family_artwork",
  "id_photos",
  "packets",
  "applicants",
]);
export type DefaultFolderKey = z.infer<typeof DefaultFolderKey>;

export const Folder = z.object({
  id: Id,
  libraryId: Id,
  parentId: Id.nullable(),
  name: z.string(),
  /** Full path from library root, "/" separated. */
  path: z.string(),
  sensitive: z.boolean(),
  systemKey: DefaultFolderKey.optional(),
  /** Shared with family (lives in the family library). */
  shared: z.boolean().optional(),
  /** The caller can look, but change nothing in it: somebody else's folder, shared with "can view". */
  readOnly: z.boolean().optional(),
});
export type Folder = z.infer<typeof Folder>;

/** Lightweight row for lists and search results. */
export const DocumentSummary = z.object({
  id: Id,
  libraryId: Id,
  folderId: Id,
  folderPath: z.string(),
  title: z.string(),
  type: DocumentType,
  documentDate: IsoDate.nullable(),
  capturedAt: IsoDateTime,
  pages: z.int().min(0),
  sensitivity: Sensitivity,
  tags: z.array(z.string()),
  needsReview: z.boolean(),
  /**
   * It came by link and has pages that are only a picture, which no app has read yet; the server can't. An app with a
   * reader reads them and sends a version with their text. Finds it none: `PATCH` with `needsReading: false`.
   */
  needsReading: z.boolean().optional(),
  syncState: SyncState,
  versionNumber: z.int().min(1),
  sizeBytes: z.number().min(0).optional(),
  /**
   * The first page as a small picture (`GET /v1/documents/:id/picture`), under the address of the server. It changes
   * when the page does, and only then.
   */
  thumbnailUrl: z.string().optional(),
  trashedAt: IsoDateTime.nullable().optional(),
});
export type DocumentSummary = z.infer<typeof DocumentSummary>;

export const AiAccessStatus = z.object({
  clientId: Id,
  clientName: z.string(),
  level: z.lazy(() => PermissionLevel),
});
export type AiAccessStatus = z.infer<typeof AiAccessStatus>;

export const DocumentDetail = DocumentSummary.extend({
  fields: z.array(Field),
  versions: z.array(VersionInfo),
  reminders: z.array(z.lazy(() => Reminder)),
  aiAccess: z.array(AiAccessStatus),
  language: z.string().optional(),
  typeConfidence: z.number().optional(),
  source: DocumentSource.optional(),
});
export type DocumentDetail = z.infer<typeof DocumentDetail>;

/**
 * The `meta` part of an upload: what a client knows about a file. With `schema` it is all there is to know, whatever
 * the PDF says of itself (the web app, which has read the file). Without, it goes before what the PDF says (sync
 * clients: `title`, `folderId`). A complete document.json, with `id`, is taken as it is.
 */
export const UploadDraft = z.object({
  schema: z.literal(DOCUMENT_SCHEMA_VERSION).optional(),
  /** A document of its own, although the PDF names one that is there already. */
  copy: z.boolean().optional(),
  title: z.string().optional(),
  folderId: Id.optional(),
  type: DocumentType.optional(),
  language: z.string().optional(),
  documentDate: IsoDate.nullable().optional(),
  capturedAt: IsoDateTime.optional(),
  source: DocumentSource.optional(),
  tags: z.array(z.string()).optional(),
  sensitivity: Sensitivity.optional(),
  fields: z.array(Field).optional(),
  reminders: z.array(ReminderSpec).optional(),
  typeConfidence: z.number().min(0).max(1).optional(),
  /** Name of the first version, e.g. "Original". */
  versionLabel: z.string().optional(),
  /** When the file was made, if it lay somewhere else until now. */
  versionCreatedAt: IsoDateTime.optional(),
  needsReview: z.boolean().optional(),
});
export type UploadDraft = z.infer<typeof UploadDraft>;

export const Tag = z.object({ name: z.string(), count: z.int().min(0).optional() });
export type Tag = z.infer<typeof Tag>;

/** Saved search (§8.8.4). `query` uses the search syntax (see SearchQuery in api.ts). */
export const SmartFolder = z.object({ id: Id, name: z.string(), query: z.string(), createdAt: IsoDateTime });
export type SmartFolder = z.infer<typeof SmartFolder>;

/** Auto-filing rule (§8.8.5): "if type is receipt and vendor contains Uber → work/expense receipts + tag". */
export const RuleCondition = z.object({
  field: z.string(), // "type" | "folder" | "title" | "text" | any field key
  op: z.enum(["eq", "neq", "contains", "gt", "gte", "lt", "lte", "exists"]),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
});
export type RuleCondition = z.infer<typeof RuleCondition>;

export const RuleAction = z.object({
  moveToFolderId: Id.optional(),
  addTags: z.array(z.string()).optional(),
  rename: z.string().optional(),
  setSensitivity: Sensitivity.optional(),
});
export type RuleAction = z.infer<typeof RuleAction>;

export const FilingRule = z.object({
  id: Id,
  name: z.string(),
  order: z.int(),
  enabled: z.boolean(),
  match: z.enum(["all", "any"]),
  conditions: z.array(RuleCondition).min(1),
  action: RuleAction,
});
export type FilingRule = z.infer<typeof FilingRule>;

// ---------------------------------------------------------------------------
// Study: mistakes (§8.6)
// ---------------------------------------------------------------------------

export const MistakeCause = z.enum(["careless", "not_understood", "misremembered", "misread"]);
export type MistakeCause = z.infer<typeof MistakeCause>;

export const ReviewStatus = z.enum(["new", "reviewing", "mastered"]);
export type ReviewStatus = z.infer<typeof ReviewStatus>;

export const Mistake = z.object({
  id: Id,
  documentId: Id,
  page: z.int().min(1),
  box: Box,
  subject: z.string(),
  knowledgePoint: z.string().optional(),
  cause: MistakeCause.optional(),
  difficulty: z.int().min(1).max(5).optional(),
  status: ReviewStatus,
  /** Index into MISTAKE_REVIEW_INTERVAL_DAYS. */
  step: z.int().min(0),
  nextReviewDate: IsoDate.nullable(),
  createdAt: IsoDateTime,
  imageUrl: z.string().optional(),
});
export type Mistake = z.infer<typeof Mistake>;

// ---------------------------------------------------------------------------
// Profile cards & auto-fill (§8.14)
// ---------------------------------------------------------------------------

export const ProfileValueKey = z.enum([
  "fullName",
  "givenName",
  "familyName",
  /** In Latin letters, as in the passport, when `fullName` is written in another script. */
  "latinName",
  "birthDate",
  "birthPlace",
  "sex",
  "nationality",
  "address",
  "previousAddresses",
  "phone",
  /** The telephone at home, where a form asks for it beside the mobile one. */
  "homePhone",
  "email",
  "passportNumber",
  "passportIssueDate",
  "passportExpiry",
  "driversLicenseNumber",
  "driversLicenseExpiry",
  "idNumber",
  "employer",
  "occupation",
]);
export type ProfileValueKey = z.infer<typeof ProfileValueKey>;

export const ProfileValue = z.object({
  key: ProfileValueKey,
  value: z.union([z.string(), z.array(z.string())]),
  sensitive: z.boolean(),
  sourceDocumentId: Id.optional(),
  sourceDate: IsoDate.optional(),
  confirmedAt: IsoDateTime,
});
export type ProfileValue = z.infer<typeof ProfileValue>;

export const ProfileCard = z.object({
  id: Id,
  relation: z.enum(["self", "spouse", "child", "parent", "other"]),
  displayName: z.string(),
  values: z.array(ProfileValue),
  /** CN: separate consent before storing sensitive personal info (§8.14). */
  sensitiveConsentAt: IsoDateTime.nullable().optional(),
  updatedAt: IsoDateTime,
});
export type ProfileCard = z.infer<typeof ProfileCard>;

// ---------------------------------------------------------------------------
// Reminders (§8.15)
// ---------------------------------------------------------------------------

export const Reminder = z.object({
  id: Id,
  documentId: Id.nullable(),
  mistakeId: Id.optional(),
  kind: ReminderKind,
  title: z.string(),
  fieldKey: z.string().optional(),
  dueDate: IsoDate,
  leadTimes: z.array(LeadTime),
  /** Next time a notification fires; null when all lead times passed or disabled. */
  nextFireAt: IsoDateTime.nullable(),
  enabled: z.boolean(),
  assigneeAccountIds: z.array(Id).optional(),
});
export type Reminder = z.infer<typeof Reminder>;

// ---------------------------------------------------------------------------
// Packets & destination presets (§8.13, App. D) — templates live in @freedomscan/regions
// ---------------------------------------------------------------------------

export const SourceRef = z.object({
  url: z.string().url().nullable(),
  /** Date the entry was last checked against the official source; null = not yet verified. */
  checkedAt: IsoDate.nullable(),
  note: z.string().optional(),
});
export type SourceRef = z.infer<typeof SourceRef>;

export const PacketRequirement = z.object({
  id: z.string(),
  /** i18n key or literal label. */
  label: z.string(),
  docTypes: z.array(DocumentType).min(1),
  minCount: z.int().min(1).default(1),
  maxCount: z.int().min(1).optional(),
  /** e.g. pay stubs from the last 90 days. */
  maxAgeDays: z.int().min(1).optional(),
  /** Field that dates the document for maxAgeDays (default: documentDate). */
  ageField: z.string().optional(),
  required: z.boolean(),
  suggestedMode: CaptureMode.optional(),
  /**
   * Alternatives, written `group` or `group/option`. Requirements with the same `group` (the part
   * before "/") are alternatives: the group is met when ONE option is met. All requirements sharing
   * the same `group/option` must be met together. Example, I-9: "List A" = `i9/a`; "List B" and
   * "List C" = `i9/bc` (both needed). Requirements without `anyOfGroup` are always needed if `required`.
   */
  anyOfGroup: z.string().optional(),
  notes: z.string().optional(),
});
export type PacketRequirement = z.infer<typeof PacketRequirement>;

export const PacketTemplate = z.object({
  id: z.string(),
  edition: Edition,
  /** ISO country or "generic". */
  country: z.string(),
  title: z.string(),
  description: z.string().optional(),
  requirements: z.array(PacketRequirement).min(1),
  destinationPresetId: z.string().optional(),
  source: SourceRef,
});
export type PacketTemplate = z.infer<typeof PacketTemplate>;

export const DestinationPreset = z.object({
  id: z.string(),
  edition: Edition,
  country: z.string(),
  /** e.g. "USCIS online filing", "UK visa application upload". */
  name: z.string(),
  formats: z.array(z.enum(["pdf", "jpg", "png", "heic", "tiff"])).min(1),
  maxFileBytes: z.number().int().positive().optional(),
  maxTotalBytes: z.number().int().positive().optional(),
  maxPagesPerFile: z.int().positive().optional(),
  color: z.enum(["color", "grayscale", "bw", "any"]).default("any"),
  dpi: z.object({ min: z.int().positive().optional(), max: z.int().positive().optional() }).optional(),
  paper: z.enum(["A4", "Letter", "any"]).default("any"),
  combine: z.enum(["single_file", "file_per_item", "any"]).default("any"),
  fileNamePattern: z.string().optional(),
  notes: z.string().optional(),
  source: SourceRef,
});
export type DestinationPreset = z.infer<typeof DestinationPreset>;

export const PacketItemStatus = z.enum(["found", "missing", "expired", "partial"]);
export type PacketItemStatus = z.infer<typeof PacketItemStatus>;

export const PacketItem = z.object({
  requirementId: z.string(),
  label: z.string(),
  status: PacketItemStatus,
  documentIds: z.array(Id),
  /** e.g. "found 1 of 3", "older than 90 days". */
  detail: z.string().optional(),
});
export type PacketItem = z.infer<typeof PacketItem>;

export const PacketOutputRecord = z.object({
  at: IsoDateTime,
  method: z.enum(["preset_export", "share_link", "folder", "print"]),
  recipient: z.string().optional(),
  documentVersions: z.array(z.object({ documentId: Id, versionNumber: z.int() })),
  shareLinkId: Id.optional(),
});
export type PacketOutputRecord = z.infer<typeof PacketOutputRecord>;

export const Packet = z.object({
  id: Id,
  title: z.string(),
  templateId: z.string().nullable(),
  /** Free-text purpose when created from a sentence ("I want to apply for a UK visa"). */
  purpose: z.string().optional(),
  items: z.array(PacketItem),
  destinationPresetId: z.string().optional(),
  outputs: z.array(PacketOutputRecord),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Packet = z.infer<typeof Packet>;

/** ID photo spec (§8.7, App. E). Data lives in @freedomscan/regions (CC BY-SA 4.0). */
export const IdPhotoSpec = z.object({
  id: z.string(),
  country: z.string(),
  /** e.g. "passport", "visa", "id_card", "resume". */
  purpose: z.string(),
  name: z.string(),
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  pixels: z.object({ width: z.int().positive(), height: z.int().positive() }).optional(),
  dpi: z.int().positive().optional(),
  headHeightMm: z.object({ min: z.number(), max: z.number() }).optional(),
  /** Distance from photo bottom to eye line. */
  eyeLineFromBottomMm: z.object({ min: z.number(), max: z.number() }).optional(),
  backgrounds: z.array(z.enum(["white", "off_white", "light_gray", "light", "blue", "red"])).min(1),
  glassesAllowed: z.boolean(),
  minFileBytes: z.int().positive().optional(),
  maxFileBytes: z.int().positive().optional(),
  notes: z.string().optional(),
  source: SourceRef,
});
export type IdPhotoSpec = z.infer<typeof IdPhotoSpec>;

// ---------------------------------------------------------------------------
// Share links (§8.11) & inbox links (§8.12)
// ---------------------------------------------------------------------------

export const ShareLink = z.object({
  id: Id,
  token: z.string(),
  url: z.string(),
  documentIds: z.array(Id).min(1),
  /** What the documents that are still there are called, for the list of whoever shares them. */
  titles: z.array(z.string()).optional(),
  /** Optional page subset per document (1-based). */
  pages: z.record(z.string(), z.array(z.int().min(1))).optional(),
  expiresAt: IsoDateTime,
  hasPassword: z.boolean(),
  /** CN edition: 4-char extraction code, on by default. */
  extractionCode: z.string().optional(),
  allowDownload: z.boolean(),
  watermarkText: z.string().optional(),
  requireEmailVerification: z.boolean(),
  createdAt: IsoDateTime,
  revokedAt: IsoDateTime.nullable(),
  viewCount: z.int().min(0),
});
export type ShareLink = z.infer<typeof ShareLink>;

export const ShareAccessEvent = z.object({
  at: IsoDateTime,
  action: z.enum(["view", "download", "unlock_failed"]),
  /** Approximate region only, e.g. "US-CA" (§8.11). */
  approxRegion: z.string().optional(),
  verifiedEmail: z.string().optional(),
});
export type ShareAccessEvent = z.infer<typeof ShareAccessEvent>;

export const InboxItem = z.object({
  id: z.string(),
  name: z.string(),
  required: z.boolean(),
  suggestedMode: CaptureMode.optional(),
  maxPages: z.int().positive().optional(),
  description: z.string().optional(),
});
export type InboxItem = z.infer<typeof InboxItem>;

export const InboxLink = z.object({
  id: Id,
  token: z.string(),
  url: z.string(),
  name: z.string(),
  ownerDisplayName: z.string(),
  items: z.array(InboxItem).min(1),
  destinationFolderId: Id,
  expiresAt: IsoDateTime,
  maxSubmissions: z.int().positive().nullable(),
  verification: z.enum(["none", "email", "phone"]),
  notifyOnSubmission: z.boolean(),
  createdAt: IsoDateTime,
  revokedAt: IsoDateTime.nullable(),
  submissionCount: z.int().min(0),
});
export type InboxLink = z.infer<typeof InboxLink>;

export const SubmissionFile = z.object({
  itemId: z.string(),
  fileName: z.string(),
  pages: z.int().min(0),
  sizeBytes: z.number().min(0),
  documentId: Id.optional(),
  scanStatus: z.enum(["pending", "clean", "infected", "rejected"]).default("pending"),
});
export type SubmissionFile = z.infer<typeof SubmissionFile>;

export const Submission = z.object({
  id: Id,
  inboxLinkId: Id,
  senderName: z.string(),
  senderEmail: z.string().optional(),
  senderPhone: z.string().optional(),
  verified: z.boolean(),
  files: z.array(SubmissionFile),
  status: z.enum(["in_progress", "submitted", "processed", "rejected"]),
  createdAt: IsoDateTime,
  submittedAt: IsoDateTime.nullable(),
});
export type Submission = z.infer<typeof Submission>;

// ---------------------------------------------------------------------------
// Family (§8.16, App. G)
// ---------------------------------------------------------------------------

export const FamilyRole = z.enum(["manager", "editor", "viewer"]);
export type FamilyRole = z.infer<typeof FamilyRole>;

export const Member = z.object({
  accountId: Id,
  displayName: z.string(),
  role: FamilyRole,
  /** Children are managed profiles without their own account in v1. */
  managedChild: z.boolean().optional(),
  joinedAt: IsoDateTime,
});
export type Member = z.infer<typeof Member>;

export const EmergencyAccess = z.object({
  trusteeAccountId: Id,
  /** Present when the caller is the trustee (entries granted to them by other owners). */
  ownerAccountId: Id.optional(),
  folderIds: z.array(Id),
  waitingDays: z.int().min(0).default(7),
  request: z
    .object({
      requestedAt: IsoDateTime,
      status: z.enum(["pending", "granted", "denied", "revoked"]),
      grantsAt: IsoDateTime,
    })
    .nullable()
    .optional(),
});
export type EmergencyAccess = z.infer<typeof EmergencyAccess>;

export const Family = z.object({
  id: Id,
  libraryId: Id,
  /** Whose family it is: this member can't leave, and is always a manager. */
  ownerAccountId: Id.optional(),
  members: z.array(Member).max(6),
  sharedFolderIds: z.array(Id),
  emergencyAccess: z.array(EmergencyAccess),
  createdAt: IsoDateTime,
});
export type Family = z.infer<typeof Family>;

// ---------------------------------------------------------------------------
// AI clients, grants, audit, proposals (§8.18, App. F, App. G)
// ---------------------------------------------------------------------------

/**
 * Per-AI, per-folder permission levels (§8.18.3):
 * hidden  — the folder does not exist for this AI
 * titles  — search returns titles/type/date only
 * read    — full text + fields + 10-minute PDF links
 * propose — read + save/edit as proposals the user confirms in the app
 * write   — read + save/tag/field edits without confirmation; share & redact still confirmed
 */
export const PermissionLevel = z.enum(["hidden", "titles", "read", "propose", "write"]);
export type PermissionLevel = z.infer<typeof PermissionLevel>;

export const PERMISSION_ORDER: Record<PermissionLevel, number> = { hidden: 0, titles: 1, read: 2, propose: 3, write: 4 };

export const AiClientKind = z.enum(["claude", "chatgpt", "other"]);
export type AiClientKind = z.infer<typeof AiClientKind>;

export const AiClient = z.object({
  id: Id,
  name: z.string(),
  kind: AiClientKind,
  connectedAt: IsoDateTime,
  lastUsedAt: IsoDateTime.nullable().optional(),
  revokedAt: IsoDateTime.nullable(),
});
export type AiClient = z.infer<typeof AiClient>;

export const GrantDuration = z.enum(["1h", "30d", "forever"]);
export type GrantDuration = z.infer<typeof GrantDuration>;

export const FolderGrant = z.object({ folderId: Id, level: PermissionLevel });
export type FolderGrant = z.infer<typeof FolderGrant>;

export const AiGrant = z.object({
  clientId: Id,
  folders: z.array(FolderGrant),
  /** Folders not listed get this level (default "hidden"). */
  defaultLevel: PermissionLevel.default("hidden"),
  /** Profile cards need a separate grant (§8.18.3). */
  profileCards: z.boolean().default(false),
  /** create_share_link needs a separate grant (App. F). */
  shareLinks: z.boolean().default(false),
  expiresAt: IsoDateTime.nullable(),
  updatedAt: IsoDateTime,
});
export type AiGrant = z.infer<typeof AiGrant>;

export const AuditActor = z.object({
  kind: z.enum(["user", "member", "ai", "staff", "system"]),
  id: Id.optional(),
  name: z.string().optional(),
});
export type AuditActor = z.infer<typeof AuditActor>;

export const AuditEvent = z.object({
  id: Id,
  at: IsoDateTime,
  actor: AuditActor,
  /** MCP tool name or API action, e.g. "search_documents", "document.read". */
  action: z.string(),
  documentIds: z.array(Id).default([]),
  folderIds: z.array(Id).default([]),
  /** Free-form, never contains document content. */
  detail: z.string().optional(),
  outcome: z.enum(["ok", "denied", "error", "rate_limited"]).default("ok"),
});
export type AuditEvent = z.infer<typeof AuditEvent>;

export const ProposalKind = z.enum(["save_document", "edit", "fill_form", "share_link", "redact"]);
export type ProposalKind = z.infer<typeof ProposalKind>;

export const Proposal = z.object({
  id: Id,
  clientId: Id,
  clientName: z.string(),
  kind: ProposalKind,
  /** "Claude wants to add 1 document to Tax/2026" (§12.10). */
  summary: z.string(),
  documentId: Id.optional(),
  targetFolderId: Id.optional(),
  /** Before/after for the confirmation screen. */
  diff: z.array(z.object({ label: z.string(), before: z.string().nullable(), after: z.string().nullable() })),
  payload: z.unknown(),
  status: z.enum(["pending", "approved", "rejected", "expired"]),
  createdAt: IsoDateTime,
  decidedAt: IsoDateTime.nullable(),
  resultVersion: z.int().optional(),
  /** Set when a new document came out of it: something saved, a redacted copy. */
  resultDocumentId: Id.optional(),
});
export type Proposal = z.infer<typeof Proposal>;

// ---------------------------------------------------------------------------
// Notifications (App. H)
// ---------------------------------------------------------------------------

export const NotificationKind = z.enum([
  "reminder_due",
  "mistake_review",
  "inbox_submission",
  "inbox_missing_items",
  "sync_failed",
  "sync_conflict",
  "ai_write_request",
  "ai_connected",
  "ai_anomaly",
  "storage_almost_full",
  "ai_quota_almost_used",
  "family_new_document",
  "emergency_access_requested",
  "emergency_access_granted",
  "auto_renew_notice",
  "cold_storage_warning",
  "weekly_digest",
  /** A mail or a text message that did not go out, after several attempts. */
  "mail_failed",
]);
export type NotificationKind = z.infer<typeof NotificationKind>;

export const NotificationChannel = z.enum(["push", "email", "sms", "in_app"]);
export type NotificationChannel = z.infer<typeof NotificationChannel>;

export const AppNotification = z.object({
  id: Id,
  kind: NotificationKind,
  title: z.string(),
  body: z.string(),
  channels: z.array(NotificationChannel),
  createdAt: IsoDateTime,
  readAt: IsoDateTime.nullable(),
  /** The page in the web app that it is about: one of `appLink`. */
  link: z.string().optional(),
});
export type AppNotification = z.infer<typeof AppNotification>;
