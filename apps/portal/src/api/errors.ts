import type { ApiErrorCode } from "@freedomscan/schema";

/** Server `ApiError` codes plus the client-side failures a phone on a flaky network will hit. */
export type PortalErrorCode = ApiErrorCode | "network" | "timeout" | "aborted" | "bad_response";

export class PortalError extends Error {
  readonly code: PortalErrorCode;
  readonly status: number;
  /** From `Retry-After`, when the server sent one. */
  readonly retryAfterMs: number | undefined;
  readonly details: unknown;

  constructor(code: PortalErrorCode, message: string, opts: { status?: number; retryAfterMs?: number; details?: unknown } = {}) {
    super(message);
    this.name = "PortalError";
    this.code = code;
    this.status = opts.status ?? 0;
    this.retryAfterMs = opts.retryAfterMs;
    this.details = opts.details;
  }
}

export function isPortalError(e: unknown): e is PortalError {
  return e instanceof PortalError;
}

/** HTTP status → contract error code when the body is not an `ApiError`. */
export function codeForStatus(status: number): ApiErrorCode {
  if (status === 400 || status === 413 || status === 415 || status === 422) return "validation";
  if (status === 401) return "unauthorized";
  if (status === 402) return "payment_required";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 410) return "gone";
  if (status === 429) return "rate_limited";
  return "internal";
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Worth another attempt: the network dropped, the server was busy, or it asked us to slow down. */
export function isRetryable(e: unknown): boolean {
  if (!isPortalError(e)) return false;
  if (e.code === "network" || e.code === "timeout" || e.code === "rate_limited") return true;
  if (e.status && RETRYABLE_STATUS.has(e.status)) return true;
  return e.code === "internal" && (e.status === 0 || e.status >= 500);
}

/** How long to wait after too many tries, in whole minutes. */
export function waitMinutes(e: PortalError): number {
  return Math.max(1, Math.ceil((e.retryAfterMs ?? 60_000) / 60_000));
}

/** "Seconds" or an HTTP date → milliseconds from now. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** Why a public link can no longer be used (drives the friendly closed page). */
export type ClosedKind = "expired" | "full" | "revoked" | "not_found";

/** Maps an API failure on a public link to a closed-page kind, or null when it is something else. */
export function closedKindOf(e: unknown): ClosedKind | null {
  if (!isPortalError(e)) return null;
  switch (e.code) {
    case "not_found":
      return "not_found";
    case "gone":
      return "expired";
    case "quota_exceeded":
      return "full";
    default:
      return null;
  }
}
