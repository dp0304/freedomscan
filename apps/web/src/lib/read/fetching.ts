/** Fetches the text reader behind whatever page is open: whoever goes on to look at a paper meanwhile doesn't end it. */
import { useSyncExternalStore } from "react";
import { prepareReader } from "./reader.ts";

let done: number | null = null;
let job: AbortController | null = null;
const listeners = new Set<() => void>();
const at = (now: number | null): void => {
  done = now;
  for (const l of listeners) l();
};

/** How far it is, 0..1; null: it is not on its way. */
export const useFetching = (): number | null =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => done,
  );

/** Rejects when it can't be had. Stopped is no failure. */
export async function fetchReader(): Promise<void> {
  if (job) return;
  const { signal } = (job = new AbortController());
  at(0);
  try {
    await prepareReader({ signal, onProgress: at });
  } catch (e) {
    if (!signal.aborted) throw e;
  } finally {
    job = null;
    at(null);
  }
}

export const stopFetching = (): void => job?.abort();
