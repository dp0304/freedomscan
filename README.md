# 自由掃描 Freedomscan

**Every scanner feature, free. Your files, wherever you want them.**
掃描用得到的功能，這裡全部免費；檔案放在你選的地方。

- Product design: [docs/product/自由掃描-完整產品設計.md](docs/product/自由掃描-完整產品設計.md)
- Visual language ("Quiet Paper": colour, type, elevation, components, brand): [docs/design/visual-language.md](docs/design/visual-language.md)
- What works today, what is missing and what was never tried: [docs/status.md](docs/status.md)
- What is new: [docs/release-notes/2026-12-26.md](docs/release-notes/2026-12-26.md)
- Architecture: what depends on what, how phone, server and browser share one library: [docs/architecture.md](docs/architecture.md)
- How good the scans are, measured: [on made-up papers](docs/qa/scan-bench.md), [on photographs of real ones](docs/qa/real-photos.md)
- License: [AGPL-3.0](LICENSE) (spec database in `packages/regions`: CC BY-SA 4.0)

## Layout

| Path | Package | What |
|---|---|---|
| `packages/schema` | `@freedomscan/schema` | Shared contracts: domain model, `document.json`, MCP + REST API |
| `packages/core` | `@freedomscan/core` | What a paper is and says: kind, fields, MRZ, names, filing rules, duplicates, reminders, search, forms, comparing two papers, mistake book, packets, checking sums, proofreading rules |
| `packages/imaging` | `@freedomscan/imaging` | From photo to scan: page finding, looks, repairs, ID cards and photos, books, exams, customs forms, eraser, counting |
| `crates/imaging` | – | The way from photo to scan in Rust, for all apps: in about a third of the time, the same to the pixel |
| `packages/ocr` | `@freedomscan/ocr` | Text recognition on the device, layout, tables, invoices, bank statements, blanks of forms, formulas; six more scripts to download |
| `packages/ocr-web` | `@freedomscan/ocr-web` | The networks of `ocr`, `vision` and `translate` in a browser: workers, stored files |
| `packages/pdf` | `@freedomscan/pdf` | PDF toolbox, Freedomscan file format, Word / Excel / PowerPoint, traces of changes |
| `packages/studio` | `@freedomscan/studio` | Page editor (canvas) and templates: collages, cards, resumes, stamps, codes |
| `packages/vision` | `@freedomscan/vision` | Small networks for pictures: faces, cut-outs, clear photos, handwriting |
| `packages/translate` | `@freedomscan/translate` | Translation on the device |
| `packages/regions` | `@freedomscan/regions` | International / China region profiles + spec database |
| `packages/i18n` | `@freedomscan/i18n` | 10 languages + formatting |
| `packages/sync` | `@freedomscan/sync` | Storage providers + two-way sync |
| `packages/ai` | `@freedomscan/ai` | AI client for the user's own account or a local model, and the server's routing, quota, citations |
| `packages/mcp` | `@freedomscan/mcp` | Remote MCP server |
| `packages/ui` | `@freedomscan/ui` | Design tokens, web components, icons and pictures |
| `services/server` | `@freedomscan/server` | API server (one region per deployment, self-hostable) |
| `apps/web` | `@freedomscan/web` | Web app |
| `apps/tools` | `@freedomscan/tools` | Free tool pages that work without an account |
| `apps/portal` | `@freedomscan/portal` | Inbox-link sender, share viewer, phone hand-off |

### Mobile apps (separate repositories)

| Repository | What |
|---|---|
| [dp0304/freedomscan-ios](https://github.com/dp0304/freedomscan-ios) | iOS app (Expo) |
| [dp0304/freedomscan-android](https://github.com/dp0304/freedomscan-android) | Android app (Expo) |

Both start from the same Expo codebase and include this repository as a git submodule
(`freedomscan/`) for the shared packages (all but `mcp` and `ocr-web`). After changing a shared package here, update
the submodule there.

## Develop

Requires Node ≥ 24 and pnpm 12.

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

The networks that read and translate are not in the repository. Everything builds without them, and then reads no
photos. To have them in the web app (checked by hash, once):

```sh
pnpm --filter @freedomscan/ocr models                       # text, six more scripts, formulas: 125 MB
pnpm --filter @freedomscan/translate models en-zh zh-en      # each direction by its name, 22–34 MB
```

A server of your own, with the web app: [infra/README.md](infra/README.md). Before an update of one that is running:
[what to do first](services/server/README.md#updating).
