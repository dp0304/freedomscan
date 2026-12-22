# Freedomscan / 自由掃描 — Architecture & workstreams

Product source of truth: [`docs/product/自由掃描-完整產品設計.md`](product/自由掃描-完整產品設計.md) (v2.0, 2026-12-21).
That doc deliberately has **no technology choices**; this file makes them.

> One-liner: every scanner feature, free. Files are plain PDFs stored wherever the user chooses
> (device, Freedomscan Cloud, Google Drive, Dropbox, OneDrive, iCloud, Baidu, Aliyun, Jianguoyun,
> WebDAV/NAS, S3, self-hosted). We only charge for cloud space and cloud AI. AGPL-3.0, self-hostable.
> Two editions (international `intl-us`/`intl-eu`, mainland China `cn`) share one codebase and
> differ only through the **region profile**.

## 1. Repository map & ownership

```
freedomscan/                     (github.com/dp0304/freedomscan; local folder may be "haoscan", a backup name, App. J)
├─ docs/
│  ├─ product/                   design doc (read-only)
│  ├─ architecture.md            this file (lead)
│  └─ specs/                     PUBLIC specs (§11): file-format.md (pdf ws), mcp-tools.md (ai-mcp ws)
├─ packages/                     shared libraries — TypeScript source packages, no build step
│  ├─ schema/   @freedomscan/schema   contracts: domain model, document.json, MCP + REST API   (lead)
│  ├─ core/     @freedomscan/core     classification, fields, MRZ, naming, rules, dedupe, reminders, search, packets, mistakes
│  ├─ pdf/      @freedomscan/pdf      PDF toolbox, document.json embedding, text layer, conversions
│  ├─ imaging/  @freedomscan/imaging  edge detection, warp, filters, ID card/photo, handwriting removal
│  ├─ regions/  @freedomscan/regions  region profiles (intl/cn) + spec DB (ID photo, packets, presets)
│  ├─ i18n/     @freedomscan/i18n     10 locales, shared domain-term catalogs, formatting
│  ├─ sync/     @freedomscan/sync     storage providers, library layout, two-way sync engine
│  ├─ ai/       @freedomscan/ai       model providers, tiered routing + fallback, quota, citations
│  ├─ mcp/      @freedomscan/mcp      remote MCP server (10 tools, permissions, proposals, audit)
│  └─ ui/       @freedomscan/ui       design tokens (lead, done) + React web components (web ws)
├─ services/
│  └─ server/   @freedomscan/server   Hono API on Node 24 + node:sqlite; one deployment = one region
├─ apps/
│  ├─ web/      @freedomscan/web      React + Vite web app (3 columns, PWA, in-browser tools)
│  ├─ tools/    @freedomscan/tools    Astro static SEO tool pages, 10 languages, in-browser processing
│  └─ portal/   @freedomscan/portal   public no-login pages: inbox sender, share viewer, phone hand-off
├─ infra/                        self-host packaging (server ws): Dockerfile, compose, env examples
└─ scripts/locked.sh             serialized dependency installs (see §5)

freedomscan-ios/                 (github.com/dp0304/freedomscan-ios)      Expo SDK 58 app, iOS only
freedomscan-android/             (github.com/dp0304/freedomscan-android)  Expo SDK 58 app, Android only
  └─ freedomscan/                git submodule → this repo; its packages/* join the app's pnpm workspace
```

The two mobile repositories were split from one Expo codebase (formerly `apps/mobile`) and share
their first commits, so a fix in one can be cherry-picked into the other. They pin this repo as a
submodule: change a shared package here first, push, then bump the submodule in each mobile repo.

| Workstream | Owns (may write) | Main consumers |
|---|---|---|
| lead | root files, `docs/architecture.md`, `packages/schema`, `packages/ui/src/tokens.*` | everyone |
| core | `packages/core` | server, web, mobile |
| pdf | `packages/pdf`, `docs/specs/file-format.md` | server, web, tools, portal, mobile |
| imaging | `packages/imaging` | web, tools, portal, mobile |
| content | `packages/regions`, `packages/i18n` | everyone |
| sync | `packages/sync` | mobile, web, server |
| ai-mcp | `packages/ai`, `packages/mcp`, `docs/specs/mcp-tools.md` | server |
| server | `services/server`, `infra/` | web, mobile, portal (over HTTP) |
| web | `apps/web`, `packages/ui` (except tokens) | — |
| mobile | `freedomscan-ios`, `freedomscan-android` (separate repos) | — |
| tools | `apps/tools` | — |
| portal | `apps/portal` | — |

## 2. Dependency graph

```
schema ◄── every package
core, regions, i18n, imaging, pdf, sync, ai, mcp ──► schema only (libraries never import each other,
                                                     cross-library needs are injected as functions)
server  ──► schema, core, regions, i18n, pdf, sync, ai, mcp
web     ──► schema, core, regions, i18n, pdf, imaging, ui
mobile  ──► schema, core, regions, i18n, pdf, imaging, ui/tokens, sync   (iOS + Android repos, via submodule)
tools   ──► schema, regions, i18n, pdf, imaging, ui/tokens
portal  ──► schema, i18n, pdf, imaging, ui/tokens
```

Example of injection instead of coupling: `SyncEngine` needs the document id inside a PDF →
it takes `readDocumentId` as an option; the app passes `@freedomscan/pdf`'s `readDocumentMeta`.

## 3. Contracts (built before the fan-out — code against them)

1. **Domain types** — `packages/schema` (zod 4 schemas + inferred types). Lead-owned. Do not edit;
   if you need a change, describe it in your report and use a local type meanwhile.
2. **`document.json`** — `DocumentMeta` in `packages/schema/src/document.ts` = App. C. Public format.
3. **REST API** — `ApiRoutes` in `packages/schema/src/api.ts`. Server implements every key; clients
   call them with a typed fetch wrapper (`splitRouteKey` + `buildPath`). Errors are `ApiError`.
4. **MCP tools** — `packages/schema/src/mcp.ts` (inputs, min levels, outputs) = App. F.
5. **Library APIs** — each `packages/<lib>/src/index.ts` was created as a *typed stub* whose
   functions throw `not implemented`. Library workstreams replace the bodies (keep names/signatures,
   may add optional params and new exports, may split into files re-exported from `index.ts`).
   App workstreams import these names today; until a library lands, mock it in tests
   (`vi.mock("@freedomscan/pdf", …)`) and keep a graceful UI fallback.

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
| Mobile | Expo SDK 58, expo-router, RN 0.88, Hermes; one repo per platform | no Xcode/Android SDK on this machine → typecheck + unit tests + `expo export` only |
| Server | Hono 5 + `@hono/node-server`, `node:sqlite` (FTS5 if available), local-disk or S3 blob store | each deployment = one region (`REGION=intl-us|intl-eu|cn`) |
| PDF | pdf-lib family + pdf.js (pdfjs-dist) behind injected `Rasterizer`/`ImageCodec` | |
| MCP | `@modelcontextprotocol/sdk` (Streamable HTTP) | OAuth 2.1 endpoints live in server |
| AI | Anthropic via the official `@anthropic-ai/sdk`, others fetch-based; Anthropic defaults `claude-haiku-5-5` (small) / `claude-sonnet-5-5` (large) | CN: OpenAI-compatible domestic providers only |
| Styling tokens | `@freedomscan/ui/tokens.css` (CSS vars `--fs-*`, light/dark) and `@freedomscan/ui/tokens` (TS) | system fonts only (§12.3) |

## 5. Rules for parallel workstreams (important)

Up to 11 agents work in this repo **at the same time**.

1. **Write only inside the directories you own** (table in §1). Read anything.
2. **Never edit** root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`,
   `packages/schema/**`, `packages/ui/src/tokens.*`, or another workstream's package. Need something
   there? Work around it locally and list it under "Requests for lead" in your final report.
3. **Dependencies:** add them only to your own package and only through the lock:
   `scripts/locked.sh pnpm --filter @freedomscan/<pkg> add <dep>` (dev: `add -D`). Never run a bare
   `pnpm install` / `pnpm add` without the lock. Prefer few, well-maintained, browser-safe deps.
   If a module that worked a minute ago is suddenly "not found", another agent is installing —
   wait ~30 s and retry. pnpm 12 may print supply-chain/minimumReleaseAge notes; they are fine.
4. **No git commits, no `git` writes** — the lead commits per workstream at the end.
5. **No long-running processes left behind.** If you start a dev server for a check, kill it.
   Keep test workers low (`--maxWorkers=2`). The machine has 10 cores / 16 GB shared by everyone.
6. **Verification before you finish:** `pnpm --filter @freedomscan/<pkg> typecheck` and `… test`
   must pass; apps also `… build` (add the script). Report exact commands and results honestly,
   including anything skipped or failing.
7. Keep a `README.md` in your package: what it does, public API / screens, how to run & test,
   what is real vs. stubbed, and design-doc section references (e.g. "§8.4").
8. License header not required per file; package.json `"license": "AGPL-3.0-only"` (spec data in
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

## 7. Definition of done for this first pass

Each workstream delivers working, tested code for the most valuable slice of its scope, a README,
and an honest report. "Real" beats "wide": a smaller set of features that truly work (with tests)
is better than many screens or functions that only look done. Unfinished parts are listed as TODO
in the README with the design-doc section.
