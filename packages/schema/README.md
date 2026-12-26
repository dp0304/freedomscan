# @freedomscan/schema

The shared contract: what a document, a folder, a rule and a reminder are, and what apps and server say to each other.
Phone, web app, link pages, server and MCP all use these types.

| File | What |
|---|---|
| `src/common.ts` | ids, dates, regions (`intl-us`, `intl-eu`, `cn`), the 10 locales, use cases, `Box` |
| `src/document.ts` | **document.json** (public file format, App. C), document types, capture modes, versions, reminders |
| `src/fields.ts` | what each document type says of itself (App. A), which types are sensitive; without zod |
| `src/model.ts` | object model (§7.1): folders, filing rules, data cards, questions of the mistake book, links, packets, family, AI grants, audit, proposals… |
| `src/constants.ts` | plan limits, reminder lead times, default folders, shortcuts, confidence thresholds |
| `src/mcp.ts` | MCP tool contract (App. F) — public spec, no delete tool |
| `src/api.ts` | `ApiRoutes`: the 124 REST routes with their parameters, bodies and answers, shared by clients and `services/server` |
| `src/links.ts` | `appLink`: addresses in the web app that a server writes into mails and notifications |
| `src/values.ts` | the plain lists behind the enums, for bundles without zod |

Rules: additive changes only; any breaking change to `document.json` bumps `freedomscan.document/x.y`.

Reading is tolerant, writing is strict. `parseDocumentMeta` and `safeParseDocumentMeta` accept a file of a later `1.x`:
a document type they don't know becomes `other`, reminder kinds and scan modes they don't know are left out
(`withoutNewer` does the same for the part of an upload that isn't a whole document.json). Whatever
writes a file checks it with `DocumentMeta.safeParse`, so that nothing unknown is ever written. After a change here every
app that bundles the schema (the engine of the phone app too) has to be built again.

No network, no storage, no texts: names in ten languages are in `@freedomscan/i18n`, rules and calculations in
`@freedomscan/core`.

```sh
pnpm --filter @freedomscan/schema typecheck
pnpm --filter @freedomscan/schema test
```
