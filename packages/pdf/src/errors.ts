/**
 * Errors thrown by @freedomscan/pdf. Every failure a user could see carries a stable `code`
 * so apps can map it to localized copy (§12.10 "plain, specific").
 */
export type PdfErrorCode =
  /** The bytes are not a PDF we can parse. */
  | "invalid_pdf"
  /** The PDF is encrypted; pass the password (or call decryptPdf first). */
  | "encrypted"
  /** The password given for an encrypted PDF is wrong. */
  | "wrong_password"
  /** Text contains characters the built-in PDF fonts cannot show; a Unicode font must be injected. */
  | "font_required"
  /** A page number is outside 1..pageCount. */
  | "page_out_of_range"
  /** An argument is malformed (empty list, bad box, unknown form field, …). */
  | "invalid_argument"
  /** An image could not be read or is of a kind we do not support. */
  | "unsupported_image"
  /** The operation is not supported for this document (explained in the message). */
  | "unsupported";

export class PdfError extends Error {
  readonly code: PdfErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: PdfErrorCode, message: string, details?: Record<string, unknown>, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PdfError";
    this.code = code;
    if (details) this.details = details;
  }
}

export function isPdfError(err: unknown, code?: PdfErrorCode): err is PdfError {
  return err instanceof PdfError && (code === undefined || err.code === code);
}

export function invalidArg(message: string, details?: Record<string, unknown>): PdfError {
  return new PdfError("invalid_argument", message, details);
}
