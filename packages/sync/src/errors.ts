/**
 * Typed errors shared by every provider. The engine reacts to `code`, never to provider-specific
 * messages: auth_expired → "sign in again"; quota_exceeded → stop uploads + cleanup suggestions;
 * offline → keep the queue and retry later (§8.9.3, §13.17, §14.3).
 */
export type SyncErrorCode =
  | "auth_expired"
  | "quota_exceeded"
  | "offline"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "forbidden"
  | "too_large"
  | "unsupported"
  | "invalid"
  | "server";

export interface SyncErrorOptions {
  status?: number;
  retryAfterMs?: number;
  cause?: unknown;
  /** Provider-specific error code, e.g. "storageQuotaExceeded", "path/insufficient_space", errno -10. */
  providerCode?: string;
  /** What else the provider said about it, for the provider's own use. */
  details?: unknown;
}

export class SyncError extends Error {
  override readonly name = "SyncError";
  readonly code: SyncErrorCode;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly providerCode?: string;
  readonly details?: unknown;

  constructor(code: SyncErrorCode, message: string, opts: SyncErrorOptions = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.code = code;
    if (opts.status !== undefined) this.status = opts.status;
    if (opts.retryAfterMs !== undefined) this.retryAfterMs = opts.retryAfterMs;
    if (opts.providerCode !== undefined) this.providerCode = opts.providerCode;
    if (opts.details !== undefined) this.details = opts.details;
  }
}

export function isSyncError(e: unknown, code?: SyncErrorCode): e is SyncError {
  return e instanceof SyncError && (code === undefined || e.code === code);
}

/** Errors worth retrying later without user action. */
export const TRANSIENT_CODES: ReadonlySet<SyncErrorCode> = new Set<SyncErrorCode>([
  "offline",
  "rate_limited",
  "server",
  "not_found",
]);

/** Errors that stop the whole pass (nothing else can succeed until fixed). */
export const FATAL_CODES: ReadonlySet<SyncErrorCode> = new Set<SyncErrorCode>(["offline", "auth_expired"]);

/** Errors that retrying the same request will not fix. */
export const PERMANENT_CODES: ReadonlySet<SyncErrorCode> = new Set<SyncErrorCode>([
  "forbidden",
  "too_large",
  "unsupported",
  "invalid",
]);

/** Generic HTTP status → code mapping; providers refine it with their error bodies. */
export function codeForStatus(status: number): SyncErrorCode {
  if (status === 401) return "auth_expired";
  if (status === 403) return "forbidden";
  if (status === 404 || status === 410) return "not_found";
  if (status === 409 || status === 412 || status === 423) return "conflict";
  if (status === 413) return "too_large";
  if (status === 429) return "rate_limited";
  if (status === 507) return "quota_exceeded";
  if (status === 400 || status === 422) return "invalid";
  return "server";
}

const NETWORK_MESSAGE =
  /fetch failed|failed to fetch|network ?request failed|networkerror|load failed|econn|enotfound|eai_again|etimedout|socket|network is unreachable/i;

/** True for the shapes a rejected `fetch` takes in browsers, React Native, Expo and Node (undici). */
export function isNetworkFailure(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (e.name === "AbortError" || e.name === "TimeoutError" || e.name === "NetworkError") return true;
  // Expo's fetch, the one of the phone app, rejects with a plain Error; one that took too long says so in the same words.
  return /^fetch failed\b/i.test(e.message) || (e.name === "TypeError" && NETWORK_MESSAGE.test(e.message));
}

/** Normalize anything thrown into a SyncError. A rejected fetch means offline. */
export function toSyncError(e: unknown): SyncError {
  if (e instanceof SyncError) return e;
  if (isNetworkFailure(e)) {
    return new SyncError("offline", `network unavailable: ${(e as Error).message}`, { cause: e });
  }
  if (e instanceof Error) return new SyncError("server", e.message, { cause: e });
  return new SyncError("server", String(e));
}

/** Parse Retry-After (seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}
