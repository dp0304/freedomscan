import type { ApiErrorCode } from "@freedomscan/schema";

/**
 * Library packages (@freedomscan/pdf, imaging, core, regions, i18n) are typed stubs that throw
 * `"<pkg>: <fn> is not implemented yet"` until their workstreams land. The UI treats those as a
 * calm "coming soon" state instead of a crash.
 */
export class NotImplementedError extends Error {
  readonly feature: string;
  constructor(feature: string, cause?: unknown) {
    super(`${feature} is not implemented yet`, { cause });
    this.name = "NotImplementedError";
    this.feature = feature;
  }
}

export function isNotImplemented(error: unknown): boolean {
  if (error instanceof NotImplementedError) return true;
  if (error instanceof Error) return /not implemented/i.test(error.message);
  return false;
}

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

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}

/** Runs a library call; converts stub errors into NotImplementedError. */
export async function callLib<T>(feature: string, fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isNotImplemented(e)) throw new NotImplementedError(feature, e);
    throw e;
  }
}

/** Like callLib, but returns `fallback` when the library is not implemented yet. */
export async function tryLib<T>(fn: () => T | Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isNotImplemented(e)) return fallback;
    throw e;
  }
}

/** Synchronous variant for pure helpers (labels, masking). */
export function tryLibSync<T>(fn: () => T, fallback: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (isNotImplemented(e)) return fallback();
    throw e;
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
