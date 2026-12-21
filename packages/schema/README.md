# @freedomscan/schema

The shared contract for every Freedomscan project (owned by the lead / architecture).

| File | What |
|---|---|
| `src/common.ts` | ids, dates, regions (`intl-us`, `intl-eu`, `cn`), the 10 locales, use cases, `Box` |
| `src/document.ts` | **document.json** (public file format, App. C), document types + field catalog (App. A), capture modes, versions, reminders |
| `src/model.ts` | object model (§7.1): folders, links, packets, family, AI grants, audit, proposals… |
| `src/constants.ts` | plan limits, reminder lead times, default folders, shortcuts, confidence thresholds |
| `src/mcp.ts` | MCP tool contract (App. F) — public spec, no delete tool |
| `src/api.ts` | REST route map `ApiRoutes` shared by clients and `services/server` |

Rules: additive changes only; any breaking change to `document.json` bumps `freedomscan.document/x.y`.
