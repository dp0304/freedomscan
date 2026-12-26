# @freedomscan/server

The Freedomscan / 自由掃描 API server: accounts and sign-in, the cloud library (PDFs with embedded
`document.json`, versions, trash, search), share and inbox links, family sharing, reminders, plans and
quotas, built-in AI, and the remote MCP endpoint with OAuth 2.1 for outside AI apps. It can serve the web app
and the pages behind links too.

- **Self-hostable**: one Node process + one SQLite file + a blob directory (or any S3 store). That is the default:
  no plans, limits or billing, documents of every region and apps of every edition. See
  [`infra/README.md`](../../infra/README.md).
- **A service for others** (`SELF_HOSTED=false`): one deployment = one region (`intl-us`, `intl-eu` or `cn`). A client
  pinned to another region (`X-Freedomscan-Region`) gets `409 region_mismatch`. Editions never mix.
- The HTTP contract is `ApiRoutes` in `@freedomscan/schema` (`packages/schema/src/api.ts`). Every
  route of it is registered (a test parses `api.ts` and fails on any missing route); the few that
  can't work yet answer `501` (table below).

## Run

Node ≥ 24 (uses the built-in `node:sqlite`). From the repository root:

```sh
pnpm --filter @freedomscan/server dev        # tsx watch, http://localhost:8787
pnpm --filter @freedomscan/server typecheck
pnpm --filter @freedomscan/server test       # vitest --maxWorkers=2, in-memory blobs, fake clock
pnpm --filter @freedomscan/server build      # esbuild → dist/: main.js, the worker that draws, pdf.js with its canvas in node_modules
pnpm --filter @freedomscan/server build:site # vite → dist/site: apps/web and apps/portal, served by the server itself
pnpm --filter @freedomscan/server smoke      # runs dist/ from a folder outside the repository: sign in, store, search
pnpm --filter @freedomscan/server start      # node dist/main.js
```

Defaults are made for development: data in `./data`, mail, SMS and push printed to the log (sign-in codes
show up there), and a deterministic offline AI provider when no AI key is set. For the web app and the portal
as they are being changed, start them beside it: `VITE_API_BASE_URL=http://localhost:8787 pnpm --filter
@freedomscan/web dev` (5173) and the same for `@freedomscan/portal` (5175); the server allows both by default.

## Configuration

Environment variables only; every one of them is documented in [`infra/.env.example`](../../infra/.env.example).
`src/config.ts` validates them at start (bad values stop the server with a message naming the variable).
The ones that matter most:

| Variable | Why |
|---|---|
| `REGION`, `SELF_HOSTED` | which region this deployment serves; `SELF_HOSTED=false` only for a service with plans and limits: the app then calls the server "Freedomscan Cloud" and shows plans |
| `TRUST_PROXY` | how many proxies of one's own stand in front (`true` = 1): whose limits count when somebody asks |
| `PUBLIC_BASE_URL` | signed file URLs, OAuth issuer, and with `dist/site` every link that leaves the server |
| `APP_BASE_URL`, `PORTAL_BASE_URL`, `CORS_ORIGINS` | where the web app and the portal (`/s/…`, `/r/…`, `/h/…`) are, when they are not served from here; further addresses that may call the API (they add to these two) |
| `SITE_DIR` | folder with `web/` and `portal/`; default `site` beside `main.js`, `none` = only the API |
| `PRIVACY_URL` | privacy policy of the people behind this server: linked where somebody signs in and on the pages behind links |
| `DATA_DIR`, `DATABASE_PATH`, `BLOB_STORE`, `S3_*` | where data lives |
| `DATA_ENCRYPTION_KEY(S)`, `SIGNING_SECRET` | files, data cards and drive passwords are encrypted with it (AES-256-GCM, rotatable; the database is not, see Security), and URLs signed; generated into `DATA_DIR/keys` for self-hosters |
| `SIGN_UP_ALLOWED` | who may open an account: addresses, `*@example.org`, phone numbers; empty = everybody. Others get a mail that says so, while the API answers as always (nobody can find out who has an account) |
| `MAIL_*`, `SMS_*`, `PUSH_*` | `console` (dev) or `webhook` to your relay |
| `PDF_FONT_FILES` | fonts for non-Latin text in generated PDFs and watermarks; empty = those of the system (`src/lib/fonts.ts`), named in the log at the start |
| `*_API_KEY`, `AI_PROVIDER_ORDER` | built-in AI providers allowed in the region |
| `TZ` | time zone of accounts that haven't told theirs |

## Updating

1. **Back up the data folder** (`DATA_DIR`: database, `blobs/`, `keys/`): stop the server and copy it as a whole,
   see [`infra/README.md`](../../infra/README.md#data-and-backups).
2. Update the server **before** the web app when the two are hosted apart: a newer web app asks for things an older server
   does not know. Served from one address (`dist/site`) they change together: build both, then restart.
3. Start it. Changes to the database run by themselves, once, each in a transaction (`db/migrations.ts`, 16 so far).

There is no way back but the backup. Migrations 11 to 16 add what files take, what changed in the list, small pictures,
messages that wait, time zones and the mark for unread papers; besides, the job stores later versions as differences
from then on, and an older server can't read those.

## Architecture

```
src/
  main.ts            process: config → deps → HTTP server, job timer, graceful shutdown
  app.ts             Hono app: request id + access log (route pattern only), security headers, CORS,
                     region check, routes, ApiError mapping
  config.ts          env → ServerConfig (zod)
  context.ts         AppDeps: db, blobs, keyring, clock, transports, libs, limiter, event bus, logger
  db/                node:sqlite wrapper, migrations, FTS5 (trigram) index, row types
  http/              ApiFail + fail.*, bodies and uploads up to a size (body.ts, multipart.ts), the room for files of
                     strangers (room.ts), rate limiter, auth/validation helpers
  routes/            one file per area (thin: validate → service → JSON); site.ts: the web app and the portal
  services/          the logic (documents, folders, search, sharing, inbox, family, AI, …); days.ts: which day it is for somebody
  oauth/             OAuth 2.1 authorization server for remote MCP (DCR, PKCE); pages.ts: signing in and
                     choosing the folders, drawn without a script
  i18n/              what the server writes itself, one file per language in catalogs/
  mcp/               McpDataSource on the library, bearer auth, SSRF-safe URL fetch, proposals
  lib/               adapters around the workspace libraries (see below); pdf-thread.ts: PDFs are worked on outside
  storage/           blobs.ts: local disk / S3 (SigV4) blob stores, always wrapped in EncryptedBlobStore;
                     packed.ts on top of it: later versions as what is different from the one before
  notify/            mail / SMS / push transports
  scan/              virus-scan + moderation hooks for files from strangers (inbox links)
  jobs/              periodic jobs: trash purge (30 days), reminders, mistake digests, emergency
                     access, account deletion, cold storage + CN renewal notices, cleanup, outbox,
                     packing old versions, files that belong to nothing
```

**Documents.** A document is a PDF whose embedded `document.json` (from `@freedomscan/pdf`) is
authoritative; the server re-embeds it on every new version, so a downloaded file is complete without
the server. Versions are immutable (`document_versions`); restoring creates a new version. A new
version must be built on the current one (`If-Match: "<n>"` or an atomic check) or it is refused
with `409 conflict`. Client-supplied OCR text (`text` part) wins over the PDF's own text layer. Every
version keeps its text, so restoring one also restores what search and AI connections find in it.

**What versions take.** Every version comes back byte for byte, but only the first one is stored whole: the next
ones are stored as what is different from the one before (`storage/difference.ts`, `storage/packed.ts`), so another
title costs a few KB and another page costs that page. How a file is stored stands in its blob, not in the
database, so a backup of the database and one of the blobs fit together even when they were made at different
times. What counts towards a plan is what lies on the disk (`stored_files`). The jobs do the same with the old
versions of a server that has been in use, a few seconds per round, and remove files no document has any more.
Deleting a document for good first writes out whatever was built on its files. In the list, versions of the same
person with the same pages and at most ten minutes apart are one step (the last one stands for them); each keeps
its number, its file and its link.

**Lists.** `GET /v1/documents` gives up to 1,000 at a time and says how many there are (`total`). Whoever keeps the
whole list, as the web app does, asks `GET /v1/documents/changes?cursor=…` from then on and gets only what is
different: `total` and the sum of the version numbers tell whether something was missed. Long lists go over the line
compressed.

**PDFs are worked on in threads** (`lib/pdf-thread.ts`, the work itself in `lib/pdf-work.ts`): drawing a page takes half a
second in which the server could answer nobody, and 600 bytes made for it unpack to gigabytes. There are three: one's own
papers (2 minutes at most for a piece of work), redaction (15 minutes, it draws every page), and what strangers send
together with the small pictures (20 seconds). None may take more than 40 % of the memory, and never more than 2 GB. What
takes longer or more is given up with the error of a file that can't be read, the log says which kind of work it was, and
the next paper gets a new thread.

**Small pictures.** Each document in a list names a picture of its first page (`thumbnailUrl`, WebP, 400 pixels wide,
about 20 KB), so forty cards cost 1 MB and not forty PDFs. It is drawn when somebody first asks or by the job, and again
when the page changes; another title keeps it. It lies encrypted beside the files (`pic/…`), doesn't count as used space
and goes with the document. 404 where the server can't draw: the file opens only with a password, or uses fonts it doesn't
bring along. Clients draw those themselves.

**Papers by link.** A PDF with text that somebody sends (`/v1/public/inbox/…`) is read: its kind, fields and dates are there
when the owner opens it. Its name stays "what was asked for - who
sent it", and a kind the request asked for is not questioned. A file that can't be opened is refused while its sender can
still take another one. There is no reader for pictures here, so a photo or a scan
is marked instead (`needsReading` in the contract). An app that has a reader takes it from there: the web app and the phone
do so in the background while they are open, one after the other, and send one version with the text and what it says.
Whoever finds nothing on it says `PATCH /v1/documents/:id {"needsReading": false}`.

**Search.** SQLite FTS5 with the trigram tokenizer (works for CJK without a word segmenter) over
title, folder path, tags, fields and page text, plus field filters (`amount>100`, dates, types).
`semantic=true` is accepted but uses keyword search for now.

**Libraries.** What the server uses of `@freedomscan/{core,pdf,regions,i18n,sync,ai,mcp}` stands in
`src/lib/*`, one file each, and can be replaced per test; `@freedomscan/ocr` finds kind, lines and fields in the text of a
received PDF. `PdfError` codes map to clear 4xx
(`font_required` → 501 with a hint). pdf.js and the canvas it draws on are not bundled: `build.mjs` puts
them beside `main.js`, for the machine the build runs on. Without them no uploaded PDF could be searched
by its text, so the image is only built when the smoke check passes.

**Edits by an AI (§8.18.5).** Rename, move, tags, fields, page order, a page of text, and blacking out.
A target of a redaction is a field ("taxpayerId"), a kind of personal data ("ssn", "phone") or the text
itself; every notation of the same value is found (123-45-6789, 123 45 6789), and the person who approves
reads how many places on which pages. Text and pixels are taken away, and so are the fields, tags and
words in the title that say the same. Nothing is saved when something can't be found, stands on a page
whose file does not say where, or can still be read afterwards. The result is a copy unless asked
otherwise; the original and its versions stay.

**Forms filled in by an AI (§8.18.4).** `fill_form` fills the fields of a PDF form from one of the user's
data cards, by the rules the apps use (`@freedomscan/core`, `fillFromCard`). The AI never reads a value of
the card: it hears which blanks stayed empty, and may write those itself. The filled form is a sensitive document,
so it does not read the values there either. A document has one open form request at a time; a newer one takes the
place of the older.

**Numbers an AI may not see (§9.1).** Outside the sensitive folders it was given, an AI reads "•••• 2905" for the
values under a sensitive key, on the pages and in titles, notes and tags as well, also when they stood there only in an
earlier version (`maskOf` of `@freedomscan/mcp`). `runSearch` gets the same mask (`cover`): the index knows the whole
number, but a document that was found by a hidden part of it is no hit.

**Before the user says yes.** `GET /v1/proposals/:id/preview` answers with the pages as they would be (a PDF,
`no-store`): forms, redactions, page order and added pages. It is made for the asking and kept nowhere. The
sentence of a request and the names of its rows are written in the language of the person who decides; the
AI is answered in English. The web app shows both under "Requests from AI" (`/proposals`), the phone in a list of its own.

**Ten languages (§12.10).** Mails, text messages, news, the pages on which somebody connects an AI app and the words
the server puts into documents (what a version changed, the title of an AI's result) are in the language of the account:
`i18n/catalogs/`, where a missing sentence doesn't compile. Names of types, plans and permissions come from
`@freedomscan/i18n`, the requests of an AI from `@freedomscan/mcp`. A code by text message fits into one message in every
language. English stays what programs read: errors of the API (the apps have their own words for them), answers to an AI,
the log.

**News (App. H).** What a server has to tell is stored first and sent second: the list behind the bell in the web app and
on the phone (`GET /v1/notifications`, the latest hundred, for a year) has everything, push, mail and text messages go out besides
(`services/notifications.ts`). Every entry leads to a page of the web app: `appLink` in `@freedomscan/schema` has them all,
and `apps/web/test/links.test.ts` checks that each exists; a push carries the full address. Written today: a day that comes
due, mistakes to review, papers received by link, a link that closes in two days with nothing sent, what an AI asks for, an AI
that was connected or reads unusually much, documents somebody in the family added (once a day for each folder and person),
emergency access, space or AI pages of a plan nearly used up, a renewal, and a message that could not be sent. A request
that was answered anywhere counts as read; what is about a document goes when the document is deleted for good.

**Nine in the morning.** A reminder comes at nine where the person is who hears of it, not where the server stands. The app that is
open tells the time zone (`PATCH /v1/me {timeZone}`; `account.timeZone` is `null` as long as nobody has, missing on servers that
don't ask), people change it under Settings › Account, and `TZ` counts for accounts that never told. In a family each hears of
it at nine at home. When somebody's time zone changes, what still waits is planned again: nothing is left out, nothing comes
twice (`services/reminders.ts`, summer time included). The line about mistakes to review comes at nine, too, and "today" is
the day it is there wherever days are compared (`services/days.ts`); months of a quota and names of files go by UTC.

**The mistake book (§8.6).** A question is a document of type `mistake`: page 1 is the question, the fields say the rest, and
the field `nextReviewDate` makes its reminder (kind `mistake_review`). Such a reminder never rings by itself: from nine on
there is one line a day for all that wait, with their number, and in the calendar feed one entry a day. It counts what
the person can open and has not switched off; a question that was missed waits today. `/v1/mistakes` has the older kind, a place
on a page of the paper: clients don't make new ones any more, but review them, throw them away and get them counted.

**Messages that wait.** Mails that belong to no entry (the copy for somebody who sent papers, an invitation, the notice before
an account is deleted) wait in `outgoing_messages`. Everything is tried six times over half an hour, also after a
restart; then the account hears of it in the app, never by another mail. Codes to sign in with are sent at once or
the request fails: somebody sits in front of it.

**Hand-off without an account (§8.2.3).** `POST /v1/handoff` without a token creates a one-time
session: the code on the screen is good for 10 minutes (15 with an account), and once the phone is there the
session lives for an hour after its last sign, six hours at most. It is closed for good by "done"; 5/minute and 30/hour
per IP, at most 30 files / 100 MB, and 2 GB for all of them together (507). Where only some people may have an account
(`SIGN_UP_ALLOWED`), there is none without one (401).
The id (128-bit) is the phone's capability, the secret (256-bit, stored hashed, compared in constant
time) the desktop's: only the secret opens the event stream, and download links travel only inside it.
Downloads stop when the session ends (expiry, or 2 minutes after "done"); the jobs runner then deletes
the files and events. A token that is sent must be valid (401), so a stale session never silently
turns anonymous. With an `https://` `PUBLIC_BASE_URL` every response carries HSTS, and production
start-up warns about non-HTTPS base URLs.

**What strangers can do.** Everything behind a link is meant for people without an account, so nothing they send may cost
others more than a moment. A body ends at 64 KB for who isn't signed in (16 MB with an account, lists of papers are long)
and an upload at its limit, whether its length was told or not (413). Whether anybody waits for a file is asked before
its first byte is read. The files that strangers send at the same moment share one room of memory (`http/room.ts`, twice
`MAX_UPLOAD_MB`), one address at most half of it; who finds no place within 20 seconds gets 503 with `Retry-After`, and the
pages try again by themselves. PNG pictures of more than 120 million pixels are refused. Limits count by address: the one the
own proxy names (`TRUST_PROXY`), and a whole `/64` of the new kind as one.

**Codes.** Six digits, good for ten minutes and five tries. After 30 wrong ones in a day for one account or link from one
address, or 150 from all, none counts any more until the next day: otherwise whoever goes on long enough finds one.

**Security.** Session tokens (`fss_…`) and OAuth tokens are random 32-byte values stored only as
SHA-256 hashes; codes are compared in constant time; sign-in, AI and public link endpoints are
rate-limited; the pages of the web app and behind links come with a Content-Security-Policy (`routes/site.ts`: only what
this server gave them runs); the pages for connecting an AI app show the address the app really has, because any of them
can call itself "Claude"; signed file URLs (HMAC; 10 minutes, for the files of a shared link as long as the link lives but
12 hours at most) are the only way to download bytes; files and
secrets (profile cards, storage credentials) are encrypted at rest with AES-256-GCM and per-record AAD;
CORS allows credentials only for `APP_BASE_URL`, `PORTAL_BASE_URL` and `CORS_ORIGINS` (a page that is refused is
named in the log once); remote URL fetches
(MCP `save_document`, and on a server for many also the WebDAV and S3 addresses users type in) allow HTTPS
only and re-check every resolved IP against private/loopback ranges at connect time; logs carry route patterns, ids and error codes — never document text, file names,
e-mail addresses or codes.

**The database is not encrypted.** Titles, the text of every page and the values that were read, numbers of IDs too, stand
in it as they are, because the search needs them; so do mail addresses. Put `DATA_DIR` on an encrypted disk, and encrypt
the backups.

**Errors.** Every error body is `ApiError` (`{ error: { code, message, details? } }`):
400 `validation` · 401 `unauthorized` · 402 `payment_required` · 403 `forbidden` / `password_required` /
`verification_required` / `quota_exceeded` (count limits) · 404 `not_found` · 409 `conflict` /
`region_mismatch` · 408 `validation` (an upload that stopped on its way) · 410 `gone` · 413/415/422 `validation` (too
large, with `details.maxBytes` / wrong type / infected or blocked) · 429 `rate_limited` + `Retry-After` · 501 `internal` +
`details.feature` (not available yet) · 503 `internal` (AI providers down, or busy with other files: then with
`Retry-After`) · 507 `quota_exceeded` (storage full → library read-only, nothing deleted).

## Route coverage

| Area (design doc) | Routes | Status |
|---|---|---|
| Health, config | `GET /v1/health`, `GET /v1/config` | implemented |
| Sign-in (§8.20) | email + SMS codes, logout | implemented |
| | `POST /v1/auth/oauth/:provider` (Apple, Google, WeChat), passkeys | **501** |
| Account (§8.20) | me (get/patch/delete with 30-day grace), devices, notifications, push tokens | implemented |
| Plans (§10) | plans, usage (family-pooled), 14-day trial | implemented |
| | `POST /v1/billing/checkout` | **501** hosted (no payment provider), 409 self-hosted |
| Library (§8.8) | folders + defaults, documents (multipart upload, versions, restore, trash 30 days, delete forever `DELETE /v1/trash/:id`, signed file URL, text, batch (move, tag, delete, restore, purge), tags), import ZIP (§8.21) | implemented |
| Search (§8.8.4) | `GET /v1/search`, smart folders | implemented (keyword; semantic → keyword) |
| Rules (§8.8.5) | get/put/dry-run, applied on upload | implemented |
| Sync (§8.9.3) | `GET /v1/sync/changes` (cursor feed with `fileName` + `sizeBytes`; folders the account can write in; starts over with `full` when access to other people's folders changes) | implemented |
| Reminders (§8.15) | list, switch on and off, ICS feed; one's own and other lead times with the document (`reminders` in `PATCH /v1/documents/:id`, the whole list, written into its `document.json`) | implemented |
| Mistakes (§8.6) | documents of type `mistake`; the older notes on a page: list, create, review, delete; one line in the morning when some wait | implemented |
| Profile cards (§8.14) | CRUD, encrypted at rest, CN sensitive-data consent | implemented |
| Share links (§8.11) | create/list/revoke/access log; public view, unlock (code/password/e-mail), report | implemented (watermarks, page subsets) |
| Inbox links (§8.12) | create/list/revoke/submissions/nudge; public view, verification, upload, submit (idempotent) | implemented |
| Packets (§8.13) | list/create/get/refresh/delete/export (share link, ZIP, single PDF) | implemented |
| Family (§8.16) | create, invite, join, roles, shared folders, emergency access with waiting period | implemented |
| Hand-off (§8.2.3) | create (signed in, or anonymous one-time), SSE events, public upload/done | implemented |
| Export (§8.9.7) | `POST /v1/export` (ZIP of PDFs + index.json/csv), status | implemented |
| Storage targets (§8.9.5) | list/connect/update/delete (connection test, encrypted credentials) | partial: no server-side sync to drives |
| Built-in AI (§8.17, §14.5) | estimate, ask (citations), tasks (+ save as document) | implemented (no streaming) |
| AI connections (§8.18) | clients, grants, audit log, proposals: preview, approve, reject | implemented |
| Remote MCP (§8.18, §14.4) | `ALL /mcp` (bearer), OAuth 2.1 (`/.well-known/*`, `/oauth/register\|authorize\|login\|consent\|token`) | implemented |
| Files | `GET /v1/files/:token` (signed, for a while) | implemented |

**Contract extensions** (additive; clients that don't know them are unaffected): upload `meta` part
may be a full `document.json` or hints `{ title?, folderId?, type? }`; extra multipart parts `text`
(client OCR), `folderId`, `applyRules` (a folder that is named wins over the filing rules, unless this says
"true"; "false" leaves them out altogether), `label`; `ETag: "<versionNumber>"` on document responses;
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
PKCE + MCP tool calls and proposals, edits by an AI (every notation blacked out, nothing left in the
file, the original kept), forms filled from a card, previews of requests, imports and duplicates, built-in AI (consent, quota, top-ups, save as document), PDF
fonts, what people without an account can send and guess (`strangers`, `multipart`, `room`, `pdf-thread`), and contract
coverage (every `ApiRoutes` entry is registered).

## Not done / TODO

- Apple / Google / WeChat sign-in and passkeys (§8.20) → 501.
- Payments: checkout and store receipts (§10.3) → 501; plans are set by admins or the trial.
- Server-side sync to the user's own drives and the Baidu Netdisk proxy for web clients (§8.9.4, §8.9.5);
  only connection tests and encrypted credentials exist.
- Semantic search (§8.8.4); keyword search answers `semantic=true`.
- AI: streaming answers; on-device routing hints. An AI can only fill in forms with real PDF fields: finding the
  blanks on a scan is left to the apps.
- Real virus scanner integration (only EICAR built in).
