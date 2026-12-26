/**
 * Resolves after the next paint, so that what was just set (words, a bar) is on the screen before the page's thread is
 * busy. A page in the background paints nothing: then after a moment.
 */
export function nextPaint(): Promise<void> {
  return new Promise((go) => {
    const timer = setTimeout(go, 100);
    if (typeof requestAnimationFrame !== "function") return;
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(timer);
        go();
      }),
    );
  });
}
