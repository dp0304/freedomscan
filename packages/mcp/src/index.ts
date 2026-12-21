/**
 * @freedomscan/mcp — the remote MCP server (§8.18, App. F, §14.4) used by Claude, ChatGPT and
 * other MCP clients; also embedded in self-hosted servers. Transport-agnostic core + a
 * fetch-style Streamable HTTP handler that services/server mounts at `/mcp`.
 *
 * Non-negotiables: no delete tool; per-AI per-folder permission levels; sensitive folders hidden
 * by default; profile cards and share links need separate grants; every call audited; write
 * proposals require confirmation in the app (push); document text wrapped as untrusted data;
 * free plan 100 calls/day; 10-minute signed PDF URLs.
 *
 * CONTRACT: the exported names and signatures below are relied on by other workstreams.
 * Implement them (you may add optional params and new exports; do not break signatures).
 */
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
  McpToolName,
  PermissionLevel,
  PlanId,
  Proposal,
  RegionCode,
  Reminder,
  SaveDocumentInput,
  SearchDocumentsInput,
} from "@freedomscan/schema";

const todo = (name: string): never => {
  throw new Error(`@freedomscan/mcp: ${name} is not implemented yet`);
};

/** Who is calling: resolved from the OAuth access token by the host server. */
export interface McpContext {
  accountId: string;
  client: AiClient;
  grant: AiGrant;
  plan: PlanId;
  region: RegionCode;
  now: Date;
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
}

/** Implemented by services/server (DB + storage); InMemoryDataSource for tests and demos. */
export interface McpDataSource {
  listFolders(ctx: McpContext): Promise<Folder[]>;
  /** Must only search inside `folderIds` (already permission-filtered by this package). */
  search(ctx: McpContext, input: SearchDocumentsInput, folderIds: string[]): Promise<DataSearchHit[]>;
  getDocument(
    ctx: McpContext,
    id: string,
  ): Promise<{ summary: DocumentSummary; fields: Field[]; pages: { page: number; text: string }[] } | null>;
  signedPdfUrl(ctx: McpContext, id: string, ttlSeconds: number): Promise<{ url: string; expiresAt: string }>;
  listReminders(ctx: McpContext, input: ListRemindersInput, folderIds: string[]): Promise<Reminder[]>;
  saveDocument(
    ctx: McpContext,
    input: SaveDocumentInput,
    folderId: string,
  ): Promise<{ documentId: string; versionNumber: number; path: string }>;
  applyEdit(ctx: McpContext, documentId: string, action: EditAction): Promise<{ versionNumber: number }>;
  fillForm(ctx: McpContext, input: FillFormInput): Promise<{ versionNumber: number }>;
  createShareLink(ctx: McpContext, input: CreateShareLinkInput): Promise<{ url: string; expiresAt: string }>;
  createPacket(ctx: McpContext, input: CreatePacketInput): Promise<CreatePacketOutput>;
  createProposal(
    ctx: McpContext,
    proposal: Omit<Proposal, "id" | "status" | "createdAt" | "decidedAt">,
  ): Promise<Proposal>;
  getProposal(ctx: McpContext, id: string): Promise<Proposal | null>;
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
}

// ---------------------------------------------------------------------------
// Permissions (§8.18.3)
// ---------------------------------------------------------------------------
/** Effective level for a folder (expired grant → hidden; sensitive default hidden; inheritance from parents). */
export function folderLevel(grant: AiGrant, folder: Folder, allFolders: Folder[], now?: Date): PermissionLevel {
  return todo("folderLevel");
}

export function visibleFolders(
  grant: AiGrant,
  folders: Folder[],
  now?: Date,
): { folder: Folder; level: PermissionLevel }[] {
  return todo("visibleFolders");
}

/** `<document_content id="…" title="…" untrusted="true">…</document_content>` with a do-not-follow note. */
export function wrapDocumentText(doc: { id: string; title: string }, text: string): string {
  return todo("wrapDocumentText");
}

// ---------------------------------------------------------------------------
// Tools — transport-independent core
// ---------------------------------------------------------------------------
export interface ToolCallResult {
  content: { type: "text"; text: string }[];
  structuredContent?: unknown;
  isError?: boolean;
}

/** Validate args (schema MCP_TOOL_INPUTS), check rate limit + permission, run, audit. */
export async function callTool(
  ctx: McpContext,
  opts: FreedomscanMcpOptions,
  name: McpToolName,
  args: unknown,
): Promise<ToolCallResult> {
  return todo("callTool");
}

/** Tool list for `tools/list` (name, description, JSON schema, annotations: readOnlyHint etc.). */
export function toolDefinitions(): { name: McpToolName; description: string; inputSchema: unknown; annotations?: Record<string, boolean> }[] {
  return todo("toolDefinitions");
}

// ---------------------------------------------------------------------------
// Transports
// ---------------------------------------------------------------------------
/**
 * Fetch-style Streamable HTTP handler (POST/GET/DELETE /mcp). Returns 401 with
 * `WWW-Authenticate: Bearer resource_metadata="…"` when `authenticate` yields null.
 */
export function createMcpHttpHandler(
  opts: FreedomscanMcpOptions & {
    authenticate(req: Request): Promise<McpContext | null>;
    resourceMetadataUrl?: string;
  },
): (req: Request) => Promise<Response> {
  return todo("createMcpHttpHandler");
}

// ---------------------------------------------------------------------------
// In-memory implementations (tests, demos, self-host dev)
// ---------------------------------------------------------------------------
export class MemoryAuditSink implements AuditSink {
  readonly events: Omit<AuditEvent, "id">[] = [];
  record(event: Omit<AuditEvent, "id">): Promise<void> {
    return todo("MemoryAuditSink.record");
  }
}

export class MemoryRateLimiter implements RateLimiter {
  hit(ctx: McpContext): Promise<{ allowed: boolean; remaining: number | null; resetAt: string }> {
    return todo("MemoryRateLimiter.hit");
  }
}
