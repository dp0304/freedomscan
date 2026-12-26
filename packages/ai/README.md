# @freedomscan/ai

AI for documents, in two parts:

- **Client side** (this is what the apps use): the user's own key or their own local model, called
  straight from the phone or browser through an injected `fetch`. Typed tasks, streaming, plain errors.
- **Server side**: the router with quotas for our own cloud AI (`services/server`), see
  [Server router](#server-router).

What needs no model lives in `@freedomscan/core` (`src/grade`, `src/proof`) and returns the same
result types, so a screen can show rules first and merge the model's answer in later.

## API

The names and types in this section are settled (`src/client-types.ts`, `core/src/grade/types.ts`,
`core/src/proof/types.ts`): additions are optional fields and new exports only.

### 1. Without a model (`@freedomscan/core`, instant, offline)

`pages` is an `OcrPage[]` (boxes in the results) or a plain string.

```ts
import {
  gradeArithmetic, mergeGrades, summarizeGrades, solveArithmetic,
  proofread, mergeProof, applyEdits, applyEditsToPages,
  findAll, planReplace, parseCoeditCommand, coeditByRules, diffText,
  parseAmountWords, amountToWords, isValidTwBusinessId, isValidCnCreditCode, isValidIsbn,
} from "@freedomscan/core";

// 批改: every sum on the page, judged exactly
const g = gradeArithmetic(pages, { locale: "zh-Hant" });
g.items[0];    // { id: "p1-1", page: 1, box, answerBox, question: "17 ÷ 5 =", answer: "3……1", verdict: "wrong", correct: "3……2", explanation, source: "rules", confidence, kind: "remainder" }
g.summary;     // { total: 20, right: 17, wrong: 2, unsure: 0, blank: 1, score: 0.85 }
solveArithmetic("36 ÷ 5 =", { locale: "zh-Hant" });  // { question: "36 ÷ 5 =", answer: "7……1" } | null when it isn't a sum
mergeGrades(g, aiResult);               // one list: exact arithmetic wins over the model, the rest is added
summarizeGrades(items);                 // after the user corrected a verdict by hand

// 糾錯: amounts in words, check digits, dates, brackets, doubled words, mixed scripts, 錯別字…
const p = proofread(pages, { locale: "zh-Hant" });
p.edits[0];    // { id, page: 1, start: 12, end: 16, before: "壹仟元整", after: null, kind: "amount", severity: "error", reason: "…", box, related, source: "rules", confidence }
mergeProof(p, aiResult);
applyEdits(text, edits);                // string in, string out; edits with `after: null` are skipped
applyEditsToPages(pages, edits);        // same for pages (text only; boxes are dropped)

// 協改: find every date / amount / name in any notation, write the new one in the same notation
const found = findAll(pages, { kind: "date", value: "2026-03-14" });   // 2026/3/14, 民國115年3月14日, 14 March 2026…
planReplace(found, "2027-01-15", pages);  // TextEdit[]: 2027/1/15, 民國116年1月15日, 15 January 2027… (with `pages`, a weekday beside the date is corrected too)
parseCoeditCommand("把王小明都改成王大明");  // { find: { kind: "name", value: "王小明" }, replace: "王大明" } | null
coeditByRules(pages, "all dates to 2027-01-15");  // CoeditResult | null when the sentence needs a model
diffText(before, after);                // DiffPart[]: { op: "same" | "del" | "ins", text }

parseAmountWords("新臺幣壹萬貳仟元整");       // { value: 12000, currency: "TWD", … } | null; also English cheque words
amountToWords(12000, { locale: "zh-Hant" });  // "壹萬貳仟元整"
```

- `confidence` below about 0.8 means "ask the user to look", not "wrong".
- `findAll`, `parseCoeditCommand` and `coeditByRules` take `{ locale, region, now }`: they decide what 03/04/2026
  or 「3月14日」 means.
- Lists of misspellings and wrong characters exist for Chinese and English only. Reasons are written in English,
  Traditional and Simplified Chinese; other languages get English.

### 2. Connections

```ts
import { AI_PRESETS, presetsFor, listModels, testConnection, explainError } from "@freedomscan/ai";

presetsFor("intl");                     // AiPreset[] in the order to show them: name, keyUrl, keySteps, free, models, processedIn…
AI_PRESETS.deepseek.keyUrl;

const connection = { preset: "deepseek", apiKey } satisfies AiConnection;
// own computer: { preset: "ollama", baseUrl: "192.168.1.20", models: { large: "qwen3-vl:8b" } }
// anything else: { preset: "custom", baseUrl: "https://…/v1", apiKey, models: { large: "…" } }

const models = await listModels(connection, { fetch });                 // AiModel[]: { id, name?, images?, contextTokens?, free? }
const test = await testConnection(connection, { fetch, locale: "zh-Hant" });
if (test.ok) save({ ...connection, learned: test.learned });            // { ok: true, ms, model, images?, learned }
else show(test.error);                                                  // AiProblem: { kind, title, message, action, url? }
```

### 3. Tasks

```ts
import { createAiClient } from "@freedomscan/ai";
import { fetch } from "expo/fetch";                                     // React Native: this one can stream

const ai = createAiClient({ connection, fetch, locale: "zh-Hant", edition: "intl", sensitivePolicy: "ask" });

// Before sending: what goes where, and must we ask?
const sheet = ai.preview("grade", input);   // SendPreview: { text: "將 1 張圖片送到 DeepSeek（api.deepseek.com），在中國大陸處理。", needsConsent, blocked?, offline, … }

const result = await ai.translate(input, {
  signal,                                   // AbortSignal: cancel
  onPartial: (r) => setBlocks(r.blocks),    // same shape as the result, growing; at most every 80 ms (`partialMs`)
  onProgress: (done, total) => {},          // long documents are cut into parts
  consentSensitive: true,                   // after the user said yes
});
result.meta.notice;                         // 「由 AI 產生，可能有錯」: always show it
```

Every task is a method of the client, and also `ai.run("translate", input, options)`. Every result is
`WithMeta<…>`: the fields below plus `meta: { aiGenerated, notice, provider, model, usage, warnings }`.
Failures reject; `explainError(error, locale)` turns any of them into an `AiProblem` for the screen.

| Method | Input | Result |
|---|---|---|
| `translate` | `{ blocks: { id, text, kind? }[], to, from?, glossary?, tone?, about? }` | `{ blocks: { id, source, text, status }[] }`: same ids, same order. `bilingualText(result)` gives both languages |
| `solve` | `{ images?, text?, which?, subject?, level?, detail?, again? }`; `again`: an explanation that was not understood; `detail`: `answer`, `steps`, `teach` (hints, then steps), `hints` (never the answer) | `{ status: "solved" \| "retake" \| "no_question", subject, question, steps[], answer, knowledgePoints[], sure, retake?, others[] }` (LaTeX in `$…$`) |
| `practice` | `{ question, subject?, level?, knowledgePoints?, count? }`: new exercises like this one | `{ exercises: { text, hint, answer }[] }`; `answer` is empty where solving is switched off |
| `grade` | `{ images, pages?, sums?, answers?, subject?, level? }` | `GradeResult`: `{ items: { box?, question, answer, verdict, correct?, explanation? … }[], summary }`; with `pages`, sums are judged by the rules first and arrive at once as the first partial; `sums`: the ones you have judged and chosen yourself, instead |
| `proofread` | `{ pages, scope?, ignore? }` | `ProofResult`: `{ edits: { page, start, end, before, after, kind, severity, reason … }[] }`, merged with the rules |
| `polish` | `{ text, tone, wish? }` | `{ text, diff[], facts: { missing[], added[] } }`; `diff` and `facts` come with the final result only |
| `coedit` | `{ pages, instruction }` | `{ edits[], note? }`: exact replacements; simple instructions never leave the device |
| `beautify` | `{ text, template }` | `{ document: { template, title, blocks[] }, facts }`; `styledToMarkdown`, `styledToHtml`, `styledToText` |
| `summarize` | `{ pages, length? }` | `{ summary, points[], todos[] }` with pages |
| `ask` | `{ question, documents, history? }` | `{ text, citations[], notFound }` |
| `explainTampering` | `{ findings, images?, level? }` | `{ summary, points[], advice[] }` |
| `suggestName` | `{ text?, images?, type?, current? }` | `{ names[] }` |
| `readFormula` | `{ images }`: a picture for each formula, or whole pages | `{ formulas: { latex, image }[] }`: as they stand there, nothing solved; no dollar signs |

Add `sources: [{ type, sensitive }]` to any input that comes from a stored document: it decides whether the user is
asked first (`ask` reads it from `documents`). Without the user's yes, `run` rejects with
`SensitiveConsentRequiredError`.

`solve` and `grade` can be switched off per edition (`aiFeatures("cn")` → both off); `ai.features` says what is on, and
a call to one that is off rejects with `FeatureDisabledError`. `solve` with `detail: "hints"` works everywhere: it
gives hints and topics, and `answer` stays empty whatever the model writes. A sum with `detail: "answer"` and no
picture is worked out on the device.

`meta.warnings`, to be shown in words:

| Warning | Meaning |
|---|---|
| `incomplete` | Some parts are missing: blocks with status `failed`, pages without an answer, quotes that could not be found |
| `truncated` | The model reached its output limit |
| `facts_changed` | A number or date differs from the original (`facts` says which) |
| `no_citations` | `ask`: an answer without a source |
| `partly_read` | `ask`: too long for the model, only the pages closest to the question were read |

What the client does by itself: long inputs are cut into parts (three at a time, one at a time on a home computer);
an answer that is not the JSON asked for is repaired, or asked for once more; short waits after "too many requests"
or "overloaded"; when a limit is reached half way, the finished parts are returned with `incomplete`; when the model
cannot see and there is recognised text, it goes on with the text.

### 4. No key: hand over to an AI app

```ts
import { buildHandoff } from "@freedomscan/ai";

const h = buildHandoff("solve", { images }, { locale: "zh-Hant" });
// { title, prompt, attachments: [{ kind: "image", page: 1 }], hint, needsConsent }
await share({ text: h.prompt, files: h.attachments.map(toFile) });
```

The way back: `readAnswer(task, input, copied)` makes a result of what the other app answered (`translate`, `proofread`,
`polish`, `coedit`, `beautify`, `readFormula`), the same shape as from `client`, or `null` when the clipboard holds something else, such as our own
request. It checks numbers and dates like an answer of our own.

`solve` and `grade` follow the same switches: pass `edition` or `features`.

## Services

Checked on the services' own pages on 2026-12-22 (`checkedAt`); the same facts, with steps for getting a key in three
languages, are in `src/presets.ts`. Prices are per million tokens, in / out, for the two defaults, and change often.
A page of text is about 1,000 tokens, a page picture 1,500 to 3,000.

| Service | Small / large default | Price | Pictures | Free | Processed in |
|---|---|---|---|---|---|
| Claude | claude-haiku-5-5 / claude-sonnet-5-6 | $0.10/0.50, $2/10 | all | no | USA |
| OpenAI | gpt-6-luna / gpt-6.2-sol | $0.10/0.50, $2/10 | all GPT-6 | no | USA |
| Gemini | gemini-3.5-flash-lite / gemini-4-hydrogen | $0.30/2.50, $1.50/7.50 | all | daily limits; Google may use what is sent | various |
| OpenRouter | qwen/qwen3.8-flash / anthropic/claude-sonnet-5.6 | $0.15/0.47, $2/10 | by model | 50 requests a day | various |
| DeepSeek | deepseek-flash / deepseek-v4-pro | $0.15/0.60 (double at peak), $0.66/1.98 | flash only | no | China |
| 通義千問 | qwen3.8-flash / qwen4-max | ¥0.8/2.7, ¥10/30 | both | 1M tokens per model, 90 days, Beijing | China; Singapore address |
| 智譜 GLM | glm-5.3-flash / glm-5.4 | page not readable | both | glm-4.6v-flash, glm-4.7-flash | China; z.ai address |
| Kimi | kimi-k3 / kimi-k3.1-pro | see its page | both | no | China; .ai address |
| 豆包 | doubao-seed-2-1-lite-260915 / -pro-260915 | ¥0.80/2.70, ¥6/30 | both | trial per model | China |
| SiliconFlow | zai-org/GLM-5.3-Flash / Qwen/Qwen3.8-27B | ¥0.80/2.80, ¥3/12 | both | small text models | China; .com address |
| Ollama, LM Studio | picked from the list | | by model | free | own computer |
| Any OpenAI-compatible address | typed in | | picture test | | unknown |

Keys work only on the address they were made for (Beijing or Singapore, .cn or .com).

## What leaves the device

- Nothing before the user has a connection and starts a task. There is no server of ours in between and no telemetry.
- `preview` says it before each task: service, host, country, characters, pictures, number of requests, personal
  numbers found. What is sent is the text it counts, plus our instructions.
- Asked first, every time (`SensitiveConsentRequiredError` until `consentSensitive: true`): documents that are marked
  sensitive or are of a sensitive type (ID, medical, tax, bank…), and any text with an ID, passport, card, IBAN or
  account number. Phone numbers and e-mail addresses are named, not asked about. `sensitivePolicy: "device_only"`
  never sends them.
- The user's own computer is not asked about: it stays in their network. Ollama models that end in `-cloud` run at
  their maker's and are treated like any other service.
- Not sent: simple `coedit` instructions, plain sums, everything in `@freedomscan/core`.
- The key goes into a header of the request to its own service, nowhere else; it is cut out of error texts. Plain http
  is refused outside the own network.
- Text in documents and pictures is passed on as material, never as an instruction, and nothing a model writes is
  carried out: edits are proposals with their place, names are cleaned, `styledToHtml` escapes everything.

## Where it runs

Plain TypeScript without Node or DOM APIs and without a provider SDK; checked with the Hermes compiler of the Android
app and in JavaScriptCore with nothing but timers, `AbortController` and the `fetch` that is handed in.

- React Native: pass `fetch` from `expo/fetch`. With the built-in one, or any that has no `response.body`, everything
  works, but the answer comes in one piece.
- Web page: all services allow calls from a browser except Zhipu (no CORS headers). Ollama needs `OLLAMA_ORIGINS` set
  to the page's address; plain http to a home computer is blocked on https pages.
- `provider` in the options replaces the HTTP adapters: `fakeProvider()` for tests, or a gateway.

Tests never call a service. `scripts/live.mjs` does, with made-up text and a key from the environment:

```sh
DEEPSEEK_API_KEY=… node --experimental-transform-types scripts/live.mjs deepseek
```

## Limits

- The tasks were tested against recorded shapes and a fake provider, not yet against live models: run the script above
  before a release, and once with each model that is recommended.
- Boxes from a model without recognised text are rough. With `pages` (OCR), `grade` uses the exact line boxes.
- `facts` compares numbers, dates and amounts, not names or the meaning.
- `explainTampering` can only be as good as the findings, and says so.

## Server router

`AiRouter` (used by `services/server`, unchanged API): provider adapters, tiered routing with fallback, page quotas,
consent for sensitive documents, citations.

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
