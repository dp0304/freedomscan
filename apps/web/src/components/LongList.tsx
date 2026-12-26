import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { watchNear } from "../lib/near.ts";

/** So far from what can be seen a card is drawn: some rows, so that nobody who scrolls gets there first. */
const AHEAD_PX = 1200;
/** Drawn at once, before anybody has measured what fits the window. */
export const AT_ONCE = 48;

/**
 * One item of a list that may have thousands: only what lies near the window is drawn. Five thousand cards take a
 * browser seconds and hundreds of megabytes; the others are empty places of the same height, so the scrollbar is
 * right and nothing moves. `at`: which one in the whole list it is.
 */
export function Place({ at, children, ...li }: { at: number; children: () => ReactNode } & Omit<HTMLAttributes<HTMLLIElement>, "children">) {
  const ref = useRef<HTMLLIElement>(null);
  const [near, setNear] = useState(at < AT_ONCE);
  useEffect(() => {
    const el = ref.current!;
    return watchNear(el, AHEAD_PX, (now, height) => {
      if (now) return setNear(true);
      // Whoever is typing, or has a menu open here, comes back to it.
      if (el.contains(document.activeElement) || el.querySelector('[aria-expanded="true"]')) return;
      if (height) el.style.setProperty("--place", `${height}px`);
      setNear(false);
    });
  }, []);
  return (
    <li ref={ref} {...li} className={`place${near ? "" : " place--far"}`}>
      {near ? children() : null}
    </li>
  );
}

/** Tells the places that were never drawn how high they will be: as the first ones are. `look` changes when they look different. */
export function usePlaceHeight(look: unknown): (el: HTMLElement | null) => void {
  const [box, setBox] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!box) return;
    let width = -1;
    const measure = () => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      // Another width, other heights: those that were remembered are worth nothing.
      for (const el of box.querySelectorAll<HTMLElement>(".place")) el.style.removeProperty("--place");
      const first = box.querySelector<HTMLElement>(".place:not(.place--far)");
      if (first?.offsetHeight) box.style.setProperty("--place", `${first.offsetHeight}px`);
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(box);
    return () => size.disconnect();
  }, [box, look]);
  return setBox;
}
