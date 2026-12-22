import { describe, expect, it, vi } from "vitest";
import {
  AiInputError,
  AiProviderError,
  AiRouter,
  AllProvidersFailedError,
  fakeProvider,
  MemoryQuotaStore,
  QuotaExceededError,
  SensitiveConsentRequiredError,
  SensitiveDeviceOnlyError,
  type AiAttemptLog,
  type AiTask,
  type OnDeviceModel,
  type RouterOptions,
} from "../src/index.ts";
import { doc } from "./helpers.ts";

const askTask = (docs = [doc("d1", ["The policy renews on 2027-01-15.", "Premium: 420 EUR"])]): AiTask => ({
  kind: "ask",
  question: "When does the policy renew?",
  documents: docs,
  locale: "en",
});

function router(over: Partial<RouterOptions> = {}): AiRouter {
  return new AiRouter({ edition: "intl", providers: [fakeProvider()], quota: new MemoryQuotaStore(), ...over });
}

describe("AiRouter fallback", () => {
  it("falls back to the next provider and logs both attempts", async () => {
    const a = fakeProvider({ id: "a", fail: true });
    const b = fakeProvider({ id: "b" });
    const logs: AiAttemptLog[] = [];
    const r = router({ providers: [a, b], logger: (e) => logs.push(e) });
    const res = await r.run(askTask(), { accountId: "u1" });
    expect(res.provider).toBe("b");
    expect(a.calls).toHaveLength(1);
    expect(b.calls).toHaveLength(1);
    expect(logs.map((l) => [l.provider, l.ok])).toEqual([
      ["a", false],
      ["b", true],
    ]);
    expect(logs[0]!.error).toContain("simulated");
  });

  it("also falls back after non-retryable errors (bad key) and refusals", async () => {
    const auth = fakeProvider({ id: "auth", fail: true, failKind: "auth" });
    const refuse = fakeProvider({ id: "refuse", fail: true, failKind: "refusal" });
    const ok = fakeProvider({ id: "ok" });
    const res = await router({ providers: [auth, refuse, ok] }).run(askTask(), { accountId: "u" });
    expect(res.provider).toBe("ok");
  });

  it("respects the configured preference order", async () => {
    const a = fakeProvider({ id: "a" });
    const b = fakeProvider({ id: "b" });
    const res = await router({ providers: [a, b], order: ["b", "a"] }).run(askTask(), { accountId: "u" });
    expect(res.provider).toBe("b");
    expect(a.calls).toHaveLength(0);
  });

  it("prefers EU-processing providers for EU accounts, falling back to others", async () => {
    const us = fakeProvider({ id: "us", dataRegions: ["us"] });
    const eu = fakeProvider({ id: "eu", dataRegions: ["eu"] });
    const r = router({ providers: [us, eu], order: ["us", "eu"], preferDataRegion: "eu" });
    expect(r.providerOrder().map((p) => p.id)).toEqual(["eu", "us"]);
    expect((await r.run(askTask(), { accountId: "u" })).provider).toBe("eu");

    const euDown = fakeProvider({ id: "eu", dataRegions: ["eu"], fail: true });
    expect((await router({ providers: [us, euDown], preferDataRegion: "eu" }).run(askTask(), { accountId: "u" })).provider).toBe("us");
  });

  it("can require the data region (never leaves it)", async () => {
    const us = fakeProvider({ id: "us", dataRegions: ["us"] });
    const euDown = fakeProvider({ id: "eu", dataRegions: ["eu"], fail: true });
    const r = router({ providers: [us, euDown], preferDataRegion: "eu", requireDataRegion: true });
    await expect(r.run(askTask(), { accountId: "u" })).rejects.toBeInstanceOf(AllProvidersFailedError);
    expect(us.calls).toHaveLength(0);
  });

  it("only uses providers of its edition (CN edition never calls international vendors)", async () => {
    const intl = fakeProvider({ id: "intl", edition: "intl" });
    const cn = fakeProvider({ id: "cn", edition: "cn", dataRegions: ["cn"] });
    const r = router({ edition: "cn", providers: [intl, cn] });
    expect(r.providerOrder().map((p) => p.id)).toEqual(["cn"]);
    expect((await r.run(askTask(), { accountId: "u" })).provider).toBe("cn");
    expect(intl.calls).toHaveLength(0);
    expect(r.activeProviders()).toEqual([{ id: "cn", name: "Fake (deterministic)", dataRegions: ["cn"] }]);
  });

  it("throws AllProvidersFailedError with every attempt, and consumes no quota", async () => {
    const quota = new MemoryQuotaStore({ u: 10 });
    const r = router({ providers: [fakeProvider({ id: "a", fail: true }), fakeProvider({ id: "b", fail: true })], quota });
    const err = await r.run(askTask(), { accountId: "u" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AllProvidersFailedError);
    expect((err as AllProvidersFailedError).attempts.map((x) => x.provider)).toEqual(["a", "b"]);
    expect(await quota.remaining("u")).toBe(10);
  });

  it("with no provider for the edition fails clearly", async () => {
    const err = await router({ edition: "cn", providers: [fakeProvider()] })
      .run(askTask(), { accountId: "u" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AllProvidersFailedError);
    expect((err as AllProvidersFailedError).attempts).toEqual([]);
  });

  it("stops immediately when the caller aborts (no fallback, no charge)", async () => {
    const ac = new AbortController();
    const quota = new MemoryQuotaStore({ u: 10 });
    const first = fakeProvider({
      id: "first",
      reply: () => {
        ac.abort();
        throw new AiProviderError("first", "aborted", "cancelled");
      },
    });
    const second = fakeProvider({ id: "second" });
    await expect(router({ providers: [first, second], quota }).run(askTask(), { accountId: "u", signal: ac.signal })).rejects.toMatchObject({
      kind: "aborted",
    });
    expect(second.calls).toHaveLength(0);
    expect(await quota.remaining("u")).toBe(10);
  });

  it("tries a recently failed provider last until its cooldown ends", async () => {
    let now = 1_000_000;
    let aDown = true;
    const a = fakeProvider({ id: "a", fail: () => aDown });
    const b = fakeProvider({ id: "b" });
    const r = router({ providers: [a, b], now: () => now, cooldownMs: { retryable: 30_000 } });
    await r.run(askTask(), { accountId: "u" });
    expect(r.providerOrder().map((p) => p.id)).toEqual(["b", "a"]);
    await r.run(askTask(), { accountId: "u" });
    expect(a.calls).toHaveLength(1); // skipped the second time
    now += 31_000;
    aDown = false;
    expect(r.providerOrder().map((p) => p.id)).toEqual(["a", "b"]);
    expect((await r.run(askTask(), { accountId: "u" })).provider).toBe("a");
  });

  it("uses the small model with low effort for small tasks and the large model for Q&A", async () => {
    const p = fakeProvider({ reply: () => '{"type":"receipt","confidence":0.9}' });
    const r = router({ providers: [p] });
    await r.run({ kind: "classify", text: "COSTCO WHOLESALE total 83.20" }, { accountId: "u" });
    await r.run(askTask(), { accountId: "u" });
    expect(p.calls[0]!.model).toBe("fake-small");
    expect(p.calls[0]!.effort).toBe("low");
    expect(p.calls[1]!.model).toBe("fake-large");
    expect(p.calls[1]!.effort).toBeUndefined();
  });
});

describe("AiRouter quota (§8.3)", () => {
  it("checks the quota BEFORE calling the model", async () => {
    const p = fakeProvider();
    const quota = new MemoryQuotaStore({ u: 1 });
    const task = askTask([doc("d1", ["renews 2027-01-15", "renewal premium", "renewal terms"])]);
    const err = await router({ providers: [p], quota }).run(task, { accountId: "u" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QuotaExceededError);
    expect(err).toMatchObject({ needed: 3, remaining: 1 });
    expect(p.calls).toHaveLength(0);
  });

  it("consumes the billed pages AFTER success", async () => {
    const quota = new MemoryQuotaStore({ u: 50 });
    const res = await router({ quota }).run(askTask(), { accountId: "u" });
    expect(res.pagesUsed).toBe(2);
    expect(await quota.remaining("u")).toBe(48);
    expect(quota.usedBy("u")).toBe(2);
  });

  it("does not charge when the model call fails", async () => {
    const quota = new MemoryQuotaStore({ u: 50 });
    await expect(router({ quota, providers: [fakeProvider({ fail: true })] }).run(askTask(), { accountId: "u" })).rejects.toThrow();
    expect(await quota.remaining("u")).toBe(50);
  });

  it("treats null as unlimited (self-host)", async () => {
    const quota = new MemoryQuotaStore({ u: null });
    const res = await router({ quota }).run(askTask(), { accountId: "u" });
    expect(res.pagesUsed).toBe(2);
    expect(await quota.remaining("u")).toBeNull();
  });

  it("bills only the pages actually read for a library-wide question", async () => {
    const quota = new MemoryQuotaStore({ u: 100 });
    const p = fakeProvider();
    const library = Array.from({ length: 30 }, (_, i) =>
      doc(`d${i}`, [`Grocery receipt number ${i}`, `Thank you for shopping ${i}`], { title: `Receipt ${i}` }),
    );
    library.push(doc("car", ["Car insurance policy", "The car insurance renews on 2027-01-15"], { title: "Car insurance" }));
    const res = await router({ quota, providers: [p], selection: { maxPages: 5 } }).run(
      { kind: "ask", question: "When does my car insurance renew?", documents: library },
      { accountId: "u" },
    );
    expect(res.pagesUsed).toBeLessThanOrEqual(5);
    expect(res.pagesUsed).toBeGreaterThanOrEqual(1);
    expect(await quota.remaining("u")).toBe(100 - res.pagesUsed);
    expect(res.documentsUsed?.[0]?.id).toBe("car");
    expect(p.calls[0]!.messages[0]!.content).toContain("renews on 2027-01-15");
    expect(p.calls[0]!.messages[0]!.content).not.toContain("Grocery receipt number 7");
  });

  it("answers NOT_FOUND without calling a model or charging when the scope has no text", async () => {
    const p = fakeProvider();
    const quota = new MemoryQuotaStore({ u: 5 });
    const res = await router({ providers: [p], quota }).run(askTask([doc("blank", ["   ", ""])]), { accountId: "u" });
    expect(res).toMatchObject({ notFound: true, pagesUsed: 0, provider: "none" });
    expect(p.calls).toHaveLength(0);
    expect(await quota.remaining("u")).toBe(5);
    await expect(
      router({ providers: [p] }).run({ kind: "translate", document: doc("blank", [" "]), targetLanguage: "fr" }, { accountId: "u" }),
    ).rejects.toBeInstanceOf(AiInputError);
  });
});

describe("AiRouter sensitive documents (§8.17, §14.5)", () => {
  const passport = doc("pp", ["PASSPORT P<USADOE<<JOHN", "Expiry 2030-01-01"], { type: "passport", sensitive: true });
  const sensitiveAsk: AiTask = { kind: "ask", question: "When does my passport expire?", documents: [passport] };

  it("requires consent before sending sensitive documents to cloud AI", async () => {
    const p = fakeProvider();
    const err = await router({ providers: [p] }).run(sensitiveAsk, { accountId: "u" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SensitiveConsentRequiredError);
    expect((err as SensitiveConsentRequiredError).documentIds).toEqual(["pp"]);
    expect(p.calls).toHaveLength(0);

    const ok = await router({ providers: [p] }).run(sensitiveAsk, { accountId: "u", consentSensitive: true });
    expect(ok.provider).toBe("fake");
  });

  it("device_only: runs on the device when it can, otherwise refuses even with consent", async () => {
    const p = fakeProvider();
    const cannot: OnDeviceModel = { canHandle: () => false, run: vi.fn() };
    const err = await router({ providers: [p], onDevice: cannot, sensitivePolicy: "device_only" })
      .run(sensitiveAsk, { accountId: "u", consentSensitive: true })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SensitiveDeviceOnlyError);
    expect(p.calls).toHaveLength(0);

    const can: OnDeviceModel = { id: "apple-fm", canHandle: () => true, run: async () => "Expires 2030-01-01 [[doc:pp p.2]]" };
    const res = await router({ providers: [p], onDevice: can, sensitivePolicy: "device_only" }).run(sensitiveAsk, { accountId: "u" });
    expect(res).toMatchObject({ provider: "on_device", model: "apple-fm", tier: "on_device", pagesUsed: 0 });
    expect(res.citations).toEqual([{ documentId: "pp", title: passport.title, page: 2, quote: "Expiry 2030-01-01" }]);
    expect(p.calls).toHaveLength(0);
  });

  it("sensitive documents can be handled on the device without asking (nothing leaves it)", async () => {
    const can: OnDeviceModel = { canHandle: () => true, run: async () => "ok" };
    const res = await router({ onDevice: can }).run(sensitiveAsk, { accountId: "u" });
    expect(res.provider).toBe("on_device");
  });
});

describe("AiRouter on-device path", () => {
  it("uses the on-device model when capable: no quota check, no charge", async () => {
    const quota = new MemoryQuotaStore({ u: 0 });
    const p = fakeProvider();
    const onDevice: OnDeviceModel = { canHandle: (t) => t.kind === "summarize", run: async () => "- short summary" };
    const r = router({ providers: [p], quota, onDevice });
    const res = await r.run({ kind: "summarize", documents: [doc("d", ["a", "b"])], length: "short" }, { accountId: "u" });
    expect(res).toMatchObject({ provider: "on_device", tier: "on_device", pagesUsed: 0, text: "- short summary", aiGenerated: true });
    expect(p.calls).toHaveLength(0);
    // Not capable → cloud → quota (0 left) applies.
    await expect(r.run(askTask(), { accountId: "u" })).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it("skipOnDevice forces the cloud path", async () => {
    const onDevice: OnDeviceModel = { canHandle: () => true, run: async () => "device" };
    const res = await router({ onDevice }).run(askTask(), { accountId: "u", skipOnDevice: true });
    expect(res.provider).toBe("fake");
  });
});

describe("AiRouter results", () => {
  it("returns citations, the AI-generated flag and the pages read", async () => {
    const p = fakeProvider({ reply: () => "It renews on 2027-01-15 [[doc:d1 p.1]]. The premium is 420 EUR [[doc:d1 p.2]]." });
    const res = await router({ providers: [p] }).run(askTask(), { accountId: "u" });
    expect(res.text).toBe("It renews on 2027-01-15 [1]. The premium is 420 EUR [2].");
    expect(res.citations.map((c) => [c.documentId, c.page])).toEqual([
      ["d1", 1],
      ["d1", 2],
    ]);
    expect(res.aiGenerated).toBe(true);
    expect(res.notFound).toBe(false);
    expect(res.documentsUsed).toEqual([{ id: "d1", pages: [1, 2] }]);
    expect(res.warnings).toBeUndefined();
  });

  it("NOT_FOUND → notFound true with the model's explanation", async () => {
    const p = fakeProvider({ reply: () => "NOT_FOUND\nThe documents don't mention a cancellation fee." });
    const res = await router({ providers: [p] }).run(askTask(), { accountId: "u" });
    expect(res.notFound).toBe(true);
    expect(res.text).toBe("The documents don't mention a cancellation fee.");
    expect(res.citations).toEqual([]);
    expect(res.pagesUsed).toBe(2);
  });

  it("drops hallucinated citations and warns", async () => {
    const p = fakeProvider({ reply: () => "Renews 2027-01-15 [[doc:d1 p.9]] [[doc:other p.1]]." });
    const res = await router({ providers: [p] }).run(askTask(), { accountId: "u" });
    expect(res.citations).toEqual([]);
    expect(res.text).toBe("Renews 2027-01-15.");
    expect(res.warnings).toEqual(["citations_dropped", "no_citations"]);
  });

  it("does not treat a translation's text as citations or NOT_FOUND", async () => {
    const p = fakeProvider({ reply: () => "[p.1]\nNOT_FOUND est un mot.\n[p.2]\nBonjour" });
    const res = await router({ providers: [p] }).run(
      { kind: "translate", document: doc("d", ["NOT_FOUND is a word.", "Hello"]), targetLanguage: "fr" },
      { accountId: "u" },
    );
    expect(res.text).toBe("[p.1]\nNOT_FOUND est un mot.\n[p.2]\nBonjour");
    expect(res.notFound).toBe(false);
    expect(res.pagesUsed).toBe(2);
  });
});

describe("AiRouter.estimate", () => {
  it("shows pages and remaining quota before running", async () => {
    const r = router({ quota: new MemoryQuotaStore({ u: 38 }) });
    const e = await r.estimate(
      { kind: "translate", document: doc("d", Array.from({ length: 12 }, (_, i) => `page ${i}`)), targetLanguage: "ja" },
      { accountId: "u" },
    );
    expect(e).toMatchObject({ pages: 12, remainingThisMonth: 38, needsSensitiveConsent: false, onDevicePossible: false, tier: "large" });
  });

  it("flags sensitive consent, device-only blocking and on-device runs", async () => {
    const pass = doc("pp", ["passport"], { sensitive: true, type: "passport" });
    const task: AiTask = { kind: "summarize", documents: [pass] };
    expect(await router().estimate(task, { accountId: "u" })).toMatchObject({
      needsSensitiveConsent: true,
      deviceOnlyBlocked: false,
      sensitiveDocumentIds: ["pp"],
      pages: 1,
    });
    expect(await router({ sensitivePolicy: "device_only" }).estimate(task, { accountId: "u" })).toMatchObject({
      needsSensitiveConsent: false,
      deviceOnlyBlocked: true,
    });
    const onDevice: OnDeviceModel = { canHandle: () => true, run: async () => "" };
    expect(await router({ onDevice }).estimate(task, { accountId: "u" })).toMatchObject({
      pages: 0,
      needsSensitiveConsent: false,
      onDevicePossible: true,
      tier: "on_device",
    });
  });

  it("matches what run() bills", async () => {
    const quota = new MemoryQuotaStore({ u: 100 });
    const r = router({ quota, selection: { maxPages: 3 } });
    const docs = Array.from({ length: 10 }, (_, i) => doc(`d${i}`, [`water bill ${i} amount due`, `page two ${i}`]));
    const task: AiTask = { kind: "ask", question: "How much is the water bill amount due?", documents: docs };
    const e = await r.estimate(task, { accountId: "u" });
    const res = await r.run(task, { accountId: "u" });
    expect(res.pagesUsed).toBe(e.pages);
    expect(e.pages).toBe(3);
  });
});
