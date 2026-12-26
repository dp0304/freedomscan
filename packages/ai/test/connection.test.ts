import { describe, expect, it } from "vitest";
import { createAiClient, explainError, listModels, presetsFor, testConnection, type AiConnection, type AiPresetId, type FetchLike } from "../src/index.ts";
import { resolveConnection } from "../src/connection.ts";

/** Answers in the shapes the real services use. Bad-key answers were recorded with dummy keys on 2026-12-22. */

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function server(answer: (sent: Sent, n: number) => Response | Promise<Response>): { fetch: FetchLike; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetch: FetchLike = async (url, init) => {
    const s = { url: String(url), headers: Object.fromEntries(new Headers(init?.headers).entries()), body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} };
    sent.push(s);
    return answer(s, sent.length - 1);
  };
  return { fetch, sent };
}

/** A stream that is cut in the middle of characters and lines, as networks do. */
function stream(text: string, type = "text/event-stream", size = 7): Response {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (at >= bytes.length) return c.close();
      c.enqueue(bytes.slice(at, (at += size)));
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": type } });
}

/** What React Native's own `fetch` gives: no `body`, only the whole text at the end. */
function withoutBody(r: Response): Response {
  return { ok: r.ok, status: r.status, headers: r.headers, body: undefined, text: () => r.text() } as unknown as Response;
}

const sse = (events: unknown[], done = false): string => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + (done ? "data: [DONE]\n\n" : "");

const openAi = (text: string): string =>
  sse([{ choices: [{ delta: { role: "assistant", content: "" } }] }, ...[...text].map((c) => ({ choices: [{ delta: { content: c } }] })), { choices: [{ delta: {}, finish_reason: "stop" }] }, { choices: [], usage: { prompt_tokens: 40, completion_tokens: 9 } }], true);
const anthropic = (text: string): string =>
  [
    ["message_start", { type: "message_start", message: { id: "msg_x", model: "claude-sonnet-5-6", usage: { input_tokens: 40, output_tokens: 1 } } }],
    ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } }],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    ["content_block_start", { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }],
    ...[...text].map((c) => ["content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: c } }]),
    ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9 } }],
    ["message_stop", { type: "message_stop" }],
  ]
    .map(([name, data]) => `event: ${name as string}\ndata: ${JSON.stringify(data)}\n\n`)
    .join("");
const gemini = (text: string): string =>
  sse([...[...text].map((c) => ({ candidates: [{ content: { parts: [{ text: c }], role: "model" } }] })), { candidates: [{ content: { parts: [{ text: "" }], role: "model" }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 9 } }]);
const ollama = (text: string): string =>
  [...[...text].map((c) => ({ model: "qwen3:8b", message: { role: "assistant", content: c }, done: false })), { model: "qwen3:8b", message: { role: "assistant", content: "" }, done: true, done_reason: "stop", prompt_eval_count: 40, eval_count: 9 }].map((x) => JSON.stringify(x)).join("\n");

const TEXT = "請於 5 月 3 日前付款。";
const APIS: [string, AiConnection, string, string, string][] = [
  ["OpenAI", { preset: "openai", apiKey: "sk-test" }, openAi(TEXT), "https://api.openai.com/v1/chat/completions", "text/event-stream"],
  ["an OpenAI-compatible service", { preset: "deepseek", apiKey: "sk-test" }, openAi(TEXT), "https://api.deepseek.com/chat/completions", "text/event-stream"],
  ["Anthropic", { preset: "anthropic", apiKey: "sk-ant-test" }, anthropic(TEXT), "https://api.anthropic.com/v1/messages", "text/event-stream"],
  ["Gemini", { preset: "gemini", apiKey: "AIza-test" }, gemini(TEXT), "https://generativelanguage.googleapis.com/v1beta/models/", "text/event-stream"],
  ["Ollama", { preset: "ollama", baseUrl: "192.168.1.20", models: { large: "qwen3:8b" } }, ollama(TEXT), "http://192.168.1.20:11434/api/chat", "application/x-ndjson"],
];

describe.each(APIS)("%s", (_, connection, body, url, type) => {
  it("streams, counts tokens and works without a streaming body too", async () => {
    const s = server(() => stream(body, type));
    const seen: string[] = [];
    const r = await createAiClient({ connection, fetch: s.fetch, partialMs: 0 }).polish({ text: "五月三號以前要付錢", tone: "formal" }, { onPartial: (p) => seen.push(p.text) });
    expect(r.text).toBe(TEXT);
    expect(r.meta.usage).toEqual({ calls: 1, inputTokens: 40, outputTokens: 9 });
    expect(s.sent[0]!.url.startsWith(url)).toBe(true);
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.every((x) => TEXT.startsWith(x) && !x.includes("\uFFFD"))).toBe(true);
    // The key goes into a header, never into the address or the text.
    if (connection.apiKey) {
      expect(JSON.stringify(s.sent[0]!.headers)).toContain(connection.apiKey);
      expect(s.sent[0]!.url + JSON.stringify(s.sent[0]!.body)).not.toContain(connection.apiKey);
    }

    const whole = await createAiClient({ connection, fetch: async () => withoutBody(stream(body, type)) }).polish({ text: "五月三號以前要付錢", tone: "formal" });
    expect(whole.text).toBe(TEXT);
  });
});

describe("bad keys, as each service says it", () => {
  const cases: [AiPresetId, number, unknown][] = [
    ["openai", 401, { error: { message: "Incorrect API key provided: sk-test. You can find your API key at https://platform.openai.com/account/api-keys.", type: "invalid_request_error", code: "invalid_api_key", param: null }, status: 401 }],
    ["anthropic", 401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" }, request_id: "req_x" }],
    ["gemini", 400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID", domain: "googleapis.com" }] } }],
    ["deepseek", 401, { error: { message: "Authentication Fails, Your api key: ****test is invalid (request_id: x)", type: "authentication_error", param: null, code: "authentication_error" } }],
    ["qwen", 401, { error: { message: "Invalid API-key provided. For details, see: https://help.aliyun.com/zh/model-studio/error-code#apikey-error", id: "x", type: "invalid_request_error", code: "invalid_api_key" } }],
    ["zhipu", 401, { error: { code: "1000", message: "身份验证失败。" } }],
    ["kimi", 401, { error: { message: "Invalid Authentication", type: "invalid_authentication_error" } }],
    ["doubao", 401, { error: { code: "AuthenticationError", message: "The API key format is incorrect. Request id: x", param: "", type: "Unauthorized" } }],
    ["siliconflow", 401, { code: 30014, data: null, message: "Token is invalid." }],
    ["openrouter", 401, { error: { message: "Missing Authentication header", code: 401 } }],
  ];
  it.each(cases)("%s", async (preset, status, body) => {
    const s = server(() => new Response(JSON.stringify(body), { status, headers: { "content-type": preset === "gemini" ? "text/event-stream" : "application/json" } }));
    const r = await testConnection({ preset, apiKey: "sk-test" }, { fetch: s.fetch, locale: "zh-Hant" });
    expect(r).toMatchObject({ ok: false, error: { kind: "bad_key", action: "check_key", title: "金鑰無法使用", url: expect.stringMatching(/^https:/) } });
    expect(JSON.stringify(r)).not.toContain("sk-test");
    expect(s.sent).toHaveLength(1);
  });
});

describe("other things that go wrong", () => {
  const ask = (connection: AiConnection, answer: Response | Error): Promise<unknown> =>
    createAiClient({ connection, fetch: () => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)) })
      .polish({ text: "hello there", tone: "neutral" })
      .then(() => null, (e: unknown) => explainError(e, "en"));
  const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const openai: AiConnection = { preset: "openai", apiKey: "k" };

  it.each<[string, AiConnection, Response | Error, object]>([
    ["no credit (OpenAI sends 429)", openai, json(429, { error: { message: "You exceeded your current quota, please check your plan and billing details.", type: "insufficient_quota", code: "insufficient_quota" } }), { kind: "no_credit", action: "add_credit", url: expect.stringContaining("billing") }],
    ["no credit (DeepSeek)", { preset: "deepseek", apiKey: "k" }, json(402, { error: { message: "Insufficient Balance", type: "unknown_error", code: "invalid_request_error" } }), { kind: "no_credit" }],
    ["country not served", openai, json(403, { error: { message: "Country, region, or territory not supported", type: "request_forbidden", code: "unsupported_country_region_territory" } }), { kind: "region_blocked", action: "change_region" }],
    ["limit for hours", openai, json(429, { error: { message: "Rate limit reached for requests per day", type: "requests", code: "rate_limit_exceeded" } }, { "retry-after": "7200" }), { kind: "rate_limit", action: "wait", retryAfterMs: 7_200_000, message: expect.stringContaining("2 hours") }],
    ["unknown model", openai, json(404, { error: { message: "The model `gpt-x` does not exist or you do not have access to it.", type: "invalid_request_error", code: "model_not_found" } }), { kind: "model_missing", action: "change_model" }],
    ["too long", openai, json(400, { error: { message: "This model's maximum context length is 8192 tokens.", type: "invalid_request_error", code: "context_length_exceeded" } }), { kind: "too_long", action: "shorten" }],
    ["computer switched off", { preset: "ollama", baseUrl: "192.168.1.20", models: { large: "qwen3:8b" } }, new TypeError("Network request failed"), { kind: "offline", message: expect.stringContaining("Wi-Fi") }],
    ["a web page instead of an API", { preset: "custom", baseUrl: "https://example.org", apiKey: "k", models: { large: "m" } }, new Response("<!doctype html><html><body>Hi</body></html>", { status: 200, headers: { "content-type": "text/html" } }), { kind: "bad_address", action: "change_address" }],
  ])("%s", async (_, connection, answer, problem) => {
    expect(await ask(connection, answer)).toMatchObject(problem);
  });

  it("gives up when nothing arrives", async () => {
    const e = await createAiClient({ connection: openai, timeoutMs: 20, fetch: (_, init) => new Promise((_, no) => init!.signal!.addEventListener("abort", () => no(new DOMException("Aborted", "AbortError")))) })
      .polish({ text: "hello there", tone: "neutral" })
      .catch((x: unknown) => x);
    expect(explainError(e)).toMatchObject({ kind: "timeout", action: "retry" });
  });
});

describe("own computer and other addresses", () => {
  it("fills in what people leave out and refuses what would send the key in the clear", () => {
    const at = (preset: AiPresetId, baseUrl: string) => resolveConnection({ preset, baseUrl, models: { large: "m" } });
    expect(at("ollama", "192.168.1.20")).toMatchObject({ baseUrl: "http://192.168.1.20:11434", local: true, encrypted: false });
    expect(at("ollama", "http://mac.local:11434/v1/")).toMatchObject({ baseUrl: "http://mac.local:11434", local: true });
    expect(at("lmstudio", "10.0.0.5")).toMatchObject({ baseUrl: "http://10.0.0.5:1234/v1" });
    expect(at("custom", "llm.example.com/v1/chat/completions")).toMatchObject({ baseUrl: "https://llm.example.com/v1", local: false, encrypted: true });
    expect(() => at("custom", "http://llm.example.com/v1")).toThrow(/plain http/);
    expect(() => at("custom", "not an address")).toThrow();
  });

  it("finds out what a home model can do and says what to keep", async () => {
    const s = server(({ url, body }) => {
      if (url.endsWith("/api/tags")) return Response.json({ models: [{ name: "qwen3-vl:8b", model: "qwen3-vl:8b", details: { family: "qwen3vl" } }] });
      if (url.endsWith("/api/show")) return Response.json({ capabilities: ["completion", "vision"], model_info: { "general.architecture": "qwen3vl", "qwen3vl.context_length": 262_144 } });
      const pictures = (body.messages as { images?: string[] }[]).some((m) => m.images?.length);
      return stream(ollama(pictures ? "742" : "OK"), "application/x-ndjson");
    });
    const connection: AiConnection = { preset: "ollama", baseUrl: "192.168.1.20", models: { large: "qwen3-vl:8b" } };
    expect((await listModels(connection, { fetch: s.fetch }))[0]).toMatchObject({ id: "qwen3-vl:8b" });
    const r = await testConnection(connection, { fetch: s.fetch });
    expect(r).toMatchObject({ ok: true, model: "qwen3-vl:8b", images: true, learned: { images: { "qwen3-vl:8b": true } } });
  });

  it("offers each edition its services", () => {
    const cn = presetsFor("cn").map((p) => p.id);
    expect(cn).toEqual(expect.arrayContaining(["deepseek", "qwen", "zhipu", "kimi", "doubao", "siliconflow", "ollama", "custom"]));
    expect(cn).not.toContain("openai");
    for (const p of presetsFor("intl")) expect(p.checkedAt).toMatch(/^2026-/);
  });
});
