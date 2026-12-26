import { AiProviderError, readFailure } from "./errors.ts";
import { EventParser, Utf8Decoder } from "./stream.ts";
import type { FetchLike } from "./types.ts";

/**
 * HTTP without Node and without newer web APIs: Hermes may lack `AbortSignal.timeout`/`any` and
 * `TextDecoder`, and React Native's own `fetch` has no streaming body.
 */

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

/** Longest wait we believe: free plans say "come back tomorrow". */
const DAY_MS = 86_400_000;

/** Seconds or HTTP-date → milliseconds. */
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
  return Math.min(ms, DAY_MS);
}

export function clip(s: string, n = 300): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

/** Remove the key from anything that may be shown or logged. */
export function redact(text: string, secret: string | undefined): string {
  return secret && secret.length >= 4 ? text.split(secret).join("•••") : text;
}

export interface RequestOptions {
  provider: string;
  fetch: FetchLike;
  url: string;
  method?: "GET" | "POST";
  headers: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
  /** Give up when nothing arrives for this long. */
  timeoutMs?: number;
  /**
   * The same for the first byte. Longer for streams: a model may think first, and a `fetch` that
   * cannot stream only answers when everything is there.
   */
  firstByteMs?: number;
  /** Called with every piece of a successful body (once with all of it when `fetch` cannot stream). */
  onPiece?: (text: string) => void;
  /** Never shown in messages. */
  secret?: string;
}

/**
 * One request; resolves with the body. Every failure becomes an `AiProviderError`: caller abort →
 * "aborted" (never retried), our timeout → "timeout", connection problems → "network", HTTP errors
 * by status and content.
 */
export async function request(o: RequestOptions): Promise<string> {
  const idle = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cancelled = (cause?: unknown) => new AiProviderError(o.provider, "aborted", "Request was cancelled", { cause });
  if (o.signal?.aborted) throw cancelled();

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waited = 0;
  let giveUp: (e: AiProviderError) => void = () => {};
  // Raced against every wait: some `fetch` implementations do not reject when their signal fires.
  const stopped = new Promise<never>((_, reject) => {
    giveUp = reject;
  });
  stopped.catch(() => {});
  const arm = (ms: number): void => {
    clearTimeout(timer);
    waited = ms;
    timer = setTimeout(() => {
      giveUp(new AiProviderError(o.provider, "timeout", `${o.provider}: no response within ${waited} ms`));
      controller.abort();
    }, ms);
  };
  const onAbort = (): void => {
    giveUp(cancelled(o.signal?.reason));
    controller.abort();
  };
  o.signal?.addEventListener("abort", onAbort);

  const wait = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await Promise.race([p, stopped]);
    } catch (e) {
      if (e instanceof AiProviderError) throw e;
      if (o.signal?.aborted) throw cancelled(e);
      const msg = e instanceof Error ? e.message : String(e);
      throw new AiProviderError(o.provider, "network", `${o.provider}: network error (${clip(redact(msg, o.secret), 120)})`, { cause: e });
    }
  };

  try {
    arm(o.firstByteMs ?? idle);
    const res = await wait(
      // `async` so that a synchronous throw (bad header characters) is handled like a rejection.
      (async () =>
        o.fetch(o.url, {
          method: o.method ?? "POST",
          headers: o.headers,
          ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
          signal: controller.signal,
        }))(),
    );
    if (!res.ok) {
      const text = await wait(res.text());
      throw failure(o, res.status, text, res.headers);
    }
    const reader = o.onPiece && res.body && typeof res.body.getReader === "function" ? res.body.getReader() : null;
    if (!reader) {
      const text = await wait(res.text());
      o.onPiece?.(text);
      return text;
    }
    const decoder = new Utf8Decoder();
    const parts: string[] = [];
    try {
      for (;;) {
        arm(idle);
        const { done, value } = await wait(reader.read());
        const piece = done ? decoder.end() : decoder.push(value);
        if (piece) {
          parts.push(piece);
          o.onPiece!(piece);
        }
        if (done) return parts.join("");
      }
    } catch (e) {
      // Close the connection; the answer is not wanted any more.
      void Promise.resolve(reader.cancel()).catch(() => {});
      throw e;
    }
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
  }
}

function failure(o: RequestOptions, status: number, text: string, headers: Headers | undefined): AiProviderError {
  const f = readFailure(status, text);
  const ms = Number(headers?.get("retry-after-ms") ?? "");
  const detail = f.detail ? redact(clip(f.detail), o.secret) : undefined;
  return new AiProviderError(o.provider, f.kind, `${o.provider}: HTTP ${status}${detail ? ` – ${detail}` : ""}`, {
    status,
    detail,
    code: f.code,
    retryAfterMs: ms > 0 ? Math.min(ms, DAY_MS) : parseRetryAfter(headers?.get("retry-after") ?? null),
  });
}

/** Request a JSON body. Unparseable bodies → "invalid_response". */
export async function requestJson(o: Omit<RequestOptions, "onPiece">): Promise<unknown> {
  const text = await request(o);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw notJson(o.provider, text);
  }
}

/** "html" = a web page answered, so the address is wrong (or a Wi-Fi login page is in the way). */
function notJson(provider: string, text: string): AiProviderError {
  const start = text.trim();
  return new AiProviderError(provider, "invalid_response", `${provider}: response is not valid JSON (${clip(start, 80)})`, { status: 200, ...(start.startsWith("<") ? { code: "html" } : {}) });
}

/** Request a stream; `onEvent` gets each JSON event as it arrives. */
export async function requestEvents(o: Omit<RequestOptions, "onPiece">, onEvent: (data: unknown) => void): Promise<void> {
  const parser = new EventParser((data) => {
    // An error can come after HTTP 200, when the stream has already begun.
    const error = obj(data)?.error;
    if (error) throw failure(o, num(obj(error)?.code) ?? 200, JSON.stringify(data), undefined);
    onEvent(data);
  });
  const text = await request({ ...o, onPiece: (piece) => parser.push(piece) });
  if (!parser.end()) throw notJson(o.provider, text);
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
