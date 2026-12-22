/**
 * Small fetch wrapper shared by all HTTP providers:
 * - network failure → SyncError("offline"); HTTP status → typed SyncError (provider may refine);
 * - bounded retries for 429 / 5xx with Retry-After and exponential backoff (idempotent requests
 *   only, except 429 which means "not processed");
 * - optional per-request timeout; injectable fetch + sleep for tests.
 */
import { SyncError, codeForStatus, isNetworkFailure, parseRetryAfter } from "./errors.ts";
import type { FetchLike } from "./types.ts";
import { toArrayBuffer } from "./util/bytes.ts";

export interface HttpOptions {
  /** Injected fetch (tests, RN polyfills). Defaults to globalThis.fetch. */
  fetch?: FetchLike;
  /** Retries for transient failures (default 2). */
  retries?: number;
  /** First backoff delay in ms (default 500, doubles each retry). */
  baseDelayMs?: number;
  /** Longest Retry-After we are willing to wait inline (default 20 s); longer → rate_limited error. */
  maxRetryAfterMs?: number;
  /** Per-request timeout in ms (default none). */
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Turns a non-OK response into a SyncError (return null to use the generic status mapping). */
export type ErrorMapper = (res: Response, bodyText: string) => SyncError | null;

export interface HttpRequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: Uint8Array | string | null;
  /** Statuses treated as success besides 2xx (e.g. 404 for stat, 405 for MKCOL on existing). */
  okStatuses?: number[];
  /** Safe to retry on 5xx (GET/HEAD/PROPFIND and idempotent PUTs). Default: GET/HEAD/PROPFIND. */
  idempotent?: boolean;
  /** Skip the provider's auth header (e.g. pre-signed download URLs). */
  noAuth?: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class HttpClient {
  private readonly fetchImpl: FetchLike;
  private readonly retries: number;
  private readonly baseDelayMs: number;
  private readonly maxRetryAfterMs: number;
  private readonly timeoutMs: number | undefined;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    opts: HttpOptions & {
      label: string;
      mapError?: ErrorMapper;
      /** Adds auth headers; called for every attempt (so refreshed tokens are picked up). */
      authorize?: (headers: Record<string, string>, url: string) => void | Promise<void>;
    },
  ) {
    const f = opts.fetch ?? (globalThis.fetch as FetchLike | undefined);
    if (!f) throw new SyncError("unsupported", "fetch is not available; pass opts.fetch");
    this.fetchImpl = f;
    this.retries = opts.retries ?? 2;
    this.baseDelayMs = opts.baseDelayMs ?? 500;
    this.maxRetryAfterMs = opts.maxRetryAfterMs ?? 20_000;
    this.timeoutMs = opts.timeoutMs;
    this.sleep = opts.sleep ?? defaultSleep;
    this.label = opts.label;
    this.mapError = opts.mapError;
    this.authorize = opts.authorize;
  }

  readonly label: string;
  private readonly mapError?: ErrorMapper;
  private readonly authorize?: (headers: Record<string, string>, url: string) => void | Promise<void>;

  async request(url: string, init: HttpRequestInit = {}): Promise<Response> {
    const method = (init.method ?? "GET").toUpperCase();
    const idempotent = init.idempotent ?? (method === "GET" || method === "HEAD" || method === "PROPFIND");
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { ...(init.headers ?? {}) };
      if (this.authorize && !init.noAuth) await this.authorize(headers, url);
      let res: Response;
      const controller = this.timeoutMs !== undefined && typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
      try {
        const body = init.body == null ? undefined : typeof init.body === "string" ? init.body : toArrayBuffer(init.body);
        const requestInit: RequestInit = { method, headers };
        if (body !== undefined) requestInit.body = body;
        if (controller) requestInit.signal = controller.signal;
        res = await this.fetchImpl(url, requestInit);
      } catch (e) {
        if (isNetworkFailure(e) || (e instanceof Error && e.name === "TypeError")) {
          throw new SyncError("offline", `${this.label}: network unavailable (${(e as Error).message})`, { cause: e });
        }
        throw e;
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (res.ok || init.okStatuses?.includes(res.status)) return res;

      const text = await safeText(res);
      const err =
        this.mapError?.(res, text) ??
        new SyncError(codeForStatus(res.status), `${this.label}: HTTP ${res.status} ${method} ${redact(url)}${text ? ` — ${text.slice(0, 300)}` : ""}`, {
          status: res.status,
          retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
        });
      const retryable =
        attempt < this.retries &&
        (err.code === "rate_limited" || (err.code === "server" && idempotent && res.status >= 500));
      if (!retryable) throw err;
      const wait = err.retryAfterMs ?? this.baseDelayMs * 2 ** attempt;
      if (wait > this.maxRetryAfterMs) throw err;
      await this.sleep(wait);
    }
  }

  async json<T>(url: string, init: HttpRequestInit = {}): Promise<T> {
    const res = await this.request(url, init);
    const text = await res.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch (e) {
      throw new SyncError("server", `${this.label}: invalid JSON from ${redact(url)}`, { cause: e });
    }
  }

  async bytes(url: string, init: HttpRequestInit = {}): Promise<Uint8Array> {
    const res = await this.request(url, init);
    return new Uint8Array(await res.arrayBuffer());
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

/** Never leak tokens in error messages. */
export function redact(url: string): string {
  return url.replace(/(access_token|token|signature|X-Amz-Signature|sig)=[^&]+/gi, "$1=…");
}

export function jsonBody(value: unknown): { body: string; headers: Record<string, string> } {
  return { body: JSON.stringify(value), headers: { "Content-Type": "application/json" } };
}

export function formBody(fields: Record<string, string | number>): { body: string; headers: Record<string, string> } {
  const body = Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  return { body, headers: { "Content-Type": "application/x-www-form-urlencoded" } };
}

export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

/** Best-effort ISO timestamp from a provider value (ISO string, RFC 1123, epoch seconds/ms). */
export function toIso(value: string | number | undefined | null, fallback = new Date(0).toISOString()): string {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "number") {
    const ms = value < 1e12 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }
  const t = Date.parse(value);
  return Number.isNaN(t) ? fallback : new Date(t).toISOString();
}
