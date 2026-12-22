/** Tiny className joiner (no dependency). Falsy values are skipped. */
export function cx(...parts: unknown[]): string {
  return parts.filter((p): p is string => typeof p === "string" && p.length > 0).join(" ");
}

let idCounter = 0;
/** Stable-enough id for SSR-less usage; prefer React.useId inside components. */
export function nextId(prefix = "fs"): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}
