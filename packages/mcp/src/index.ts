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
 * The names exported here are what the other packages and the apps rely on: change one together with its users.
 * Public spec: docs/specs/mcp-tools.md.
 */

export type {
  AnomalyMonitor,
  AuditSink,
  ConfirmationNotifier,
  DataSearchHit,
  DocumentRecord,
  FreedomscanMcpOptions,
  McpContext,
  McpDataSource,
  RateLimiter,
  ToolCallResult,
} from "./types.ts";

// Permissions (§8.18.3)
export { AccessResolver, folderLevel, grantExpired, levelAtLeast, visibleFolders } from "./permissions.ts";
export type { AccessSource, FolderAccess } from "./permissions.ts";

// Injection labeling + sensitive value masking (§8.18.6, §9.1, §9.5)
export { escapeDocumentText, isSensitiveField, maskOf, maskValue, sensitiveValues, UNTRUSTED_NOTE, wrapDocumentText } from "./wrap.ts";
export type { Mask } from "./wrap.ts";

// Tools — transport-independent core
export { callTool } from "./tools.ts";
export { isToolName, toolDefinitions } from "./tool-defs.ts";
export type { McpToolDefinition } from "./tool-defs.ts";
export { ToolError } from "./handlers.ts";

// Proposals (confirmation flow)
export { executeProposal, ProposalPayload } from "./proposals.ts";
export { areasOf, listed, say, type Said } from "./say.ts";
export type { ProposalResult } from "./proposals.ts";

// Transports
export { createMcpHttpHandler, DEFAULT_INSTRUCTIONS } from "./http.ts";
export type { McpHttpHandlerOptions } from "./http.ts";

// Anomaly monitor
export { SlidingWindowAnomalyMonitor } from "./anomaly.ts";
export type { AnomalyEvent, SlidingWindowAnomalyOptions } from "./anomaly.ts";

// In-memory implementations (tests, demos, self-host dev)
export { InMemoryDataSource, MemoryAuditSink, MemoryNotifier, MemoryRateLimiter } from "./memory.ts";
export type { InMemorySeed, PacketTemplateSeed, ShareLinkRecord, VersionRecord } from "./memory.ts";

// URL safety for save_document { sourceUrl }
export { publicHttpsUrlProblem } from "./url.ts";
