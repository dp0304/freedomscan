import type { DocumentKind } from "@freedomscan/imaging";
import { useWorkBar } from "@freedomscan/ui/progress";
import { lazy, Suspense, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useApp } from "../context.ts";
import { ArtIcon, Stage, type Face } from "../ui/Art.tsx";
import { Banner, Button, Spinner } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import type { CameraFailure } from "./CameraView.tsx";
import { warmUp } from "./cleanup.ts";
import { MAX_UPLOAD_BYTES, type FileProblem } from "./pages.ts";
import { revokePage, swapPicture, type CapturedPage } from "./types.ts";
import { useUploads, type Reading } from "./useUploads.ts";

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
  /** The picture while there are no pages. */
  face: Pick<Face, "scene" | "hue">;
  /** The shape of what is asked for: cards and passports are found by it. */
  expect?: DocumentKind;
  /** Optional mode hint, e.g. "Scan the front, then the back." */
  hint?: string;
  /** Checklist notice text (page limit). */
  notice?: string | null;
  disabled?: boolean;
  /** What to do with the pages, floating below them. Not while photos are still being read: it would leave those out. */
  action?: ReactNode;
}

/** Revoke after the re-render that drops the old thumbnail. */
function revokeLater(p: CapturedPage) {
  setTimeout(() => revokePage(p), 1000);
}

function usedPages(pages: CapturedPage[]): number {
  return pages.reduce((n, p) => n + p.pageCount, 0);
}

/** What is being done, how far it is, and the way out. */
function ReadingCard({ now, onStop }: { now: Reading; onStop(): void }) {
  const { t } = useApp().i18n;
  const bar = useWorkBar<HTMLDivElement>(now.from, now.to);
  const words = t("item.reading", { n: now.n, total: now.total });
  return (
    <div className="reading">
      <div className="reading-words">
        <strong role="status">{words}</strong>
        {/* (read out once a photo, not at every step) */}
        <span aria-hidden="true">{t(`item.step.${now.step}`)}</span>
      </div>
      <Button variant="secondary" onClick={onStop}>
        {t("item.stop")}
      </Button>
      <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(now.from * 100)} aria-label={words}>
        <div className="reading-fill" ref={bar} />
      </div>
    </div>
  );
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

  const { now, problems, skipped, take, stop } = useUploads({
    expect: props.expect,
    room(retakeOf) {
      const retaken = props.pages.find((p) => p.id === retakeOf);
      return retaken ? (remaining ?? 0) + retaken.pageCount : remaining;
    },
    onPage(page, retakeOf) {
      const retaken = props.pages.find((p) => p.id === retakeOf);
      if (!retaken) return props.onAdd([page]);
      props.onReplace(retaken.id, page);
      revokeLater(retaken);
    },
  });

  function handleFiles(e: ChangeEvent<HTMLInputElement>, source: CapturedPage["source"]) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    const retakeOf = replaceTarget.current ?? undefined;
    replaceTarget.current = null;
    if (files.length) take({ files: retakeOf ? files.slice(0, 1) : files, source, retakeOf });
  }

  function openUpload() {
    warmUp();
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
    return t(p.kind === "heic" ? "item.heic" : "item.fileUnreadable", { name: p.name });
  };
  // (an iPhone's photos come in tens and all need the same thing done: they are one sentence)
  const heic = problems.filter((p) => p.kind === "heic").map((p) => p.name);
  const heicNames = heic.length > 4 ? [...heic.slice(0, 2), `${heic[2]}…`] : heic;
  const told =
    heic.length > 1
      ? [t("item.heicMany", { names: heicNames.join(i18n.locale.startsWith("zh") ? "、" : ", ") }), ...problems.filter((p) => p.kind !== "heic").map(problemText)]
      : problems.map(problemText);

  const cameraLabel = noCamera ? t("item.takePhoto") : t("item.scan");
  // Pages are there: "use these pages" is the one thing to press now, adding more steps back.
  const main = props.pages.length > 0 || now ? "secondary" : "hero";
  // (not while photos are read: the pages stay in the order they were added in)
  const scanButton = (
    <Button key="scan" variant={props.prefer === "upload" ? "secondary" : main} icon="camera" block onClick={openCamera} disabled={now !== null || props.disabled}>
      {cameraLabel}
    </Button>
  );
  const uploadButton = (
    <Button key="upload" variant={props.prefer === "upload" ? main : "secondary"} icon="upload" block onClick={openUpload} disabled={props.disabled}>
      {t("item.upload")}
    </Button>
  );
  const retakePage = props.camera.retakeOf ? props.pages.find((p) => p.id === props.camera.retakeOf) : undefined;
  const lastImage = [...props.pages].reverse().find((p) => p.url);

  return (
    <div className="collector">
      {cameraFailure ? <Banner tone="warning">{t(cameraFailure === "denied" ? "item.cameraDenied" : "item.cameraUnavailable")}</Banner> : null}

      {props.pages.length === 0 && !now ? (
        <Stage {...props.face}>
          {props.hint ? <p className="stage-title">{props.hint}</p> : null}
          <p>{t("item.empty")}</p>
        </Stage>
      ) : (
        <ol className="thumbs" aria-label={t("item.pages", { count: used })}>
          {props.pages.map((p, i) => (
            <li key={p.id} className="thumb">
              <div className="thumb-frame">
                {p.kind === "image" && p.url ? (
                  <img src={p.url} alt={t("item.pageAlt", { n: i + 1 })} />
                ) : (
                  <div className="thumb-pdf" role="img" aria-label={t("item.pdfAlt", { name: p.name ?? "" })}>
                    <ArtIcon name="pdf" size={44} />
                    <span>{t("item.pages", { count: p.pageCount })}</span>
                  </div>
                )}
              </div>
              {p.other ? (
                <div className="segmented" role="group" aria-label={t("item.pageAlt", { n: i + 1 })}>
                  {([true, false] as const).map((scan) => (
                    <button key={String(scan)} type="button" aria-pressed={p.cleaned === scan} disabled={props.disabled} onClick={() => p.cleaned !== scan && props.onReplace(p.id, swapPicture(p))}>
                      {scan ? t("item.asScan") : t("item.asPhoto")}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="thumb-foot">
                <span className="thumb-num" aria-hidden="true">
                  {i + 1}
                </span>
                {p.kind === "image" ? (
                  <button type="button" className="icon-btn" onClick={() => retake(p)} aria-label={t("item.retakeLabel", { n: i + 1 })} disabled={props.disabled}>
                    <Icon name="retake" size={20} />
                  </button>
                ) : null}
                <button type="button" className="icon-btn" onClick={() => remove(p, i)} aria-label={t("item.deleteLabel", { n: i + 1 })} disabled={props.disabled}>
                  <Icon name="delete" size={20} />
                </button>
              </div>
            </li>
          ))}
          {now ? (
            <li className="thumb thumb-busy" aria-hidden="true">
              <div className="thumb-frame">
                {now.photo ? <img src={now.photo} alt="" /> : null}
                <Spinner />
              </div>
            </li>
          ) : null}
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
      {told.map((words, i) => (
        <Banner key={i} tone="error">
          {words}
        </Banner>
      ))}

      {full ? null : <div className="stack-buttons">{props.prefer === "upload" ? [uploadButton, scanButton] : [scanButton, uploadButton]}</div>}

      {now || props.action ? <div className="sticky-actions">{now ? <ReadingCard now={now} onStop={stop} /> : props.action}</div> : null}

      <input ref={uploadRef} className="sr-only" type="file" accept="image/*,application/pdf" multiple tabIndex={-1} aria-hidden="true" onChange={(e) => handleFiles(e, "upload")} />
      <input
        ref={captureRef}
        className="sr-only"
        type="file"
        accept="image/*,application/pdf"
        capture="environment"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => handleFiles(e, "camera")}
      />

      {props.camera.open ? (
        <Suspense fallback={<div className="camera" aria-busy="true" />}>
          <CameraView
            remaining={retakePage ? 1 : remaining}
            existing={retakePage ? props.pages.indexOf(retakePage) : used}
            lastThumbUrl={lastImage?.url}
            single={Boolean(retakePage)}
            expect={props.expect}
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
