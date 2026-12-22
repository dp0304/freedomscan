import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Box } from "@freedomscan/schema";
import { Banner, Spinner } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";

export interface ViewerHighlight {
  page: number;
  box: Box;
  label: string;
}

/** Wraps case-insensitive matches of `terms` in the text layer with <mark>. Returns the hit count. */
export function markTerms(container: HTMLElement, terms: string[]): number {
  const words = terms.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2);
  if (!words.length) return 0;
  let hits = 0;
  const spans = Array.from(container.querySelectorAll<HTMLElement>("span:not(.markedContent)"));
  for (const span of spans) {
    if (span.children.length) continue;
    const text = span.textContent ?? "";
    const lower = text.toLowerCase();
    const ranges: [number, number][] = [];
    for (const w of words) {
      let i = lower.indexOf(w);
      while (i >= 0) {
        ranges.push([i, i + w.length]);
        i = lower.indexOf(w, i + w.length);
      }
    }
    if (!ranges.length) continue;
    ranges.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([...r]);
    }
    hits += merged.length;
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const [a, b] of merged) {
      if (a > pos) frag.append(text.slice(pos, a));
      const mark = document.createElement("mark");
      mark.className = "search-hit";
      mark.textContent = text.slice(a, b);
      frag.append(mark);
      pos = b;
    }
    if (pos < text.length) frag.append(text.slice(pos));
    span.textContent = "";
    span.append(frag);
  }
  return hits;
}

/**
 * pdf.js viewer (loaded lazily): one page at a time with page navigation, zoom, selectable text
 * layer, search-hit highlights and the field source box (primary 2px + 10% fill, §12.6).
 */
export function PdfViewer({
  bytes,
  page,
  onPageChange,
  onPageCount,
  zoom,
  onZoomChange,
  terms = [],
  highlight,
  title,
}: {
  bytes: Uint8Array;
  page: number;
  onPageChange: (page: number) => void;
  onPageCount?: (n: number) => void;
  /** null = fit width. */
  zoom: number | null;
  onZoomChange?: (zoom: number) => void;
  terms?: string[];
  highlight?: ViewerHighlight | null;
  title: string;
}) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState<{ width: number; height: number; scale: number } | null>(null);
  const [hits, setHits] = useState<number | null>(null);
  const [width, setWidth] = useState(0);

  // Open the document.
  useEffect(() => {
    let cancelled = false;
    let opened: PDFDocumentProxy | null = null;
    setFailed(false);
    setDoc(null);
    (async () => {
      const { openPdf } = await import("../../lib/pdfjs.ts");
      opened = await openPdf(bytes);
      if (cancelled) {
        void opened.loadingTask.destroy();
        return;
      }
      setDoc(opened);
      onPageCount?.(opened.numPages);
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      if (opened) void opened.loadingTask.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bytes]);

  // Track available width for "fit width".
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Render the page + text layer.
  useEffect(() => {
    if (!doc || !canvasRef.current || !textRef.current) return;
    let cancelled = false;
    let textLayer: { cancel(): void } | null = null;
    let renderTask: { cancel(): void; promise: Promise<unknown> } | null = null;
    (async () => {
      const { loadPdfjs } = await import("../../lib/pdfjs.ts");
      const lib = await loadPdfjs();
      const p = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
      const base = p.getViewport({ scale: 1 });
      const fit = width > 0 ? Math.max(0.25, (width - 32) / base.width) : 1;
      const scale = zoom ?? fit;
      const viewport = p.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = canvasRef.current!;
      canvas.width = Math.ceil(viewport.width * dpr);
      canvas.height = Math.ceil(viewport.height * dpr);
      canvas.style.width = `${Math.ceil(viewport.width)}px`;
      canvas.style.height = `${Math.ceil(viewport.height)}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no canvas");
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      renderTask = p.render({ canvas, viewport: p.getViewport({ scale: scale * dpr }) });
      await renderTask.promise;
      if (cancelled) return;
      setSize({ width: viewport.width, height: viewport.height, scale });
      const container = textRef.current!;
      container.replaceChildren();
      container.style.setProperty("--scale-factor", String(scale));
      const tl = new lib.TextLayer({ textContentSource: p.streamTextContent(), container, viewport });
      textLayer = tl;
      await tl.render();
      if (cancelled) return;
      setHits(terms.length ? markTerms(container, terms) : null);
    })().catch((e: unknown) => {
      if (!cancelled && (e as { name?: string })?.name !== "RenderingCancelledException") setFailed(true);
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, page, zoom, width, terms.join("\u0000")]);

  // Bring the highlighted field into view.
  useEffect(() => {
    if (highlight && highlight.page === page) hostRef.current?.querySelector(".field-highlight")?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [highlight, page, size]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!doc) return;
    if (e.key === "PageDown" || (e.key === "ArrowRight" && !e.altKey)) {
      if (page < doc.numPages) {
        e.preventDefault();
        onPageChange(page + 1);
      }
    } else if (e.key === "PageUp" || (e.key === "ArrowLeft" && !e.altKey)) {
      if (page > 1) {
        e.preventDefault();
        onPageChange(page - 1);
      }
    } else if ((e.key === "+" || e.key === "=") && onZoomChange && size) {
      e.preventDefault();
      onZoomChange(Math.min(4, size.scale * 1.25));
    } else if (e.key === "-" && onZoomChange && size) {
      e.preventDefault();
      onZoomChange(Math.max(0.25, size.scale / 1.25));
    }
  };

  const showHighlight = highlight && highlight.page === page && size;
  const [x0, y0, x1, y1] = highlight?.box ?? [0, 0, 0, 0];

  return (
    <div className="viewer" ref={hostRef} tabIndex={0} role="region" aria-label={`${t("doc.viewerRegion")}: ${title}`} onKeyDown={onKeyDown}>
      {failed ? (
        <Banner tone="warning">{t("doc.viewerFailed")}</Banner>
      ) : (
        <>
          {!size ? (
            <div className="viewer__loading" role="status">
              <Spinner size={24} />
              <span>{t("doc.loadingViewer")}</span>
            </div>
          ) : null}
          <div className="viewer__page" style={size ? { width: size.width, height: size.height } : { width: 0, height: 0, overflow: "hidden" }}>
            <canvas ref={canvasRef} className="viewer__canvas" aria-hidden="true" />
            <div ref={textRef} className="textLayer" />
            {showHighlight ? (
              <div
                className="field-highlight"
                role="img"
                aria-label={t("doc.highlighting", { label: highlight.label })}
                style={{ left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` } as CSSProperties}
              />
            ) : null}
          </div>
          {hits !== null && terms.length ? (
            <p className="viewer__hits" role="status">
              {t("doc.searchHits", { count: hits, q: terms.join(" ") })}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
