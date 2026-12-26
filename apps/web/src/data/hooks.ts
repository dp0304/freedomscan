import { createContext, use, useCallback, useEffect, useRef, useState } from "react";
import type { DataSource } from "./types.ts";

export const DataSourceContext = createContext<DataSource | null>(null);

export function useDataSource(): DataSource {
  const ds = use(DataSourceContext);
  if (!ds) throw new Error("useDataSource must be used inside <DataSourceContext>");
  return ds;
}

export interface QueryState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

/**
 * Minimal data hook: runs `fn(ds)` on mount, when `deps` change, and whenever the data source
 * reports a change (subscribe). Keeps previous data while reloading to avoid layout jumps.
 * `show`: what there is so far, while the rest is on its way.
 */
export function useData<T>(fn: (ds: DataSource, show: (soFar: T) => void) => Promise<T>, deps: readonly unknown[] = []): QueryState<T> {
  const ds = useDataSource();
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({
    data: undefined,
    error: null,
    loading: true,
  });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => ds.subscribe(() => setTick((t) => t + 1)), [ds]);

  useEffect(() => {
    let cancelled = false;
    setState((s) => (s.loading ? s : { ...s, loading: true }));
    fnRef.current(ds, (data) => {
      if (!cancelled) setState((s) => (s.loading ? { data, error: null, loading: true } : s));
    }).then(
      (data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      },
      (error: unknown) => {
        if (!cancelled) setState((s) => ({ data: s.data, error, loading: false }));
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ds, tick, ...deps]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** Runs an async action with a busy flag; errors are returned for the caller to show. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const run = useCallback(async (...args: A): Promise<R> => {
    setBusy(true);
    try {
      return await fnRef.current(...args);
    } finally {
      setBusy(false);
    }
  }, []);
  return [run, busy] as const;
}
