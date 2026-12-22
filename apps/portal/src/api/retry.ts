import { isPortalError, isRetryable, PortalError } from "./errors.ts";

export interface RetryEvent {
  /** The attempt that just failed (1-based). */
  attempt: number;
  delayMs: number;
  error: unknown;
  /** True while we wait for `online` before trying again. */
  waitingForNetwork: boolean;
}

export interface RetryOptions {
  /** Total attempts including the first. */
  attempts: number;
  baseMs: number;
  maxMs: number;
  signal?: AbortSignal;
  onRetry?: (e: RetryEvent) => void;
  shouldRetry?: (error: unknown) => boolean;
  /** Injected for tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
  /** Wait for the browser's `online` event (max `offlineWaitMs`) before retrying while offline. */
  waitForOnline?: boolean;
  offlineWaitMs?: number;
}

export const RETRY_LOAD: Pick<RetryOptions, "attempts" | "baseMs" | "maxMs"> = { attempts: 3, baseMs: 600, maxMs: 4000 };
export const RETRY_UPLOAD: Pick<RetryOptions, "attempts" | "baseMs" | "maxMs"> = { attempts: 5, baseMs: 1000, maxMs: 15000 };

/** Never wait longer than this for a server's Retry-After. */
const MAX_RETRY_AFTER_MS = 60_000;

export function abortError(): PortalError {
  return new PortalError("aborted", "aborted");
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** Resolves on `online`, after `maxMs`, or rejects on abort. */
export function waitForOnline(maxMs: number, signal?: AbortSignal): Promise<void> {
  if (!isOffline() || typeof window === "undefined") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(t);
      window.removeEventListener("online", done);
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => {
      clearTimeout(t);
      window.removeEventListener("online", done);
      reject(abortError());
    };
    const t = setTimeout(done, maxMs);
    window.addEventListener("online", done);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Exponential backoff with "equal jitter": half fixed, half random, capped at `maxMs`. */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number, random: () => number = Math.random): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp / 2 + random() * (exp / 2));
}

/**
 * Runs `fn` until it succeeds, the error is not retryable, or attempts run out.
 * Honors `Retry-After` and waits for connectivity on phones that dropped off the network.
 */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<T> {
  const shouldRetry = opts.shouldRetry ?? isRetryable;
  const doSleep = opts.sleep ?? sleep;
  for (let attempt = 1; ; attempt++) {
    if (opts.signal?.aborted) throw abortError();
    try {
      return await fn(attempt);
    } catch (error) {
      if (isPortalError(error) && error.code === "aborted") throw error;
      if (attempt >= opts.attempts || !shouldRetry(error)) throw error;
      let delayMs = backoffDelay(attempt, opts.baseMs, opts.maxMs, opts.random);
      if (isPortalError(error) && error.retryAfterMs !== undefined) {
        delayMs = Math.max(delayMs, Math.min(error.retryAfterMs, MAX_RETRY_AFTER_MS));
      }
      const offline = Boolean(opts.waitForOnline) && isOffline();
      opts.onRetry?.({ attempt, delayMs, error, waitingForNetwork: offline });
      if (offline) await waitForOnline(opts.offlineWaitMs ?? 60_000, opts.signal);
      await doSleep(delayMs, opts.signal);
    }
  }
}
