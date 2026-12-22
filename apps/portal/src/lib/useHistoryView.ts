import { useCallback, useEffect, useRef, useState } from "react";

const KEY = "fsPortal";

interface Entry<V> {
  view: V;
  depth: number;
}

/**
 * In-page steps (list → item → camera) as browser history entries, so the phone's Back button
 * goes one step back instead of leaving the page and losing the scans.
 */
export function useHistoryView<V>(initial: V) {
  const [view, setView] = useState<V>(initial);
  const stack = useRef<V[]>([initial]);
  const ignorePops = useRef(0);

  useEffect(() => {
    window.history.replaceState({ ...(window.history.state ?? {}), [KEY]: { view: initial, depth: 0 } satisfies Entry<V> }, "");
    const onPop = (e: PopStateEvent) => {
      if (ignorePops.current > 0) {
        ignorePops.current -= 1;
        return;
      }
      const entry = (e.state?.[KEY] ?? null) as Entry<V> | null;
      const depth = entry?.depth ?? 0;
      const next = entry?.view ?? initial;
      stack.current = [...stack.current.slice(0, depth), next];
      setView(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // `initial` is only the first entry; later changes are pushes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const push = useCallback((v: V) => {
    stack.current = [...stack.current, v];
    window.history.pushState({ [KEY]: { view: v, depth: stack.current.length - 1 } satisfies Entry<V> }, "");
    setView(v);
  }, []);

  const replace = useCallback((v: V) => {
    stack.current = [...stack.current.slice(0, -1), v];
    window.history.replaceState({ [KEY]: { view: v, depth: stack.current.length - 1 } satisfies Entry<V> }, "");
    setView(v);
  }, []);

  /** One step back; updates immediately (doesn't wait for popstate). */
  const back = useCallback(() => {
    if (stack.current.length <= 1) return;
    stack.current = stack.current.slice(0, -1);
    setView(stack.current[stack.current.length - 1]!);
    ignorePops.current += 1;
    window.history.back();
  }, []);

  return { view, push, replace, back };
}
