import { type RefObject, useEffect, useRef } from "react";

/**
 * A bar that says how far a piece of work is: `from` when this step began, `to` when it will have ended (0..1). The
 * element is drawn full and scaled from its start (`transform-origin: 0 50%`).
 *
 * It stands where the work is. Inside a step nobody can tell how far that is: the bar goes on at the pace of the steps
 * before, slower and slower, and never gets to the end of the step before the work does.
 */
export function useWorkBar<E extends HTMLElement>(from: number, to: number): RefObject<E | null> {
  const bar = useRef<E>(null);
  const began = useRef({ at: 0, from: 0 });
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    if (typeof el.animate !== "function" || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      el.style.transform = `scaleX(${from})`;
      return;
    }
    const now = performance.now();
    if (!began.current.at || from < began.current.from) began.current = { at: now, from };
    const done = from - began.current.from;
    const pace = done > 0.02 ? (now - began.current.at) / done : 4000;
    const ms = Math.min(20_000, Math.max(240, pace * (to - from) * 1.4));
    const stands = Math.min(from, new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
    // (it takes over from the one before, which the browser drops)
    el.animate(
      [
        { transform: `scaleX(${stands})`, easing: "ease-out" },
        { transform: `scaleX(${from})`, offset: Math.min(0.5, 180 / ms), easing: "cubic-bezier(0.2, 0.6, 0.4, 1)" },
        { transform: `scaleX(${from + 0.92 * (to - from)})` },
      ],
      { duration: ms, fill: "forwards" },
    );
  }, [from, to]);
  return bar;
}
