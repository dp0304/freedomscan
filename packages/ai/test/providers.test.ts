import { describe, expect, it } from "vitest";
import {
  AiProviderError,
  anthropicProvider,
  fakeProvider,
  geminiProvider,
  kindForStatus,
  openaiCompatibleProvider,
  openaiProvider,
  type CompletionRequest,
} from "../src/index.ts";
import { hangingFetch, jsonResponse, mockFetch } from "./helpers.ts";

const baseReq: CompletionRequest = {
  model: "m",
  system: "SYSTEM PROMPT",
  messages: [{ role: "user", content: "hello" }],
  maxTokens: 1234,
};

async function rejection(p: Promise<unknown>): Promise<AiProviderError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(AiProviderError);
    return e as AiProviderError;
  }
  throw new Error("expected a rejection");
}

describe("anthropicProvider", () => {
  const okBody = {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "text", text: "Hello " },
      { type: "text", text: "there" },
    ],
    stop_reason: "end_turn",
    usage: { input_tokens: 11, output_tokens: 7 },
  };

  it("sends a Messages API request with the right URL, headers and body", async () => {
    const m = mockFetch(() => jsonResponse(okBody));
    const p = anthropicProvider({ apiKey: "sk-test", fetch: m.fetch });
    const res = await p.complete({ ...baseReq, model: "claude-sonnet-5-5", temperature: 0.2 });

    expect(m.calls).toHaveLength(1);
    const call = m.calls[0]!;
    expect(call.url).toBe("https://api.anthropic.com/v1/messages");
    expect(call.init.method).toBe("POST");
    // The official SDK sends the API key as a bearer token.
    expect(call.headers["authorization"]).toBe("Bearer sk-test");
    expect(call.headers["anthropic-version"]).toBe("2026-10-21");
    expect(call.headers["content-type"]).toBe("application/json");
    expect(call.body.model).toBe("claude-sonnet-5-5");
    expect(call.body.max_tokens).toBe(1234);
    expect(call.body.system).toBe("SYSTEM PROMPT");
    expect(call.body.messages).toEqual([{ role: "user", content: "hello" }]);
    // API version 2026-10-21 rejects sampling parameters on every model.
    expect(call.body).not.toHaveProperty("temperature");
    expect(call.body).not.toHaveProperty("top_p");

    expect(res).toMatchObject({ text: "Hello there", model: "claude-sonnet-5-5", provider: "anthropic", inputTokens: 11, outputTokens: 7 });
    expect(res.truncated).toBe(false);
  });

  it("uses Haiku 5.5 / Sonnet 5.5 by default and reports regions", () => {
    const p = anthropicProvider({ apiKey: "k", fetch: mockFetch(() => jsonResponse(okBody)).fetch });
    expect(p.models).toEqual({ small: "claude-haiku-5-5", large: "claude-sonnet-5-5" });
    expect(p.edition).toBe("intl");
    expect(p.dataRegions).toEqual(["us"]);
    expect(anthropicProvider({ apiKey: "k", dataRegions: ["eu"] }).dataRegions).toEqual(["eu"]);
  });

  it("enables server-side refusal fallback for Sonnet 5.5 but never for Haiku 5.5", async () => {
    const m = mockFetch(() => jsonResponse(okBody));
    const p = anthropicProvider({ apiKey: "k", fetch: m.fetch });
    await p.complete({ ...baseReq, model: "claude-sonnet-5-5" });
    await p.complete({ ...baseReq, model: "claude-haiku-5-5" });
    expect(m.calls[0]!.body.fallbacks).toBe("default");
    expect(m.calls[0]!.headers["anthropic-beta"]).toBe("server-side-fallback-2026-07-01");
    expect(m.calls[1]!.body).not.toHaveProperty("fallbacks");
    expect(m.calls[1]!.headers["anthropic-beta"]).toBeUndefined();

    const off = mockFetch(() => jsonResponse(okBody));
    await anthropicProvider({ apiKey: "k", fetch: off.fetch, refusalFallback: false }).complete({ ...baseReq, model: "claude-sonnet-5-5" });
    expect(off.calls[0]!.body).not.toHaveProperty("fallbacks");
  });

  it("maps the effort hint to output_config only for models that support it", async () => {
    const m = mockFetch(() => jsonResponse(okBody));
    const p = anthropicProvider({ apiKey: "k", fetch: m.fetch, baseUrl: "https://gw.example.com/anthropic/" });
    await p.complete({ ...baseReq, model: "claude-haiku-5-5", effort: "low" });
    await p.complete({ ...baseReq, model: "claude-haiku-4-5", effort: "low" });
    expect(m.calls[0]!.url).toBe("https://gw.example.com/anthropic/v1/messages");
    expect(m.calls[0]!.body.output_config).toEqual({ effort: "low" });
    expect(m.calls[1]!.body).not.toHaveProperty("output_config");
  });

  it("turns stop_reason refusal into a non-retryable refusal error", async () => {
    const m = mockFetch(() =>
      jsonResponse({ ...okBody, content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber" } }),
    );
    const err = await rejection(anthropicProvider({ apiKey: "k", fetch: m.fetch }).complete(baseReq));
    expect(err.kind).toBe("refusal");
    expect(err.retryable).toBe(false);
    expect(err.message).toContain("cyber");
  });

  it("flags truncated output and rejects responses without any text", async () => {
    const trunc = mockFetch(() => jsonResponse({ ...okBody, stop_reason: "max_tokens" }));
    const res = await anthropicProvider({ apiKey: "k", fetch: trunc.fetch }).complete(baseReq);
    expect(res.truncated).toBe(true);

    const onlyThinking = mockFetch(() => jsonResponse({ ...okBody, content: [{ type: "thinking", thinking: "" }], stop_reason: "max_tokens" }));
    const err = await rejection(anthropicProvider({ apiKey: "k", fetch: onlyThinking.fetch }).complete(baseReq));
    expect(err.kind).toBe("invalid_response");
    expect(err.retryable).toBe(true);
  });

  it("maps HTTP errors: 429/529/500 retryable, 401 not retryable; never echoes the key", async () => {
    const cases: [number, string, boolean][] = [
      [429, "rate_limit", true],
      [529, "overloaded", true],
      [500, "server", true],
      [504, "timeout", true],
      [401, "auth", false],
      [403, "auth", false],
      [400, "bad_request", false],
      [404, "not_found", false],
    ];
    for (const [status, kind, retryable] of cases) {
      const m = mockFetch(() =>
        jsonResponse({ type: "error", error: { type: "x", message: `problem ${status}` } }, status, status === 429 ? { "retry-after": "7" } : {}),
      );
      const err = await rejection(anthropicProvider({ apiKey: "sk-secret-123", fetch: m.fetch, maxRetries: 0 }).complete(baseReq));
      expect(err.status).toBe(status);
      expect(err.kind).toBe(kind);
      expect(err.retryable).toBe(retryable);
      expect(err.message).toContain(`problem ${status}`);
      expect(err.message).not.toContain("sk-secret-123");
      if (status === 429) expect(err.retryAfterMs).toBe(7000);
    }
  });

  it("lets the SDK retry a transient overload before giving up (maxRetries)", async () => {
    let n = 0;
    const m = mockFetch(() =>
      ++n === 1
        ? jsonResponse({ type: "error", error: { type: "overloaded_error", message: "busy" } }, 529, { "retry-after-ms": "1" })
        : jsonResponse(okBody),
    );
    const res = await anthropicProvider({ apiKey: "k", fetch: m.fetch }).complete(baseReq);
    expect(res.text).toBe("Hello there");
    expect(m.calls).toHaveLength(2);

    const once = mockFetch(() => jsonResponse({ type: "error", error: { type: "overloaded_error", message: "busy" } }, 529));
    const err = await rejection(anthropicProvider({ apiKey: "k", fetch: once.fetch, maxRetries: 0 }).complete(baseReq));
    expect(err.kind).toBe("overloaded");
    expect(once.calls).toHaveLength(1);
  });

  it("times out (retryable) and distinguishes a caller abort (not retryable)", async () => {
    const p = anthropicProvider({ apiKey: "k", fetch: hangingFetch, timeoutMs: 20, maxRetries: 0 });
    const timeout = await rejection(p.complete(baseReq));
    expect(timeout.kind).toBe("timeout");
    expect(timeout.retryable).toBe(true);

    const ac = new AbortController();
    const pending = p.complete({ ...baseReq, signal: ac.signal });
    ac.abort();
    const aborted = await rejection(pending);
    expect(aborted.kind).toBe("aborted");
    expect(aborted.retryable).toBe(false);
  });

  it("reports network failures and invalid JSON as retryable", async () => {
    const down = await rejection(
      anthropicProvider({
        apiKey: "k",
        maxRetries: 0,
        fetch: () => Promise.reject(new TypeError("fetch failed")),
      }).complete(baseReq),
    );
    expect(down.kind).toBe("network");
    expect(down.retryable).toBe(true);

    const garbage = await rejection(
      anthropicProvider({ apiKey: "k", maxRetries: 0, fetch: () => Promise.resolve(new Response("<html>oops</html>", { status: 200 })) }).complete(baseReq),
    );
    expect(garbage.kind).toBe("invalid_response");
  });
});

describe("openaiProvider", () => {
  const okBody = {
    id: "chatcmpl-1",
    model: "gpt-5-2026",
    choices: [{ index: 0, message: { role: "assistant", content: "Hi!" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 5, completion_tokens: 2 },
  };

  it("posts chat completions with a bearer key, system message first and max_completion_tokens", async () => {
    const m = mockFetch(() => jsonResponse(okBody));
    const p = openaiProvider({ apiKey: "sk-oa", fetch: m.fetch });
    const res = await p.complete({ ...baseReq, model: "gpt-5" });
    const call = m.calls[0]!;
    expect(call.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(call.headers.authorization).toBe("Bearer sk-oa");
    expect(call.body.messages).toEqual([
      { role: "system", content: "SYSTEM PROMPT" },
      { role: "user", content: "hello" },
    ]);
    expect(call.body.max_completion_tokens).toBe(1234);
    expect(call.body).not.toHaveProperty("max_tokens");
    expect(call.body).not.toHaveProperty("temperature");
    expect(res).toMatchObject({ text: "Hi!", model: "gpt-5-2026", provider: "openai", inputTokens: 5, outputTokens: 2 });
  });

  it("treats refusals and content filters as refusal errors, length as truncated", async () => {
    const refused = mockFetch(() =>
      jsonResponse({ ...okBody, choices: [{ message: { role: "assistant", content: null, refusal: "I can't help" }, finish_reason: "stop" }] }),
    );
    expect((await rejection(openaiProvider({ apiKey: "k", fetch: refused.fetch }).complete(baseReq))).kind).toBe("refusal");

    const filtered = mockFetch(() => jsonResponse({ ...okBody, choices: [{ message: { content: "" }, finish_reason: "content_filter" }] }));
    expect((await rejection(openaiProvider({ apiKey: "k", fetch: filtered.fetch }).complete(baseReq))).kind).toBe("refusal");

    const long = mockFetch(() => jsonResponse({ ...okBody, choices: [{ message: { content: "partial" }, finish_reason: "length" }] }));
    expect((await openaiProvider({ apiKey: "k", fetch: long.fetch }).complete(baseReq)).truncated).toBe(true);
  });

  it("forwards temperature when the caller sets it (OpenAI-compatible servers accept it)", async () => {
    const m = mockFetch(() => jsonResponse(okBody));
    await openaiProvider({ apiKey: "k", fetch: m.fetch }).complete({ ...baseReq, temperature: 0.1 });
    expect(m.calls[0]!.body.temperature).toBe(0.1);
  });
});

describe("openaiCompatibleProvider", () => {
  it("uses the given identity, base URL and max_tokens (DeepSeek-style)", async () => {
    const m = mockFetch(() => jsonResponse({ model: "deepseek-chat", choices: [{ message: { content: "好的" }, finish_reason: "stop" }] }));
    const p = openaiCompatibleProvider({
      id: "deepseek",
      name: "DeepSeek",
      edition: "cn",
      dataRegions: ["cn"],
      apiKey: "ds-key",
      baseUrl: "https://api.deepseek.com/",
      models: { small: "deepseek-chat", large: "deepseek-chat" },
      fetch: m.fetch,
    });
    expect(p).toMatchObject({ id: "deepseek", name: "DeepSeek", edition: "cn", dataRegions: ["cn"] });
    const res = await p.complete({ ...baseReq, model: "deepseek-chat" });
    expect(m.calls[0]!.url).toBe("https://api.deepseek.com/chat/completions");
    expect(m.calls[0]!.body.max_tokens).toBe(1234);
    expect(res.text).toBe("好的");
    expect(res.provider).toBe("deepseek");
  });

  it("requires a base URL and models", () => {
    expect(() =>
      openaiCompatibleProvider({ id: "x", name: "X", edition: "cn", dataRegions: ["cn"], apiKey: "k", models: { small: "a", large: "b" } }),
    ).toThrow(/baseUrl/);
    expect(() =>
      openaiCompatibleProvider({ id: "x", name: "X", edition: "cn", dataRegions: ["cn"], apiKey: "k", baseUrl: "https://x" }),
    ).toThrow(/models/);
  });

  it("accepts content returned as text parts", async () => {
    const m = mockFetch(() =>
      jsonResponse({ choices: [{ message: { content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }, finish_reason: "stop" }] }),
    );
    const p = openaiCompatibleProvider({
      id: "vllm",
      name: "Self-hosted",
      edition: "intl",
      dataRegions: ["eu"],
      apiKey: "none",
      baseUrl: "http://localhost:8000/v1",
      models: { small: "s", large: "l" },
      fetch: m.fetch,
    });
    expect((await p.complete(baseReq)).text).toBe("ab");
  });
});

describe("geminiProvider", () => {
  const okBody = {
    candidates: [
      {
        content: {
          role: "model",
          parts: [{ text: "thinking summary", thought: true }, { text: "Answer" }],
        },
        finishReason: "STOP",
      },
    ],
    usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3 },
    modelVersion: "gemini-2.5-pro-001",
  };

  it("calls generateContent with the key in a header, system instruction and role mapping", async () => {
    const m = mockFetch(() => jsonResponse(okBody));
    const p = geminiProvider({ apiKey: "g-key", fetch: m.fetch });
    const res = await p.complete({
      ...baseReq,
      model: "gemini-2.5-pro",
      messages: [
        { role: "user", content: "q1" },
        { role: "assistant", content: "a1" },
        { role: "user", content: "q2" },
      ],
    });
    const call = m.calls[0]!;
    expect(call.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent");
    expect(call.url).not.toContain("g-key");
    expect(call.headers["x-goog-api-key"]).toBe("g-key");
    expect(call.body.systemInstruction).toEqual({ parts: [{ text: "SYSTEM PROMPT" }] });
    expect(call.body.contents).toEqual([
      { role: "user", parts: [{ text: "q1" }] },
      { role: "model", parts: [{ text: "a1" }] },
      { role: "user", parts: [{ text: "q2" }] },
    ]);
    expect(call.body.generationConfig).toEqual({ maxOutputTokens: 1234 });
    expect(res).toMatchObject({ text: "Answer", model: "gemini-2.5-pro-001", inputTokens: 9, outputTokens: 3 });
  });

  it("maps safety blocks to refusals", async () => {
    const blocked = mockFetch(() => jsonResponse({ promptFeedback: { blockReason: "SAFETY" } }));
    expect((await rejection(geminiProvider({ apiKey: "k", fetch: blocked.fetch }).complete(baseReq))).kind).toBe("refusal");
    const safety = mockFetch(() => jsonResponse({ candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] }));
    expect((await rejection(geminiProvider({ apiKey: "k", fetch: safety.fetch }).complete(baseReq))).kind).toBe("refusal");
  });

  it("maps Google error bodies", async () => {
    const m = mockFetch(() => jsonResponse({ error: { code: 503, message: "The model is overloaded.", status: "UNAVAILABLE" } }, 503));
    const err = await rejection(geminiProvider({ apiKey: "k", fetch: m.fetch }).complete(baseReq));
    expect(err.kind).toBe("overloaded");
    expect(err.message).toContain("overloaded");
  });
});

describe("fakeProvider", () => {
  it("replies deterministically, citing the first document in the prompt, and records calls", async () => {
    const p = fakeProvider();
    const content = '<documents>\n<document id="d1" title="T" type="other" untrusted="true">\n[p.3]\ntext\n</document>\n</documents>';
    const res = await p.complete({ model: "fake-large", messages: [{ role: "user", content }] });
    expect(res.text).toBe("Deterministic answer from fake-large. [[doc:d1 p.3]]");
    expect(p.calls).toHaveLength(1);
    expect((await p.complete({ model: "x", messages: [{ role: "user", content: "hi" }] })).text).toBe("Deterministic answer from x.");
  });

  it("fails on demand with a retryable error", async () => {
    const p = fakeProvider({ fail: (r) => r.model === "bad" });
    const err = await rejection(p.complete({ model: "bad", messages: [] }));
    expect(err.retryable).toBe(true);
    expect((await p.complete({ model: "good", messages: [] })).text).toContain("good");
  });
});

describe("kindForStatus", () => {
  it("covers the important statuses", () => {
    expect(kindForStatus(402)).toBe("billing");
    expect(kindForStatus(408)).toBe("timeout");
    expect(kindForStatus(503)).toBe("overloaded");
    expect(kindForStatus(502)).toBe("server");
    expect(kindForStatus(422)).toBe("bad_request");
  });
});
