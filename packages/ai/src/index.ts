/**
 * @freedomscan/ai has two sides that share the adapters, the prompts and the reading of answers:
 *
 * - The client (`createAiClient`, `testConnection`, `buildHandoff`…): the user's own key or own model,
 *   called straight from the phone or the browser. Runs in Hermes: no Node APIs, no SDK, `fetch` handed in.
 * - The router (`AiRouter`) for a server of ours, described below.
 *
 * Built-in AI (§8.17, §14.5): provider adapters, tiered routing
 * (on-device → small → large), automatic fallback, page-based quota metering, sensitive-document
 * consent, injection-safe prompts (documents are DATA, never instructions), citations.
 * International edition: multiple vendors (e.g. claude-haiku-5-5 small / claude-sonnet-5-6 large).
 * CN edition: filed domestic models only (DeepSeek, Qwen, Doubao, Kimi…) via OpenAI-compatible APIs.
 *
 * The router runs server-side (our keys never ship to clients). All HTTP goes through an injectable fetch.
 *
 * The names exported here are what the other packages and the apps rely on: change one together with its users.
 */

// ---------------------------------------------------------------------------------------------
// Client: the user's own key or model
// ---------------------------------------------------------------------------------------------

export type * from "./client-types.ts";
export { aiFeatures, createAiClient } from "./client.ts";
export { listModels, testConnection, type CallOptions } from "./connection.ts";
export { AI_PRESETS, presetsFor } from "./presets.ts";
export { explainError } from "./explain.ts";
export { buildHandoff, translatable, type HandoffOptions } from "./handoff.ts";
export { readAnswer, type AnswerTask } from "./answers.ts";
export { bilingualText } from "./features/translate.ts";
export { styledToHtml, styledToMarkdown, styledToText } from "./features/styled.ts";
export { bytesToBase64 } from "./stream.ts";
export { FeatureDisabledError, type AiInputFault } from "./errors.ts";

// ---------------------------------------------------------------------------------------------
// Router and adapters
// ---------------------------------------------------------------------------------------------

export type {
  AiProvider,
  AiResult,
  AiTask,
  AiTaskKindName,
  AiWarning,
  ChatMessage,
  CompletionRequest,
  CompletionResult,
  DataRegion,
  DocContext,
  Effort,
  FetchLike,
  ProviderOptions,
  Tier,
} from "./types.ts";

// Providers
export {
  ANTHROPIC_API_VERSION,
  ANTHROPIC_DEFAULT_BASE_URL,
  ANTHROPIC_DEFAULT_MODELS,
  ANTHROPIC_FALLBACK_BETA,
  anthropicProvider,
  anthropicSupportsEffort,
  type AnthropicProviderOptions,
} from "./providers/anthropic.ts";
export {
  OPENAI_COMPATIBLE_PRESETS,
  OPENAI_DEFAULT_BASE_URL,
  OPENAI_DEFAULT_MODELS,
  openaiCompatibleProvider,
  openaiProvider,
  type OpenAiCompatibleOptions,
  type OpenAiCompatiblePreset,
} from "./providers/openai.ts";
export { GEMINI_DEFAULT_BASE_URL, GEMINI_DEFAULT_MODELS, geminiProvider } from "./providers/gemini.ts";
export { ollamaProvider, type OllamaOptions } from "./providers/ollama.ts";
export { fakeProvider, type FakeProvider, type FakeProviderOptions } from "./providers/fake.ts";

// Tasks, billing, prompts, citations
export {
  billablePages,
  contentPages,
  involvesSensitive,
  LONG_DOCUMENT_PAGES,
  sensitiveDocumentIds,
  taskDocuments,
  tierFor,
} from "./tasks.ts";
export { DEFAULT_PAGE_SELECTION, selectRelevantPages, stripBlankPages, type PageSelectionOptions } from "./selection.ts";
export {
  buildPrompt,
  citesSources,
  escapeAttr,
  escapeDocumentText,
  languageName,
  LOCALE_LANGUAGE,
  mayBeNotFound,
  NOT_FOUND,
  wrapUntrusted,
} from "./prompts.ts";
export { bestQuote, detectNotFound, parseCitations, parseCitationsDetailed, type ParsedCitations } from "./citations.ts";
export {
  extractJson,
  parseClassification,
  parseOrganizationSuggestions,
  parseSplitQuestions,
  type OrganizationSuggestions,
  type SplitQuestion,
} from "./outputs.ts";
export { sentences, tokenize } from "./text.ts";

// Quota, errors, routing
export { MemoryQuotaStore, type QuotaStore } from "./quota.ts";
export {
  AiInputError,
  AiProviderError,
  AllProvidersFailedError,
  kindForStatus,
  QuotaExceededError,
  SensitiveConsentRequiredError,
  SensitiveDeviceOnlyError,
  type AiErrorKind,
} from "./errors.ts";
export { AiRouter, type AiAttemptLog, type OnDeviceModel, type RouterEstimate, type RouterOptions, type RunContext } from "./router.ts";
