# @freedomscan/mcp

The Freedomscan remote MCP server (§8.18, App. F, App. G, §14.4): ten tools over the user's document library for Claude, ChatGPT and other MCP clients, with per-AI per-folder permissions, confirmation proposals, audit, rate limits and prompt-injection labelling. Transport-independent core plus a fetch-style Streamable HTTP handler. Public contract: [`docs/specs/mcp-tools.md`](../../docs/specs/mcp-tools.md).

## Public API

| Export | What |
|---|---|
| `createMcpHttpHandler(opts)` | `(Request) => Promise<Response>`: stateless Streamable HTTP (POST only, JSON responses), 401 + `WWW-Authenticate: Bearer resource_metadata="…"`, 405 for GET/DELETE, Origin check |
| `callTool(ctx, opts, name, args)` | the core: connection checks → rate limit → unknown tool → zod validation → permissions + tool → one audit event |
| `toolDefinitions()` | `tools/list` entries (JSON Schema with no top-level `anyOf`, annotations). No delete tool |
| `folderLevel`, `visibleFolders`, `AccessResolver`, `grantExpired`, `levelAtLeast` | permission engine (inheritance, sensitive defaults, expiry) |
| `wrapDocumentText`, `escapeDocumentText`, `maskOf`, `sensitiveValues`, `maskValue`, `isSensitiveField` | injection wrapper, `•••• 1234` masking: `maskOf(type, fields, earlier)` hides the numbers of a document wherever they stand |
| `executeProposal(dataSource, ctx, proposal)` | run an APPROVED proposal (host's approve endpoint) |
| `SlidingWindowAnomalyMonitor` | "Claude read 200 documents in 1 minute" |
| `InMemoryDataSource`, `MemoryAuditSink`, `MemoryRateLimiter`, `MemoryNotifier` | in-memory implementations (tests, demos, self-host dev) |
| `say`, `listed`, `areasOf` | the sentence of a request and the names of its rows in all ten languages (`src/words`, one file each), for hosts that add rows of their own |
| `ToolError` | data sources may throw it for a user-facing tool error |
| `publicHttpsUrlProblem(url)` | SSRF guard used for `save_document { sourceUrl }` |

Interfaces the host implements: `McpDataSource`, `AuditSink`, `RateLimiter`, `ConfirmationNotifier`, optionally `AnomalyMonitor`.

## Mounting (services/server)

```ts
const mcp = createMcpHttpHandler({
  dataSource, audit, rateLimiter, notifier,            // DB/storage-backed implementations
  anomaly: new SlidingWindowAnomalyMonitor({ onAnomaly: (ctx, e) => push(ctx.accountId, "ai_anomaly", e) }),
  authenticate: async (req) => contextFromBearer(req), // OAuth access token → McpContext | null
  resourceMetadataUrl: "https://scan.example.org/.well-known/oauth-protected-resource/mcp",
  onError: (err, info) => log.error({ err, ...info }),
});
app.all("/mcp", (c) => mcp(c.req.raw));
```

`authenticate` must return `null` for missing/invalid/revoked tokens and build a fresh `McpContext` (`now: new Date()`) per request. The OAuth 2.1 endpoints (PKCE, dynamic client registration, protected-resource metadata) belong to the server.

`McpDataSource` contract notes: `search` must stay inside `folderIds`, skip trashed documents, and should honour `options.sensitiveFolderIds` / `titleOnlyFolderIds`; in every folder that is not in `sensitiveFolderIds` it must match queries and conditions against what `maskOf` leaves of a document (and give titles and snippets like that), or a masked number could be guessed digit by digit; `getDocument` should give in `earlier` what stood under a sensitive key in earlier versions; `resolveProposal` must be an atomic pending → decided compare-and-set; `applyEdit` always creates a new version. Results are re-checked by this package anyway.

Two optional functions let the host tell the user more than the AI asked for: `describeRedaction` (how many places on which pages; it may refuse what can't be blacked out) and `describeFilling` (which blanks get a value, which look doubtful, which stay empty). `McpContext.locale` is the language of the person who decides: summaries and row names are written in it. The AI itself is always answered in English.

## Run and test

```sh
pnpm --filter @freedomscan/mcp typecheck
pnpm --filter @freedomscan/mcp test      # vitest --maxWorkers=2
```

Tests: permission engine; the full 10 tools × 5 levels matrix (with audit and side-effect checks); sensitive folders/documents/masking; titles-only search; expired grants and revoked clients; rate limits (100/day, UTC reset, unlimited plans, fail closed); proposals end to end (approve, reject, claim once, redaction always confirmed, moves need both folders); injection text stays wrapped and changes nothing; audit never contains content; `tools/list`; SSRF guard; anomaly monitor; HTTP 401/403/405/400 and an end-to-end run with the official MCP SDK client.

## Real vs stubbed

Real: everything above. In-memory only: `InMemoryDataSource` does not render PDFs or fetch `sourceUrl`, signs URLs with a fake token, and maps packet purposes with a small keyword table (the server should use templates from `@freedomscan/regions` and the AI router). Not here but in `services/server`: the OAuth endpoints, notifications, limits and audit that outlast a restart. Nowhere yet: a local stdio MCP server (§8.18.1).
