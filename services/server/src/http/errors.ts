import type { ApiError, ApiErrorCode } from "@freedomscan/schema";

/**
 * Every failure leaves the server as HTTP status + `ApiError` body.
 *
 * Status mapping (documented in the README):
 *   validation 400 · unauthorized 401 · payment_required 402 · forbidden / password_required /
 *   verification_required 403 · not_found 404 · conflict / region_mismatch 409 · gone 410 ·
 *   too large 413 (code "validation") · rate_limited 429 · quota_exceeded 403 (plan limits) or 507 (storage full → read-only) ·
 *   internal 500 · not implemented yet 501 (code "internal", details.feature) · busy 503 (code "internal").
 */
export class ApiFail extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiFail";
  }

  body(): ApiError {
    return { error: { code: this.code, message: this.message, ...(this.details !== undefined ? { details: this.details } : {}) } };
  }
}

export const fail = {
  validation: (message: string, details?: unknown) => new ApiFail(400, "validation", message, details),
  unauthorized: (message = "Sign in to continue.") => new ApiFail(401, "unauthorized", message),
  paymentRequired: (message: string, details?: unknown) => new ApiFail(402, "payment_required", message, details),
  forbidden: (message = "You don't have access to this.", details?: unknown) => new ApiFail(403, "forbidden", message, details),
  passwordRequired: (message: string, details?: unknown) => new ApiFail(403, "password_required", message, details),
  verificationRequired: (message: string, details?: unknown) => new ApiFail(403, "verification_required", message, details),
  notFound: (what = "This item") => new ApiFail(404, "not_found", `${what} was not found.`),
  conflict: (message: string, details?: unknown) => new ApiFail(409, "conflict", message, details),
  regionMismatch: (serverRegion: string, got: string) =>
    new ApiFail(
      409,
      "region_mismatch",
      `This server serves the ${serverRegion} region; the request is for ${got}. Editions and regions never mix.`,
      { serverRegion, requestedRegion: got },
    ),
  gone: (message: string, details?: unknown) => new ApiFail(410, "gone", message, details),
  /** Plan limits on counts (links, submissions, AI pages). */
  planLimit: (message: string, details?: unknown) => new ApiFail(403, "quota_exceeded", message, details),
  /** Storage over quota → account is read-only, nothing is deleted (§8.9.1). */
  readOnly: (details: unknown) =>
    new ApiFail(
      507,
      "quota_exceeded",
      "Your storage is full, so your library is read-only. Nothing was deleted. Free up space or upgrade to add files.",
      details,
    ),
  tooLarge: (maxBytes: number) => new ApiFail(413, "validation", "The upload is too large.", { maxBytes }),
  rateLimited: (retryAfterSeconds: number) =>
    new ApiFail(429, "rate_limited", "Too many attempts. Please wait and try again.", { retryAfterSeconds }, {
      "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))),
    }),
  notImplemented: (feature: string, message?: string) =>
    new ApiFail(501, "internal", message ?? `${feature} is not available on this server yet.`, { feature, notImplemented: true }),
  /** Not now, but in a moment: the pages behind links ask again by themselves. */
  busy: () => new ApiFail(503, "internal", "This server is busy right now. Please try again in a moment.", undefined, { "Retry-After": "5" }),
  /** The page would show empty boxes. */
  font: () => fail.notImplemented("pdf.font", "This server has no font for these characters, so it can't write them on a page. Whoever runs it has to install one (for Chinese, Japanese and Korean: Noto Sans CJK) or name it in PDF_FONT_FILES."),
  internal: (message = "Something went wrong on our side. Please try again.") => new ApiFail(500, "internal", message),
};

/** @freedomscan/pdf throws `PdfError` with a stable `code`; map the user-facing ones (own copy, never the raw message). */
export function fromPdfError(err: unknown): ApiFail | null {
  if (!(err instanceof Error) || err.name !== "PdfError") return null;
  const code = (err as Error & { code?: unknown }).code;
  switch (code) {
    case "font_required":
      return fail.font();
    case "invalid_pdf":
      return fail.validation("This file isn't a PDF we can read.", { pdfError: code });
    case "encrypted":
    case "wrong_password":
      return fail.validation("This PDF is password-protected. Remove the password and try again.", { pdfError: code });
    case "page_out_of_range":
      return fail.validation("One of the page numbers is outside the document.", { pdfError: code });
    case "invalid_argument":
      return fail.validation("The request is not valid for this document.", { pdfError: code });
    case "unsupported_image":
      return new ApiFail(415, "validation", "This image type isn't supported. Use JPEG or PNG.", { pdfError: code });
    case "unsupported":
      return new ApiFail(422, "validation", "This operation isn't supported for this document.", { pdfError: code });
    default:
      return null;
  }
}
