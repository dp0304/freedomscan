import type { Edition, Locale, Page, Platform, RegionCode, UseCase } from "./common.ts";
import type { CaptureMode, DocumentMeta, DocumentType, Field, ReminderSpec, Sensitivity } from "./document.ts";
import type { FieldFilter } from "./mcp.ts";
import type {
  Account,
  AiClient,
  AiGrant,
  AppNotification,
  AuditEvent,
  DefaultFolderKey,
  Device,
  DocumentDetail,
  DocumentSummary,
  Family,
  FamilyRole,
  FilingRule,
  Folder,
  GrantDuration,
  InboxItem,
  InboxLink,
  LoginMethod,
  Mistake,
  Packet,
  PlanId,
  ProfileCard,
  Proposal,
  Reminder,
  ShareAccessEvent,
  ShareLink,
  SmartFolder,
  StorageKind,
  StorageTarget,
  Submission,
  Usage,
  UseProfile,
} from "./model.ts";

/**
 * REST API contract between clients (apps/web, apps/portal, the iOS and Android apps) and services/server.
 *
 * - Keys are `"<METHOD> <path>"`; `:param` segments are path params.
 * - Authenticated routes use `Authorization: Bearer <sessionToken>`.
 * - `/v1/public/*` routes need no account (share viewer, inbox sender, phone hand-off).
 * - Errors: HTTP status + `ApiError` body.
 * - Upload routes marked (multipart) take `multipart/form-data`; everything else is JSON.
 * - Each deployment serves exactly ONE region (intl-us, intl-eu or cn) — editions never mix.
 */

/**
 * Conventions: a feature this server does not offer answers 501 with code `internal` and
 * `details.feature`; storage full is 507 `quota_exceeded`; an action that needs the user's separate
 * consent for sensitive data answers 403 `forbidden` with `details.reason: "sensitive_consent_required"`.
 */
export type ApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "validation"
  | "conflict"
  | "gone"
  | "quota_exceeded"
  | "rate_limited"
  | "payment_required"
  | "region_mismatch"
  | "password_required"
  | "verification_required"
  | "internal";

/** Structural stand-in for the DOM/undici `FormData` (schema has no DOM lib). Pass a real FormData. */
export interface MultipartBody {
  append(name: string, value: unknown, fileName?: string): void;
}

export interface ApiError {
  error: { code: ApiErrorCode; message: string; details?: unknown };
}

export interface Session {
  token: string;
  account: Account;
  deviceId: string;
  expiresAt: string;
}

export interface MeResponse {
  account: Account;
  /** Their own library. Folders of others (family) have another `libraryId`. */
  libraryId: string;
  usage: Usage;
  useProfile: UseProfile | null;
  region: RegionCode;
  edition: Edition;
  selfHosted: boolean;
  /** false: mail only gets into the server's log, so nobody can be asked to confirm an address. */
  sendsMail?: boolean;
}

/** Search syntax (§8.8.4): free text + `key:value`, `key>n`, `type:receipt`, `expires:2027`, quoted phrases. */
export interface SearchRequest {
  q: string;
  folderId?: string;
  types?: DocumentType[];
  filters?: FieldFilter[];
  /** Natural-language query (semantic). Does not consume AI quota (§8.8.4). */
  semantic?: boolean;
  /** false: which documents it finds is enough; then as many as `LIMITS.documentsInList` come in one answer. */
  snippets?: boolean;
  limit?: number;
  cursor?: string;
}

export interface SearchHit {
  document: DocumentSummary;
  snippets: { page: number; text: string; highlights: [number, number][] }[];
  score: number;
}

/** A reminder in a list of them all: with what is needed to say which document it belongs to. */
export interface ListedReminder extends Reminder {
  documentTitle?: string;
  documentType?: DocumentType;
}

/** What somebody wrote to be reminded of. A reminder without words of its own carries the name of its document. */
export const ownWords = (r: Pick<Reminder, "kind" | "title">, documentTitle: string | undefined): string | null => (r.kind === "custom" && r.title.trim() && r.title !== documentTitle ? r.title : null);

/** A reminder as document.json has it. */
export function reminderSpec(r: Omit<Reminder, "id" | "documentId">, documentTitle: string): ReminderSpec {
  const words = ownWords(r, documentTitle);
  return {
    kind: r.kind,
    ...(r.fieldKey ? { fieldKey: r.fieldKey } : {}),
    dueDate: r.dueDate,
    leadTimes: r.leadTimes,
    enabled: r.enabled,
    ...(words ? { title: words } : {}),
    ...(r.assigneeAccountIds ? { assignees: r.assigneeAccountIds } : {}),
  };
}

export interface PlanPrice {
  plan: PlanId;
  currency: string;
  /** Minor units (cents / fen). */
  monthly: number | null;
  yearly: number | null;
  /** Not final yet (e.g. a region whose prices still need sign-off); show it as indicative. */
  placeholder?: boolean;
}

export interface ShareLinkCreate {
  documentIds: string[];
  pages?: Record<string, number[]>;
  expiresInDays: number;
  password?: string;
  /** CN edition: server generates a 4-char code unless explicitly disabled. */
  extractionCode?: boolean;
  allowDownload: boolean;
  watermarkText?: string;
  requireEmailVerification?: boolean;
}

export interface InboxLinkCreate {
  name: string;
  items: InboxItem[];
  destinationFolderId: string;
  expiresAt: string;
  maxSubmissions?: number | null;
  verification: "none" | "email" | "phone";
  notifyOnSubmission: boolean;
}

export interface PublicShareView {
  title: string;
  ownerDisplayName: string;
  expiresAt: string;
  locked: boolean;
  /** The first lock that is still closed; a link may have several (code, password, e-mail). */
  lockKind?: "password" | "extraction_code" | "email";
  /** Also said while the link is locked: then the title tells nothing. */
  documentCount?: number;
  allowDownload: boolean;
  documents?: { id: string; title: string; pages: number; fileUrl: string }[];
  watermarkText?: string;
  /** Footer "Shared with Freedomscan" — always shown (§8.11). */
  poweredBy: true;
}

export interface PublicInboxView {
  name: string;
  ownerDisplayName: string;
  expiresAt: string;
  items: InboxItem[];
  verification: "none" | "email" | "phone";
  closed: boolean;
  closedReason?: "expired" | "full" | "revoked";
  /** false: this server sends no mail, so nobody is offered a copy by mail. */
  canSendCopy?: boolean;
}

export interface HandoffSession {
  id: string;
  /** URL encoded in the QR code; opens the app or the browser scanner (apps/portal). */
  url: string;
  /** Desktop polls / subscribes with this secret. */
  secret: string;
  expiresAt: string;
}

export type HandoffEvent =
  | { kind: "connected"; at: string }
  | { kind: "file"; at: string; fileId: string; fileName: string; pages: number; downloadUrl: string }
  | { kind: "done"; at: string };

export type AiTaskKind =
  | "ask"
  | "summarize"
  | "translate"
  | "outline"
  | "explain"
  | "compare"
  | "table_extract"
  | "hq_convert"
  | "split_questions"
  | "suggest_organization"
  | "draft_reply";

export interface AiScope {
  kind: "document" | "folder" | "library";
  id?: string;
}

export interface AiEstimate {
  pages: number;
  remainingThisMonth: number | null;
  /** True when a sensitive document is in scope and the user must confirm sending to cloud AI (§8.17). */
  needsSensitiveConsent: boolean;
  onDevicePossible: boolean;
}

export interface Citation {
  documentId: string;
  title: string;
  page: number;
  quote?: string;
}

export interface AiAnswer {
  text: string;
  citations: Citation[];
  /** Answer is "not found" rather than guessed (§8.17). */
  notFound: boolean;
  pagesUsed: number;
  provider: string;
  aiGenerated: true;
}

export interface StorageConnectRequest {
  kind: StorageKind;
  /** OAuth authorization code / WebDAV credentials / S3 keys depending on kind. */
  credentials: Record<string, string>;
  rootPath?: string;
}

export interface SyncChange {
  documentId: string;
  kind: "upsert" | "trash" | "restore" | "purge";
  versionNumber: number;
  folderPath: string;
  title: string;
  at: string;
  /** PDF file name inside `folderPath`, so clients can fetch and verify it. */
  fileName?: string;
  /** Size of the current PDF version in bytes (absent for trash/purge). */
  sizeBytes?: number;
}

export interface ImportReport {
  imported: number;
  duplicates: number;
  failed: { fileName: string; reason: string }[];
}

/** Every route. Request: `params` (path), `query`, `body`. Response: `res`. */
export interface ApiRoutes {
  // --- Health & config -------------------------------------------------------
  "GET /v1/health": { res: { ok: true; region: RegionCode; version: string } };
  "GET /v1/config": {
    res: {
      region: RegionCode;
      edition: Edition;
      selfHosted: boolean;
      loginMethods: LoginMethod[];
      /** Of these, the ones whose code nobody sends: it stands in the server's log (no mail or text message service is set up). */
      codesInLog?: LoginMethod[];
      storageKinds: StorageKind[];
      plans: PlanPrice[];
      /** What the people behind this server say about personal data, and their terms. null or missing: nothing to show. */
      privacyUrl?: string | null;
      termsUrl?: string | null;
    };
  };

  // --- Auth & account (§8.20) ---------------------------------------------------
  "POST /v1/auth/email/start": { body: { email: string; locale?: Locale }; res: { ok: true } };
  "POST /v1/auth/email/verify": { body: { email: string; code: string; deviceName: string; platform?: Platform }; res: Session };
  "POST /v1/auth/sms/start": { body: { phone: string; locale?: Locale }; res: { ok: true } };
  "POST /v1/auth/sms/verify": { body: { phone: string; code: string; deviceName: string; platform?: Platform }; res: Session };
  "POST /v1/auth/oauth/:provider": {
    params: { provider: "apple" | "google" | "wechat" };
    body: { idToken?: string; code?: string; deviceName: string; platform?: Platform };
    res: Session;
  };
  "POST /v1/auth/passkey/options": { body: { email?: string }; res: { options: unknown; challengeId: string } };
  "POST /v1/auth/passkey/verify": { body: { challengeId: string; response: unknown; deviceName: string; platform?: Platform }; res: Session };
  "POST /v1/auth/logout": { res: { ok: true } };
  "GET /v1/me": { res: MeResponse };
  /** `timeZone`: a name of the IANA list, as `Intl.DateTimeFormat().resolvedOptions().timeZone` gives it. */
  "PATCH /v1/me": { body: { displayName?: string; locale?: Locale; timeZone?: string; useProfile?: { uses: UseCase[] } }; res: MeResponse };
  /** The account and everything in it goes in 30 days. Until then it can be used as before. */
  "DELETE /v1/me": { res: { deletionScheduledAt: string } };
  /** Changed their mind: the account stays. */
  "POST /v1/me/keep": { res: MeResponse };
  "GET /v1/devices": { res: Device[] };
  "DELETE /v1/devices/:id": { params: { id: string }; res: { ok: true } };
  "GET /v1/plans": { res: PlanPrice[] };
  "GET /v1/usage": { res: Usage };
  "POST /v1/billing/checkout": {
    body: { plan: PlanId; period: "monthly" | "yearly" } | { topUp: "ai_pages_500" };
    res: { checkoutUrl: string };
  };
  "POST /v1/billing/trial": { res: { trialEndsAt: string } };

  // --- Storage (§8.9) ------------------------------------------------------------
  "GET /v1/storage/targets": { res: StorageTarget[] };
  "POST /v1/storage/targets": { body: StorageConnectRequest; res: StorageTarget };
  "PATCH /v1/storage/targets/:id": {
    params: { id: string };
    body: Partial<Pick<StorageTarget, "remoteAccessEnabled" | "writeSidecars" | "versionRetention" | "rootPath">>;
    res: StorageTarget;
  };
  "DELETE /v1/storage/targets/:id": { params: { id: string }; res: { ok: true } };

  // --- Library ------------------------------------------------------------------
  "GET /v1/folders": { res: Folder[] };
  "POST /v1/folders": { body: { name: string; parentId: string | null; sensitive?: boolean }; res: Folder };
  "PATCH /v1/folders/:id": {
    params: { id: string };
    body: { name?: string; parentId?: string | null; sensitive?: boolean };
    res: Folder;
  };
  /**
   * With the folders in it. The documents move to the inbox (`moved`: how many). 409 `conflict` with
   * `details.reason: "folder_in_use"` when one of them has a `systemKey`: documents are filed there automatically.
   */
  "DELETE /v1/folders/:id": { params: { id: string }; res: { moved: number } };
  "POST /v1/folders/defaults": { body: { uses: UseCase[]; locale: Locale; year: number }; res: Folder[] };
  /** The folder for one kind of document (tax papers have one for each year), made now when there is none yet. */
  "POST /v1/folders/defaults/:key": { params: { key: DefaultFolderKey }; body: { locale: Locale; year: number }; res: Folder };
  "GET /v1/documents": {
    query: {
      folderId?: string;
      /** With what lies in the folders below `folderId`. */
      includeSubfolders?: boolean;
      tag?: string;
      type?: DocumentType;
      needsReview?: boolean;
      sensitivity?: Sensitivity;
      sort?: "document_date" | "captured_at" | "title";
      cursor?: string;
      limit?: number;
    };
    /** `total`: how many there are, with the first page. */
    res: Page<DocumentSummary> & { total?: number };
  };
  /**
   * For whoever keeps the whole list (the web app): what changed in it since `cursor`, which comes with every one of
   * these answers; without one there is only the cursor for next time. `total` documents, the numbers of whose versions
   * add up to `versions`: a list with other sums has missed something. `startOver`: too much changed, or other
   * folders are in reach now; read the list again.
   */
  "GET /v1/documents/changes": {
    query: { cursor?: string };
    res: { changed: DocumentSummary[]; gone: string[]; cursor: string; total: number; versions: number; startOver?: boolean };
  };
  /**
   * (multipart) `file`, the PDF. Optional: `meta` (`UploadDraft`, or a complete document.json), `text`
   * (`[{ page, text }]` that was read on the pages), `folderId`, `applyRules`. A document stays in the folder that is
   * named here, in `meta` or in the PDF; the filing rules are asked about one without. With "true" the folder is only a
   * suggestion and the rules go before it, with "false" they are left out.
   * A PDF whose document.json names a document of this account gets 409 `conflict` with `details: { id, trashed }`,
   * unless `meta` has `copy` or `schema`.
   */
  "POST /v1/documents": { body: MultipartBody; res: DocumentDetail };
  "GET /v1/documents/:id": { params: { id: string }; res: DocumentDetail };
  /**
   * The first page as a small picture, 400 pixels wide. 404: the server can't draw it. The file opens only with a
   * password, or uses fonts that it doesn't bring along.
   */
  "GET /v1/documents/:id/picture": { params: { id: string }; query: { v?: number }; res: ArrayBuffer };
  "GET /v1/documents/:id/meta": { params: { id: string }; res: DocumentMeta };
  /**
   * `reminders`: the whole list as it is in document.json. The user's own (kind "custom") are taken as they are; which
   * others there are comes from the dates in `fields`, the list says whether and how early they ring.
   */
  "PATCH /v1/documents/:id": {
    params: { id: string };
    body: { title?: string; folderId?: string; tags?: string[]; fields?: Field[]; reminders?: ReminderSpec[]; type?: DocumentType; documentDate?: string | null; sensitivity?: Sensitivity; needsReview?: boolean; needsReading?: false; reason?: string };
    res: DocumentDetail;
  };
  /**
   * (multipart) a new version, the old ones stay: `file`; optional `reason`, `label`, `text`, `meta` (a complete
   * document.json), `createdAt` (when it was made, if it lay somewhere else until now) and `basedOn`, the version
   * whose pages the file was made from: when they were changed since, the answer is 409 `conflict`. `reason` "sync":
   * the document was changed elsewhere, and what the PDF says of itself counts. Send `If-Match: "<versionNumber>"` to
   * get 409 as soon as anything changed; the answer carries `ETag: "<new versionNumber>"`.
   */
  "POST /v1/documents/:id/versions": { params: { id: string }; body: MultipartBody; res: DocumentDetail };
  "POST /v1/documents/:id/versions/:number/restore": { params: { id: string; number: string }; res: DocumentDetail };
  /** Returns a short-lived signed URL to the PDF (optionally a specific version). */
  "GET /v1/documents/:id/file": { params: { id: string }; query: { version?: number }; res: { url: string; expiresAt: string } };
  "GET /v1/documents/:id/text": { params: { id: string }; res: { pages: { page: number; text: string }[] } };
  "DELETE /v1/documents/:id": { params: { id: string }; res: { trashedAt: string } };
  "POST /v1/documents/:id/restore": { params: { id: string }; res: DocumentSummary };
  /**
   * The same is done to many documents. "restore" and "purge" (for good) are for those in the trash; a server from
   * before 25 December 2026 knows neither and says 400. `failed`: what stayed as it was.
   */
  "POST /v1/documents/batch": {
    body: {
      ids: string[];
      action: "move" | "tag" | "delete" | "restore" | "purge" | "reprocess";
      folderId?: string;
      addTags?: string[];
      removeTags?: string[];
    };
    res: { ok: number; failed: string[] };
  };
  /** Change feed for clients that sync with Freedomscan Cloud / a self-hosted server (§8.9.3). */
  "GET /v1/sync/changes": {
    query: { cursor?: string; limit?: number };
    /**
     * `full`: this and the pages after it list everything the device should have; what it knows and does not find in
     * them is gone for it (somebody ended or gave access to a folder).
     */
    res: { changes: SyncChange[]; cursor: string; hasMore: boolean; full?: boolean };
  };
  "GET /v1/trash": { res: DocumentSummary[] };
  /** Permanently delete one trashed document now (instead of waiting 30 days). */
  "DELETE /v1/trash/:id": { params: { id: string }; res: { ok: true } };
  "GET /v1/tags": { res: { name: string; count: number }[] };
  /** `total`: how many there are in all. */
  "GET /v1/search": { query: SearchRequest; res: { hits: SearchHit[]; nextCursor: string | null; total?: number } };
  "GET /v1/smart-folders": { res: SmartFolder[] };
  "POST /v1/smart-folders": { body: { name: string; query: string }; res: SmartFolder };
  "DELETE /v1/smart-folders/:id": { params: { id: string }; res: { ok: true } };
  "GET /v1/rules": { res: FilingRule[] };
  "PUT /v1/rules": { body: FilingRule[]; res: FilingRule[] };
  /** The documents that each of these rules fits (their ids), the newest first, switched on or not and whatever the others say. */
  "POST /v1/rules/matches": { body: { rules: FilingRule[] }; res: { matches: string[][] } };
  "POST /v1/rules/dry-run": { body: { rule: FilingRule }; res: { matches: DocumentSummary[] } };
  /**
   * (multipart) ZIP or PDFs from another app (§8.21): `files[]`, `source`, `keepOriginalNames`. The folders of a ZIP
   * become folders of the library (one around everything doesn't); what lies in none is filed by the rules.
   */
  "POST /v1/import": { body: MultipartBody; res: ImportReport };
  "POST /v1/export": { res: { jobId: string } };
  "GET /v1/export/:jobId": {
    params: { jobId: string };
    res: { status: "pending" | "ready" | "failed"; downloadUrl?: string };
  };

  // --- Study (§8.6) --------------------------------------------------------------
  /**
   * Questions that are a frame on a page of an exam paper. A new one is a document of the type `mistake` instead, with
   * the fields of `mistakeFields` in `@freedomscan/core`: every device sees it, and it lies in the trash when it is
   * thrown away. These stay for those that were framed before that.
   */
  "GET /v1/mistakes": { query: { subject?: string; due?: boolean }; res: Mistake[] };
  /** How far somebody has got with it is told only by whoever brings it along from elsewhere; otherwise it is new. */
  "POST /v1/mistakes": {
    body: Omit<Mistake, "id" | "createdAt" | "status" | "step" | "nextReviewDate"> & Partial<Pick<Mistake, "createdAt" | "status" | "step" | "nextReviewDate">>;
    res: Mistake;
  };
  "POST /v1/mistakes/:id/review": {
    params: { id: string };
    body: { outcome: "again" | "good" | "mastered" };
    res: Mistake;
  };
  /** For good. The paper it stands on stays. */
  "DELETE /v1/mistakes/:id": { params: { id: string }; res: { ok: true } };

  // --- Reminders (§8.15) ----------------------------------------------------------
  /** `withinDays`: what is due from today until then, and the questions of the mistake book that were missed, which wait still. Without it all there are, those whose day has passed as well. */
  "GET /v1/reminders": { query: { withinDays?: number }; res: ListedReminder[] };
  "PATCH /v1/reminders/:id": {
    params: { id: string };
    body: Partial<Pick<Reminder, "enabled" | "leadTimes" | "assigneeAccountIds" | "dueDate">>;
    res: Reminder;
  };
  /** iCalendar feed. Response is text/calendar; `X-Feed-Url` has the address for calendars, which works without signing in. */
  "GET /v1/reminders.ics": { res: string };
  /** The latest hundred, the newest first. `unread`: of those that nobody has looked at yet. */
  "GET /v1/notifications": { query: { unread?: boolean }; res: AppNotification[] };
  /** Somebody has looked at these. */
  "POST /v1/notifications/read": { body: { ids: string[] }; res: { ok: true } };
  "POST /v1/notifications/:id/read": { params: { id: string }; res: { ok: true } };
  "POST /v1/push-tokens": { body: { token: string; platform: "ios" | "android" | "web" }; res: { ok: true } };

  // --- Profile cards (§8.14) ----------------------------------------------------
  "GET /v1/profile-cards": { res: ProfileCard[] };
  "POST /v1/profile-cards": { body: Omit<ProfileCard, "id" | "updatedAt">; res: ProfileCard };
  "PATCH /v1/profile-cards/:id": { params: { id: string }; body: Partial<Omit<ProfileCard, "id">>; res: ProfileCard };
  "DELETE /v1/profile-cards/:id": { params: { id: string }; res: { ok: true } };

  // --- Packets (§8.13) -----------------------------------------------------------
  "GET /v1/packets": { res: Packet[] };
  "POST /v1/packets": { body: { templateId: string } | { purpose: string; title?: string }; res: Packet };
  "GET /v1/packets/:id": { params: { id: string }; res: Packet };
  "DELETE /v1/packets/:id": { params: { id: string }; res: { ok: true } };
  "POST /v1/packets/:id/refresh": { params: { id: string }; res: Packet };
  "POST /v1/packets/:id/export": {
    params: { id: string };
    body: { method: "preset_export" | "share_link" | "folder"; recipient?: string; presetId?: string; shareExpiresInDays?: number };
    res: { packet: Packet; downloadUrl?: string; shareLink?: ShareLink; notes: string[] };
  };

  // --- Share links (§8.11) -------------------------------------------------------
  "GET /v1/share-links": { res: ShareLink[] };
  "POST /v1/share-links": { body: ShareLinkCreate; res: ShareLink };
  "DELETE /v1/share-links/:id": { params: { id: string }; res: { ok: true } };
  "GET /v1/share-links/:id/access": { params: { id: string }; res: ShareAccessEvent[] };

  // --- Inbox links (§8.12) -------------------------------------------------------
  "GET /v1/inbox-links": { res: InboxLink[] };
  "POST /v1/inbox-links": { body: InboxLinkCreate; res: InboxLink };
  "DELETE /v1/inbox-links/:id": { params: { id: string }; res: { ok: true } };
  "GET /v1/inbox-links/:id/submissions": { params: { id: string }; res: Submission[] };
  /** Builds a polite "still missing" message to send by email/SMS/WeChat. */
  "POST /v1/inbox-links/:id/nudge": { params: { id: string }; body: { submissionId: string }; res: { message: string } };

  // --- Phone → desktop hand-off (§8.2.3) ------------------------------------------
  /**
   * Works WITHOUT sign-in for one-time use (§8.2.3 "只用一次時不需要帳號"): anonymous sessions are
   * short-lived, single-use and rate-limited per IP; only the holder of `secret` can read events and
   * download files. A signed-in caller may also have received files saved into the library.
   */
  "POST /v1/handoff": { res: HandoffSession };
  /** Server-Sent Events stream of HandoffEvent (`?secret=`). */
  "GET /v1/handoff/:id/events": { params: { id: string }; query: { secret: string }; res: HandoffEvent[] };

  // --- Family (§8.16) -----------------------------------------------------------
  "GET /v1/family": { res: Family | null };
  "POST /v1/family": { res: Family };
  "POST /v1/family/invites": { body: { emailOrPhone: string; role: FamilyRole }; res: { inviteUrl: string } };
  "POST /v1/family/join": { body: { inviteToken: string }; res: Family };
  "PATCH /v1/family/members/:accountId": { params: { accountId: string }; body: { role: FamilyRole }; res: Family };
  "DELETE /v1/family/members/:accountId": { params: { accountId: string }; res: Family };
  "PUT /v1/family/shared-folders": { body: { folderIds: string[] }; res: Family };
  "PUT /v1/family/emergency-access": {
    body: { trusteeAccountId: string; folderIds: string[]; waitingDays: number } | null;
    res: Family;
  };
  "POST /v1/family/emergency-access/request": { body: { ownerAccountId: string }; res: Family };
  "POST /v1/family/emergency-access/decide": { body: { trusteeAccountId: string; decision: "deny" | "revoke" }; res: Family };

  // --- Built-in AI (§8.17) --------------------------------------------------------
  "POST /v1/ai/estimate": { body: { task: AiTaskKind; scope: AiScope; targetLanguage?: string }; res: AiEstimate };
  "POST /v1/ai/ask": {
    body: { scope: AiScope; question: string; consentSensitive?: boolean; locale?: Locale };
    res: AiAnswer;
  };
  "POST /v1/ai/tasks": {
    body: {
      task: Exclude<AiTaskKind, "ask">;
      scope: AiScope;
      targetLanguage?: string;
      consentSensitive?: boolean;
      saveAsDocument?: boolean;
    };
    res: { text: string; documentId?: string; pagesUsed: number; provider: string; aiGenerated: true };
  };

  // --- AI connections / remote MCP management (§8.18) --------------------------------
  "GET /v1/ai/clients": { res: (AiClient & { grant: AiGrant; callsToday: number })[] };
  "PUT /v1/ai/clients/:id/grant": {
    params: { id: string };
    body: Omit<AiGrant, "clientId" | "updatedAt" | "expiresAt"> & { duration: GrantDuration };
    res: AiGrant;
  };
  "DELETE /v1/ai/clients/:id": { params: { id: string }; res: { ok: true } };
  /** "Revoke all authorizations" (§13.11). */
  "DELETE /v1/ai/clients": { res: { revoked: number } };
  "GET /v1/audit": { query: { clientId?: string; cursor?: string }; res: Page<AuditEvent> };
  "GET /v1/proposals": { query: { status?: Proposal["status"] }; res: Proposal[] };
  /** The pages as they would be after a yes, as a PDF. 404: this request changes no pages. */
  "GET /v1/proposals/:id/preview": { params: { id: string }; res: ArrayBuffer };
  "POST /v1/proposals/:id/approve": { params: { id: string }; res: Proposal };
  "POST /v1/proposals/:id/reject": { params: { id: string }; res: Proposal };

  // --- Public, no account (apps/portal) -------------------------------------------------
  "GET /v1/public/share/:token": { params: { token: string }; res: PublicShareView };
  "POST /v1/public/share/:token/unlock": {
    params: { token: string };
    body: { password?: string; extractionCode?: string; email?: string; emailCode?: string };
    res: PublicShareView;
  };
  "POST /v1/public/share/:token/report": { params: { token: string }; body: { reason: string }; res: { ok: true } };
  "GET /v1/public/inbox/:token": { params: { token: string }; res: PublicInboxView };
  "POST /v1/public/inbox/:token/verify/start": {
    params: { token: string };
    body: { email?: string; phone?: string };
    res: { ok: true };
  };
  "POST /v1/public/inbox/:token/submissions": {
    params: { token: string };
    body: { senderName: string; email?: string; phone?: string; verificationCode?: string };
    res: { submissionId: string; uploadToken: string };
  };
  /** (multipart) `file`, `itemId`; header `X-Upload-Token`. */
  "POST /v1/public/inbox/:token/submissions/:submissionId/files": {
    params: { token: string; submissionId: string };
    body: MultipartBody;
    res: Submission;
  };
  "POST /v1/public/inbox/:token/submissions/:submissionId/submit": {
    params: { token: string; submissionId: string };
    body: { sendCopyTo?: string };
    res: Submission;
  };
  "GET /v1/public/handoff/:id": { params: { id: string }; res: { valid: boolean; expiresAt: string } };
  /** (multipart) `file` (PDF or JPEG); the phone side of "scan with phone". */
  "POST /v1/public/handoff/:id/files": { params: { id: string }; body: MultipartBody; res: { fileId: string } };
  "POST /v1/public/handoff/:id/done": { params: { id: string }; res: { ok: true } };
}

export type RouteKey = keyof ApiRoutes;
type Get<R, K extends string> = R extends Record<K, infer V> ? V : never;
export type RouteParams<K extends RouteKey> = Get<ApiRoutes[K], "params">;
export type RouteQuery<K extends RouteKey> = Get<ApiRoutes[K], "query">;
export type RouteBody<K extends RouteKey> = Get<ApiRoutes[K], "body">;
export type RouteResponse<K extends RouteKey> = ApiRoutes[K] extends { res: infer R } ? R : never;

/** Splits "GET /v1/documents/:id" into method + path template. */
export function splitRouteKey(key: RouteKey): { method: string; path: string } {
  const i = key.indexOf(" ");
  return { method: key.slice(0, i), path: key.slice(i + 1) };
}

/** Fills `:param` placeholders. Throws if a param is missing. */
export function buildPath(template: string, params: Record<string, string | number> = {}): string {
  return template.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const v = params[name];
    if (v === undefined) throw new Error(`missing path param :${name}`);
    return encodeURIComponent(String(v));
  });
}

/** Re-exported for clients that build capture flows. */
export type { CaptureMode };
