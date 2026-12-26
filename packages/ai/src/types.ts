import type { Citation, DocumentType, Edition, Locale } from "@freedomscan/schema";

/** `fetch`-compatible function. Every adapter takes one so tests and hosts can inject their own. */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Where a provider processes requests (§8.17 rule 5: EU users prefer EU processing). */
export type DataRegion = "us" | "eu" | "cn";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Pictures that belong to this message; they are sent before the text. */
  images?: { mime: string; base64: string }[];
}

/** How a server is asked for JSON. */
export type JsonMode = "schema" | "object" | "none";

/** How hard a reasoning model should think. A hint: adapters that have no such knob ignore it. */
export type Effort = "low" | "medium" | "high";

export interface CompletionRequest {
  model: string;
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  /**
   * Forwarded only by adapters whose API still accepts it (OpenAI-compatible, Gemini).
   * The Anthropic adapter never sends it: API version 2026-10-21 rejects sampling parameters.
   */
  temperature?: number;
  signal?: AbortSignal;
  /** Optional reasoning-effort hint (Anthropic `output_config.effort`, `reasoning_effort`, …). */
  effort?: Effort;
  /** Stream the answer: called with each new piece of text. */
  onText?: (piece: string) => void;
  /** Ask for JSON of this shape (JSON Schema). A hint too: always parse the answer leniently. */
  json?: { name: string; schema: Record<string, unknown> };
}

export interface CompletionResult {
  text: string;
  model: string;
  provider: string;
  inputTokens?: number;
  outputTokens?: number;
  /** Provider-specific stop reason, e.g. "end_turn", "stop", "max_tokens", "MAX_TOKENS". */
  stopReason?: string;
  /** The output limit was reached; the text may be cut off. */
  truncated?: boolean;
  /** How JSON was asked for in the end, when `json` was set (servers differ in what they accept). */
  jsonMode?: JsonMode;
}

export interface AiProvider {
  id: string;
  name: string;
  edition: Edition;
  models: { small: string; large: string };
  /** Where requests are processed (EU users prefer "eu", §8.17 rule 5). */
  dataRegions: DataRegion[];
  complete(req: CompletionRequest): Promise<CompletionResult>;
}

export interface ProviderOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchLike;
  models?: { small: string; large: string };
  /** Per-request timeout in milliseconds (default 120 000). A timeout counts as retryable. */
  timeoutMs?: number;
  /** Override where this deployment processes data (e.g. an EU endpoint behind `baseUrl`). */
  dataRegions?: DataRegion[];
  /** Default max output tokens when the request does not say (default 16 000). */
  maxTokens?: number;
  /** Extra HTTP headers (e.g. for a gateway). Never put secrets other than the API key here. */
  headers?: Record<string, string>;
  /** Override the provider id (useful when two deployments of the same vendor are configured). */
  id?: string;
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
  | {
      kind: "suggest_organization";
      documents: { id: string; title: string; type: DocumentType; folder: string }[];
      locale?: Locale;
    }
  | { kind: "draft_reply"; document: DocContext; instructions?: string; locale?: Locale };

export type AiTaskKindName = AiTask["kind"];

export type Tier = "on_device" | "small" | "large";

/** Non-fatal notes about a result. The UI may show them next to "AI-generated, may be wrong". */
export type AiWarning =
  /** A Q&A answer came back without any valid citation. */
  | "no_citations"
  /** The model cited documents or pages that were not in its context; those citations were removed. */
  | "citations_dropped"
  /** The provider hit its output limit; the text may be incomplete. */
  | "truncated";

export interface AiResult {
  text: string;
  citations: Citation[];
  notFound: boolean;
  /** Pages billed (§8.3). 0 when the task ran on the device or nothing was sent. */
  pagesUsed: number;
  provider: string;
  model: string;
  tier: Tier;
  aiGenerated: true;
  warnings?: AiWarning[];
  /** Which pages were actually sent to the model, per document ("read 12 pages from 3 documents"). */
  documentsUsed?: { id: string; pages: number[] }[];
}
