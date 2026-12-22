# @freedomscan/ai

Server-side AI layer (§14.5, §8.6, §8.11, §9.1, §9.5): provider adapters, a router with fallback, data-region preference, quota and sensitive-document consent, prompts that label documents as untrusted data, and citation / NOT_FOUND parsing. The Anthropic adapter uses the official `@anthropic-ai/sdk`; the other adapters use `fetch`. Every adapter takes an injectable `fetch` (the SDK accepts it too), so tests never touch the network.

## Public API

| Export | What |
|---|---|
| `anthropicProvider`, `openaiProvider`, `geminiProvider`, `openaiCompatibleProvider`, `fakeProvider` | `AiProvider` adapters. Anthropic: official SDK (`client.messages.create`, or `client.beta.messages.create` when the refusal fallback is on), key sent as a bearer token, `anthropic-version: 2026-10-21`, SDK retries for transient errors (`maxRetries`, SDK default 2; `0` fails over to the next provider at once), small `claude-haiku-5-5` / large `claude-sonnet-5-5`, no sampling params, refusal handling, server-side refusal fallback on Sonnet 5.5 (`refusalFallback: false` to disable). OpenAI-compatible presets: `OPENAI_COMPATIBLE_PRESETS` (DeepSeek, Qwen, Doubao, Kimi) |
| `AiRouter` | `run(task, ctx)`, `estimate(task, ctx)`, `providerOrder()`, `activeProviders()` |
| `buildPrompt`, `wrapUntrusted`, `NOT_FOUND` | task prompts; documents as `<document id=… title=… untrusted="true">` with `[p.N]` markers |
| `parseCitations`, `parseCitationsDetailed`, `detectNotFound` | `[[doc:ID p.N]]` → `Citation[]`, drops citations to documents/pages not in context |
| `tierFor`, `billablePages`, `selectRelevantPages` | tiering, billing rules, relevant-page selection for large scopes |
| `MemoryQuotaStore` / `QuotaStore` | quota interface (+ in-memory) |
| Errors | `QuotaExceededError`, `SensitiveConsentRequiredError`, `SensitiveDeviceOnlyError`, `AllProvidersFailedError`, `AiProviderError`, `AiInputError` |
| `extractJson`, `parseSplitQuestions`, `parseClassification`, `parseOrganizationSuggestions` | structured-output parsers |

## Constructing the router (services/server)

```ts
const router = new AiRouter({
  edition: "intl",                                    // providers are filtered by edition
  providers: [anthropicProvider({ apiKey }), openaiProvider({ apiKey: oaiKey })],
  quota,                                              // QuotaStore on the DB (pages per month)
  preferDataRegion: account.region === "intl-eu" ? "eu" : undefined,
  sensitivePolicy: account.sensitiveAi,               // "ask" | "device_only"
  logger: (attempt) => log.info(attempt),
});
const est = await router.estimate(task, { accountId });          // show usage before running
const result = await router.run(task, { accountId, consentSensitive, signal });
```

China edition: `openaiCompatibleProvider({ ...OPENAI_COMPATIBLE_PRESETS.deepseek, apiKey })` etc.

Flow of `run`: sensitive gate (consent or on-device; `device_only` refuses cloud) → on-device model when capable (no quota) → tier (small/large) → relevant pages for large Q&A scopes → quota check **before** the call → providers in order (preferred region first, cooling-down providers last; 429/5xx/timeouts retryable, auth/refusal errors fall through to the next provider) → quota consumed **after** success (pages actually included, min 1) → citations / `notFound`.

## Run and test

```sh
pnpm --filter @freedomscan/ai typecheck
pnpm --filter @freedomscan/ai test       # vitest --maxWorkers=2
```

Tests mock `fetch`: provider request shapes and parsing, error mapping, fallback order, EU preference, quota before/after, consent gate, on-device path, billing rules, citations, NOT_FOUND → `notFound: true`, prompt-injection text staying inside the wrapper.

## Real vs stubbed

Real: all adapters and routing. Not done: streaming responses, chunked translation of very long documents (§8.5), token-based cost accounting (billing is per page by design).
