import Anthropic, { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import { AiProviderError, kindForStatus } from "../errors.ts";
import { arr, clip, DEFAULT_MAX_TOKENS, DEFAULT_TIMEOUT_MS, num, obj, parseRetryAfter, str, trimSlash } from "../http.ts";
import type { AiProvider, CompletionRequest, CompletionResult, ProviderOptions } from "../types.ts";

/**
 * Anthropic Messages API adapter, built on the official SDK (`@anthropic-ai/sdk`).
 *
 * - The SDK sends `anthropic-version: 2026-10-21`, so no `temperature`/`top_p`/`top_k` are sent
 *   (that API version rejects them on every model). `apiVersion` overrides the header.
 * - Responses are read by block type (Claude 5.x may return `thinking` blocks before the text).
 * - `stop_reason: "refusal"` becomes a non-retryable `AiProviderError` ("refusal"), so the
 *   router moves on to the next provider.
 * - Server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`)
 *   is enabled for the models that support it (e.g. claude-sonnet-5-5, not claude-haiku-5-5).
 *   Disable with `refusalFallback: false` (e.g. behind a gateway that strips beta headers).
 * - SDK errors map onto the shared `AiProviderError` kinds. The SDK retries transient failures
 *   (429/5xx/connection) `maxRetries` times (SDK default 2) before the router fails over; set
 *   `maxRetries: 0` to fail over to the next provider at once.
 */
export const ANTHROPIC_API_VERSION = "2026-10-21";
export const ANTHROPIC_DEFAULT_BASE_URL = "https://api.anthropic.com";
export const ANTHROPIC_DEFAULT_MODELS = { small: "claude-haiku-5-5", large: "claude-sonnet-5-5" } as const;
export const ANTHROPIC_FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Models that accept the server-side `fallbacks` parameter (Claude Haiku 5.5 does not). */
const SERVER_FALLBACK_MODELS: ReadonlySet<string> = new Set([
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-fable-5-1",
  "claude-fable-5-2",
]);

/** `output_config.effort` exists on Claude 4.6+ Opus/Sonnet, 4.5 Opus, and every 5.x model. */
export function anthropicSupportsEffort(model: string): boolean {
  return (
    /^claude-(fable|mythos)-/.test(model) ||
    /^claude-(opus|sonnet|haiku)-5(?:$|-)/.test(model) ||
    /^claude-opus-4-[5-9]/.test(model) ||
    /^claude-sonnet-4-6/.test(model)
  );
}

export interface AnthropicProviderOptions extends ProviderOptions {
  /** Default true for models that support it. */
  refusalFallback?: boolean;
  /** Override the `anthropic-version` header (the SDK sends 2026-10-21). */
  apiVersion?: string;
  /** SDK retries for transient failures before the router fails over (SDK default 2). */
  maxRetries?: number;
}

export function anthropicProvider(opts: AnthropicProviderOptions): AiProvider {
  const id = opts.id ?? "anthropic";
  const models = opts.models ?? { ...ANTHROPIC_DEFAULT_MODELS };
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const client = new Anthropic({
    apiKey: opts.apiKey,
    // Keys are passed explicitly per deployment; never pick up an unrelated bearer token from the env.
    authToken: null,
    baseURL: trimSlash(opts.baseUrl ?? ANTHROPIC_DEFAULT_BASE_URL),
    timeout: timeoutMs,
    ...(opts.maxRetries !== undefined ? { maxRetries: opts.maxRetries } : {}),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    defaultHeaders: { ...opts.headers, ...(opts.apiVersion ? { "anthropic-version": opts.apiVersion } : {}) },
  });

  const redact = (s: string): string => (opts.apiKey ? s.split(opts.apiKey).join("•••") : s);

  function toProviderError(e: unknown, signal: AbortSignal | undefined): AiProviderError {
    if (e instanceof AiProviderError) return e;
    if (e instanceof APIUserAbortError || signal?.aborted) {
      return new AiProviderError(id, "aborted", "Request was cancelled", { cause: e });
    }
    if (e instanceof APIConnectionTimeoutError) {
      return new AiProviderError(id, "timeout", `${id}: no response within ${timeoutMs} ms`, { cause: e });
    }
    if (e instanceof APIConnectionError) {
      const cause = e.cause instanceof Error ? e.cause.message : e.message;
      return new AiProviderError(id, "network", `${id}: network error (${clip(redact(cause), 120)})`, { cause: e });
    }
    if (e instanceof APIError && typeof e.status === "number") {
      const body = obj(e.error);
      const detail = str(obj(body?.error)?.message) ?? str(body?.message);
      return new AiProviderError(id, kindForStatus(e.status), `${id}: HTTP ${e.status}${detail ? ` – ${clip(redact(detail))}` : ""}`, {
        status: e.status,
        retryAfterMs: parseRetryAfter(e.headers?.get("retry-after") ?? null),
      });
    }
    if (e instanceof SyntaxError) {
      return new AiProviderError(id, "invalid_response", `${id}: response is not valid JSON`, { cause: e });
    }
    const msg = e instanceof Error ? e.message : String(e);
    return new AiProviderError(id, "network", `${id}: request failed (${clip(redact(msg), 120)})`, { cause: e });
  }

  async function complete(req: CompletionRequest): Promise<CompletionResult> {
    if (req.signal?.aborted) throw new AiProviderError(id, "aborted", "Request was cancelled");
    const useFallback = (opts.refusalFallback ?? true) && SERVER_FALLBACK_MODELS.has(req.model);
    const params = {
      model: req.model,
      max_tokens: req.maxTokens ?? opts.maxTokens ?? DEFAULT_MAX_TOKENS,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      ...(req.system ? { system: req.system } : {}),
      ...(req.effort && anthropicSupportsEffort(req.model) ? { output_config: { effort: req.effort } } : {}),
    };

    let raw: unknown;
    try {
      raw = useFallback
        ? await client.beta.messages.create(
            { ...params, betas: [ANTHROPIC_FALLBACK_BETA], fallbacks: "default" },
            { signal: req.signal },
          )
        : await client.messages.create(params, { signal: req.signal });
    } catch (e) {
      throw toProviderError(e, req.signal);
    }

    // Read the reply defensively: a gateway in front of the API may answer with something else.
    const json = obj(raw);
    if (!json || !Array.isArray(json.content)) {
      throw new AiProviderError(id, "invalid_response", `${id}: unexpected response shape`);
    }

    const stopReason = str(json.stop_reason);
    if (stopReason === "refusal") {
      const category = str(obj(json.stop_details)?.category);
      throw new AiProviderError(id, "refusal", `${id}: the model declined the request${category ? ` (${category})` : ""}`);
    }
    const text = arr(json.content)
      .map(obj)
      .filter((b): b is Record<string, unknown> => !!b && b.type === "text")
      .map((b) => str(b.text) ?? "")
      .join("");
    if (!text.trim()) {
      throw new AiProviderError(
        id,
        "invalid_response",
        stopReason === "max_tokens" ? `${id}: output limit reached before any answer text` : `${id}: empty response`,
      );
    }
    const usage = obj(json.usage);
    return {
      text,
      model: str(json.model) ?? req.model,
      provider: id,
      inputTokens: num(usage?.input_tokens),
      outputTokens: num(usage?.output_tokens),
      stopReason,
      truncated: stopReason === "max_tokens",
    };
  }

  return { id, name: "Anthropic Claude", edition: "intl", models, dataRegions: opts.dataRegions ?? ["us"], complete };
}
