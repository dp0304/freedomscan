import { AiProviderError, kindForStatus } from "./errors.ts";
import type { FetchLike } from "./types.ts";

export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_TOKENS = 16_000;

export function resolveFetch(f?: FetchLike): FetchLike {
  if (f) return f;
  if (typeof globalThis.fetch !== "function") throw new Error("@freedomscan/ai: no fetch available; pass `fetch`");
  return globalThis.fetch.bind(globalThis);
}

export function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Seconds or HTTP-date → milliseconds (bounded to 10 minutes). */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  let ms: number;
  if (Number.isFinite(secs)) ms = secs * 1000;
  else {
    const at = Date.parse(value);
    if (Number.isNaN(at)) return undefined;
    ms = at - now;
  }
  if (!(ms > 0)) return undefined;
  return Math.min(ms, 600_000);
}

/** Best-effort error message from a provider error body; never echoes request data. */
function errorMessageFrom(bodyText: string): string | undefined {
  try {
    const j = JSON.parse(bodyText) as unknown;
    if (j && typeof j === "object") {
      const o = j as Record<string, unknown>;
      const err = o.error;
      if (err && typeof err === "object") {
        const m = (err as Record<string, unknown>).message;
        if (typeof m === "string") return m;
      }
      if (typeof err === "string") return err;
      if (typeof o.message === "string") return o.message;
    }
    if (Array.isArray(j) && j[0] && typeof j[0] === "object") {
      // Gemini sometimes wraps errors in an array.
      return errorMessageFrom(JSON.stringify(j[0]));
    }
  } catch {
    /* not JSON */
  }
  const t = bodyText.trim();
  return t ? t : undefined;
}

export function clip(s: string, n = 300): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

export interface PostJsonOptions {
  provider: string;
  fetch: FetchLike;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * POST JSON and parse a JSON response. Every failure becomes an `AiProviderError`:
 * caller abort → "aborted" (never retried), our timeout → "timeout", connection problems →
 * "network", HTTP errors → by status, unparseable bodies → "invalid_response".
 */
export async function postJson(o: PostJsonOptions): Promise<unknown> {
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (o.signal?.aborted) throw new AiProviderError(o.provider, "aborted", "Request was cancelled");
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;

  const fail = (e: unknown): never => {
    if (o.signal?.aborted) throw new AiProviderError(o.provider, "aborted", "Request was cancelled", { cause: e });
    if (timeout.aborted) {
      throw new AiProviderError(o.provider, "timeout", `${o.provider}: no response within ${timeoutMs} ms`, { cause: e });
    }
    const msg = e instanceof Error ? e.message : String(e);
    throw new AiProviderError(o.provider, "network", `${o.provider}: network error (${clip(msg, 120)})`, { cause: e });
  };

  let res: Response;
  try {
    res = await o.fetch(o.url, { method: "POST", headers: o.headers, body: JSON.stringify(o.body), signal });
  } catch (e) {
    return fail(e);
  }

  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    return fail(e);
  }

  if (!res.ok) {
    const kind = kindForStatus(res.status);
    const detail = errorMessageFrom(text);
    throw new AiProviderError(o.provider, kind, `${o.provider}: HTTP ${res.status}${detail ? ` – ${clip(detail)}` : ""}`, {
      status: res.status,
      retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
    });
  }

  try {
    return JSON.parse(text) as unknown;
  } catch (e) {
    throw new AiProviderError(o.provider, "invalid_response", `${o.provider}: response is not valid JSON`, {
      status: res.status,
      cause: e,
    });
  }
}

/** Tiny helpers for reading untyped JSON safely. */
export function obj(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}
export function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
export function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}
export function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
