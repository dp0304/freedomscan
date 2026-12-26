/** Whether a network is in this browser: looked up once, kept for the screens that show it. */
import { useEffect, useSyncExternalStore } from "react";

/** none: this browser, or this build, can't use it. missing: `bytes` have to be fetched first. stored: it takes that much room. */
export type NetState = { kind: "none" } | { kind: "missing" | "stored"; bytes: number };

/** A list of papers waits for the answer. A browser that is slower than this counts as one without the network until it has one. */
const PATIENCE_MS = 3_000;

export function netState(look: () => Promise<NetState>) {
  let state: NetState | null = null;
  /** Fetched or removed in this tab: that is newer than what a look at the cache finds. */
  let told = false;
  let looking: Promise<NetState> | null = null;
  const listeners = new Set<() => void>();
  const show = (next: NetState): NetState => {
    state = next;
    for (const l of listeners) l();
    return next;
  };
  const set = (next: NetState): NetState => {
    told = true;
    return show(next);
  };
  const get = (): Promise<NetState> => {
    looking ??= new Promise((answer) => {
      const found = (what: NetState) => answer(told && state ? state : show(what));
      const slow = setTimeout(() => found({ kind: "none" }), PATIENCE_MS);
      // A cache that can't be looked through can't be used either.
      void look()
        .catch((): NetState => ({ kind: "none" }))
        .then((what) => (clearTimeout(slow), found(what)));
    });
    return state ? Promise.resolve(state) : looking;
  };
  /** null until the browser's cache was looked through. */
  const use = (): NetState | null => {
    useEffect(() => void get(), []);
    return useSyncExternalStore(
      (l) => (listeners.add(l), () => void listeners.delete(l)),
      () => state,
    );
  };
  return { get, set, use };
}
