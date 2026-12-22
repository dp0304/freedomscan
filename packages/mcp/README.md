# @freedomscan/mcp

The Freedomscan remote MCP server (§8.18, App. F, App. G, §14.4): ten tools over the user's document library for Claude, ChatGPT and other MCP clients, with per-AI per-folder permissions, confirmation proposals, audit, rate limits and prompt-injection labelling. Transport-independent core plus a fetch-style Streamable HTTP handler. Public contract: [`docs/specs/mcp-tools.md`](../../docs/specs/mcp-tools.md).

## Public API

| Export | What |
|---|---|
| `createMcpHttpHandler(opts)` | `(Request) => Promise<Response>`: stateless Streamable HTTP (POST only, JSON responses), 401 + `WWW-Authenticate: Bearer resource_metadata="…"`, 405 for GET/DELETE, Origin check |
| `callTool(ctx, opts, name, args)` | the core: connection checks → rate limit → unknown tool → zod validation → permissions + tool → one audit event |
| `toolDefinitions()` | `tools/list` entries (JSON Schema with no top-level `anyOf`, annotations). No delete tool |
| `folderLevel`, `visibleFolders`, `AccessResolver`, `grantExpired`, `levelAtLeast` | permission engine (inheritance, sensitive defaults, expiry) |
| `wrapDocumentText`, `escapeDocumentText`, `maskSensitive`, `maskValue`, `isSensitiveField` | injection wrapper, `•••• 1234` masking |
| `executeProposal(dataSource, ctx, proposal)` | run an APPROVED proposal (host's approve endpoint) |
| `SlidingWindowAnomalyMonitor` | "Claude read 200 documents in 1 minute" |
| `InMemoryDataSource`, `MemoryAuditSink`, `MemoryRateLimiter`, `MemoryNotifier` | in-memory implementations (tests, demos, self-host dev) |
| `ToolError` | data sources may throw it for a user-facing tool error |
| `publicHttpsUrlProblem(url)` | SSRF guard used for `save_document { sourceUrl }` |

Interfaces the host implements: `McpDataSource`, `AuditSink`, `RateLimiter`, `ConfirmationNotifier`, optionally `AnomalyMonitor`.

## Mounting (services/server)

```ts
const mcp = createMcpHttpHandler({
  dataSource, audit, rateLimiter, notifier,            // DB/storage-backed implementations
  anomaly: new SlidingWindowAnomalyMonitor({ onAnomaly: (ctx, e) => push(ctx.accountId, "ai_anomaly", e) }),
  authenticate: async (req) => contextFromBearer(req), // OAuth access token → McpContext | null
  resourceMetadataUrl: "https://api.freedomscan.app/.well-known/oauth-protected-resource/mcp",
  onError: (err, info) => log.error({ err, ...info }),
});
app.all("/mcp", (c) => mcp(c.req.raw));
```

`authenticate` must return `null` for missing/invalid/revoked tokens and build a fresh `McpContext` (`now: new Date()`) per request. The OAuth 2.1 endpoints (PKCE, dynamic client registration, protected-resource metadata) belong to the server.

`McpDataSource` contract notes: `search` must stay inside `folderIds`, skip trashed documents, and should honour `options.sensitiveFolderIds` / `titleOnlyFolderIds`; `resolveProposal` must be an atomic pending → decided compare-and-set; `applyEdit` always creates a new version. Results are re-checked by this package anyway.

## Run and test

```sh
pnpm --filter @freedomscan/mcp typecheck
pnpm --filter @freedomscan/mcp test      # vitest --maxWorkers=2
```

Tests: permission engine; the full 10 tools × 5 levels matrix (with audit and side-effect checks); sensitive folders/documents/masking; titles-only search; expired grants and revoked clients; rate limits (100/day, UTC reset, unlimited plans, fail closed); proposals end to end (approve, reject, claim once, redaction always confirmed, moves need both folders); injection text stays wrapped and changes nothing; audit never contains content; `tools/list`; SSRF guard; anomaly monitor; HTTP 401/403/405/400 and an end-to-end run with the official MCP SDK client.

## Real vs stubbed

Real: everything above. In-memory only: `InMemoryDataSource` does not render PDFs or fetch `sourceUrl`, signs URLs with a fake token, and maps packet purposes with a small keyword table (the server should use templates from `@freedomscan/regions` and the AI router). Not here: OAuth endpoints, push delivery, persistent rate-limit/audit storage (server workstream), local stdio MCP server (v2, §8.18.1).
