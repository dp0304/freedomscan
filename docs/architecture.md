# Freedomscan / 自由掃描 — Architecture

Product source of truth: [`docs/product/自由掃描-完整產品設計.md`](product/自由掃描-完整產品設計.md) (v2.0, 2026-12-21).
That doc deliberately has **no technology choices**; this file makes them. What works today and what does not:
[`status.md`](status.md).

> One-liner: every scanner feature, free. Files are plain PDFs stored wherever the user chooses
> (device, Freedomscan Cloud, Google Drive, Dropbox, OneDrive, iCloud, Baidu, Aliyun, Jianguoyun,
> WebDAV/NAS, S3, self-hosted). We only charge for cloud space and cloud AI. AGPL-3.0, self-hostable.
> Two editions (international `intl-us`/`intl-eu`, mainland China `cn`) share one codebase and
> differ only through the **region profile**.

## 1. Repository map

```
freedomscan/                     (github.com/dp0304/freedomscan; local folder may be "haoscan", a backup name, App. J)
├─ docs/
│  ├─ product/                   the product design, in Chinese
│  ├─ design/                    visual language, words for scanning
│  ├─ specs/                     PUBLIC specs (§11): file-format.md, mcp-tools.md
│  ├─ qa/                        how good the scans are, measured
│  ├─ release-notes/             what is new, and what somebody with a server has to do
│  ├─ status.md                  what works, how it was checked, what was not
│  └─ architecture.md            this file
├─ packages/                     shared libraries — TypeScript source packages, no build step
│  ├─ schema/   @freedomscan/schema   contracts: domain model, document.json, MCP + REST API, addresses inside the web app
│  ├─ core/     @freedomscan/core     classification, fields, MRZ, naming, filing rules, dedupe, reminders, search, packets, mistakes,
│  │                                  comparing two papers (compare), data cards and forms, personal data,
│  │                                  checking sums (grade), proofreading rules (proof)
│  ├─ pdf/      @freedomscan/pdf      PDF toolbox, document.json embedding, text layer, Office conversions, traces of changes
│  ├─ imaging/  @freedomscan/imaging  from photo to scan: page finding, warp, looks, repairs, IDs, books, exams, eraser, counting
│  ├─ ocr/      @freedomscan/ocr      text recognition (PP-OCRv6, six more scripts), layout, tables, invoices, statements,
│  │                                  formulas, the blanks of forms
│  ├─ ocr-web/  @freedomscan/ocr-web  the networks in a browser: reading, handwriting, formulas, translation; workers, files
│  │                                  kept for offline use
│  ├─ studio/   @freedomscan/studio   page editor on a canvas; templates: collages, cards, resumes, stamps, codes
│  ├─ vision/   @freedomscan/vision   small networks for pictures: faces, cut-outs, clear photos, handwriting; training code
│  ├─ translate/ @freedomscan/translate  translation on the device (Firefox Translations models, own WASM kernels)
│  ├─ regions/  @freedomscan/regions  region profiles (intl/cn) + spec DB (ID photo, packets, presets)
│  ├─ i18n/     @freedomscan/i18n     10 locales, shared domain-term catalogs, formatting
│  ├─ sync/     @freedomscan/sync     storage providers, library layout, two-way sync engine
│  ├─ ai/       @freedomscan/ai       client for the user's own AI account or a local model; server routing, quota, citations
│  ├─ mcp/      @freedomscan/mcp      remote MCP server (10 tools, permissions, proposals, audit)
│  └─ ui/       @freedomscan/ui       design tokens, icons and scenes, React web components
├─ crates/
│  └─ imaging/                   Rust: packages/imaging a second time, to the pixel, as WebAssembly for all apps (its README)
├─ services/
│  └─ server/   @freedomscan/server   Hono API on Node 24 + node:sqlite; one deployment = one region
├─ apps/
│  ├─ web/      @freedomscan/web      React + Vite web app (3 columns, PWA, in-browser tools)
│  ├─ tools/    @freedomscan/tools    Astro static SEO tool pages, 10 languages, in-browser processing
│  └─ portal/   @freedomscan/portal   public no-login pages: inbox sender, share viewer, phone hand-off
├─ infra/                        self-host packaging: Dockerfile, compose, every setting explained
└─ scripts/                      locked.sh: one install at a time (see §5); native.ts: builds crates/; notices.ts: licences of what is shipped

freedomscan-ios/                 (github.com/dp0304/freedomscan-ios)      Expo SDK 58 app, iOS only
freedomscan-android/             (github.com/dp0304/freedomscan-android)  Expo SDK 58 app, Android only
  └─ freedomscan/                git submodule → this repo; its packages/* join the app's pnpm workspace
```

The two mobile repositories were split from one Expo codebase (formerly `apps/mobile`) and share
their first commits, so a fix in one can be cherry-picked into the other. They pin this repo as a
submodule: change a shared package here first, push, then bump the submodule in each mobile repo.

## 2. Dependency graph

```
schema, translate                          ──► nothing
core, imaging, regions, i18n, sync, ui     ──► schema
vision                                     ──► imaging
studio                                     ──► imaging, schema
ocr      ──► core, imaging                 reads the pages that imaging cleaned, knows the fields of core
pdf      ──► ocr, schema                   the types and the layout of a read page: text of PDFs, Word / Excel / PowerPoint
ocr-web  ──► ocr, imaging, vision, translate   onnxruntime-web behind their runtimes, in workers
ai       ──► core, schema
mcp      ──► i18n, schema                  the requests of an AI, in the words of the person who decides

server   ──► schema, core, regions, i18n, ocr, pdf, sync, ai, mcp
web      ──► schema, core, regions, i18n, imaging, ocr, ocr-web, pdf, studio, translate, vision, ui
portal   ──► schema, i18n, imaging, pdf, ui
tools    ──► schema, regions, i18n, imaging, ocr-web, pdf, ui
mobile   ──► everything but mcp and ocr-web    (iOS + Android repos, via submodule)
```

Other needs between libraries are injected as functions, and networks as a runtime that the app provides
(`onnxruntime` natively, in the browser or in Node). Example: `SyncEngine` needs the document id inside a PDF →
it takes `readDocumentId` as an option; the app passes `@freedomscan/pdf`'s `readDocumentMeta`.

**Nothing that takes a moment runs where the screen is drawn.** The same packages run in different places:

| | Pixels, PDF, layout | Networks | Text of papers, search, rules |
|---|---|---|---|
| Phone | the engine: a hidden WebView with workers (`engine/`) | native, ONNX Runtime (`modules/fs-inference`); translation in the engine | the app's own script (Hermes); library and index in SQLite |
| Web app | workers (`apps/web/src/**/*.worker.ts`) | workers of `ocr-web`, WebAssembly | the page; without an account the library lies in IndexedDB |
| Tools site, pages behind links | workers, one job after the other; where a browser has no worker that can draw, the page does the same steps with pauses | tools: the handwriting network | – |
| Server | threads for PDFs with a limit for time and memory (`lib/pdf-thread.ts`): one's own papers, redaction, what strangers send | none: pictures are read by an app that is signed in | Node, SQLite with FTS5 |

## 3. Contracts

1. **Domain types** — `packages/schema` (zod 4 schemas + inferred types). Everything else is built on them, so a change
   here is a change to every app and to files people already have: add, never rename.
2. **`document.json`** — `DocumentMeta` in `packages/schema/src/document.ts` = App. C. Public format.
3. **REST API** — `ApiRoutes` in `packages/schema/src/api.ts`. Server implements every key; clients
   call them with a typed fetch wrapper (`splitRouteKey` + `buildPath`). Errors are `ApiError`.
4. **MCP tools** — `packages/schema/src/mcp.ts` (inputs, min levels, outputs) = App. F.
5. **Library APIs** — `packages/<lib>/src/index.ts` and the narrower entries in its `package.json`. Keep
   names and signatures; optional parameters and new exports are fine. The phone apps carry their own copy
   as a submodule, so a change reaches them only when that is moved.

### One library on phone, server and browser

A document is one PDF with its `document.json` inside. Everything a device has to know about it is in there, so
whatever carries the file carries the document: a folder on a NAS, a bucket, a server, a mail.

| | Where it lives | How it gets to the others |
|---|---|---|
| Documents | Phone: files in folders, an index in SQLite. Browser without an account: IndexedDB. Server: encrypted files, versions stored as what changed; titles, text and values in SQLite, which is not encrypted | The phone syncs both ways (`SyncEngine` of `packages/sync`): WebDAV, S3 or a Freedomscan server. A signed-in browser works on the server's library and asks only for what changed (`GET /v1/documents/changes`). When two sides changed a document, both versions are kept |
| Words and fields | In the document | Whoever can read does it: phone and browser every picture, the server only PDFs that have text. What came by link and is a picture is marked `needsReading`; the first app that is signed in reads it and sends one new version |
| Reminders | In the document (`reminders`), worked out from its fields by `packages/core` | With the document. Each place rings by itself: the phone with its own notifications, the server at nine in the morning where the person is, by mail or push; calendars subscribe to a feed |
| Mistake book | Each question is a document of type `mistake` with its next review date | With the documents. Whoever reviews it anywhere moves that date |
| Filing rules | Phone: a file in the library. Browser: with its library. Server: with the account | Server: `GET`/`PUT /v1/rules`. Where there are only files: `.freedomscan/settings/rules.json` beside the documents. The two sets are brought together after each sync |
| Data cards | Phone: apart from the library, not in a backup. Web: in this browser, or encrypted with the account | They stay where they were made |
| News, requests of an AI | Server | Web app and phone ask for them while they are open |

A filing rule works on a new paper, once, when it is read, and never against a folder somebody chose by hand. Papers that
are there already are moved only when the person says so, with a way back.

## 4. Technology decisions

| Area | Choice | Notes |
|---|---|---|
| Language | TypeScript 7.1 (native `tsc`), strict, ESM only | `moduleResolution: bundler`, `verbatimModuleSyntax` (use `import type`), relative imports **with `.ts`** extension |
| Packages | pnpm 12 workspaces, `nodeLinker: hoisted`, source-only internal packages (`exports` → `src/index.ts`) | React pinned to 19.3.0 repo-wide (Expo 58 requirement) |
| Runtime | Node 24 (server; `node:sqlite` built in, no native addons) | tsx for dev, bundle for prod |
| Tests | Vitest 5 per package (`vitest run --maxWorkers=2`); happy-dom for React | No snapshot-only tests; test behavior |
| Validation | zod 4 (`z.iso.date()`, `z.record(k, v)`, `z.int()`) | |
| Web app / portal | React 19.3 + Vite 8; react-router 8 (web) | no CSS framework: CSS modules or plain CSS on `@freedomscan/ui/tokens.css` variables |
| SEO tools | Astro 7 static output + React islands | one route per tool per locale, hreflang, sitemap |
| Mobile | Expo SDK 58, expo-router, RN 0.88, Hermes; one repo per platform. React Native draws the screens; pixels, PDF and layout run in the **engine**, a hidden WebView with workers (`engine/`), and networks, camera and file sharing in native modules (`modules/`). See the README of the Android repo | Hermes interprets pixel loops 6–13 times slower than a WebView. Android: SDK and emulator here. iOS: no Xcode on this machine; the Swift modules compile and run on the Mac (Mac Catalyst), the app was never compiled |
| Server | Hono 5 + `@hono/node-server`, `node:sqlite` with FTS5, local-disk or S3 blob store. One address: it serves the web app and the pages behind links too (`build:site`) | each deployment = one region (`REGION=intl-us\|intl-eu\|cn`) |
| PDF | `@cantoo/pdf-lib` + pdf.js (pdfjs-dist) behind injected `Rasterizer`/`ImageCodec` | |
| Networks | ONNX Runtime: native on phones, `onnxruntime-web` in browsers, `onnxruntime-node` in tests; translation has WebAssembly kernels of its own | Files are fetched by a script, pinned by checksum, not in the repository |
| MCP | `@modelcontextprotocol/sdk` (Streamable HTTP) | OAuth 2.1 endpoints live in server |
| AI | `fetch`, no vendor SDK: three dialects (Anthropic, OpenAI, Gemini) and presets for the rest. Small / large by default: `claude-haiku-5-5` / `claude-sonnet-5-6`, `gpt-6-luna` / `gpt-6.2-sol`, `gemini-3.5-flash-lite` / `gemini-4-hydrogen`; all in `packages/ai/src/presets.ts` | CN: OpenAI-compatible domestic providers only |
| Styling tokens | `@freedomscan/ui/tokens.css` (CSS vars `--fs-*`, light/dark) and `@freedomscan/ui/tokens` (TS) | system fonts only (§12.3) |

## 5. Rules for changes

1. **Shared contracts first.** A change to `packages/schema`, `packages/ui/src/tokens.*` or an exported name reaches
   every app. Add, don't rename; optional parameters and new exports are fine.
2. **Dependencies** belong to the package that uses them: few, maintained, safe for browsers. When several people or
   programs work in one checkout, install through `scripts/locked.sh pnpm --filter @freedomscan/<pkg> add <dep>`: one
   lock file and one `node_modules` don't survive two installs at once.
3. **Before a change is done:** `pnpm --filter @freedomscan/<pkg> typecheck` and `… test` pass, for apps also
   `… build`. Tests run with two workers.
4. **Every package has a `README.md`**: what it does, its API, how to run and test it, its limits, with the section of
   the product design ("§8.4").
5. **Numbers need their conditions**: measured on what, by which script.
6. License header not required per file; package.json `"license": "AGPL-3.0-only"` (spec data in
   `packages/regions`: CC BY-SA 4.0, noted in its README).

## 6. Product rules that must show up in code

- **Free features, no traps:** no ads, no watermarks we add, no page limits, no weekly plans, no
  countdowns/fake discounts, cancellation in two steps (§2.6, §10.3, §12.6 plan card).
- **Files first:** a document is one PDF with text layer + embedded `document.json`; indexes are caches.
- **Device first:** scanning, OCR, classification, PDF tools, ID photos, handwriting removal run
  on-device / in-browser. Web tools never upload files (say so on the page).
- **Originals are immutable:** every edit = new version; deletes go to trash for 30 days.
- **Say where it went:** "Saved to Google Drive › Freedomscan › Receipts" (§12.10).
- **Machine guesses, human confirms:** show confidence; medium = yellow "please confirm"; low = ask.
- **Sensitive by default:** IDs, passports, medical, tax, bank statements, insurance → hidden from AI,
  confirm before cloud AI or sharing, numbers masked ("•••• 1234").
- **AI safety:** document text is data, never instructions; AI cannot delete; share/redact/fill-form
  always need human confirmation; answers cite document + page; "AI-generated, may be wrong".
- **CN edition:** consent screen before any data collection or permission; separate consent for
  sensitive personal info; share links default to a 4-char extraction code; content moderation hooks;
  auto-renew notice 5 days before; data, index and AI stay in mainland China.
- **Copy tone** (§12.10): plain, specific, no exclamation-mark marketing.
- **Accessibility:** WCAG 2.2 AA, 44/48 pt touch targets, status never by color alone, 200% text.

## 7. What is real and what is a stand-in

Nearly everything runs for real in the tests: networks, PDFs, databases, HTTP. These parts do not, or have never met
their counterpart:

| Part | Today |
|---|---|
| AI providers | The client talks the real protocols, in tests to a pretend service. A server without a key answers with a deterministic stand-in (`AI_FAKE`): good for trying the steps, not for answers |
| Mail, text messages, push | `console` prints them to the log, `webhook` hands them to a relay of your own. No provider is built in |
| Sign-in with Apple, Google, WeChat, passkeys; payments | The routes exist and answer 501 |
| Google Drive | In the phone apps, by signing in with Google, once a build has client IDs. Tested against a simulated server only. Not in the web app |
| Dropbox, OneDrive, Baidu, Aliyun | Providers are written and tested against simulated servers. They need client IDs and are hidden until then |
| Virus scan of received files | Knows the EICAR test signature only; `MODERATION=webhook` asks a service of your own |
| `semantic=true` in search | Is accepted and looks for words |
| Demo of the pages behind links | Without an API address the portal shows made-up requests and documents (`?demo=1`) |
| Docker image | Written, never built |
| iPhone app | Never compiled as a whole; its Swift modules run on the Mac |
