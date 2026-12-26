import type { Edition } from "@freedomscan/schema";
import { AiProviderError } from "../errors.ts";
import { arr, DEFAULT_MAX_TOKENS, DEFAULT_TIMEOUT_MS, num, obj, requestEvents, resolveFetch, str, trimSlash } from "../http.ts";
import type { AiProvider, CompletionRequest, CompletionResult, DataRegion, Effort, JsonMode, ProviderOptions } from "../types.ts";

/**
 * OpenAI Chat Completions (`POST {baseUrl}/chat/completions`, `Authorization: Bearer …`) and the
 * many "OpenAI-compatible" endpoints (DeepSeek, Qwen/DashScope compatible mode, Doubao/Ark,
 * Kimi/Moonshot, Zhipu, SiliconFlow, OpenRouter) and self-hosted servers (vLLM, LM Studio …).
 *
 * "Compatible" servers accept different extras. A request that is turned down because of an extra
 * (JSON mode, thinking switch, usage in the stream, name of the token limit) is sent again without
 * it, and the adapter remembers that for the next call.
 */

/** Defaults only (checked 2026-12-22): override with `models`. */
export const OPENAI_DEFAULT_MODELS = { small: "gpt-6-luna", large: "gpt-6.2-sol" } as const;
export const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1";

/** How one server wants the extras. */
export interface ChatDialect {
  /** The best JSON mode to try first (default "object"). */
  json?: JsonMode;
  /** Body fields for a thinking effort; undefined = leave it to the model. */
  effort?: (effort: Effort, model: string) => Record<string, unknown> | undefined;
  /** Send `stream_options.include_usage`. */
  streamUsage?: boolean;
  /** `detail` of `image_url`; most servers don't know it. */
  imageDetail?: "high" | "auto";
  /** Used when the request has none. */
  temperature?: number;
}

interface ChatCompletionsConfig {
  id: string;
  name: string;
  edition: Edition;
  dataRegions: DataRegion[];
  baseUrl: string;
  models: { small: string; large: string };
  /** Reasoning models (OpenAI gpt-5 and later) want `max_completion_tokens`; most compatible APIs want `max_tokens`. */
  maxTokensParam: TokenParam;
  opts: ProviderOptions;
  dialect: ChatDialect;
}

type TokenParam = "max_tokens" | "max_completion_tokens";

/** What is still being tried; one per model. */
interface Extras {
  json: JsonMode;
  effort: boolean;
  usage: boolean;
  stream: boolean;
  temperature: boolean;
  limit: TokenParam | null;
}

function chatCompletionsProvider(c: ChatCompletionsConfig): AiProvider {
  const base = trimSlash(c.baseUrl);
  const learned = new Map<string, Extras>();

  async function complete(req: CompletionRequest): Promise<CompletionResult> {
    const x: Extras = learned.get(req.model) ?? {
      json: c.dialect.json ?? "object",
      effort: true,
      usage: c.dialect.streamUsage === true,
      stream: true,
      temperature: true,
      limit: c.maxTokensParam,
    };
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await once(req, x);
        learned.set(req.model, x);
        return res;
      } catch (e) {
        const turnedDown = e instanceof AiProviderError && (e.kind === "bad_request" || (e.status !== undefined && e.status < 500 && e.kind === "auth" && /stream/i.test(e.detail ?? "")));
        if (!turnedDown || attempt >= 5 || !stepDown(x, req, c.dialect, e.detail ?? "")) throw e;
      }
    }
  }

  async function once(req: CompletionRequest, x: Extras): Promise<CompletionResult> {
    const messages: { role: string; content: unknown }[] = [];
    if (req.system) messages.push({ role: "system", content: req.system });
    for (const m of req.messages) {
      messages.push({
        role: m.role,
        content: m.images?.length
          ? [
              ...m.images.map((i) => ({
                type: "image_url",
                image_url: { url: `data:${i.mime};base64,${i.base64}`, ...(c.dialect.imageDetail ? { detail: c.dialect.imageDetail } : {}) },
              })),
              { type: "text", text: m.content },
            ]
          : m.content,
      });
    }
    const stream = !!req.onText && x.stream;
    const temperature = req.temperature ?? c.dialect.temperature;
    const body: Record<string, unknown> = {
      model: req.model,
      messages,
      ...(x.limit ? { [x.limit]: req.maxTokens ?? c.opts.maxTokens ?? DEFAULT_MAX_TOKENS } : {}),
      ...(temperature !== undefined && x.temperature ? { temperature } : {}),
      ...(req.json && x.json === "schema" ? { response_format: { type: "json_schema", json_schema: { name: req.json.name, strict: true, schema: req.json.schema } } } : {}),
      ...(req.json && x.json === "object" ? { response_format: { type: "json_object" } } : {}),
      ...(req.effort && x.effort ? c.dialect.effort?.(req.effort, req.model) : {}),
      ...(stream ? { stream: true, ...(x.usage ? { stream_options: { include_usage: true } } : {}) } : {}),
    };

    let text = "";
    let model: string | undefined;
    let finish: string | undefined;
    let refusal = false;
    let choices = 0;
    let input: number | undefined;
    let output: number | undefined;
    const timeoutMs = c.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    await requestEvents(
      {
        provider: c.id,
        fetch: resolveFetch(c.opts.fetch),
        url: `${base}/chat/completions`,
        headers: {
          ...c.opts.headers,
          "content-type": "application/json",
          // A local server needs no key.
          ...(c.opts.apiKey ? { authorization: `Bearer ${c.opts.apiKey}` } : {}),
        },
        body,
        signal: req.signal,
        timeoutMs,
        firstByteMs: stream ? timeoutMs * 2 : timeoutMs,
        secret: c.opts.apiKey,
      },
      (data) => {
        const e = obj(data);
        if (!e) return;
        model = str(e.model) || model;
        const usage = obj(e.usage);
        input = num(usage?.prompt_tokens) ?? input;
        output = num(usage?.completion_tokens) ?? output;
        const choice = obj(arr(e.choices)[0]);
        if (!choice) return;
        choices++;
        finish = str(choice.finish_reason) || finish;
        // `delta` while streaming, `message` for a whole answer.
        const part = obj(choice.delta) ?? obj(choice.message);
        if (str(part?.refusal)) refusal = true;
        const content = part?.content;
        const piece =
          typeof content === "string"
            ? content
            : // Some compatible servers return content parts instead of a string.
              arr(content)
                .map(obj)
                .map((p) => (p && p.type === "text" ? (str(p.text) ?? "") : ""))
                .join("");
        if (piece) {
          text += piece;
          req.onText?.(piece);
        }
      },
    );

    if (choices === 0) throw new AiProviderError(c.id, "invalid_response", `${c.id}: response has no choices`);
    // "sensitive": Zhipu's name for the content filter.
    if (refusal || finish === "content_filter" || finish === "sensitive") {
      throw new AiProviderError(c.id, "refusal", `${c.id}: the model declined the request`);
    }
    if (!text.trim()) {
      throw new AiProviderError(
        c.id,
        "invalid_response",
        finish === "length" ? `${c.id}: output limit reached before any answer text` : `${c.id}: empty response`,
      );
    }
    return {
      text,
      model: model ?? req.model,
      provider: c.id,
      inputTokens: input,
      outputTokens: output,
      stopReason: finish,
      truncated: finish === "length" || finish === "model_context_window_exceeded",
      ...(req.json ? { jsonMode: x.json } : {}),
    };
  }

  return { id: c.id, name: c.name, edition: c.edition, models: c.models, dataRegions: c.dataRegions, complete };
}

/** Give up the extra the server complains about; false when nothing is left to give up. */
function stepDown(x: Extras, req: CompletionRequest, dialect: ChatDialect, detail: string): boolean {
  const json = !!req.json && x.json !== "none";
  const effort = !!req.effort && x.effort && !!dialect.effort?.(req.effort, req.model);
  const usage = !!req.onText && x.stream && x.usage;
  const temperature = (req.temperature ?? dialect.temperature) !== undefined && x.temperature;
  const lowerJson = (): void => {
    x.json = x.json === "schema" ? "object" : "none";
  };
  if (json && /response_?format|json|schema|structured|grammar/i.test(detail)) return lowerJson(), true;
  if (effort && /reason|think|effort/i.test(detail)) return (x.effort = false), true;
  if (usage && /stream_options|include_usage/i.test(detail)) return (x.usage = false), true;
  if (temperature && /temperature/i.test(detail)) return (x.temperature = false), true;
  if (x.limit && /max_(completion_)?tokens/i.test(detail)) {
    // The other name first when it is named ("use 'max_completion_tokens' instead"), else no limit.
    const other: TokenParam = x.limit === "max_tokens" ? "max_completion_tokens" : "max_tokens";
    x.limit = new RegExp(`${other}\\b`).test(detail) ? other : null;
    return true;
  }
  if (req.onText && x.stream && /stream/i.test(detail)) return (x.stream = false), true;
  // It doesn't say what is wrong: do without all of them.
  if (json || effort || usage || temperature) {
    if (json) x.json = "none";
    x.effort = x.usage = x.temperature = false;
    return true;
  }
  return false;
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
    dialect: { json: "schema", streamUsage: true, imageDetail: "high", effort: (e) => ({ reasoning_effort: e }) },
  });
}

export interface OpenAiCompatibleOptions extends ProviderOptions {
  id: string;
  name: string;
  edition: Edition;
  dataRegions: DataRegion[];
  maxTokensParam?: TokenParam;
  dialect?: ChatDialect;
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
    dialect: o.dialect ?? {},
  });
}

/**
 * Known OpenAI-compatible endpoints for the server router (CN edition: filed domestic models only,
 * §8.17). The apps use `AI_PRESETS`, which has all providers, keys pages and image models.
 */
export interface OpenAiCompatiblePreset {
  id: string;
  name: string;
  edition: Edition;
  dataRegions: DataRegion[];
  baseUrl: string;
  /** Examples only (checked 2026-12-22). */
  exampleModels: { small: string; large: string };
}

export const OPENAI_COMPATIBLE_PRESETS: Record<"deepseek" | "qwen" | "doubao" | "kimi", OpenAiCompatiblePreset> = {
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    edition: "cn",
    dataRegions: ["cn"],
    baseUrl: "https://api.deepseek.com",
    exampleModels: { small: "deepseek-flash", large: "deepseek-v4-pro" },
  },
  qwen: {
    id: "qwen",
    name: "Qwen (Alibaba Cloud DashScope)",
    edition: "cn",
    dataRegions: ["cn"],
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    exampleModels: { small: "qwen3.8-flash", large: "qwen4-max" },
  },
  doubao: {
    id: "doubao",
    name: "Doubao (Volcengine Ark)",
    edition: "cn",
    dataRegions: ["cn"],
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    exampleModels: { small: "doubao-seed-2-1-lite-260915", large: "doubao-seed-2-1-pro-260915" },
  },
  kimi: {
    id: "kimi",
    name: "Kimi (Moonshot AI)",
    edition: "cn",
    dataRegions: ["cn"],
    baseUrl: "https://api.moonshot.cn/v1",
    exampleModels: { small: "kimi-k3", large: "kimi-k3.1-pro" },
  },
};
