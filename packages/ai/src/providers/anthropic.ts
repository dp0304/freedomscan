import { AiProviderError } from "../errors.ts";
import { arr, DEFAULT_MAX_TOKENS, DEFAULT_TIMEOUT_MS, num, obj, requestEvents, resolveFetch, str, trimSlash } from "../http.ts";
import type { AiProvider, CompletionRequest, CompletionResult, ProviderOptions } from "../types.ts";

/**
 * Anthropic Messages API adapter over plain `fetch`: it runs in React Native (Hermes), where the
 * official SDK is too heavy, as well as on the server.
 *
 * - `anthropic-version: 2026-10-21`, so no `temperature`/`top_p`/`top_k` are sent (that API version
 *   rejects them on every model). `apiVersion` overrides the header.
 * - Responses are read by block type (Claude 5.x may return `thinking` blocks before the text).
 * - `stop_reason: "refusal"` becomes a non-retryable `AiProviderError` ("refusal"), so the
 *   router moves on to the next provider.
 * - Server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`)
 *   is enabled for the models that support it (e.g. claude-sonnet-5-6, not claude-haiku-5-5).
 *   Disable with `refusalFallback: false` (e.g. behind a gateway that strips beta headers).
 * - Transient failures (429/5xx/connection) are retried `maxRetries` times (default 2) before the
 *   router fails over; set `maxRetries: 0` to fail over to the next provider at once.
 */
export const ANTHROPIC_API_VERSION = "2026-10-21";
export const ANTHROPIC_DEFAULT_BASE_URL = "https://api.anthropic.com";
export const ANTHROPIC_DEFAULT_MODELS = { small: "claude-haiku-5-5", large: "claude-sonnet-5-6" } as const;
export const ANTHROPIC_FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Models that accept the server-side `fallbacks` parameter (Claude Haiku 5.5 does not). */
const SERVER_FALLBACK_MODELS: ReadonlySet<string> = new Set([
  "claude-sonnet-5-6",
  "claude-opus-5-6",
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
  /** Override the `anthropic-version` header (default 2026-10-21). */
  apiVersion?: string;
  /** Retries for transient failures before the router fails over (default 2). */
  maxRetries?: number;
  /** Allow calls from a web page (the key is the user's own there). */
  browser?: boolean;
}

const TRANSIENT = new Set(["rate_limit", "overloaded", "server", "network"]);

export function anthropicProvider(opts: AnthropicProviderOptions): AiProvider {
  const id = opts.id ?? "anthropic";
  const models = opts.models ?? { ...ANTHROPIC_DEFAULT_MODELS };
  const base = trimSlash(opts.baseUrl ?? ANTHROPIC_DEFAULT_BASE_URL);

  /** Models that turned out not to take a schema; the prompt describes the form as well. */
  const schemaless = new Set<string>();

  async function once(req: CompletionRequest): Promise<CompletionResult> {
    const useFallback = (opts.refusalFallback ?? true) && SERVER_FALLBACK_MODELS.has(req.model);
    const effort = req.effort && anthropicSupportsEffort(req.model) ? { effort: req.effort } : {};
    const asSchema = !!req.json && !schemaless.has(req.model);
    const format = req.json && asSchema ? { format: { type: "json_schema", schema: req.json.schema } } : {};
    const config = { ...effort, ...format };
    const body = {
      model: req.model,
      max_tokens: req.maxTokens ?? opts.maxTokens ?? DEFAULT_MAX_TOKENS,
      messages: req.messages.map((m) => ({
        role: m.role,
        content: m.images?.length
          ? [
              ...m.images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mime, data: i.base64 } })),
              { type: "text", text: m.content },
            ]
          : m.content,
      })),
      ...(req.system ? { system: req.system } : {}),
      ...(Object.keys(config).length > 0 ? { output_config: config } : {}),
      ...(useFallback ? { fallbacks: "default" } : {}),
      ...(req.onText ? { stream: true } : {}),
    };

    let text = "";
    let model: string | undefined;
    let stop: string | undefined;
    let category: string | undefined;
    let input: number | undefined;
    let output: number | undefined;
    let understood = false;
    const usage = (u: Record<string, unknown> | undefined): void => {
      input = num(u?.input_tokens) ?? input;
      output = num(u?.output_tokens) ?? output;
    };
    const stopped = (o: Record<string, unknown> | undefined): void => {
      stop = str(o?.stop_reason) ?? stop;
      category = str(obj(o?.stop_details)?.category) ?? category;
    };
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    await requestEvents(
      {
        provider: id,
        fetch: resolveFetch(opts.fetch),
        url: `${base}/v1/messages`,
        headers: {
          ...opts.headers,
          "content-type": "application/json",
          "x-api-key": opts.apiKey,
          "anthropic-version": opts.apiVersion ?? ANTHROPIC_API_VERSION,
          ...(useFallback ? { "anthropic-beta": ANTHROPIC_FALLBACK_BETA } : {}),
          ...(opts.browser ? { "anthropic-dangerous-direct-browser-access": "true" } : {}),
        },
        body,
        signal: req.signal,
        timeoutMs,
        firstByteMs: req.onText ? timeoutMs * 2 : timeoutMs,
        secret: opts.apiKey,
      },
      (data) => {
        const e = obj(data);
        if (!e) return;
        if (e.type === "message_start") {
          understood = true;
          const m = obj(e.message);
          model = str(m?.model) ?? model;
          usage(obj(m?.usage));
        } else if (e.type === "content_block_delta") {
          const delta = obj(e.delta);
          const piece = delta?.type === "text_delta" ? str(delta.text) : undefined;
          if (piece) {
            text += piece;
            req.onText?.(piece);
          }
        } else if (e.type === "message_delta") {
          stopped(obj(e.delta));
          usage(obj(e.usage));
        } else if (Array.isArray(e.content)) {
          // The whole message at once: not streamed, or a gateway that doesn't stream.
          understood = true;
          model = str(e.model);
          stopped(e);
          usage(obj(e.usage));
          text = arr(e.content)
            .map(obj)
            .map((b) => (b?.type === "text" ? (str(b.text) ?? "") : ""))
            .join("");
          if (text) req.onText?.(text);
        }
      },
    );

    // Read the reply defensively: a gateway in front of the API may answer with something else.
    if (!understood) throw new AiProviderError(id, "invalid_response", `${id}: unexpected response shape`);
    if (stop === "refusal") {
      throw new AiProviderError(id, "refusal", `${id}: the model declined the request${category ? ` (${category})` : ""}`);
    }
    if (!text.trim()) {
      throw new AiProviderError(
        id,
        "invalid_response",
        stop === "max_tokens" ? `${id}: output limit reached before any answer text` : `${id}: empty response`,
      );
    }
    return {
      text,
      model: model ?? req.model,
      provider: id,
      inputTokens: input,
      outputTokens: output,
      stopReason: stop,
      truncated: stop === "max_tokens",
      ...(req.json ? { jsonMode: asSchema ? ("schema" as const) : ("none" as const) } : {}),
    };
  }

  async function complete(req: CompletionRequest): Promise<CompletionResult> {
    let seen = false;
    const watched = req.onText ? { ...req, onText: (t: string) => ((seen = true), req.onText!(t)) } : req;
    for (let attempt = 0; ; attempt++) {
      try {
        return await once(watched);
      } catch (e) {
        if (req.json && !schemaless.has(req.model) && e instanceof AiProviderError && e.kind === "bad_request" && /output_config|format|schema/i.test(e.detail ?? "")) {
          schemaless.add(req.model);
          continue;
        }
        const again = e instanceof AiProviderError && TRANSIENT.has(e.kind) && attempt < (opts.maxRetries ?? 2) && !seen;
        if (!again) throw e;
        await pause(Math.min(e.retryAfterMs ?? 500 * 2 ** attempt, 60_000), req.signal);
      }
    }
  }

  return { id, name: "Anthropic Claude", edition: "intl", models, dataRegions: opts.dataRegions ?? ["us"], complete };
}

/** Wait, but not longer than the caller does. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
    if (signal?.aborted) done();
  });
}
