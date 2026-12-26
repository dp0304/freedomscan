import { AiProviderError } from "../errors.ts";
import { arr, DEFAULT_MAX_TOKENS, DEFAULT_TIMEOUT_MS, num, obj, requestEvents, resolveFetch, str, trimSlash } from "../http.ts";
import type { AiProvider, CompletionRequest, CompletionResult, ProviderOptions } from "../types.ts";

/**
 * Google Gemini REST `generateContent` (`streamGenerateContent?alt=sse` when streaming):
 * `POST {baseUrl}/models/{model}:generateContent` with the key in the `x-goog-api-key` header
 * (never in the URL, so it cannot leak into logs).
 */
export const GEMINI_DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
/** Defaults only (checked 2026-12-22): override with `models`. */
export const GEMINI_DEFAULT_MODELS = { small: "gemini-3.5-flash-lite", large: "gemini-4-hydrogen" } as const;

const REFUSAL_FINISH = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY"]);

export function geminiProvider(opts: ProviderOptions): AiProvider {
  const id = opts.id ?? "gemini";
  const base = trimSlash(opts.baseUrl ?? GEMINI_DEFAULT_BASE_URL);
  const models = opts.models ?? { ...GEMINI_DEFAULT_MODELS };

  async function complete(req: CompletionRequest): Promise<CompletionResult> {
    // `thinkingLevel` came with Gemini 3; 2.x and Gemma answer it with an error.
    const extras = { json: !!req.json, effort: !!req.effort && !/gemini-[12]|gemma/.test(req.model) };
    for (;;) {
      try {
        return await once(req, extras);
      } catch (e) {
        // A model that doesn't know one of the extras: go on without them.
        if (!(e instanceof AiProviderError) || e.kind !== "bad_request" || (!extras.json && !extras.effort)) throw e;
        if (extras.effort) extras.effort = false;
        else extras.json = false;
      }
    }
  }

  async function once(req: CompletionRequest, extras: { json: boolean; effort: boolean }): Promise<CompletionResult> {
    const model = req.model.replace(/^models\//, "");
    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: req.maxTokens ?? opts.maxTokens ?? DEFAULT_MAX_TOKENS,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(extras.json ? { responseMimeType: "application/json", responseJsonSchema: req.json!.schema } : {}),
      ...(extras.effort ? { thinkingConfig: { thinkingLevel: req.effort!.toUpperCase() } } : {}),
    };
    const body: Record<string, unknown> = {
      contents: req.messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [...(m.images ?? []).map((i) => ({ inlineData: { mimeType: i.mime, data: i.base64 } })), { text: m.content }],
      })),
      generationConfig,
    };
    if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };

    let text = "";
    let finish: string | undefined;
    let blocked: string | undefined;
    let version: string | undefined;
    let candidates = 0;
    let input: number | undefined;
    let output: number | undefined;
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    await requestEvents(
      {
        provider: id,
        fetch: resolveFetch(opts.fetch),
        url: `${base}/models/${encodeURIComponent(model)}:${req.onText ? "streamGenerateContent?alt=sse" : "generateContent"}`,
        headers: { ...opts.headers, "content-type": "application/json", "x-goog-api-key": opts.apiKey },
        body,
        signal: req.signal,
        timeoutMs,
        firstByteMs: req.onText ? timeoutMs * 2 : timeoutMs,
        secret: opts.apiKey,
      },
      (data) => {
        const e = obj(data);
        if (!e) return;
        blocked = str(obj(e.promptFeedback)?.blockReason) ?? blocked;
        version = str(e.modelVersion) ?? version;
        const usage = obj(e.usageMetadata);
        input = num(usage?.promptTokenCount) ?? input;
        output = num(usage?.candidatesTokenCount) ?? output;
        const candidate = obj(arr(e.candidates)[0]);
        if (!candidate) return;
        candidates++;
        finish = str(candidate.finishReason) ?? finish;
        const piece = arr(obj(candidate.content)?.parts)
          .map(obj)
          // Skip thought summaries; keep only answer text.
          .map((p) => (p && p.thought !== true ? (str(p.text) ?? "") : ""))
          .join("");
        if (piece) {
          text += piece;
          req.onText?.(piece);
        }
      },
    );

    if (blocked) throw new AiProviderError(id, "refusal", `${id}: the request was blocked (${blocked})`);
    if (candidates === 0) throw new AiProviderError(id, "invalid_response", `${id}: response has no candidates`);
    if (finish && REFUSAL_FINISH.has(finish)) {
      throw new AiProviderError(id, "refusal", `${id}: the model declined the request (${finish})`);
    }
    if (!text.trim()) {
      throw new AiProviderError(
        id,
        "invalid_response",
        finish === "MAX_TOKENS" ? `${id}: output limit reached before any answer text` : `${id}: empty response`,
      );
    }
    return {
      text,
      model: version ?? model,
      provider: id,
      inputTokens: input,
      outputTokens: output,
      stopReason: finish,
      truncated: finish === "MAX_TOKENS",
      ...(req.json ? { jsonMode: extras.json ? ("schema" as const) : ("none" as const) } : {}),
    };
  }

  return { id, name: "Google Gemini", edition: "intl", models, dataRegions: opts.dataRegions ?? ["us"], complete };
}
