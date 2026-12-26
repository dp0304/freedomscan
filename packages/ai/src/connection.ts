import type { Edition, Locale } from "@freedomscan/schema";
import type { AiConnection, AiModel, AiPreset, AiPresetId, ConnectionTest, LearnedFacts, ProcessedIn } from "./client-types.ts";
import { AiProviderError } from "./errors.ts";
import { explainError } from "./explain.ts";
import { arr, num, obj, requestJson, resolveFetch, str } from "./http.ts";
import { AI_PRESETS, readsPictures } from "./presets.ts";
import { ANTHROPIC_API_VERSION, anthropicProvider } from "./providers/anthropic.ts";
import { geminiProvider } from "./providers/gemini.ts";
import { ollamaProvider } from "./providers/ollama.ts";
import { openaiCompatibleProvider, openaiProvider, type ChatDialect, type OpenAiCompatibleOptions } from "./providers/openai.ts";
import type { AiProvider, CompletionRequest, FetchLike } from "./types.ts";

/** From what the user entered to a provider that can be called. */

export interface ResolvedConnection {
  preset: AiPreset;
  baseUrl: string;
  host: string;
  /** A computer in the user's own network. */
  local: boolean;
  /** false: plain http. */
  encrypted: boolean;
  processedIn: ProcessedIn;
  apiKey: string;
  models: { small: string | null; large: string | null; vision: string | null };
  learned: LearnedFacts;
}

const ADDRESS = /^(?:(https?):\/\/)?(\[[0-9a-f:.]+\]|[^/:?#@\s[\]]+)(?::(\d{1,5}))?(\/[^?#\s]*)?(?:[?#].*)?$/i;

/** Addresses that stay inside the home or office network (or the user's own VPN). */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h.includes(":")) return h === "::1" || /^f(e[89ab]|[cd])/.test(h);
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    // 100.64/10 is what Tailscale and other private VPNs hand out.
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return !h.includes(".") || /\.(local|lan|home|internal|localhost|home\.arpa)$/.test(h);
}

function badAddress(preset: AiPresetId, why: string): AiProviderError {
  return new AiProviderError(preset, "bad_address", `${preset}: ${why}`);
}

/** Fill in scheme, port and path the way people leave them out ("192.168.1.20"). */
function normalizeAddress(id: AiPresetId, input: string): { baseUrl: string; host: string; local: boolean; encrypted: boolean } {
  const m = ADDRESS.exec(input.trim());
  if (!m) throw badAddress(id, "this is not an address");
  const host = m[2]!.toLowerCase();
  const local = isLocalHost(host);
  const own = id === "ollama" || id === "lmstudio";
  const scheme = m[1]?.toLowerCase() ?? (m[3] === "443" || !(local || own) ? "https" : "http");
  // Over the open internet the key and the document would travel readable by anyone on the way.
  if (scheme === "http" && !local) throw badAddress(id, "plain http is only possible inside the own network");
  const port = m[3] ?? (own && scheme === "http" ? (id === "ollama" ? "11434" : "1234") : undefined);
  let path = (m[4] ?? "").replace(/\/+$/, "").replace(/\/(chat\/completions|completions|models|responses|messages)$/, "");
  if (id === "ollama") path = path.replace(/\/(v1|api(\/\w+)?)$/, "");
  else if (path === "" && AI_PRESETS[id].api !== "anthropic") path = "/v1";
  return { baseUrl: `${scheme}://${host}${port ? `:${port}` : ""}${path}`, host: port && local ? `${host}:${port}` : host, local, encrypted: scheme === "https" };
}

export function resolveConnection(c: AiConnection): ResolvedConnection {
  const preset = AI_PRESETS[c.preset];
  if (!preset) throw badAddress(c.preset, "unknown service");
  const entered = c.baseUrl?.trim() || preset.baseUrl;
  if (!entered) throw badAddress(c.preset, "no address given");
  const at = normalizeAddress(c.preset, entered);
  // Official addresses are used as their maker writes them; only typed ones may lack their path.
  const official = [preset.baseUrl, ...(preset.otherBaseUrls ?? []).map((o) => o.baseUrl)].find((u) => u !== "" && u === entered.replace(/\/+$/, ""));
  if (official) at.baseUrl = official;
  const own = c.models ?? {};
  const small = own.small || own.large || preset.models.small;
  const large = own.large || own.small || preset.models.large;
  return {
    preset,
    ...at,
    processedIn: at.local
      ? "own"
      : /(^|\.)(ap-southeast-1|dashscope-intl)\./.test(at.host)
        ? "sg"
        : /us-east-1/.test(at.host)
          ? "us"
          : at.baseUrl === preset.baseUrl
            ? preset.processedIn
            : preset.otherBaseUrls?.some((o) => o.baseUrl === at.baseUrl) || preset.id === "custom"
              ? "unknown"
              : preset.processedIn,
    // Keys are pasted with line breaks and spaces around them.
    apiKey: (c.apiKey ?? "").trim(),
    models: { small, large, vision: own.vision || preset.models.vision },
    learned: c.learned ?? {},
  };
}

/** Ollama can pass a model on to its own cloud: such a call leaves the house although the address is local. */
export function runsElsewhere(r: ResolvedConnection, model: string): boolean {
  return r.preset.id === "ollama" && /[:-]cloud$/.test(model);
}

/** Model for a call; pictures need one that can see. Throws "no_images" when it is known that none can. */
export function pickModel(r: ResolvedConnection, want: { quality: "fast" | "best"; images: boolean }): string {
  const { small, large, vision } = r.models;
  const base = want.quality === "fast" ? (small ?? large ?? vision) : (large ?? small ?? vision);
  if (!base) throw new AiProviderError(r.preset.id, "not_found", `${r.preset.id}: no model chosen`, { detail: "no model chosen" });
  if (!want.images) return base;
  const order = [base, vision, large, small].filter((m): m is string => !!m);
  const seeing = order.find((m) => readsPictures(m, r.learned) === true) ?? order.find((m) => readsPictures(m, r.learned) === undefined);
  if (!seeing) throw new AiProviderError(r.preset.id, "no_images", `${r.preset.id}: ${base} cannot read pictures`, { detail: `${base} cannot read pictures` });
  return seeing;
}

/** Tokens the model can take. Unknown models on a home computer get a small, safe number. */
export function contextOf(r: ResolvedConnection, model: string): number {
  const known = r.learned.context?.[model];
  if (known) return known;
  if (r.preset.id === "ollama" || r.preset.id === "lmstudio") return 8192;
  return r.preset.id === "custom" ? (r.local ? 8192 : 32_000) : 128_000;
}

/** What each server calls the extras (their own documentation, 2026-12-22). */
const DIALECTS: Partial<Record<AiPresetId, ChatDialect>> = {
  deepseek: { json: "object", streamUsage: true, effort: (e) => (e === "low" ? { thinking: { type: "disabled" } } : { reasoning_effort: e === "high" ? "high" : "low" }) },
  qwen: { json: "schema", streamUsage: true, effort: (e) => (e === "low" ? { enable_thinking: false } : undefined) },
  // GLM 5.3 and later always think; older ones can be told not to.
  zhipu: { json: "object", effort: (e, m) => (/^glm-5\.[3-9]/.test(m) ? { reasoning_effort: e === "high" ? "high" : "low" } : e === "low" ? { thinking: { type: "disabled" } } : undefined) },
  kimi: { json: "schema", streamUsage: true, effort: (e) => ({ reasoning_effort: e === "high" ? "high" : "low" }) },
  doubao: { json: "schema", streamUsage: true, effort: (e) => (e === "low" ? { thinking: { type: "disabled" } } : undefined) },
  siliconflow: { json: "object", streamUsage: true, effort: (e) => (e === "low" ? { enable_thinking: false } : undefined) },
  openrouter: { json: "schema", streamUsage: true, effort: (e) => ({ reasoning: { effort: e } }) },
  lmstudio: { json: "schema", streamUsage: true, temperature: 0.2 },
  custom: { json: "schema" },
};

export function providerFor(r: ResolvedConnection, opts: { fetch?: FetchLike; timeoutMs?: number; edition?: Edition } = {}): AiProvider {
  const { preset } = r;
  if (preset.keyUrl && !r.apiKey) throw new AiProviderError(preset.id, "auth", `${preset.id}: no key`, { code: "no_key" });
  // Header values must be plain ASCII; `fetch` would only say "invalid header".
  if (/[^\x21-\x7e]/.test(r.apiKey)) throw new AiProviderError(preset.id, "auth", `${preset.id}: the key has characters that keys never have`);
  const common = {
    id: preset.id,
    apiKey: r.apiKey,
    baseUrl: r.baseUrl,
    fetch: opts.fetch,
    timeoutMs: opts.timeoutMs,
    models: { small: r.models.small ?? "", large: r.models.large ?? "" },
  };
  switch (preset.api) {
    case "anthropic":
      // Retries are the client's business; `browser` lets the web app call with the user's own key.
      return anthropicProvider({ ...common, maxRetries: 0, browser: true });
    case "openai":
      return openaiProvider(common);
    case "gemini":
      return geminiProvider(common);
    case "openai_compatible": {
      if (preset.id === "ollama") return ollamaProvider({ ...common, contextOf: (m) => r.learned.context?.[m] });
      const dialect = { ...DIALECTS[preset.id], ...(r.learned.json ? { json: r.learned.json } : {}) };
      const o: OpenAiCompatibleOptions = { ...common, name: preset.name.en, edition: opts.edition ?? "intl", dataRegions: [], dialect };
      return openaiCompatibleProvider(o);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------------------------

const NOT_CHAT = /embed|whisper|tts|transcri|dall-e|gpt-image|chatgpt-image|sora|moderation|realtime|audio|rerank|cosyvoice|wan[x\d]|seedream|seedance|cogview|cogvideo|imagen|veo|lyria|nano-banana|kolors|flux|stable-diffusion|speech|asr|paraformer|-live|babbage|davinci|aqa|computer-use|robotics/i;

export interface CallOptions {
  /** React Native: `fetch` from "expo/fetch". Default: the global one. */
  fetch?: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Models of a service, as it lists them itself. Rejects like a task does (`explainError`). */
export async function listModels(connection: AiConnection, opts: CallOptions = {}): Promise<AiModel[]> {
  const r = resolveConnection(connection);
  if (r.preset.keyUrl && !r.apiKey) throw new AiProviderError(r.preset.id, "auth", `${r.preset.id}: no key`);
  const get = (url: string, headers: Record<string, string> = r.apiKey ? { authorization: `Bearer ${r.apiKey}` } : {}, body?: unknown): Promise<Record<string, unknown>> =>
    requestJson({
      provider: r.preset.id,
      fetch: resolveFetch(opts.fetch),
      url,
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
      body,
      signal: opts.signal,
      timeoutMs: opts.timeoutMs ?? 20_000,
      secret: r.apiKey,
    }).then((v) => obj(v) ?? (Array.isArray(v) ? { data: v } : {}));
  const known = (id: string, more: Partial<AiModel> = {}): AiModel => {
    const images = more.images ?? readsPictures(id, r.learned);
    return { id, ...more, ...(images === undefined ? {} : { images }) };
  };

  if (r.preset.api === "anthropic") {
    const res = await get(`${r.baseUrl}/v1/models?limit=100`, { "x-api-key": r.apiKey, "anthropic-version": ANTHROPIC_API_VERSION, "anthropic-dangerous-direct-browser-access": "true" });
    return arr(res.data).flatMap((m) => {
      const o = obj(m);
      const id = str(o?.id);
      const sees = obj(obj(o?.capabilities)?.image_input)?.supported;
      return id ? [known(id, { name: str(o?.display_name), contextTokens: num(o?.max_input_tokens), ...(typeof sees === "boolean" ? { images: sees } : {}) })] : [];
    });
  }
  if (r.preset.api === "gemini") {
    const res = await get(`${r.baseUrl}/models?pageSize=1000`, { "x-goog-api-key": r.apiKey });
    return arr(res.models).flatMap((m) => {
      const o = obj(m);
      const id = str(o?.name)?.replace(/^models\//, "");
      if (!id || NOT_CHAT.test(id) || !arr(o?.supportedGenerationMethods).includes("generateContent")) return [];
      return [known(id, { name: str(o?.displayName), contextTokens: num(o?.inputTokenLimit) })];
    });
  }
  if (r.preset.id === "ollama") {
    const names = arr((await get(`${r.baseUrl}/api/tags`)).models)
      .map((m) => str(obj(m)?.name))
      .filter((n): n is string => !!n && !NOT_CHAT.test(n))
      .slice(0, 60);
    // Only `/api/show` says what a model can do.
    return Promise.all(
      names.map(async (id) => {
        try {
          const show = await get(`${r.baseUrl}/api/show`, {}, { model: id });
          const info = obj(show.model_info) ?? {};
          const context = Object.keys(info).find((k) => k.endsWith(".context_length"));
          const can = arr(show.capabilities);
          return known(id, { free: true, contextTokens: context ? num(info[context]) : undefined, ...(can.length > 0 ? { images: can.includes("vision") } : {}) });
        } catch (e) {
          if (e instanceof AiProviderError && e.kind === "aborted") throw e;
          return known(id, { free: true });
        }
      }),
    );
  }
  if (r.preset.id === "lmstudio") {
    try {
      const res = await get(r.baseUrl.replace(/\/v1$/, "/api/v1/models"));
      const models = arr(res.models).flatMap((m) => {
        const o = obj(m);
        const id = str(o?.key);
        if (!id || o?.type !== "llm") return [];
        const loaded = num(obj(obj(arr(o.loaded_instances)[0])?.config)?.context_length);
        const max = num(o.max_context_length);
        // Not loaded yet: it starts with a small window, whatever the model could do.
        return [known(id, { name: str(o.display_name), free: true, images: obj(o.capabilities)?.vision === true, contextTokens: loaded ?? (max ? Math.min(max, 8192) : undefined) })];
      });
      if (models.length > 0) return models;
    } catch (e) {
      // Older versions only have the OpenAI list below.
      if (!(e instanceof AiProviderError) || (e.kind !== "not_found" && e.kind !== "invalid_response" && e.kind !== "bad_address")) throw e;
    }
  }
  const res = await get(`${r.baseUrl}/models${r.preset.id === "siliconflow" ? "?type=text&sub_type=chat" : ""}`);
  return arr(res.data).flatMap((m) => {
    const o = obj(m);
    const id = str(o?.id);
    if (!id || NOT_CHAT.test(id)) return [];
    const inputs = arr(obj(o?.architecture)?.input_modalities);
    const outputs = arr(obj(o?.architecture)?.output_modalities);
    if (outputs.length > 0 && !outputs.includes("text")) return [];
    const price = obj(o?.pricing);
    return [
      known(id, {
        name: str(o?.name),
        contextTokens: num(o?.context_length),
        ...(inputs.length > 0 ? { images: inputs.includes("image") } : {}),
        ...(price ? { free: Number(price.prompt) === 0 && Number(price.completion) === 0 } : {}),
      }),
    ];
  });
}

// ---------------------------------------------------------------------------------------------
// Test
// ---------------------------------------------------------------------------------------------

/** The number 742, drawn large. A model that says so has seen it. */
const TEST_PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAPwAAACECAAAAACRsRkXAAAAzUlEQVR42u3awRHAIAgEQPtvOqnBgYtG9/6i64+B8VycAQ8PDw8PDw8PDw8PDw8PDw8PDw8PD789fhQyff3k2d43wMPDw8PDw8PDw5+NXwVI1IeHh4eHh4eHh4eHz4ErdeDh4eHh4eHh4eHh6/hEg9GFjw8t4OHh4eHh4eHh4X+O71o2Siw21T8OHh4eHh4eHh4eHr4r34Ph4eHh4eHh4eHh4Vfhcw0SPDw8PDw8PDw8/D34swMPDw8PDw8PDw8PDw8PDw8PDw8PDw+/WV6K9JpGlyP17gAAAABJRU5ErkJggg==";

const PING: Omit<CompletionRequest, "model"> = {
  messages: [{ role: "user", content: 'This is a connection test. Answer with this JSON and nothing else: {"ok": true}' }],
  maxTokens: 1024,
  effort: "low",
  json: { name: "test", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false } },
};

/** The model answered but had no room left to say anything: that is good enough for a test. */
const ranOut = (e: unknown): boolean => e instanceof AiProviderError && e.kind === "invalid_response" && /output limit/.test(e.message);

/**
 * Try a connection with the smallest possible request, and find out what the app has to know about
 * it: whether the model sees pictures, how large its window is, how it wants to be asked for JSON.
 */
export async function testConnection(connection: AiConnection, opts: CallOptions & { locale?: Locale } = {}): Promise<ConnectionTest> {
  try {
    let r = resolveConnection(connection);
    const learned: LearnedFacts = { images: {}, context: {} };
    const timeoutMs = opts.timeoutMs ?? 45_000;
    const own = r.preset.models.large === null;
    if (own) {
      let models: AiModel[] = [];
      try {
        models = await listModels(connection, opts);
      } catch (e) {
        // A service without a model list can still work when the user typed a model.
        const listless = e instanceof AiProviderError && (e.kind === "not_found" || e.kind === "bad_request");
        if (!listless || !r.models.large) throw e;
      }
      if (!r.models.large) {
        const first = models.find((m) => m.images) ?? models[0];
        if (!first) throw new AiProviderError(r.preset.id, "not_found", `${r.preset.id}: no model installed`, { detail: "no model installed" });
        r = { ...r, models: { small: first.id, large: first.id, vision: first.id } };
      }
      const mine = [r.models.small, r.models.large, r.models.vision];
      for (const m of models) {
        if (!mine.includes(m.id)) continue;
        if (m.images !== undefined) learned.images![m.id] = m.images;
        if (m.contextTokens) learned.context![m.id] = m.contextTokens;
      }
      r = { ...r, learned: { ...r.learned, ...learned } };
    }

    const provider = providerFor(r, { fetch: opts.fetch, timeoutMs });
    const model = pickModel(r, { quality: "best", images: false });
    const t0 = Date.now();
    let ms: number;
    try {
      const res = await provider.complete({ ...PING, model, signal: opts.signal });
      ms = Date.now() - t0;
      if (res.jsonMode && own) learned.json = res.jsonMode;
    } catch (e) {
      if (!ranOut(e)) throw e;
      ms = Date.now() - t0;
    }

    let images: boolean | undefined;
    try {
      const seeing = pickModel(r, { quality: "best", images: true });
      images = readsPictures(seeing, r.learned);
      if (images === undefined) {
        images = await seesTestPicture(provider, seeing, opts.signal);
        if (images !== undefined) learned.images![seeing] = images;
      }
    } catch (e) {
      if (!(e instanceof AiProviderError) || e.kind !== "no_images") throw e;
      images = false;
    }
    return { ok: true, ms, model, ...(images === undefined ? {} : { images }), learned };
  } catch (e) {
    return { ok: false, error: explainError(e, opts.locale) };
  }
}

async function seesTestPicture(provider: AiProvider, model: string, signal: AbortSignal | undefined): Promise<boolean | undefined> {
  try {
    const res = await provider.complete({
      model,
      messages: [{ role: "user", content: "Which number is in the picture? Answer with the digits only.", images: [{ mime: "image/png", base64: TEST_PICTURE }] }],
      maxTokens: 1024,
      effort: "low",
      signal,
    });
    // Some servers drop the picture without a word; then the model makes something up.
    return /7\s*4\s*2/.test(res.text);
  } catch (e) {
    if (e instanceof AiProviderError && (e.kind === "no_images" || e.kind === "bad_request" || e.kind === "server")) return false;
    if (e instanceof AiProviderError && (e.kind === "aborted" || e.kind === "auth" || e.kind === "billing")) throw e;
    return undefined;
  }
}
