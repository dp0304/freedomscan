/**
 * @freedomscan/ai — built-in AI (§8.17, §14.5): provider adapters, tiered routing
 * (on-device → small → large), automatic fallback, page-based quota metering, sensitive-document
 * consent, injection-safe prompts (documents are DATA, never instructions), citations.
 * International edition: multiple vendors (e.g. claude-haiku-5-5 small / claude-sonnet-5-5 large).
 * CN edition: filed domestic models only (DeepSeek, Qwen, Doubao, Kimi…) via OpenAI-compatible APIs.
 *
 * Runs server-side (keys never ship to clients). All HTTP goes through an injectable fetch.
 *
 * CONTRACT: the exported names and signatures below are relied on by other workstreams.
 * Implement them (you may add optional params and new exports; do not break signatures).
 */
import type { AiEstimate, Citation, DocumentType, Edition, Locale } from "@freedomscan/schema";

const todo = (name: string): never => {
  throw new Error(`@freedomscan/ai: ${name} is not implemented yet`);
};

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface CompletionRequest {
  model: string;
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface CompletionResult {
  text: string;
  model: string;
  provider: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface AiProvider {
  id: string;
  name: string;
  edition: Edition;
  models: { small: string; large: string };
  /** Where requests are processed (EU users prefer "eu", §8.17 rule 5). */
  dataRegions: ("us" | "eu" | "cn")[];
  complete(req: CompletionRequest): Promise<CompletionResult>;
}

export interface ProviderOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchLike;
  models?: { small: string; large: string };
}

/** Anthropic Messages API. Defaults: small "claude-haiku-5-5", large "claude-sonnet-5-5". */
export function anthropicProvider(opts: ProviderOptions): AiProvider {
  return todo("anthropicProvider");
}
export function openaiProvider(opts: ProviderOptions): AiProvider {
  return todo("openaiProvider");
}
export function geminiProvider(opts: ProviderOptions): AiProvider {
  return todo("geminiProvider");
}
/** DeepSeek / Qwen (DashScope compatible mode) / Doubao (Ark) / Kimi (Moonshot) / self-hosted. */
export function openaiCompatibleProvider(
  opts: ProviderOptions & { id: string; name: string; edition: Edition; dataRegions: ("us" | "eu" | "cn")[] },
): AiProvider {
  return todo("openaiCompatibleProvider");
}
/** Deterministic provider for tests, demos and self-host without keys. */
export function fakeProvider(opts?: {
  id?: string;
  edition?: Edition;
  reply?: (req: CompletionRequest) => string;
  fail?: boolean | ((req: CompletionRequest) => boolean);
}): AiProvider {
  return todo("fakeProvider");
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------
export interface DocContext {
  id: string;
  title: string;
  type: DocumentType;
  sensitive: boolean;
  pages: { page: number; text: string }[];
}

export type AiTask =
  | { kind: "ask"; question: string; documents: DocContext[]; locale?: Locale }
  | { kind: "summarize"; documents: DocContext[]; length?: "short" | "long"; locale?: Locale }
  | { kind: "translate"; document: DocContext; targetLanguage: string }
  | { kind: "outline"; document: DocContext; locale?: Locale }
  | { kind: "explain"; question: string; documents: DocContext[]; locale?: Locale }
  | { kind: "compare"; a: DocContext; b: DocContext; locale?: Locale }
  | { kind: "table_extract"; document: DocContext }
  | { kind: "hq_convert"; document: DocContext; target: "docx" | "xlsx" | "markdown" }
  | { kind: "split_questions"; document: DocContext }
  | { kind: "classify"; text: string }
  | { kind: "suggest_organization"; documents: { id: string; title: string; type: DocumentType; folder: string }[]; locale?: Locale }
  | { kind: "draft_reply"; document: DocContext; instructions?: string; locale?: Locale };

export type Tier = "on_device" | "small" | "large";

/** classify / short summary / split_questions → small; ask / compare / translate / long → large. */
export function tierFor(task: AiTask): Tier {
  return todo("tierFor");
}

/** Pages billed (§8.3): ask = pages actually read (min 1); translate / hq_convert = pages converted. */
export function billablePages(task: AiTask): number {
  return todo("billablePages");
}

export function involvesSensitive(task: AiTask): boolean {
  return todo("involvesSensitive");
}

/** Wrap document text as untrusted data with clear delimiters (§8.17 security, §9.5). */
export function wrapUntrusted(doc: DocContext): string {
  return todo("wrapUntrusted");
}

export function buildPrompt(task: AiTask): { system: string; messages: ChatMessage[] } {
  return todo("buildPrompt");
}

/** Extract `[[doc:<id> p.<n>]]`-style references, drop citations to documents not in context. */
export function parseCitations(text: string, docs: DocContext[]): { text: string; citations: Citation[] } {
  return todo("parseCitations");
}

// ---------------------------------------------------------------------------
// Quota & routing
// ---------------------------------------------------------------------------
export interface QuotaStore {
  /** Remaining monthly + top-up pages; null = unlimited (self-host). */
  remaining(accountId: string): Promise<number | null>;
  consume(accountId: string, pages: number): Promise<void>;
}

export class MemoryQuotaStore implements QuotaStore {
  constructor(limits?: Record<string, number | null>) {}
  remaining(accountId: string): Promise<number | null> {
    return todo("MemoryQuotaStore.remaining");
  }
  consume(accountId: string, pages: number): Promise<void> {
    return todo("MemoryQuotaStore.consume");
  }
}

export class QuotaExceededError extends Error {
  constructor(
    public readonly needed: number,
    public readonly remaining: number,
  ) {
    super(`AI quota exceeded: need ${needed} pages, ${remaining} left`);
    this.name = "QuotaExceededError";
  }
}

export class SensitiveConsentRequiredError extends Error {
  constructor(public readonly documentIds: string[]) {
    super("Sending sensitive documents to cloud AI requires the user's consent");
    this.name = "SensitiveConsentRequiredError";
  }
}

export class AllProvidersFailedError extends Error {
  constructor(public readonly attempts: { provider: string; error: string }[]) {
    super("All AI providers failed");
    this.name = "AllProvidersFailedError";
  }
}

export interface OnDeviceModel {
  canHandle(task: AiTask): boolean;
  run(task: AiTask): Promise<string>;
}

export interface AiResult {
  text: string;
  citations: Citation[];
  notFound: boolean;
  pagesUsed: number;
  provider: string;
  model: string;
  tier: Tier;
  aiGenerated: true;
}

export interface RouterOptions {
  edition: Edition;
  providers: AiProvider[];
  /** Provider ids in preference order (quality/price/speed/regulation, §8.17 rule 1). */
  order?: string[];
  quota: QuotaStore;
  onDevice?: OnDeviceModel;
  /** "device_only" = never send sensitive docs to cloud (user setting). */
  sensitivePolicy?: "ask" | "device_only";
  /** Prefer EU-processing providers (intl-eu accounts). */
  preferDataRegion?: "us" | "eu" | "cn";
  logger?: (e: { provider: string; ok: boolean; ms: number; error?: string }) => void;
}

export class AiRouter {
  constructor(opts: RouterOptions) {}
  /** "This will use 12 pages, 38 left this month" — always shown before running (§8.3). */
  estimate(task: AiTask, ctx: { accountId: string }): Promise<AiEstimate> {
    return todo("AiRouter.estimate");
  }
  /** Consent gate → on-device → tier → provider with fallback → meter → citations. */
  run(task: AiTask, ctx: { accountId: string; consentSensitive?: boolean }): Promise<AiResult> {
    return todo("AiRouter.run");
  }
}
