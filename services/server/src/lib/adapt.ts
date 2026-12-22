/**
 * Library adapter helpers. The shared libraries (core, pdf, regions, i18n, sync, ai, mcp) are
 * implemented by other workstreams; until a function lands its stub throws
 * "@freedomscan/<lib>: <name> is not implemented yet". The adapters in this folder detect that and
 * either use a small built-in fallback (cheap, documented) or raise `LibraryUnavailable`, which the
 * HTTP layer turns into a 501 with a clear message.
 */

export function isNotImplemented(err: unknown): boolean {
  return err instanceof Error && /not implemented/i.test(err.message);
}

export class LibraryUnavailable extends Error {
  constructor(
    readonly feature: string,
    message?: string,
  ) {
    super(message ?? `${feature} is not available on this server yet (library not implemented).`);
    this.name = "LibraryUnavailable";
  }
}

type Warn = (msg: string, fields?: Record<string, unknown>) => void;

let warnSink: Warn = () => {};
const warned = new Set<string>();

/** Where "using fallback for X" notices go (once per feature per process). */
export function setFallbackWarner(w: Warn): void {
  warnSink = w;
}

/** Structured warning through the server logger (set via setFallbackWarner). */
export function libWarn(msg: string, fields?: Record<string, unknown>): void {
  warnSink(msg, fields);
}

export function noteFallback(feature: string): void {
  if (warned.has(feature)) return;
  warned.add(feature);
  warnSink("library function not implemented yet — using built-in fallback", { feature });
}

/** Run `primary`; when it is a not-implemented stub, run `fallback` instead. Other errors propagate. */
export function withFallback<A extends unknown[], R>(feature: string, primary: (...a: A) => R, fallback: (...a: A) => R): (...a: A) => R {
  return (...args: A) => {
    try {
      return primary(...args);
    } catch (err) {
      if (!isNotImplemented(err)) throw err;
      noteFallback(feature);
      return fallback(...args);
    }
  };
}

/** Like withFallback for async functions (stubs may throw synchronously or reject). */
export function withAsyncFallback<A extends unknown[], R>(
  feature: string,
  primary: (...a: A) => Promise<R>,
  fallback: (...a: A) => Promise<R> | R,
): (...a: A) => Promise<R> {
  return async (...args: A) => {
    try {
      return await primary(...args);
    } catch (err) {
      if (!isNotImplemented(err)) throw err;
      noteFallback(feature);
      return fallback(...args);
    }
  };
}

/** Wrap an async library call so a stub raises LibraryUnavailable (→ 501) instead of a 500. */
export async function requireLib<R>(feature: string, fn: () => Promise<R> | R): Promise<R> {
  try {
    return await fn();
  } catch (err) {
    if (isNotImplemented(err)) throw new LibraryUnavailable(feature);
    throw err;
  }
}

/** Probe: does calling `fn` hit a not-implemented stub? Any other outcome (success or other error) = implemented. */
export async function probe(fn: () => unknown): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (err) {
    return !isNotImplemented(err);
  }
}
