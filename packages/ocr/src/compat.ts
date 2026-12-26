/** What the oldest supported web view (Chrome 91) does not have yet. */

/** `list.findLast(…)` */
export function findLast<T>(list: readonly T[], is: (item: T) => unknown): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (is(list[i]!)) return list[i];
  return undefined;
}

/** `signal.throwIfAborted()` */
export function stopIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw (signal.reason as unknown) ?? Object.assign(new Error("Aborted"), { name: "AbortError" });
}
