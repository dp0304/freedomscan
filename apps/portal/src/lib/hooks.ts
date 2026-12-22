import { useCallback, useEffect, useRef, useState } from "react";
import { RETRY_LOAD, withRetry } from "../api/retry.ts";

export type LoadState<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: unknown };

/** GET with retry/backoff (idempotent), cancelled on unmount; `reload()` for the error page. */
export function useLoad<T>(fn: (signal: AbortSignal) => Promise<T>, key: string) {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    const ctrl = new AbortController();
    setState({ status: "loading" });
    withRetry(() => fnRef.current(ctrl.signal), { ...RETRY_LOAD, signal: ctrl.signal, waitForOnline: true, offlineWaitMs: 15_000 }).then(
      (data) => !ctrl.signal.aborted && setState({ status: "ready", data }),
      (error) => !ctrl.signal.aborted && setState({ status: "error", error }),
    );
    return () => ctrl.abort();
  }, [key, attempt]);

  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  return { state, reload, setState };
}

/** Desktop browsers ask before leaving when scans would be lost (mobile mostly ignores it). */
export function useBeforeUnload(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [active]);
}
