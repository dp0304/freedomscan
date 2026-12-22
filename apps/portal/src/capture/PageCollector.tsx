import { lazy, Suspense, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useApp } from "../context.ts";
import { Banner, Button } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import type { CameraFailure } from "./CameraView.tsx";
import { cleanPhoto } from "./cleanup.ts";
import { MAX_UPLOAD_BYTES, pagesFromFiles, type FileProblem } from "./pages.ts";
import { revokePage, type CapturedPage } from "./types.ts";

const CameraView = lazy(() => import("./CameraView.tsx"));

export interface CameraState {
  open: boolean;
  /** Page being retaken (single capture), if any. */
  retakeOf?: string;
}

export interface PageCollectorProps {
  pages: CapturedPage[];
  /** Total page limit (null = none). */
  maxPages: number | null;
  /** "upload" puts "Upload photos or PDF" first (sender tapped "Upload from phone"). */
  prefer?: "camera" | "upload";
  camera: CameraState;
  onCamera(next: CameraState): void;
  onAdd(pages: CapturedPage[]): void;
  onRemove(page: CapturedPage, index: number): void;
  onRestore(page: CapturedPage, index: number): void;
  onReplace(pageId: string, page: CapturedPage): void;
  /** Optional mode hint, e.g. "Scan the front, then the back." */
  hint?: string;
  /** Checklist notice text (page limit). */
  notice?: string | null;
  disabled?: boolean;
}

/** Revoke after the re-render that drops the old thumbnail. */
function revokeLater(p: CapturedPage) {
  setTimeout(() => revokePage(p), 1000);
}

function usedPages(pages: CapturedPage[]): number {
  return pages.reduce((n, p) => n + p.pageCount, 0);
}

/**
 * Collects pages for one item (or a hand-off): camera with edge detection, uploads (photos/PDF),
 * native-camera fallback, thumbnails with retake/delete (+ undo), page limits.
 */
export function PageCollector(props: PageCollectorProps) {
  const { i18n } = useApp();
  const { t } = i18n;
  const uploadRef = useRef<HTMLInputElement>(null);
  const captureRef = useRef<HTMLInputElement>(null);
  const [cameraFailure, setCameraFailure] = useState<CameraFailure | null>(null);
  const [problems, setProblems] = useState<FileProblem[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ page: CapturedPage; index: number } | null>(null);
  const replaceTarget = useRef<string | null>(null);

  const used = usedPages(props.pages);
  const remaining = props.maxPages === null ? null : Math.max(0, props.maxPages - used);
  const full = remaining !== null && remaining <= 0;
  const noCamera = cameraFailure !== null;

  // Pages removed for good (undo window passed / replaced) release their thumbnail URL.
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => {
      revokePage(undo.page);
      setUndo(null);
    }, 6000);
    return () => clearTimeout(timer);
  }, [undo]);

  async function handleFiles(e: ChangeEvent<HTMLInputElement>, fromCamera: boolean) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setBusy(true);
    setProblems([]);
    setSkipped(0);
    try {
      const retakeId = replaceTarget.current;
      replaceTarget.current = null;
      const retaken = retakeId ? props.pages.find((p) => p.id === retakeId) : undefined;
      const budget = retaken ? (remaining ?? 0) + retaken.pageCount : remaining;
      const res = await pagesFromFiles(retaken ? files.slice(0, 1) : files, props.maxPages === null && !retaken ? null : budget, fromCamera ? { clean: cleanPhoto } : {});
      setProblems(res.problems);
      setSkipped(res.skipped);
      if (retaken && res.pages[0]) {
        props.onReplace(retaken.id, res.pages[0]);
        revokeLater(retaken);
      } else if (res.pages.length) {
        props.onAdd(res.pages);
      }
    } finally {
      setBusy(false);
    }
  }

  function openUpload() {
    replaceTarget.current = null;
    uploadRef.current?.click();
  }

  function openCamera() {
    if (noCamera) {
      replaceTarget.current = null;
      captureRef.current?.click();
    } else {
      props.onCamera({ open: true });
    }
  }

  function retake(page: CapturedPage) {
    if (noCamera) {
      replaceTarget.current = page.id;
      captureRef.current?.click();
    } else {
      props.onCamera({ open: true, retakeOf: page.id });
    }
  }

  function remove(page: CapturedPage, index: number) {
    if (undo) revokePage(undo.page);
    props.onRemove(page, index);
    setUndo({ page, index });
  }

  function onCameraFailure(kind: CameraFailure) {
    setCameraFailure(kind);
    props.onCamera({ open: false });
  }

  const problemText = (p: FileProblem) => {
    if (p.kind === "too_large") return t("item.fileTooLarge", { name: p.name, size: i18n.formatBytes(MAX_UPLOAD_BYTES) });
    if (p.kind === "pdf_too_long") return t("item.pdfTooLong", { name: p.name, pages: p.pages, max: p.max });
    return t("item.fileUnreadable", { name: p.name });
  };

  const cameraLabel = noCamera ? t("item.takePhoto") : t("item.scan");
  const scanButton = (
    <Button key="scan" variant={props.prefer === "upload" ? "secondary" : "primary"} icon="camera" block onClick={openCamera} disabled={full || busy || props.disabled}>
      {cameraLabel}
    </Button>
  );
  const uploadButton = (
    <Button key="upload" variant={props.prefer === "upload" ? "primary" : "secondary"} icon="upload" block onClick={openUpload} disabled={full || busy || props.disabled} loading={busy}>
      {t("item.upload")}
    </Button>
  );
  const retakePage = props.camera.retakeOf ? props.pages.find((p) => p.id === props.camera.retakeOf) : undefined;
  const lastImage = [...props.pages].reverse().find((p) => p.url);

  return (
    <div className="collector">
      {props.hint ? <p className="collector-hint">{props.hint}</p> : null}

      {cameraFailure ? <Banner tone="warning">{t(cameraFailure === "denied" ? "item.cameraDenied" : "item.cameraUnavailable")}</Banner> : null}

      {props.pages.length === 0 ? (
        <p className="muted">{t("item.empty")}</p>
      ) : (
        <ol className="thumbs" aria-label={t("item.pages", { count: used })}>
          {props.pages.map((p, i) => (
            <li key={p.id} className="thumb">
              <div className="thumb-frame">
                {p.kind === "image" && p.url ? (
                  <img src={p.url} alt={t("item.pageAlt", { n: i + 1 })} />
                ) : (
                  <div className="thumb-pdf" role="img" aria-label={t("item.pdfAlt", { name: p.name ?? "" })}>
                    <Icon name="document" size={32} />
                    <span>{t("item.pages", { count: p.pageCount })}</span>
                  </div>
                )}
                <span className="thumb-num" aria-hidden="true">
                  {i + 1}
                </span>
              </div>
              <div className="thumb-actions">
                {p.kind === "image" ? (
                  <button type="button" className="icon-btn" onClick={() => retake(p)} aria-label={t("item.retakeLabel", { n: i + 1 })} disabled={props.disabled}>
                    <Icon name="retake" />
                  </button>
                ) : null}
                <button type="button" className="icon-btn" onClick={() => remove(p, i)} aria-label={t("item.deleteLabel", { n: i + 1 })} disabled={props.disabled}>
                  <Icon name="delete" />
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}

      {undo ? (
        <Banner
          tone="info"
          live
          action={
            <Button
              variant="text"
              onClick={() => {
                props.onRestore(undo.page, undo.index);
                setUndo(null);
              }}
            >
              {t("item.undo")}
            </Button>
          }
        >
          {t("item.deleted")}
        </Banner>
      ) : null}

      {full && props.maxPages !== null ? <Banner tone="info">{t("item.maxReached", { count: props.maxPages })}</Banner> : null}
      {props.notice ? <Banner tone="warning">{props.notice}</Banner> : null}
      {skipped > 0 && props.maxPages !== null ? <Banner tone="warning">{t("item.someSkipped", { count: skipped, max: props.maxPages })}</Banner> : null}
      {problems.map((p, i) => (
        <Banner key={`${p.name}-${i}`} tone="error">
          {problemText(p)}
        </Banner>
      ))}

      <div className="stack-buttons">{props.prefer === "upload" ? [uploadButton, scanButton] : [scanButton, uploadButton]}</div>

      <input ref={uploadRef} className="sr-only" type="file" accept="image/*,application/pdf" multiple tabIndex={-1} aria-hidden="true" onChange={(e) => void handleFiles(e, false)} />
      <input
        ref={captureRef}
        className="sr-only"
        type="file"
        accept="image/*,application/pdf"
        capture="environment"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void handleFiles(e, true)}
      />

      {props.camera.open ? (
        <Suspense fallback={<div className="camera" aria-busy="true" />}>
          <CameraView
            remaining={retakePage ? 1 : remaining}
            existing={retakePage ? props.pages.indexOf(retakePage) : used}
            lastThumbUrl={lastImage?.url}
            single={Boolean(retakePage)}
            onCapture={(page) => {
              if (retakePage) {
                props.onReplace(retakePage.id, page);
                revokeLater(retakePage);
              } else {
                props.onAdd([page]);
              }
            }}
            onClose={() => props.onCamera({ open: false })}
            onFailure={onCameraFailure}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
