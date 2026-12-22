# @freedomscan/server

The Freedomscan / 自由掃描 API server: accounts and sign-in, the cloud library (PDFs with embedded
`document.json`, versions, trash, search), share and inbox links, family sharing, reminders, plans and
quotas, built-in AI, and the remote MCP endpoint with OAuth 2.1 for outside AI apps.

- **One deployment = one region** (`intl-us`, `intl-eu` or `cn`). A client pinned to another region
  (`X-Freedomscan-Region`) gets `409 region_mismatch`. Editions never mix.
- **Self-hostable**: one Node process + one SQLite file + a blob directory (or any S3 store).
  `SELF_HOSTED=true` removes plans, limits and billing. See [`infra/README.md`](../../infra/README.md).
- The HTTP contract is `ApiRoutes` in `@freedomscan/schema` (`packages/schema/src/api.ts`). All 115
  contract routes are registered (a test parses `api.ts` and fails on any missing route); the few that
  can't work yet answer `501` (table below).

## Run

Node ≥ 24 (uses the built-in `node:sqlite`). From the repository root:

```sh
pnpm --filter @freedomscan/server dev        # tsx watch, http://localhost:8787
pnpm --filter @freedomscan/server typecheck
pnpm --filter @freedomscan/server test       # vitest --maxWorkers=2, in-memory blobs, fake clock
pnpm --filter @freedomscan/server build      # esbuild → dist/main.js (single bundle, workspace libs inlined)
pnpm --filter @freedomscan/server start      # node dist/main.js
```

Defaults are made for development: data in `./data`, mail, SMS and push printed to the log (sign-in codes
show up there), and a deterministic offline AI provider when no AI key is set.

## Configuration

Environment variables only; every one of them is documented in [`infra/.env.example`](../../infra/.env.example).
`src/config.ts` validates them at start (bad values stop the server with a message naming the variable).
The ones that matter most:

| Variable | Why |
|---|---|
| `REGION`, `SELF_HOSTED` | which region this deployment serves; self-host = no plans/limits |
| `PUBLIC_BASE_URL`, `APP_BASE_URL`, `PORTAL_BASE_URL` | links in mail, signed file URLs, OAuth issuer, portal links (`/s/…`, `/r/…`, `/h/…`) |
| `DATA_DIR`, `DATABASE_PATH`, `BLOB_STORE`, `S3_*` | where data lives |
| `DATA_ENCRYPTION_KEY(S)`, `SIGNING_SECRET` | encryption at rest (AES-256-GCM, rotatable) and URL signing; generated into `DATA_DIR/keys` for self-hosters |
| `MAIL_*`, `SMS_*`, `PUSH_*` | `console` (dev) or `webhook` to your relay |
| `PDF_FONT_FILES` | fonts for non-Latin text in generated PDFs and watermarks |
| `*_API_KEY`, `AI_PROVIDER_ORDER` | built-in AI providers allowed in the region |

## Architecture

```
src/
  main.ts            process: config → deps → HTTP server, job timer, graceful shutdown
  app.ts             Hono app: request id + access log (route pattern only), security headers, CORS,
                     region check, routes, ApiError mapping
  config.ts          env → ServerConfig (zod)
  context.ts         AppDeps: db, blobs, keyring, clock, transports, libs, limiter, event bus, logger
  db/                node:sqlite wrapper, migrations, FTS5 (trigram) index, row types
  http/              ApiFail + fail.*, multipart parsing, rate limiter, auth/validation helpers
  routes/            one file per area (thin: validate → service → JSON)
  services/          the logic (documents, folders, search, sharing, inbox, family, AI, …)
  oauth/             OAuth 2.1 authorization server for remote MCP (DCR, PKCE, consent pages)
  mcp/               McpDataSource on the library, bearer auth, SSRF-safe URL fetch, proposals
  lib/               adapters around the workspace libraries (see below)
  storage/blobs.ts   local disk / S3 (SigV4) blob stores, always wrapped in EncryptedBlobStore
  notify/            mail / SMS / push transports; notifications outbox with retries
  scan/              virus-scan + moderation hooks for files from strangers (inbox links)
  jobs/              periodic jobs: trash purge (30 days), reminders, mistake digests, emergency
                     access, account deletion, cold storage + CN renewal notices, cleanup, outbox
```

**Documents.** A document is a PDF whose embedded `document.json` (from `@freedomscan/pdf`) is
authoritative; the server re-embeds it on every new version, so a downloaded file is complete without
the server. Versions are immutable (`document_versions`); restoring creates a new version. A new
version must be built on the current one (`If-Match: "<n>"` or an atomic check) or it is refused
with `409 conflict`. Client-supplied OCR text (`text` part) wins over the PDF's own text layer.

**Search.** SQLite FTS5 with the trigram tokenizer (works for CJK without a word segmenter) over
title, folder path, tags, fields and page text, plus field filters (`amount>100`, dates, types).
`semantic=true` is accepted but uses keyword search for now.

**Libraries.** Every call into `@freedomscan/{core,pdf,regions,i18n,sync,ai,mcp}` goes through
`src/lib/*`. If a library function is still a stub ("not implemented"), the adapter either uses a small
documented fallback (e.g. reading text from the PDF ourselves) or throws `LibraryUnavailable` → `501`
with `details.feature`. `PdfError` codes map to clear 4xx (`font_required` → 501 with a hint).

**Hand-off without an account (§8.2.3).** `POST /v1/handoff` without a token creates a one-time
session: 10 minutes, closed for good by "done", 5/minute and 30/hour per IP, at most 30 files / 100 MB.
The id (128-bit) is the phone's capability, the secret (256-bit, stored hashed, compared in constant
time) the desktop's: only the secret opens the event stream, and download links travel only inside it.
Downloads stop when the session ends (expiry, or 2 minutes after "done"); the jobs runner then deletes
the files and events. A token that is sent must be valid (401), so a stale session never silently
turns anonymous. With an `https://` `PUBLIC_BASE_URL` every response carries HSTS, and production
start-up warns about non-HTTPS base URLs.

**Security.** Session tokens (`fss_…`) and OAuth tokens are random 32-byte values stored only as
SHA-256 hashes; codes are compared in constant time; sign-in, AI and public link endpoints are
rate-limited; signed file URLs (HMAC, 10 minutes) are the only way to download bytes; files and
secrets (profile cards, storage credentials) are encrypted at rest with AES-256-GCM and per-record AAD;
CORS allows credentials only for `APP_BASE_URL`/`PORTAL_BASE_URL` (or `CORS_ORIGINS`); remote URL fetches
(MCP `save_document`) allow HTTPS only and re-check every resolved IP against private/loopback ranges
at connect time; logs carry route patterns, ids and error codes — never document text, file names,
e-mail addresses or codes.

**Errors.** Every error body is `ApiError` (`{ error: { code, message, details? } }`):
400 `validation` · 401 `unauthorized` · 402 `payment_required` · 403 `forbidden` / `password_required` /
`verification_required` / `quota_exceeded` (count limits) · 404 `not_found` · 409 `conflict` /
`region_mismatch` · 410 `gone` · 413/415/422 `validation` (too large / wrong type / infected or
blocked) · 429 `rate_limited` + `Retry-After` · 501 `internal` + `details.feature` (not available
yet) · 503 `internal` (AI providers down) · 507 `quota_exceeded` (storage full → library read-only,
nothing deleted).

## Route coverage

| Area (design doc) | Routes | Status |
|---|---|---|
| Health, config | `GET /v1/health`, `GET /v1/config` | implemented |
| Sign-in (§8.20) | email + SMS codes, logout | implemented |
| | `POST /v1/auth/oauth/:provider` (Apple, Google, WeChat), passkeys | **501** |
| Account (§8.20) | me (get/patch/delete with 30-day grace), devices, notifications, push tokens | implemented |
| Plans (§10) | plans, usage (family-pooled), 14-day trial | implemented |
| | `POST /v1/billing/checkout` | **501** hosted (no payment provider), 409 self-hosted |
| Library (§8.8) | folders + defaults, documents (multipart upload, versions, restore, trash 30 days, delete forever `DELETE /v1/trash/:id`, signed file URL, text, batch, tags), import ZIP (§8.21) | implemented |
| Search (§8.8.4) | `GET /v1/search`, smart folders | implemented (keyword; semantic → keyword) |
| Rules (§8.8.5) | get/put/dry-run, applied on upload | implemented |
| Sync (§8.9.3) | `GET /v1/sync/changes` (cursor feed with `fileName` + `sizeBytes`) | implemented |
| Reminders (§8.15) | list, patch, ICS feed | implemented |
| Mistakes (§8.6) | list, create, review, weekly digest job | implemented |
| Profile cards (§8.14) | CRUD, encrypted at rest, CN sensitive-data consent | implemented |
| Share links (§8.11) | create/list/revoke/access log; public view, unlock (code/password/e-mail), report | implemented (watermark/page subsets need `@freedomscan/pdf`) |
| Inbox links (§8.12) | create/list/revoke/submissions/nudge; public view, verification, upload, submit (idempotent) | implemented |
| Packets (§8.13) | list/create/get/refresh/delete/export (share link, ZIP, single PDF) | implemented |
| Family (§8.16) | create, invite, join, roles, shared folders, emergency access with waiting period | implemented |
| Hand-off (§8.2.3) | create (signed in, or anonymous one-time), SSE events, public upload/done | implemented |
| Export (§8.9.7) | `POST /v1/export` (ZIP of PDFs + index.json/csv), status | implemented |
| Storage targets (§8.9.5) | list/connect/update/delete (connection test, encrypted credentials) | partial: no server-side sync to drives |
| Built-in AI (§8.17, §14.5) | estimate, ask (citations), tasks (+ save as document) | implemented (no streaming) |
| AI connections (§8.18) | clients, grants, audit log, proposals approve/reject | implemented |
| Remote MCP (§8.18, §14.4) | `ALL /mcp` (bearer), OAuth 2.1 (`/.well-known/*`, `/oauth/register|authorize|login|consent|token`) | implemented; `redact` and `fill_form` edits → 501 |
| Files | `GET /v1/files/:token` (signed, 10 minutes) | implemented |

**Contract extensions** (additive; clients that don't know them are unaffected): upload `meta` part
may be a full `document.json` or hints `{ title?, folderId?, type? }`; extra multipart parts `text`
(client OCR), `folderId`, `applyRules`, `label`; `ETag: "<versionNumber>"` on document responses;
search `types` as a comma list and `filters` as JSON; ICS feed by `?feed=<token>` (URL in the
`X-Feed-Url` header of `GET /v1/reminders.ics`); `X-Upload-Token` also accepted on inbox submit;
`EmergencyAccess` entries include `ownerAccountId`; e-mail-only share unlock answers `200` with the
still-locked view ("code sent"); AI tasks accept `question`, `otherDocumentId`, `target`, `instructions`,
`length`, `locale`, and return `saveError` when the result could not be saved (the answer is kept).

## Tests

`test/*.test.ts` drive the real app through `app.request()` with an in-memory blob store, a fake clock
and recording mail/SMS/push transports: auth and rate limits, documents/versions/trash/search/rules,
sync-client contract, storage read-only, share and inbox links (incl. EICAR and idempotent submit),
family and emergency access, hand-off SSE (signed-in and anonymous: secret-only events, expiry purge,
single use, per-IP limits), delete-forever and packet deletion, profile-card encryption, OAuth 2.1 +
PKCE + MCP tool calls and proposals, built-in AI (consent, quota, top-ups, save as document), PDF
fonts, and contract coverage (every `ApiRoutes` entry is registered).

## Not done / TODO

- Apple / Google / WeChat sign-in and passkeys (§8.20) → 501.
- Payments: checkout and store receipts (§10.3) → 501; plans are set by admins or the trial.
- Server-side sync to the user's own drives and the Baidu Netdisk proxy for web clients (§8.9.4, §8.9.5);
  only connection tests and encrypted credentials exist.
- Semantic search (§8.8.4); keyword search answers `semantic=true`.
- AI: streaming answers; on-device routing hints; AI `redact` / `fill_form` edits via MCP (§8.18.4).
- Server-rendered previews/thumbnails (needs `@napi-rs/canvas` + `@freedomscan/pdf/pdfjs`).
- Server copy (mail/SMS text) exists for en, zh-Hant, zh-Hans; other locales fall back to English (§12.10).
- Sign-up allowlist for public self-hosted servers; real virus scanner integration (only EICAR built in).
- The portal is not served by this server; host its build separately (`/s/*`, `/r/*`, `/h/*` → `index.html`).
