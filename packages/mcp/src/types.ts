import type {
  AiClient,
  AiGrant,
  AuditEvent,
  CreatePacketInput,
  CreatePacketOutput,
  CreateShareLinkInput,
  DocumentSummary,
  EditAction,
  Field,
  FillFormInput,
  Folder,
  ListRemindersInput,
  Locale,
  McpToolName,
  PlanId,
  ProfileCard,
  Proposal,
  RegionCode,
  Reminder,
  SaveDocumentInput,
  SearchDocumentsInput,
  Sensitivity,
} from "@freedomscan/schema";

/** Who is calling: resolved from the OAuth access token by the host server. */
export interface McpContext {
  accountId: string;
  client: AiClient;
  grant: AiGrant;
  plan: PlanId;
  region: RegionCode;
  now: Date;
  /** Language of the person who decides about requests. */
  locale?: Locale;
}

export interface DataSearchHit {
  id: string;
  title: string;
  type: DocumentSummary["type"];
  documentDate: string | null;
  folderId: string;
  folderPath: string;
  snippet?: string;
  page?: number;
  /**
   * Should be set by the data source. Sensitive documents are hidden from AI unless the user
   * granted a sensitive folder explicitly; hits without it are looked up (fail closed).
   */
  sensitivity?: Sensitivity;
}

export interface DocumentRecord {
  summary: DocumentSummary;
  fields: Field[];
  pages: { page: number; text: string }[];
  /** What stood under a sensitive key in earlier versions: it may be on the page still, and is hidden there as well. */
  earlier?: string[];
}

/** Implemented by services/server (DB + storage); InMemoryDataSource for tests and demos. */
export interface McpDataSource {
  listFolders(ctx: McpContext): Promise<Folder[]>;
  /**
   * Must only search inside `folderIds` (already permission-filtered by this package) and skip
   * trashed documents. `options.sensitiveFolderIds` lists the folders where SENSITIVE documents may
   * be returned (the user granted that sensitive subtree); filtering on it lets a database return
   * `limit` useful hits. In `options.titleOnlyFolderIds` (AI has "titles" access) match the query
   * against titles only, never text or fields. In all folders but the sensitive ones match it against what `maskOf`
   * leaves of a document: a number the AI sees as "•••• 1234" could otherwise be guessed digit by digit. The rest is
   * re-checked here anyway (defense in depth).
   */
  search(
    ctx: McpContext,
    input: SearchDocumentsInput,
    folderIds: string[],
    options?: { sensitiveFolderIds: string[]; titleOnlyFolderIds?: string[] },
  ): Promise<DataSearchHit[]>;
  getDocument(ctx: McpContext, id: string): Promise<DocumentRecord | null>;
  signedPdfUrl(ctx: McpContext, id: string, ttlSeconds: number): Promise<{ url: string; expiresAt: string }>;
  listReminders(ctx: McpContext, input: ListRemindersInput, folderIds: string[]): Promise<Reminder[]>;
  /** Creates the PDF from text/Markdown, fields or a URL (Claude connectors cannot send files, §8.18.5). */
  saveDocument(
    ctx: McpContext,
    input: SaveDocumentInput,
    folderId: string,
  ): Promise<{ documentId: string; versionNumber: number; path: string }>;
  /** Every edit creates a new version (originals are immutable). `documentId` is set when a new document was created (redact → save as new). */
  applyEdit(ctx: McpContext, documentId: string, action: EditAction): Promise<{ versionNumber: number; documentId?: string }>;
  fillForm(ctx: McpContext, input: FillFormInput): Promise<{ versionNumber: number }>;
  createShareLink(ctx: McpContext, input: CreateShareLinkInput): Promise<{ url: string; expiresAt: string }>;
  createPacket(ctx: McpContext, input: CreatePacketInput): Promise<CreatePacketOutput>;
  createProposal(ctx: McpContext, proposal: Omit<Proposal, "id" | "status" | "createdAt" | "decidedAt">): Promise<Proposal>;
  getProposal(ctx: McpContext, id: string): Promise<Proposal | null>;

  // --- Optional (used when present) -------------------------------------------------
  /** Cheap batch lookup (sensitivity, folder, title) for search hits and reminders. Falls back to getDocument. */
  getDocumentSummaries?(ctx: McpContext, ids: string[]): Promise<DocumentSummary[]>;
  /**
   * Atomically decide a PENDING proposal (compare-and-set); return null when it is not pending any
   * more. apply_edit { proposalId } claims the proposal this way before applying it.
   */
  resolveProposal?(
    ctx: McpContext,
    id: string,
    update: { status: "approved" | "rejected" | "expired"; resultVersion?: number },
  ): Promise<Proposal | null>;
  /**
   * What a redaction will black out ("“ssn”: 2 places on page 1"), as rows of the confirmation screen. Only the
   * user gets to see them: the AI could otherwise guess masked numbers one try at a time.
   */
  describeRedaction?(ctx: McpContext, documentId: string, action: Extract<EditAction, { kind: "redact" }>): Promise<Proposal["diff"]>;
  /**
   * What `fill_form` would fill in, by the names of the blanks: `diff` for the user's confirmation, `empty` (the
   * blanks the card has nothing for) also for the AI, which can ask and call again with `overrides`. Fails when
   * the form can't be filled in. No values of the card in either.
   */
  describeFilling?(ctx: McpContext, input: FillFormInput): Promise<{ diff: Proposal["diff"]; empty: string[] }>;
  /** For a nicer fill_form confirmation ("…with Anna's profile card"). Values are never sent to the AI. */
  getProfileCard?(ctx: McpContext, id: string): Promise<ProfileCard | null>;
}

export interface AuditSink {
  record(event: Omit<AuditEvent, "id">): Promise<void>;
}

export interface RateLimiter {
  /** Counts one tool call. Free: 100/day; Plus/Family/self-host: unlimited (fair use). */
  hit(ctx: McpContext): Promise<{ allowed: boolean; remaining: number | null; resetAt: string }>;
}

/** Push "Claude wants to save 'W-2 redacted' to Tax/2026 — Allow / Deny" to the phone (§8.18.6). */
export interface ConfirmationNotifier {
  requestConfirmation(ctx: McpContext, proposal: Proposal): Promise<void>;
}

/** e.g. "Claude read 200 documents in 1 minute" (§8.18.6). */
export interface AnomalyMonitor {
  observe(ctx: McpContext, tool: McpToolName, documentIds: string[]): Promise<void>;
}

export interface FreedomscanMcpOptions {
  dataSource: McpDataSource;
  audit: AuditSink;
  rateLimiter: RateLimiter;
  notifier: ConfirmationNotifier;
  anomaly?: AnomalyMonitor;
  serverName?: string;
  version?: string;
  /** Called for unexpected internal errors (logging). Never receives document content. */
  onError?: (error: unknown, info: { tool?: string; stage: string }) => void;
  /** Most characters of document text returned by one get_document call (default 50 000). */
  maxTextChars?: number;
  /** Override the `instructions` sent to clients at initialize. */
  instructions?: string;
}

export interface ToolCallResult {
  content: { type: "text"; text: string }[];
  structuredContent?: unknown;
  isError?: boolean;
}
