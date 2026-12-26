/**
 * A row that scrolls sideways. A finger or a trackpad moves it as it is; for a mouse there are
 * buttons at the ends that still have something hidden. The keyboard moves through the row's own
 * items, so the buttons are for the pointer only.
 */
import { useCallback, useLayoutEffect, useRef, useState, type HTMLAttributes } from "react";
import { Icon } from "@freedomscan/ui";

export function Scroller({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const start = el.scrollLeft > 4;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setMore((m) => (m.start === start && m.end === end ? m : { start, end }));
  }, []);

  useLayoutEffect(() => {
    measure();
    const el = row.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [measure]);

  const move = (by: 1 | -1) => {
    const el = row.current;
    if (!el) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: by * el.clientWidth * 0.75, behavior: calm ? "auto" : "smooth" });
  };

  return (
    <div className="scroller" data-start={more.start || undefined} data-end={more.end || undefined}>
      <div ref={row} className={`scroller__row${className ? ` ${className}` : ""}`} onScroll={measure} {...rest}>
        {children}
      </div>
      <button type="button" className="scroller__button scroller__button--start" tabIndex={-1} aria-hidden="true" onClick={() => move(-1)}>
        <Icon name="chevronLeft" size={18} />
      </button>
      <button type="button" className="scroller__button scroller__button--end" tabIndex={-1} aria-hidden="true" onClick={() => move(1)}>
        <Icon name="chevronRight" size={18} />
      </button>
    </div>
  );
}
