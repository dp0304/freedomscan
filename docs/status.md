# Build status — 2026-12-21

First full build of every workstream (11 parallel agents + lead integration). Nothing here has run
on a real phone, against a real cloud drive, or in front of real users yet.

## Verification (this repository)

```bash
pnpm install
pnpm -r typecheck   # 15 workspace projects, 0 errors
pnpm -r test        # 912 tests, all passing
pnpm -r build       # web, portal, tools (462 pages; build:cn 43), server (dist/main.js)
```

| Package | Tests | What works | Main gaps |
|---|---:|---|---|
| `packages/schema` | 9 | Contracts: document.json, domain model, MCP tools, 115 REST routes. Zod-free values in `values.ts` (`sideEffects: false`) | — |
| `packages/core` | 66 | Classification (23 types, 10 languages), field extraction, MRZ, naming, filing rules, PII, duplicates, reminders, search, packets, mistake review, capture pipeline | Natural-language search; Korean/Japanese ID numbers in PII; tested on synthetic OCR text only |
| `packages/pdf` | 35 | Searchable PDFs with embedded document.json, text→PDF (CJK), merge/split/pages, AES-256, watermark, stamps, forms, compress to size, real redaction, PDF→Word/Excel/PowerPoint/images | XFA forms; merge keeps widgets but drops form tree; split by bookmarks; Word export is text only; digital signatures |
| `packages/imaging` | 57 | Edge detection (~23 ms at 1080p), warp, quality hints, filters, shadows, book split, stitching, ID-card layout, ID photo (mask, background, crop, checks, print sheet), handwriting removal, signatures | Book flattening; ballpoint vs print; glasses detection (injected) |
| `packages/regions` | 50 | Region profiles (intl-us, intl-eu, cn), ~70 country defaults, 27 ID-photo specs (13 verified 2026-12-21), 9 packet templates, 7 upload presets, tax forms | 14 specs and most templates unverified; EU prices are placeholders |
| `packages/i18n` | 130 | 10 locales × 783 keys, plurals, ICU-style messages, formatters, lazy catalogs (`@freedomscan/i18n/core` + `loadCatalog`) | Native-speaker review |
| `packages/sync` | 104 | Sync engine (all §8.9.3 cases, crash-safe uploads), providers: WebDAV/堅果雲, S3, Google Drive, Dropbox, OneDrive, Baidu, Aliyun, Freedomscan Cloud | Never run against real services; OneDrive quickXorHash; Node filesystem provider |
| `packages/ai` | 90 | Router with fallback, EU preference, quotas, sensitive consent; Anthropic (official SDK, Haiku 5.5 / Sonnet 5.5, server-side refusal fallback), OpenAI, Gemini, OpenAI-compatible (CN) | Chunked translation of long docs; streaming |
| `packages/mcp` | 122 | 10 MCP tools, permission levels, masking, proposals with approval, quotas, anomaly monitor, stateless HTTP handler | Local stdio server (v2) |
| `packages/ui` | 37 | Design tokens + React components | — |
| `services/server` | 45 | All 115 routes; email/SMS sign-in; library, versions, trash/purge, search, sync feed, reminders/ICS, share & inbox links, packets, family & emergency access, anonymous hand-off, AI with citations, remote MCP + OAuth 2.1; `infra/` Docker files | Apple/Google/WeChat sign-in and passkeys (501); billing (501); server-side drive sync; Baidu proxy for web; semantic search; Docker image never built |
| `apps/web` | 42 | App shell, local (IndexedDB) and signed-in modes, document viewer, search, upload, trash, settings, packets, links; 27 of 29 tools; scan with phone (no account) | Handwriting & handouts tools; image OCR; app text in ja/ko/es/pt/fr/de/it (falls back to en); CJK fonts not bundled |
| `apps/portal` | 78 | Public inbox `/r`, share `/s`, hand-off `/h`; camera with auto-capture; ~90–100 KB gzip per route | Real-device camera testing; scans kept only in memory |
| `apps/tools` | 47 | 7 SEO tools in 10 languages (462 pages), CN edition build | Open Graph images; face detection |

## Mobile apps (separate repositories)

[freedomscan-ios](https://github.com/dp0304/freedomscan-ios) and
[freedomscan-android](https://github.com/dp0304/freedomscan-android) hold the same Expo app
(53 tests each), each limited to its platform, with this repo as the `freedomscan/` submodule.

| Repo | Tests | What works | Main gaps |
|---|---:|---|---|
| iOS / Android | 53 | Onboarding, camera, review, library (SQLite + PDFs), search, versions, reminders, app lock, on-device tools, sync to WebDAV/S3/Freedomscan Cloud | Never run on a device (no Xcode/Android SDK here); OCR is a stand-in; Google Drive/Dropbox/OneDrive/Baidu/Aliyun sign-in; background sync; share extension & widgets; app text beyond en/zh |

## Needs a decision or input from the product owner

- Public source URL (`SOURCE_URL`, required by AGPL on the tools site): this repo is public at
  https://github.com/dp0304/freedomscan — confirm it as the canonical source link.
- China edition: domain, ICP number, privacy-policy URL.
- API keys for AI providers, SMS/e-mail relays, and cloud-drive OAuth apps (`infra/.env.example`).
- Legal review: consent ages, auto-renew wording, China compliance items (design §9.4).
- Verify the 14 unverified ID-photo specs and the packet templates before launch.
- Native-speaker review of all non-Chinese, non-English text.
