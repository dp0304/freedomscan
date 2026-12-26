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

export type AiInputFault = "no_text" | "no_picture" | "no_question" | "no_instruction" | "no_findings";

/** The task has nothing the model could work on (e.g. a document without any text). */
export class AiInputError extends Error {
  constructor(
    message: string,
    /** For the words shown to the user (`explainError`). */
    public readonly fault: AiInputFault = "no_text",
  ) {
    super(message);
    this.name = "AiInputError";
  }
}

/** The feature is switched off in this edition (`aiFeatures`). */
export class FeatureDisabledError extends Error {
  constructor(public readonly feature: string) {
    super(`The AI feature "${feature}" is switched off in this edition`);
    this.name = "FeatureDisabledError";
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
  | "aborted"
  /** The provider does not serve the caller's country. */
  | "region"
  /** The model cannot read pictures. */
  | "no_images"
  /** The text does not fit the model. */
  | "too_long"
  /** There is no such address, or plain http to a public one. */
  | "bad_address";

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
  /** The provider's own error code, e.g. "insufficient_quota". */
  readonly code?: string;
  /** What the provider said, without the key. */
  readonly detail?: string;

  constructor(
    public readonly provider: string,
    public readonly kind: AiErrorKind,
    message: string,
    opts: { status?: number; retryable?: boolean; retryAfterMs?: number; cause?: unknown; code?: string; detail?: string } = {},
  ) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "AiProviderError";
    this.status = opts.status;
    this.retryable = opts.retryable ?? RETRYABLE.has(kind);
    this.retryAfterMs = opts.retryAfterMs;
    this.code = opts.code;
    this.detail = opts.detail;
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

/** Codes that mean "no money or no free allowance left", whatever the HTTP status. Checked 2026-12-22. */
const NO_CREDIT: ReadonlySet<string> = new Set([
  "insufficient_quota", "credit_balance_exhausted", "organization_spend_limit_exceeded", "project_spend_limit_exceeded", // OpenAI
  "api_key_spend_limit_exceeded", "organization_usage_limit_exceeded",
  "billing_error", "enforced_spend_limit_reached", // Anthropic
  "payment_required", // Gemini
  "arrearage", "allocationquota.freetieronly", // DashScope
  "1113", // Zhipu
  "exceeded_current_quota_error", // Kimi
  "accountoverdueerror", "setlimitexceeded", "quotaexceeded", // Ark
  "30001", // SiliconFlow
]);

const REGION = /unsupported_country|user location is not supported|not (available|supported) in your (country|region|location)|country, region, or territory|request not allowed/;
const REFUSED = /data_?inspection|content_filter|content_policy|sensitivecontent|usage policies|不安全|敏感|flagged by|moderation/;
const NO_MONEY = /insufficient (account )?balance|balance is insufficient|余额不足|餘額不足|欠费|requires more credits|credits? (balance )?(is |are )?(too low|depleted|exhausted)|free tier of the model has been exhausted/;
const TOO_LONG = /context.?length|context window|prompt is too long|too many (input )?tokens|input token count|input length should be|exceeds? the (model'?s? )?(maximum|limit|context|available context)|maximum (context|number of tokens|input)|tokens to keep|上下文|输入长度|request_too_large/;
const NO_IMAGES = [
  /\b(not|no|cannot|can't|unsupported|doesn't|only)\b.{0,60}(support|accept|allow|found)\w*.{0,60}\b(image|vision|multimodal|picture)/,
  /\b(image|vision|multimodal)\w*.{0,60}\b(not|isn't|aren't|un)\s?(be )?(support|available|allowed|enabled)/,
  /unknown variant .?image_url|unexpected item type in content|required for image input/,
];
const IMAGE_FAULT = /image (format|type|size)|media.?type|mime|too large|could not (process|decode)|invalid image/;
const NO_MODEL = /model_?not_?(found|open|exist)|\bmodel\b.{0,80}(not (found|exist|open|available|supported|activated)|doesn't exist|does not exist|no longer|deprecated|retired)|not a valid model|no such model|unknown model|模型不存在/;
const BAD_KEY = /api.?key.{0,40}(not valid|invalid|incorrect|expired|missing|leaked)|invalid.{0,12}api.?key|api_key_invalid|身份验证|token is invalid/;

export interface Failure {
  kind: AiErrorKind;
  code?: string;
  /** The provider's message, unshortened. */
  detail?: string;
}

/**
 * What went wrong, from the HTTP status and the body. Providers use the same status for very
 * different things (429 for "too fast" and for "no credit", 400 for a bad key), so the body decides
 * where it can.
 */
export function readFailure(status: number, body: string): Failure {
  const { codes, detail } = failureParts(body);
  const code = codes[0];
  const has = (re: RegExp): boolean => re.test(text);
  const text = [...codes, detail ?? ""].join(" ").toLowerCase();
  const of = (kind: AiErrorKind): Failure => ({ kind, code, detail });

  if (has(REGION)) return of("region");
  if (status === 402 || codes.some((c) => NO_CREDIT.has(c.toLowerCase())) || has(NO_MONEY)) return of("billing");
  if (status === 401) return of("auth");
  if (codes.includes("1301") || has(REFUSED)) return of("refusal");
  if (codes.includes("1305") || has(/overloaded|访问量过大/)) return of("overloaded");
  if (status === 429) return of("rate_limit");
  if (NO_IMAGES.some(has) && !has(IMAGE_FAULT)) return of("no_images");
  if (status === 413 || has(TOO_LONG)) return of("too_long");
  if (codes.includes("1211") || has(NO_MODEL)) return of("not_found");
  if (status < 500 && has(BAD_KEY)) return of("auth");
  // An error inside a stream that began with HTTP 200.
  if (status < 400) return of(has(/rate.?limit/) ? "rate_limit" : has(/authentication/) ? "auth" : "server");
  return of(kindForStatus(status));
}

/** Codes, types and reasons (most specific first) and the message of an error body in any of the known shapes. */
function failureParts(body: string): { codes: string[]; detail?: string } {
  let json: unknown;
  try {
    json = JSON.parse(body) as unknown;
  } catch {
    const t = body.trim();
    // An HTML error page says nothing useful.
    return { codes: [], detail: t && !t.startsWith("<") ? t : undefined };
  }
  if (Array.isArray(json)) json = json[0]; // Gemini sometimes wraps errors in an array.
  const o = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  const e = (o.error && typeof o.error === "object" ? o.error : {}) as Record<string, unknown>;
  const codes: string[] = [];
  const add = (v: unknown): void => {
    if (typeof v === "string" || typeof v === "number") codes.push(String(v));
  };
  const details = e.details;
  if (Array.isArray(details)) for (const d of details) add((d as Record<string, unknown> | null)?.reason);
  else if (details && typeof details === "object") add((details as Record<string, unknown>).error_code);
  for (const v of [e.code, e.type, e.status, o.code, o.type]) add(v);
  const metadata = e.metadata as Record<string, unknown> | undefined;
  add(metadata?.error_type);
  // OpenRouter: the message says "Provider returned error", the reason is in `raw`.
  const raw = typeof metadata?.raw === "string" ? metadata.raw : undefined;
  if (Array.isArray(metadata?.reasons)) codes.push("content_filter");
  const message = [e.message, o.error, o.message].find((m): m is string => typeof m === "string" && m !== "");
  return { codes, detail: raw ? `${message ?? ""} ${raw}`.trim() : (message ?? undefined) };
}
