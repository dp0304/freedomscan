/** Cards below each other in an order that counts: dragged by a handle, or moved with the arrow keys on it. */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Icon } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";

interface Drag {
  from: number;
  to: number;
  pointer: number;
  /** The pointer, and how far the list was scrolled: when it was taken up, and now. */
  y0: number;
  y: number;
  scroll0: number;
  scroller: Element;
  boxes: { top: number; height: number }[];
  frame: number;
}

/** So near to an edge the list scrolls on by itself. */
const EDGE = 64;
const SETTLE_MS = 180;
const settleMs = (): number => (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : SETTLE_MS);

function scrollerOf(el: Element): Element {
  for (let at = el.parentElement; at; at = at.parentElement) if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  return document.scrollingElement ?? document.documentElement;
}

export function SortList<T>({ items, keyOf, nameOf, label, onMove, children }: { items: readonly T[]; keyOf: (item: T) => string; /** What the handle says. */ nameOf: (item: T) => string; label: string; onMove: (from: number, to: number) => void; children: (item: T, index: number, handle: ReactNode) => ReactNode }) {
  const { t } = useI18n();
  const list = useRef<HTMLUListElement>(null);
  const drag = useRef<Drag | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const cards = () => [...list.current!.children] as HTMLElement[];

  /** Everything where it belongs, straight on the elements: a render for every pixel would be felt. */
  const lay = (d: Drag, dy: number) => {
    const { from, boxes } = d;
    const own = boxes[from]!;
    const [top, bottom] = [own.top + dy, own.top + dy + own.height];
    d.to = from;
    for (const [i, b] of boxes.entries()) {
      const middle = b.top + b.height / 2;
      if (i < from && top < middle) d.to = Math.min(d.to, i);
      if (i > from && bottom > middle) d.to = i;
    }
    const room = own.height + (boxes[1]!.top - boxes[0]!.top - boxes[0]!.height);
    for (const [i, el] of cards().entries()) {
      const by = i === from ? dy : i > from && i <= d.to ? -room : i < from && i >= d.to ? room : 0;
      el.style.transform = by ? `translateY(${by}px)` : "";
    }
  };

  const follow = () => {
    const d = drag.current;
    if (!d) return;
    const [first, last, own] = [d.boxes[0]!, d.boxes[d.boxes.length - 1]!, d.boxes[d.from]!];
    const dy = d.y - d.y0 + d.scroller.scrollTop - d.scroll0;
    // (a little beyond the ends, so that it can be felt that there is nothing more)
    lay(d, Math.max(first.top - own.top - 12, Math.min(last.top + last.height - own.top - own.height + 12, dy)));
    const box = d.scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : d.scroller.getBoundingClientRect();
    const near = Math.min(0, d.y - box.top - EDGE) + Math.max(0, d.y - box.bottom + EDGE);
    if (near) d.scroller.scrollTop += near / 5;
    d.frame = requestAnimationFrame(follow);
  };

  const clear = () => {
    for (const el of cards()) {
      el.style.transition = "none";
      el.style.transform = "";
      void el.offsetHeight; // It is there now. Without this the browser would let it glide from where it was.
      el.style.transition = "";
    }
    setHeld(null);
  };

  const drop = (cancelled: boolean) => {
    const d = drag.current;
    if (!d) return;
    cancelAnimationFrame(d.frame);
    drag.current = null;
    const { from, boxes } = d;
    const to = cancelled ? from : d.to;
    const [own, at] = [boxes[from]!, boxes[to]!];
    if (cancelled) lay(d, 0);
    const ms = settleMs();
    const el = cards()[from]!;
    el.style.transition = `transform ${ms}ms var(--fs-ease)`;
    el.style.transform = `translateY(${to > from ? at.top + at.height - own.top - own.height : at.top - own.top}px)`;
    setTimeout(() => {
      if (!list.current) return;
      if (to !== from) flushSync(() => onMove(from, to));
      clear();
    }, ms);
  };
  useEffect(() => () => cancelAnimationFrame(drag.current?.frame ?? 0), []);

  const take = (e: PointerEvent<HTMLButtonElement>, from: number) => {
    if (e.button !== 0 || drag.current || held) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const scroller = scrollerOf(list.current!);
    drag.current = { from, to: from, pointer: e.pointerId, y0: e.clientY, y: e.clientY, scroll0: scroller.scrollTop, scroller, boxes: cards().map((el) => ({ top: el.offsetTop, height: el.offsetHeight })), frame: 0 };
    setHeld(keyOf(items[from]!));
    drag.current.frame = requestAnimationFrame(follow);
  };

  const step = (e: KeyboardEvent<HTMLButtonElement>, from: number) => {
    if (e.key === "Escape" && drag.current) {
      e.preventDefault();
      return drop(true);
    }
    const to = from + (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0);
    if (to === from) return;
    e.preventDefault();
    if (drag.current || to < 0 || to >= items.length) return;
    onMove(from, to);
    setSaid(t("ru.moved", { n: to + 1, count: items.length }));
  };

  return (
    <>
      <ul ref={list} className={`sort-list${held === null ? "" : " sort-list--moving"}`} aria-label={label}>
        {items.map((item, i) => (
          <li key={keyOf(item)} className={held === keyOf(item) ? "sort-list__held" : ""}>
            {children(
              item,
              i,
              items.length < 2 ? null : (
                <button
                  type="button"
                  className="sort-list__handle"
                  aria-label={t("ru.drag", { what: nameOf(item) })}
                  onPointerDown={(e) => take(e, i)}
                  onPointerMove={(e) => {
                    if (drag.current?.pointer === e.pointerId) drag.current.y = e.clientY;
                  }}
                  onPointerUp={() => drop(false)}
                  onPointerCancel={() => drop(true)}
                  onKeyDown={(e) => step(e, i)}
                >
                  <Icon name="grip" size={18} />
                </button>
              ),
            )}
          </li>
        ))}
      </ul>
      <span className="fs-visually-hidden" role="status">
        {said}
      </span>
    </>
  );
}
