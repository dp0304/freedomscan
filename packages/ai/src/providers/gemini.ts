import { AiProviderError } from "../errors.ts";
import { arr, DEFAULT_MAX_TOKENS, num, obj, postJson, resolveFetch, str, trimSlash } from "../http.ts";
import type { AiProvider, CompletionRequest, CompletionResult, ProviderOptions } from "../types.ts";

/**
 * Google Gemini REST `generateContent`:
 * `POST {baseUrl}/models/{model}:generateContent` with the key in the `x-goog-api-key` header
 * (never in the URL, so it cannot leak into logs).
 */
export const GEMINI_DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
/** Defaults only — verify current model names before launch and override with `models`. */
export const GEMINI_DEFAULT_MODELS = { small: "gemini-2.5-flash", large: "gemini-2.5-pro" } as const;

const REFUSAL_FINISH = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY"]);

export function geminiProvider(opts: ProviderOptions): AiProvider {
  const id = opts.id ?? "gemini";
  const base = trimSlash(opts.baseUrl ?? GEMINI_DEFAULT_BASE_URL);
  const doFetch = resolveFetch(opts.fetch);
  const models = opts.models ?? { ...GEMINI_DEFAULT_MODELS };

  async function complete(req: CompletionRequest): Promise<CompletionResult> {
    const model = req.model.replace(/^models\//, "");
    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: req.maxTokens ?? opts.maxTokens ?? DEFAULT_MAX_TOKENS,
    };
    if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
    const body: Record<string, unknown> = {
      contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig,
    };
    if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };

    const json = obj(
      await postJson({
        provider: id,
        fetch: doFetch,
        url: `${base}/models/${encodeURIComponent(model)}:generateContent`,
        headers: { ...opts.headers, "content-type": "application/json", "x-goog-api-key": opts.apiKey },
        body,
        signal: req.signal,
        timeoutMs: opts.timeoutMs,
      }),
    );
    if (!json) throw new AiProviderError(id, "invalid_response", `${id}: unexpected response shape`);

    const blockReason = str(obj(json.promptFeedback)?.blockReason);
    if (blockReason) throw new AiProviderError(id, "refusal", `${id}: the request was blocked (${blockReason})`);

    const candidate = obj(arr(json.candidates)[0]);
    if (!candidate) throw new AiProviderError(id, "invalid_response", `${id}: response has no candidates`);
    const finish = str(candidate.finishReason);
    if (finish && REFUSAL_FINISH.has(finish)) {
      throw new AiProviderError(id, "refusal", `${id}: the model declined the request (${finish})`);
    }
    const text = arr(obj(candidate.content)?.parts)
      .map(obj)
      // Skip thought summaries; keep only answer text.
      .filter((p): p is Record<string, unknown> => !!p && p.thought !== true && typeof p.text === "string")
      .map((p) => p.text as string)
      .join("");
    if (!text.trim()) {
      throw new AiProviderError(
        id,
        "invalid_response",
        finish === "MAX_TOKENS" ? `${id}: output limit reached before any answer text` : `${id}: empty response`,
      );
    }
    const usage = obj(json.usageMetadata);
    return {
      text,
      model: str(json.modelVersion) ?? model,
      provider: id,
      inputTokens: num(usage?.promptTokenCount),
      outputTokens: num(usage?.candidatesTokenCount),
      stopReason: finish,
      truncated: finish === "MAX_TOKENS",
    };
  }

  return { id, name: "Google Gemini", edition: "intl", models, dataRegions: opts.dataRegions ?? ["us"], complete };
}
