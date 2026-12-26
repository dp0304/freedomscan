import { useEffect, useRef, useState, type RefObject } from "react";
import { cleanGlyph } from "@freedomscan/pdf/unicode";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist/legacy/build/pdf.mjs";
import { safeFileName } from "../capture/buildPdf.ts";
import { useApp } from "../context.ts";
import { Banner, Button, Spinner } from "../ui/controls.tsx";
import { loadPdfjs, pdfjsAssetUrls } from "./pdfjs.ts";

export interface ReaderDoc {
  id: string;
  title: string;
  pages: number;
  fileUrl: string;
}

export interface ReaderProps {
  doc: ReaderDoc;
  allowDownload: boolean;
  watermark?: string;
}

/** Device pixel ratio cap: sharp on phones without blowing low-end memory. */
const MAX_DPR = 2;

function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    measure();
    if (typeof ResizeObserver !== "function") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** Diagonal "for X only · date" text over every page, for the demo: a server writes it into the file. */
function Watermark({ text }: { text: string }) {
  return (
    <div className="watermark" aria-hidden="true">
      {Array.from({ length: 14 }, (_, i) => (
        <span key={i}>{text}</span>
      ))}
    </div>
  );
}

function PageView({ pdf, index, total, width, ratio, watermark }: { pdf: PDFDocumentProxy; index: number; total: number; width: number; ratio: number; watermark?: string }) {
  const { t } = useApp().i18n;
  const boxRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(index <= 2);
  const [pageRatio, setPageRatio] = useState(ratio);

  // Render only pages near the viewport; far-away pages drop their canvas (low-end memory).
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof IntersectionObserver !== "function") {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setVisible(entries.some((e) => e.isIntersecting)), { rootMargin: "150% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || width <= 0) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    let textLayer: { cancel(): void } | null = null;
    const canvas = canvasRef.current;
    const text = textRef.current;
    (async () => {
      const page = await pdf.getPage(index);
      if (cancelled || !canvas) return;
      const base = page.getViewport({ scale: 1 });
      setPageRatio(base.height / base.width);
      const scale = width / base.width;
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      const viewport = page.getViewport({ scale: scale * dpr });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvas, viewport });
      await task.promise;
      if (cancelled || !text) return;
      // Invisible, selectable text over the canvas — screen readers can read the page.
      const lib = await loadPdfjs();
      text.replaceChildren();
      text.style.setProperty("--total-scale-factor", String(scale));
      text.style.setProperty("--scale-round-x", "1px");
      text.style.setProperty("--scale-round-y", "1px");
      const content = await page.getTextContent();
      if (cancelled) return;
      // Some programs write 人 as ⼈: it looks the same, but what somebody copies could not be found anywhere.
      for (const item of content.items) if ("str" in item) item.str = cleanGlyph(item.str, "");
      const layer = new lib.TextLayer({ textContentSource: content, container: text, viewport: page.getViewport({ scale }) });
      textLayer = layer;
      await layer.render();
    })().catch(() => {
      /* cancelled or unrenderable page: the placeholder stays */
    });
    return () => {
      cancelled = true;
      task?.cancel();
      textLayer?.cancel();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      text?.replaceChildren();
    };
  }, [visible, width, pdf, index]);

  return (
    <figure className="pdf-page" ref={boxRef} style={{ height: Math.round(width * pageRatio) || undefined }} aria-label={t("share.pageLabel", { n: index, total })}>
      <canvas ref={canvasRef} className="pdf-canvas" aria-hidden="true" />
      <div ref={textRef} className="textLayer" />
      {watermark ? <Watermark text={watermark} /> : null}
    </figure>
  );
}

/** The page in the middle of the screen, 1-based. */
function useCurrentPage(ref: RefObject<HTMLElement | null>, active: boolean): number {
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const middle = window.innerHeight / 2;
      const pages = ref.current?.querySelectorAll(".pdf-page") ?? [];
      let current = 1;
      pages.forEach((el, i) => {
        if (el.getBoundingClientRect().top < middle) current = i + 1;
      });
      setPage(current);
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(measure);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [ref, active]);
  return page;
}

type State = { status: "loading" } | { status: "ready"; pdf: PDFDocumentProxy; ratio: number } | { status: "error" };

/** pdf.js reader for one shared document (lazy chunk: never loaded for inbox or hand-off links). */
export default function Reader({ doc, allowDownload, watermark }: ReaderProps) {
  const { i18n } = useApp();
  const { t } = i18n;
  const ref = useRef<HTMLDivElement>(null);
  const width = useElementWidth(ref);
  const [state, setState] = useState<State>({ status: "loading" });
  const [downloading, setDownloading] = useState(false);
  const page = useCurrentPage(ref, state.status === "ready");

  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    setState({ status: "loading" });
    (async () => {
      const lib = await loadPdfjs();
      task = lib.getDocument({ url: doc.fileUrl, ...pdfjsAssetUrls(), disableAutoFetch: true, withCredentials: false, enableXfa: false });
      const pdf = await task.promise;
      const first = await pdf.getPage(1);
      const vp = first.getViewport({ scale: 1 });
      if (!cancelled) setState({ status: "ready", pdf, ratio: vp.height / vp.width });
    })().catch(() => {
      if (!cancelled) setState({ status: "error" });
    });
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [doc.fileUrl]);

  async function download() {
    const fileName = `${safeFileName(doc.title)}.pdf`;
    setDownloading(true);
    try {
      if (state.status !== "ready") throw new Error("not loaded");
      const data = await state.pdf.getData();
      const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      window.open(doc.fileUrl, "_blank", "noopener,noreferrer");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="reader">
      <div className="reader-pages" ref={ref}>
        {state.status === "loading" ? (
          <div className="loading-block">
            <Spinner label={t("share.loadingDoc")} />
            <p className="muted small">{t("share.loadingDoc")}</p>
          </div>
        ) : null}
        {state.status === "error" ? (
          <Banner tone="error">
            {t("share.docError")} {allowDownload ? t("share.docErrorDownload") : null}
          </Banner>
        ) : null}
        {state.status === "ready"
          ? Array.from({ length: state.pdf.numPages }, (_, i) => (
              <PageView key={i} pdf={state.pdf} index={i + 1} total={state.pdf.numPages} width={width} ratio={state.ratio} watermark={watermark} />
            ))
          : null}
      </div>
      {allowDownload || (state.status === "ready" && state.pdf.numPages > 1) ? (
        <div className="reader-bar">
          {state.status === "ready" && state.pdf.numPages > 1 ? (
            <span className="reader-count" aria-hidden="true">
              {page} / {state.pdf.numPages}
            </span>
          ) : null}
          {allowDownload ? (
            <Button className="reader-download" icon="download" onClick={() => void download()} loading={downloading}>
              {t("share.download")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
