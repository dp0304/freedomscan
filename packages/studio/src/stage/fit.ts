/**
 * Where the page sits when all of it is shown. Shared with the app, which shows a still picture at
 * exactly this place while the stage starts. No DOM, no canvas.
 */

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Free space around the page inside the insets, in CSS px: room for its shadow and for the handles. */
export const PAGE_MARGIN = 16;

/** The page's rectangle in a `width` × `height` view, centred in what the insets leave. */
export function fitPage(width: number, height: number, insets: Insets, page: { width: number; height: number }, margin = PAGE_MARGIN): Rect {
  const w = Math.max(40, width - insets.left - insets.right - margin * 2);
  const h = Math.max(40, height - insets.top - insets.bottom - margin * 2);
  const k = Math.min(w / Math.max(1, page.width), h / Math.max(1, page.height));
  const pw = page.width * k;
  const ph = page.height * k;
  return { x: insets.left + margin + (w - pw) / 2, y: insets.top + margin + (h - ph) / 2, w: pw, h: ph };
}
