import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type * as Core from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { Banner, Spinner } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";

export interface ViewerHighlight {
  page: number;
  box: Box;
  label: string;
}

/**
 * Wraps what the search found in <mark>, by the rules of the search: 租约 finds 租約, cafe finds café. The text of a PDF
 * comes in pieces, often cut in the middle of a word, so it is looked at as a whole. Returns the hit count.
 */
export function markTerms(container: HTMLElement, terms: string[], { findWord, searchFold }: Pick<typeof Core, "findWord" | "searchFold">): number {
  // (one letter would mark half the page, one Chinese character is a word)
  const words = terms.map((w) => searchFold(w.trim())).filter((w) => w.length >= 2 || /[\u3400-\u9fff]/.test(w));
  const pieces = Array.from(container.querySelectorAll<HTMLElement>("span:not(.markedContent)")).filter((s) => !s.children.length && s.textContent);
  if (!words.length || !pieces.length) return 0;
  let text = "";
  const starts = pieces.map((piece) => {
    if (piece.previousElementSibling?.tagName === "BR") text += "\n";
    const at = text.length;
    text += piece.textContent;
    return at;
  });
  const folded = searchFold(text);
  const hits: [number, number][] = [];
  for (const [from, to] of words.flatMap((w) => findWord(folded, w)).sort((a, b) => a[0] - b[0])) {
    const last = hits.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else hits.push([from, to]);
  }
  pieces.forEach((piece, i) => {
    const at = starts[i]!;
    const own = piece.textContent!;
    const here = hits.map(([from, to]) => [Math.max(0, from - at), Math.min(own.length, to - at)] as const).filter(([from, to]) => from < to);
    if (!here.length) return;
    let pos = 0;
    const parts: (Node | string)[] = [];
    for (const [from, to] of here) {
      const mark = document.createElement("mark");
      mark.className = "search-hit";
      mark.textContent = own.slice(from, to);
      parts.push(own.slice(pos, from), mark);
      pos = to;
    }
    piece.replaceChildren(...parts, own.slice(pos));
  });
  return hits.length;
}

/**
 * The scale that fits a page into the width there is, with room around the paper: little on a phone, where every
 * pixel is needed to read. Capped at a comfortable size (900 px, and 160 % so a receipt isn't blown up to the width of a letter).
 */
export function fitWidth(room: number, paper: number): number {
  if (room <= 0) return 1;
  const air = room < 600 ? 24 : 64;
  return Math.max(0.25, Math.min(Math.min(room - air, 900) / paper, 1.6));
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
  aloud,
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
  /** The sentence that is being read aloud. */
  aloud?: { page: number; boxes: readonly Box[] } | null;
  title: string;
}) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  /** Of the page that is drawn: for a moment that is still the one before. */
  const [size, setSize] = useState<{ width: number; height: number; scale: number; page: number } | null>(null);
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
      const scale = zoom ?? fitWidth(width, base.width);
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
      setSize({ width: viewport.width, height: viewport.height, scale, page });
      const container = textRef.current!;
      container.replaceChildren();
      container.style.setProperty("--scale-factor", String(scale));
      const [content, { cleanGlyph }] = await Promise.all([p.getTextContent(), import("@freedomscan/pdf/unicode")]);
      if (cancelled) return;
      // Some programs write 人 as ⼈: it looks the same, but what somebody copies could not be found anywhere.
      for (const item of content.items) if ("str" in item) item.str = cleanGlyph(item.str, "");
      const tl = new lib.TextLayer({ textContentSource: content, container, viewport });
      textLayer = tl;
      await tl.render();
      if (cancelled) return;
      if (!terms.length) return setHits(null);
      const core = await import("@freedomscan/core");
      if (!cancelled) setHits(markTerms(container, terms, core));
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
  // The sentence that is read stays in sight; the page moves only when it would leave it.
  useEffect(() => {
    const host = hostRef.current;
    const mark = aloud?.page === page ? host?.querySelector(".aloud-mark") : null;
    if (!host || !mark) return;
    const [seen, own] = [host.getBoundingClientRect(), mark.getBoundingClientRect()];
    // The bar with the page numbers covers the lower part.
    if (own.top < seen.top + 24 || own.bottom > seen.bottom - 72) mark.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [aloud, page, size]);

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
            {size?.page === page && aloud?.page === page
              ? aloud.boxes.map(([a, b, c, d], i) => <span key={i} className="aloud-mark" style={{ left: `${a * 100}%`, top: `${b * 100}%`, width: `${(c - a) * 100}%`, height: `${(d - b) * 100}%` }} />)
              : null}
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
