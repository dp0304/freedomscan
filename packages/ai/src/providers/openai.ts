import type { Edition } from "@freedomscan/schema";
import { AiProviderError } from "../errors.ts";
import { arr, DEFAULT_MAX_TOKENS, num, obj, postJson, resolveFetch, str, trimSlash } from "../http.ts";
import type { AiProvider, CompletionRequest, CompletionResult, DataRegion, ProviderOptions } from "../types.ts";

/**
 * OpenAI Chat Completions (`POST {baseUrl}/chat/completions`, `Authorization: Bearer …`) and the
 * many "OpenAI-compatible" endpoints used in the CN edition (DeepSeek, Qwen/DashScope compatible
 * mode, Doubao/Ark, Kimi/Moonshot) and by self-hosted servers (vLLM, Ollama, LM Studio …).
 */

/** Defaults only — verify current model names before launch and override with `models`. */
export const OPENAI_DEFAULT_MODELS = { small: "gpt-5-mini", large: "gpt-5" } as const;
export const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1";

interface ChatCompletionsConfig {
  id: string;
  name: string;
  edition: Edition;
  dataRegions: DataRegion[];
  baseUrl: string;
  models: { small: string; large: string };
  /** Reasoning models (OpenAI gpt-5 family) want `max_completion_tokens`; most compatible APIs want `max_tokens`. */
  maxTokensParam: "max_tokens" | "max_completion_tokens";
  opts: ProviderOptions;
}

function chatCompletionsProvider(c: ChatCompletionsConfig): AiProvider {
  const doFetch = resolveFetch(c.opts.fetch);
  const base = trimSlash(c.baseUrl);

  async function complete(req: CompletionRequest): Promise<CompletionResult> {
    const messages: { role: string; content: string }[] = [];
    if (req.system) messages.push({ role: "system", content: req.system });
    for (const m of req.messages) messages.push({ role: m.role, content: m.content });
    const body: Record<string, unknown> = {
      model: req.model,
      messages,
      [c.maxTokensParam]: req.maxTokens ?? c.opts.maxTokens ?? DEFAULT_MAX_TOKENS,
    };
    if (req.temperature !== undefined) body.temperature = req.temperature;

    const json = obj(
      await postJson({
        provider: c.id,
        fetch: doFetch,
        url: `${base}/chat/completions`,
        headers: { ...c.opts.headers, "content-type": "application/json", authorization: `Bearer ${c.opts.apiKey}` },
        body,
        signal: req.signal,
        timeoutMs: c.opts.timeoutMs,
      }),
    );
    if (!json) throw new AiProviderError(c.id, "invalid_response", `${c.id}: unexpected response shape`);

    const choice = obj(arr(json.choices)[0]);
    if (!choice) throw new AiProviderError(c.id, "invalid_response", `${c.id}: response has no choices`);
    const message = obj(choice.message);
    const finish = str(choice.finish_reason);
    const refusal = str(message?.refusal);
    if (refusal || finish === "content_filter") {
      throw new AiProviderError(c.id, "refusal", `${c.id}: the model declined the request`);
    }
    const content = message?.content;
    // Some compatible servers return content parts instead of a string.
    const text =
      typeof content === "string"
        ? content
        : arr(content)
            .map(obj)
            .map((p) => (p && p.type === "text" ? (str(p.text) ?? "") : ""))
            .join("");
    if (!text.trim()) {
      throw new AiProviderError(
        c.id,
        "invalid_response",
        finish === "length" ? `${c.id}: output limit reached before any answer text` : `${c.id}: empty response`,
      );
    }
    const usage = obj(json.usage);
    return {
      text,
      model: str(json.model) ?? req.model,
      provider: c.id,
      inputTokens: num(usage?.prompt_tokens),
      outputTokens: num(usage?.completion_tokens),
      stopReason: finish,
      truncated: finish === "length",
    };
  }

  return { id: c.id, name: c.name, edition: c.edition, models: c.models, dataRegions: c.dataRegions, complete };
}

export function openaiProvider(opts: ProviderOptions): AiProvider {
  return chatCompletionsProvider({
    id: opts.id ?? "openai",
    name: "OpenAI",
    edition: "intl",
    dataRegions: opts.dataRegions ?? ["us"],
    baseUrl: opts.baseUrl ?? OPENAI_DEFAULT_BASE_URL,
    models: opts.models ?? { ...OPENAI_DEFAULT_MODELS },
    maxTokensParam: "max_completion_tokens",
    opts,
  });
}

export interface OpenAiCompatibleOptions extends ProviderOptions {
  id: string;
  name: string;
  edition: Edition;
  dataRegions: DataRegion[];
  maxTokensParam?: "max_tokens" | "max_completion_tokens";
}

/** DeepSeek / Qwen (DashScope compatible mode) / Doubao (Ark) / Kimi (Moonshot) / self-hosted. */
export function openaiCompatibleProvider(
  opts: ProviderOptions & { id: string; name: string; edition: Edition; dataRegions: DataRegion[] },
): AiProvider {
  const o = opts as OpenAiCompatibleOptions;
  if (!o.baseUrl) throw new Error(`@freedomscan/ai: openaiCompatibleProvider "${o.id}" needs a baseUrl`);
  if (!o.models) throw new Error(`@freedomscan/ai: openaiCompatibleProvider "${o.id}" needs models { small, large }`);
  return chatCompletionsProvider({
    id: o.id,
    name: o.name,
    edition: o.edition,
    dataRegions: o.dataRegions,
    baseUrl: o.baseUrl,
    models: o.models,
    maxTokensParam: o.maxTokensParam ?? "max_tokens",
    opts: o,
  });
}

/**
 * Known OpenAI-compatible endpoints (CN edition: filed domestic models only, §8.17).
 * Model names change often — they are examples; set `models` explicitly from the provider console.
 */
export interface OpenAiCompatiblePreset {
  id: string;
  name: string;
  edition: Edition;
  dataRegions: DataRegion[];
  baseUrl: string;
  /** Examples only. */
  exampleModels: { small: string; large: string };
}

export const OPENAI_COMPATIBLE_PRESETS: Record<"deepseek" | "qwen" | "doubao" | "kimi", OpenAiCompatiblePreset> = {
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    edition: "cn",
    dataRegions: ["cn"],
    baseUrl: "https://api.deepseek.com",
    exampleModels: { small: "deepseek-chat", large: "deepseek-chat" },
  },
  qwen: {
    id: "qwen",
    name: "Qwen (Alibaba Cloud DashScope)",
    edition: "cn",
    dataRegions: ["cn"],
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    exampleModels: { small: "qwen-turbo", large: "qwen-max" },
  },
  doubao: {
    id: "doubao",
    name: "Doubao (Volcengine Ark)",
    edition: "cn",
    dataRegions: ["cn"],
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    exampleModels: { small: "<ark-endpoint-id-small>", large: "<ark-endpoint-id-large>" },
  },
  kimi: {
    id: "kimi",
    name: "Kimi (Moonshot AI)",
    edition: "cn",
    dataRegions: ["cn"],
    baseUrl: "https://api.moonshot.cn/v1",
    exampleModels: { small: "moonshot-v1-8k", large: "moonshot-v1-128k" },
  },
};
