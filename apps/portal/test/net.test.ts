import { buildPath, splitRouteKey, type RouteKey } from "@freedomscan/schema";
import { describe, expect, it, vi } from "vitest";
import { closedKindOf, codeForStatus, isRetryable, parseRetryAfter, PortalError } from "../src/api/errors.ts";
import { createHttpApi, routeRequest, type PublicRouteKey } from "../src/api/http.ts";
import { backoffDelay, withRetry } from "../src/api/retry.ts";
import { readEnv, served } from "../src/env.ts";
import { matchRoute } from "../src/routes.ts";
import { fakeUpload } from "./helpers.tsx";

describe("routes", () => {
  it("matches the three public link kinds", () => {
    expect(matchRoute("/r/abc_DEF-123")).toEqual({ kind: "inbox", token: "abc_DEF-123" });
    expect(matchRoute("/s/tok/")).toEqual({ kind: "share", token: "tok" });
    expect(matchRoute("/h/ho_1")).toEqual({ kind: "handoff", id: "ho_1" });
    expect(matchRoute("/")).toEqual({ kind: "home" });
    expect(matchRoute("/portal/r/abc", "/portal/")).toEqual({ kind: "inbox", token: "abc" });
  });

  it("rejects anything that is not a plain token", () => {
    for (const p of ["/r/", "/r/a b", "/r/..%2f", "/s/a/b", "/x/abc", `/r/${"a".repeat(129)}`]) {
      expect(matchRoute(p).kind).toBe("not_found");
    }
  });
});

describe("env", () => {
  it("runs the demo when no API is configured", () => {
    expect(readEnv({}, "")).toMatchObject({ demo: true, edition: "intl", apiBaseUrl: null });
  });
  it("uses the API, with ?demo=1 as an opt-in that a deployment can disable", () => {
    const api = { VITE_API_BASE_URL: "https://api.example.com" };
    expect(readEnv(api, "").demo).toBe(false);
    expect(readEnv(api, "?demo=1").demo).toBe(true);
    expect(readEnv({ ...api, VITE_DISABLE_DEMO: "true" }, "?demo=1").demo).toBe(false);
  });
  it("asks the server it comes from when it was built for that, and doesn't show our privacy policy there", () => {
    expect(readEnv({ VITE_API_BASE_URL: "/" }, "", "http://nas.local:8787")).toMatchObject({ apiBaseUrl: "http://nas.local:8787", demo: false, privacyUrl: null });
    expect(readEnv({ VITE_API_BASE_URL: "/", VITE_PRIVACY_URL: "https://example.org/privacy" }, "", "http://nas.local:8787").privacyUrl).toBe("https://example.org/privacy");
    expect(readEnv({ VITE_API_BASE_URL: "https://api.example.com", VITE_SITE_URL: "https://example.org/" }, "")).toMatchObject({ siteUrl: "https://example.org", privacyUrl: "https://example.org/privacy" });
  });
  it("leads nowhere as long as nobody has said where", () => {
    for (const raw of [{}, { VITE_API_BASE_URL: "https://api.example.com" }, { VITE_API_BASE_URL: "https://api.example.com", VITE_REGION: "intl-eu" }]) {
      expect(readEnv(raw, "")).toMatchObject({ siteUrl: null, privacyUrl: null });
    }
  });
  it("shows the privacy policy of the people whose server sends the page, whatever the build says", () => {
    const page = (head: string) => served(new DOMParser().parseFromString(`<!doctype html><html><head>${head}</head><body></body></html>`, "text/html"));
    const theirs = page('<meta name="freedomscan:privacy" content="https://example.org/privacy?lang=de&amp;v=2" />');
    for (const raw of [{ VITE_API_BASE_URL: "/" }, { VITE_API_BASE_URL: "/", VITE_PRIVACY_URL: "https://build.example/privacy" }]) {
      expect(readEnv(raw, "", "http://nas.local:8787", theirs).privacyUrl).toBe("https://example.org/privacy?lang=de&v=2");
    }
    for (const head of ["", '<meta name="freedomscan:privacy" content="" />', '<meta name="freedomscan:privacy" content="javascript:alert(1)" />']) {
      expect(readEnv({ VITE_API_BASE_URL: "/" }, "", "http://nas.local:8787", page(head)).privacyUrl).toBeNull();
    }
  });
  it("selects the CN edition from the build, or from ?region=cn only in the demo", () => {
    expect(readEnv({ VITE_API_BASE_URL: "https://api.example.cn", VITE_REGION: "cn", VITE_ICP_NUMBER: "京ICP备00000000号" }, "")).toMatchObject({
      edition: "cn",
      siteUrl: null,
      icpNumber: "京ICP备00000000号",
    });
    expect(readEnv({ VITE_API_BASE_URL: "https://api.example.com" }, "?region=cn").edition).toBe("intl");
    expect(readEnv({}, "?region=cn").edition).toBe("cn");
  });
});

describe("errors", () => {
  it("maps HTTP status to API error codes", () => {
    expect([400, 401, 402, 403, 404, 409, 410, 413, 429, 500, 503].map(codeForStatus)).toEqual([
      "validation", "unauthorized", "payment_required", "forbidden", "not_found", "conflict", "gone", "validation", "rate_limited", "internal", "internal",
    ]);
  });
  it("retries only transient failures", () => {
    expect(isRetryable(new PortalError("network", "x"))).toBe(true);
    expect(isRetryable(new PortalError("internal", "x", { status: 503 }))).toBe(true);
    expect(isRetryable(new PortalError("rate_limited", "x", { status: 429 }))).toBe(true);
    expect(isRetryable(new PortalError("validation", "x", { status: 400 }))).toBe(false);
    expect(isRetryable(new PortalError("gone", "x", { status: 410 }))).toBe(false);
    expect(isRetryable(new PortalError("aborted", "x"))).toBe(false);
  });
  it("turns closed links into friendly kinds", () => {
    expect(closedKindOf(new PortalError("gone", "x"))).toBe("expired");
    expect(closedKindOf(new PortalError("quota_exceeded", "x"))).toBe("full");
    expect(closedKindOf(new PortalError("not_found", "x"))).toBe("not_found");
    expect(closedKindOf(new PortalError("network", "x"))).toBeNull();
  });
  it("parses Retry-After as seconds or a date", () => {
    expect(parseRetryAfter("3")).toBe(3000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(parseRetryAfter("soon")).toBeUndefined();
  });
});

describe("withRetry", () => {
  it("backs off between attempts and stops at the first success", async () => {
    const waits: number[] = [];
    const fn = vi.fn<(n: number) => Promise<string>>().mockRejectedValueOnce(new PortalError("network", "x")).mockResolvedValue("ok");
    const v = await withRetry(fn, { attempts: 3, baseMs: 100, maxMs: 1000, waitForOnline: false, random: () => 1, sleep: async (ms) => void waits.push(ms) });
    expect(v).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([100]);
  });
  it("honours Retry-After and gives up after the attempt budget", async () => {
    const waits: number[] = [];
    const err = new PortalError("rate_limited", "slow down", { status: 429, retryAfterMs: 2500 });
    const fn = vi.fn<() => Promise<never>>().mockRejectedValue(err);
    await expect(withRetry(fn, { attempts: 2, baseMs: 100, maxMs: 1000, waitForOnline: false, sleep: async (ms) => void waits.push(ms) })).rejects.toBe(err);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(waits[0]).toBeGreaterThanOrEqual(2500);
  });
  it("does not retry permanent errors", async () => {
    const fn = vi.fn<() => Promise<never>>().mockRejectedValue(new PortalError("forbidden", "no", { status: 403 }));
    await expect(withRetry(fn, { attempts: 5, baseMs: 1, maxMs: 1, waitForOnline: false, sleep: async () => undefined })).rejects.toMatchObject({ code: "forbidden" });
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("keeps jittered delays within bounds", () => {
    expect(backoffDelay(0, 1000, 15000, () => 0)).toBe(500);
    expect(backoffDelay(10, 1000, 15000, () => 1)).toBe(15000);
  });
});

describe("HTTP client", () => {
  it("builds every public route exactly like the shared schema", () => {
    const keys = [
      "GET /v1/public/share/:token",
      "POST /v1/public/share/:token/unlock",
      "POST /v1/public/share/:token/report",
      "GET /v1/public/inbox/:token",
      "POST /v1/public/inbox/:token/verify/start",
      "POST /v1/public/inbox/:token/submissions",
      "POST /v1/public/inbox/:token/submissions/:submissionId/files",
      "POST /v1/public/inbox/:token/submissions/:submissionId/submit",
      "GET /v1/public/handoff/:id",
      "POST /v1/public/handoff/:id/files",
      "POST /v1/public/handoff/:id/done",
    ] as const satisfies readonly PublicRouteKey[];
    for (const key of keys) {
      const params = { token: "tok", submissionId: "sub", id: "h1" };
      const { method, path } = splitRouteKey(key as RouteKey);
      expect(routeRequest(key, params)).toEqual({ method, path: buildPath(path, params) });
    }
  });

  function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
  }

  it("calls the API without cookies and decodes JSON", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse(200, { valid: true, expiresAt: "2026-12-22T00:00:00Z" }));
    const api = createHttpApi({ baseUrl: "https://api.example.com/", fetch: fetchMock as unknown as typeof fetch });
    await expect(api.getHandoff("h 1")).resolves.toEqual({ valid: true, expiresAt: "2026-12-22T00:00:00Z" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example.com/v1/public/handoff/h%201");
    expect(init?.credentials).toBe("omit");
    expect(init?.method).toBe("GET");
  });

  it("turns API errors into typed errors, including Retry-After", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(429, { error: { code: "rate_limited", message: "Too many" } }, { "Retry-After": "7" }));
    const api = createHttpApi({ baseUrl: "https://api.example.com", fetch: fetchMock as unknown as typeof fetch });
    await expect(api.getShare("tok")).rejects.toMatchObject({ code: "rate_limited", status: 429, retryAfterMs: 7000 });

    const gone = createHttpApi({ baseUrl: "https://api.example.com", fetch: (async () => new Response("<html>", { status: 410 })) as unknown as typeof fetch });
    await expect(gone.getInbox("tok")).rejects.toMatchObject({ code: "gone", status: 410 });

    const offline = createHttpApi({ baseUrl: "https://api.example.com", fetch: (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch });
    await expect(offline.getInbox("tok")).rejects.toMatchObject({ code: "network" });
  });

  it("uploads multipart files with the upload token (fetch fallback when XHR is unavailable)", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse(201, { id: "sub", inboxLinkId: "i", senderName: "Ann", verified: false, files: [], status: "uploading", createdAt: "2026-12-21T00:00:00Z" }),
    );
    const api = createHttpApi({ baseUrl: "https://api.example.com", fetch: fetchMock as unknown as typeof fetch, createXhr: () => null });
    await api.uploadSubmissionFile("tok", "sub", "upl_secret", "id_card", fakeUpload("ID card"));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example.com/v1/public/inbox/tok/submissions/sub/files");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("X-Upload-Token")).toBe("upl_secret");
    const form = init?.body as FormData;
    expect(form.get("itemId")).toBe("id_card");
    expect((form.get("file") as File).name).toBe("ID card.pdf");
  });
});
