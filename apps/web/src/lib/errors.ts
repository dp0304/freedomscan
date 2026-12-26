import type { ApiErrorCode } from "@freedomscan/schema";

/** Features that need an account / a Freedomscan server (§8.20). */
export class AccountRequiredError extends Error {
  readonly feature: string;
  constructor(feature: string) {
    super(`${feature} needs an account`);
    this.name = "AccountRequiredError";
    this.feature = feature;
  }
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | "network";
  readonly details?: unknown;
  constructor(status: number, code: ApiErrorCode | "network", message: string, details?: unknown) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Somebody was asked whether it may be kept, and said no. */
export class NotAgreedError extends Error {
  constructor() {
    super("Not agreed to");
    this.name = "NotAgreedError";
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}

/**
 * A part of the app that is loaded when it is needed did not come: the server is away, or it has a newer version of
 * the app by now and the files of this one are gone. Every browser has its own words for it.
 */
export const isPartMissing = (e: unknown): boolean =>
  e instanceof Error && /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(e.message);

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
