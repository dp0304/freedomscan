/**
 * Library functions still being written throw `Error("@freedomscan/<lib>: <fn> is not implemented yet")`.
 * Tools treat that as "coming soon", never as a crash (architecture §3.5).
 */
export function isNotImplemented(err: unknown): boolean {
  return err instanceof Error && /not implemented/i.test(err.message);
}

/** An error whose message is already user-facing copy. */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

/** pdf.js / our pdf lib report encrypted files in different ways. */
export function isPasswordError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as Error & { code?: unknown }).code;
  if (err.name === "PdfError") return code === "encrypted" || code === "wrong_password";
  return err.name === "PasswordException" || /password|encrypt/i.test(err.message);
}

/** Stable `code` of a @freedomscan/pdf `PdfError` (duck-typed so the library stays lazily loaded). */
export function pdfErrorCode(err: unknown): string | null {
  if (!(err instanceof Error) || err.name !== "PdfError") return null;
  const code = (err as Error & { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}
