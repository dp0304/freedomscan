type Tell = (near: boolean, height: number) => void;

const observers = new WeakMap<Element | Document, Map<number, IntersectionObserver>>();
const tells = new WeakMap<Element, Tell>();
const scrollers = new WeakMap<Element, { at: Element | null }>();

/** What an element is scrolled in; null: the window. */
function scrollerOf(el: Element): Element | null {
  const parent = el.parentElement;
  if (!parent) return null;
  let known = scrollers.get(parent);
  if (!known) scrollers.set(parent, (known = { at: /auto|scroll/.test(getComputedStyle(parent).overflowY) ? parent : scrollerOf(parent) }));
  return known.at;
}

/**
 * Says when `el` comes within `margin` pixels of what can be seen, and when it leaves again. Lists scroll inside a
 * panel, and a margin counts only for the element it is asked of: seen from the window everything below the fold is
 * cut off, and what should be ready before somebody scrolls there would only begin once they do.
 */
export function watchNear(el: Element, margin: number, tell: Tell): () => void {
  const root = scrollerOf(el);
  let byMargin = observers.get(root ?? document);
  if (!byMargin) observers.set(root ?? document, (byMargin = new Map()));
  let io = byMargin.get(margin);
  if (!io) {
    io = new IntersectionObserver((entries) => entries.forEach((e) => tells.get(e.target)?.(e.isIntersecting, e.boundingClientRect.height)), { root, rootMargin: `${margin}px 0px` });
    byMargin.set(margin, io);
  }
  tells.set(el, tell);
  io.observe(el);
  return () => {
    io.unobserve(el);
    tells.delete(el);
  };
}
