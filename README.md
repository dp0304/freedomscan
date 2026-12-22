# 自由掃描 Freedomscan

**Every scanner feature, free. Your files, wherever you want them.**
掃描用得到的功能，這裡全部免費；檔案放在你選的地方。

- Product design: [docs/product/自由掃描-完整產品設計.md](docs/product/自由掃描-完整產品設計.md)
- Architecture, directory map, workstreams: [docs/architecture.md](docs/architecture.md)
- What works today, test counts, known gaps: [docs/status.md](docs/status.md)
- License: [AGPL-3.0](LICENSE) (spec database in `packages/regions`: CC BY-SA 4.0)

## Layout

| Path | Package | What |
|---|---|---|
| `packages/schema` | `@freedomscan/schema` | Shared contracts: domain model, `document.json`, MCP + REST API |
| `packages/core` | `@freedomscan/core` | Classification, fields, MRZ, naming, rules, dedupe, reminders, search, packets |
| `packages/pdf` | `@freedomscan/pdf` | PDF toolbox + Freedomscan file format |
| `packages/imaging` | `@freedomscan/imaging` | Edge detection, filters, ID cards/photos, handwriting removal |
| `packages/regions` | `@freedomscan/regions` | International / China region profiles + spec database |
| `packages/i18n` | `@freedomscan/i18n` | 10 languages + formatting |
| `packages/sync` | `@freedomscan/sync` | Storage providers + two-way sync |
| `packages/ai` | `@freedomscan/ai` | Built-in AI routing, quota, citations |
| `packages/mcp` | `@freedomscan/mcp` | Remote MCP server |
| `packages/ui` | `@freedomscan/ui` | Design tokens + web components |
| `services/server` | `@freedomscan/server` | API server (one region per deployment, self-hostable) |
| `apps/web` | `@freedomscan/web` | Web app |
| `apps/tools` | `@freedomscan/tools` | SEO tool pages |
| `apps/portal` | `@freedomscan/portal` | Inbox-link sender, share viewer, phone hand-off |

### Mobile apps (separate repositories)

| Repository | What |
|---|---|
| [dp0304/freedomscan-ios](https://github.com/dp0304/freedomscan-ios) | iOS app (Expo) |
| [dp0304/freedomscan-android](https://github.com/dp0304/freedomscan-android) | Android app (Expo) |

Both start from the same Expo codebase and include this repository as a git submodule
(`freedomscan/`) for the shared packages (`schema`, `core`, `pdf`, `imaging`, `regions`, `i18n`,
`sync`, `ui`). After changing a shared package here, update the submodule there.

## Develop

Requires Node ≥ 24 and pnpm 12.

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```
