import { AiProviderError } from "../errors.ts";
import { DEFAULT_TIMEOUT_MS, num, obj, requestEvents, resolveFetch, str, trimSlash } from "../http.ts";
import type { AiProvider, CompletionRequest, CompletionResult, ProviderOptions } from "../types.ts";

/**
 * Ollama's own API (`POST {baseUrl}/api/chat`, one JSON object per line). Its OpenAI-compatible
 * address cannot set the context size, and the default of 4,096 tokens on most computers silently
 * cuts off the start of a longer prompt: with a page picture in it that is the instructions.
 */
export interface OllamaOptions extends Omit<ProviderOptions, "apiKey"> {
  apiKey?: string;
  /** Context window of a model in tokens, when known. */
  contextOf?: (model: string) => number | undefined;
}

/** Few steps only: Ollama loads the model again whenever the size changes. */
const CONTEXT_STEPS = [8192, 16_384, 32_768];

export function ollamaProvider(opts: OllamaOptions): AiProvider {
  const id = opts.id ?? "ollama";
  const base = trimSlash(opts.baseUrl ?? "http://localhost:11434");

  async function complete(req: CompletionRequest): Promise<CompletionResult> {
    const chars = req.messages.reduce((n, m) => n + m.content.length, req.system?.length ?? 0);
    const pictures = req.messages.reduce((n, m) => n + (m.images?.length ?? 0), 0);
    const output = Math.min(req.maxTokens ?? 4096, 8192);
    // One token per character is right for Chinese and too much for English, which does no harm.
    const wanted = chars + pictures * 2000 + output;
    const context = Math.min(CONTEXT_STEPS.find((s) => s >= wanted) ?? CONTEXT_STEPS[CONTEXT_STEPS.length - 1]!, opts.contextOf?.(req.model) ?? Infinity);
    const body = {
      model: req.model,
      messages: [
        ...(req.system ? [{ role: "system", content: req.system }] : []),
        ...req.messages.map((m) => ({ role: m.role, content: m.content, ...(m.images?.length ? { images: m.images.map((i) => i.base64) } : {}) })),
      ],
      stream: !!req.onText,
      // Thinking takes minutes on a home computer; only when it was asked for.
      think: req.effort === "high" ? undefined : false,
      ...(req.json ? { format: req.json.schema } : {}),
      options: { num_ctx: context, num_predict: output, temperature: req.temperature ?? 0.2 },
    };
    let text = "";
    let model: string | undefined;
    let done: string | undefined;
    let seen = false;
    let input: number | undefined;
    let written: number | undefined;
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    await requestEvents(
      {
        provider: id,
        fetch: resolveFetch(opts.fetch),
        url: `${base}/api/chat`,
        headers: { ...opts.headers, "content-type": "application/json", ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}) },
        body,
        signal: req.signal,
        timeoutMs,
        // The first call loads the model from disk.
        firstByteMs: timeoutMs * 3,
        secret: opts.apiKey,
      },
      (data) => {
        const e = obj(data);
        const message = obj(e?.message);
        if (!e || !message) return;
        seen = true;
        model = str(e.model) ?? model;
        done = str(e.done_reason) ?? done;
        input = num(e.prompt_eval_count) ?? input;
        written = num(e.eval_count) ?? written;
        const piece = str(message.content);
        if (piece) {
          text += piece;
          req.onText?.(piece);
        }
      },
    );
    if (!seen) throw new AiProviderError(id, "invalid_response", `${id}: unexpected response shape`);
    if (!text.trim()) {
      throw new AiProviderError(id, "invalid_response", done === "length" ? `${id}: output limit reached before any answer text` : `${id}: empty response`);
    }
    return {
      text,
      model: model ?? req.model,
      provider: id,
      inputTokens: input,
      outputTokens: written,
      stopReason: done,
      truncated: done === "length",
      ...(req.json ? { jsonMode: "schema" as const } : {}),
    };
  }

  return { id, name: "Ollama", edition: "intl", models: opts.models ?? { small: "", large: "" }, dataRegions: opts.dataRegions ?? [], complete };
}
