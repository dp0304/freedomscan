/**
 * Errors thrown by @freedomscan/ai. The four classes from the original contract keep their
 * constructor signatures; the rest are additions.
 */

export class QuotaExceededError extends Error {
  constructor(
    public readonly needed: number,
    public readonly remaining: number,
  ) {
    super(`AI quota exceeded: need ${needed} pages, ${remaining} left`);
    this.name = "QuotaExceededError";
  }
}

export class SensitiveConsentRequiredError extends Error {
  constructor(public readonly documentIds: string[]) {
    super("Sending sensitive documents to cloud AI requires the user's consent");
    this.name = "SensitiveConsentRequiredError";
  }
}

/**
 * The user chose "sensitive documents are processed on this device only" (§8.17) and the
 * on-device model cannot do this task, so nothing is sent anywhere.
 */
export class SensitiveDeviceOnlyError extends Error {
  constructor(public readonly documentIds: string[]) {
    super("Sensitive documents are set to on-device processing only, and this task cannot run on the device");
    this.name = "SensitiveDeviceOnlyError";
  }
}

export class AllProvidersFailedError extends Error {
  constructor(public readonly attempts: { provider: string; error: string }[]) {
    super(
      attempts.length === 0
        ? "No AI provider is configured for this edition"
        : `All AI providers failed (${attempts.map((a) => a.provider).join(", ")})`,
    );
    this.name = "AllProvidersFailedError";
  }
}

/** The task has nothing the model could work on (e.g. a document without any text). */
export class AiInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiInputError";
  }
}

export type AiErrorKind =
  | "rate_limit"
  | "overloaded"
  | "server"
  | "timeout"
  | "network"
  | "auth"
  | "billing"
  | "bad_request"
  | "not_found"
  | "refusal"
  | "invalid_response"
  | "aborted";

const RETRYABLE: ReadonlySet<AiErrorKind> = new Set<AiErrorKind>([
  "rate_limit",
  "overloaded",
  "server",
  "timeout",
  "network",
  "invalid_response",
]);

/**
 * A provider call failed. `retryable` = a later or repeated call may succeed (429, 5xx, timeouts,
 * network). Non-retryable errors (bad key, billing, refusals) still make the router try the next
 * provider; they only differ in how long the provider is skipped afterwards.
 */
export class AiProviderError extends Error {
  readonly status?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(
    public readonly provider: string,
    public readonly kind: AiErrorKind,
    message: string,
    opts: { status?: number; retryable?: boolean; retryAfterMs?: number; cause?: unknown } = {},
  ) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "AiProviderError";
    this.status = opts.status;
    this.retryable = opts.retryable ?? RETRYABLE.has(kind);
    this.retryAfterMs = opts.retryAfterMs;
  }
}

/** Map an HTTP status to an error kind. */
export function kindForStatus(status: number): AiErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "billing";
  if (status === 404) return "not_found";
  if (status === 408 || status === 504) return "timeout";
  if (status === 425 || status === 429) return "rate_limit";
  if (status === 503 || status === 529) return "overloaded";
  if (status >= 500 || status === 409) return "server";
  return "bad_request";
}
