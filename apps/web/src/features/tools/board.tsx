/** A page or photo that is worked on with a pointer: enlarged without the desk around it moving, with everything placed in pixels of the picture. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Point } from "@freedomscan/imaging";
import type { Box } from "@freedomscan/schema";
import { Button } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";

const STEPS = [1, 1.5, 2, 3, 4, 6];
const LARGEST = STEPS.at(-1)!;

/** How things move into view: at once for people who don't want movement. */
export const glide = (): ScrollBehavior => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

/**
 * A window as large as the whole page; what is enlarged moves about in it. The middle stays where it
 * is, and with Ctrl or ⌘ and the wheel, or two fingers on a trackpad, the spot under the pointer.
 * `look`: a place in fractions of the page that comes to the middle whenever it is another one.
 */
export function Board({ width, height, zoom, onZoom, look, children }: { width: number; height: number; zoom: number; onZoom: (zoom: number) => void; look?: Box | null; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const still = useRef<Point | null>(null);
  /** Where it was scrolled to before the page grew or shrank. */
  const was = useRef({ zoom, left: 0, top: 0 });
  const latest = useRef({ zoom, onZoom });
  latest.current = { zoom, onZoom };

  useLayoutEffect(() => {
    const el = frame.current;
    const from = was.current;
    if (!el || from.zoom === zoom) return;
    const { x, y } = still.current ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 };
    still.current = null;
    const k = zoom / from.zoom;
    el.scrollLeft = (from.left + x) * k - x;
    el.scrollTop = (from.top + y) * k - y;
    was.current = { zoom, left: el.scrollLeft, top: el.scrollTop };
  }, [zoom]);

  useEffect(() => {
    const el = frame.current;
    if (!el || !look || latest.current.zoom <= 1) return;
    const middle = (from: number, to: number, all: number, part: number) => ((from + to) / 2) * all - part / 2;
    el.scrollTo({ left: middle(look[0], look[2], el.scrollWidth, el.clientWidth), top: middle(look[1], look[3], el.scrollHeight, el.clientHeight), behavior: glide() });
  }, [look]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      still.current = { x: e.clientX - r.left, y: e.clientY - r.top };
      const { zoom, onZoom } = latest.current;
      onZoom(Math.min(LARGEST, Math.max(1, zoom * Math.exp(Math.min(60, Math.max(-60, -e.deltaY)) * 0.008))));
    };
    // React listens passively, and then the browser would enlarge the whole page.
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  return (
    <div
      ref={frame}
      className={`board${zoom > 1 ? " board--large" : ""}`}
      style={{ aspectRatio: `${width} / ${height}` }}
      onScroll={(e) => {
        was.current = { zoom, left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop };
      }}
    >
      <div className="board__sheet" style={{ width: `${zoom * 100}%`, aspectRatio: `${width} / ${height}` }}>
        {children}
      </div>
    </div>
  );
}

/** "− 150% +"; the number leads back to the whole page. */
export function ZoomButtons({ zoom, onZoom }: { zoom: number; onZoom: (zoom: number) => void }) {
  const { t, fmt } = useI18n();
  return (
    <div className="exam-bar__tools board-zoom">
      <Button size="sm" variant="ghost" icon="zoomOut" iconOnly disabled={zoom <= 1} onClick={() => onZoom([...STEPS].reverse().find((s) => s < zoom - 0.01) ?? 1)}>
        {t("doc.zoomOut")}
      </Button>
      <button type="button" className="board-zoom__n" disabled={zoom <= 1} title={t("doc.zoomReset")} onClick={() => onZoom(1)}>
        {fmt.number(zoom, { style: "percent", maximumFractionDigits: 0 })}
      </button>
      <Button size="sm" variant="ghost" icon="zoomIn" iconOnly disabled={zoom >= LARGEST} onClick={() => onZoom(STEPS.find((s) => s > zoom + 0.01) ?? LARGEST)}>
        {t("doc.zoomIn")}
      </Button>
    </div>
  );
}

/** Where a pointer is on an element that covers the picture, in its pixels. */
export function pointOn(el: Element, e: { clientX: number; clientY: number }, width: number, height: number): Point {
  const r = el.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * width, y: ((e.clientY - r.top) / r.height) * height };
}

/**
 * A canvas somebody else draws on; `stamp` is another one whenever something on it has changed. Where
 * it is much larger than its place on the screen a smaller copy is shown: browsers leave out pixels
 * when they shrink a canvas, and small print falls apart.
 */
export function CanvasView({ canvas, label, stamp }: { canvas: HTMLCanvasElement; label: string; stamp?: unknown }) {
  const box = useRef<HTMLDivElement>(null);
  /** Pixels of the screen. */
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.clientWidth * (devicePixelRatio || 1)));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    const small = width && canvas.width > width * 1.4 ? document.createElement("canvas") : null;
    const g = small?.getContext("2d");
    if (!small || !g) return box.current?.replaceChildren(canvas);
    [small.width, small.height] = [width, Math.round((width * canvas.height) / canvas.width)];
    g.imageSmoothingQuality = "high";
    g.drawImage(canvas, 0, 0, small.width, small.height);
    box.current?.replaceChildren(small);
  }, [canvas, width, stamp]);
  return <div ref={box} className="board__canvas" role="img" aria-label={label} />;
}
