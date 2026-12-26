/**
 * Corner editor (§8.2 crop): the photo as taken with the document outline's four corners as
 * handles. It opens by itself when the detector found no outline or an unsure one
 * (`reliable === false`) — instead of silently using the whole photo — and from "Adjust corners".
 * Drag a corner (a magnifier shows what is under the finger), or focus it and use the arrow keys
 * (Shift = bigger steps). Corners are fractions of the photo (`NormQuad`), so the engine can apply
 * them to the preview and to the full-resolution photo alike.
 *
 * Also here: the gentle "this photo is blurry" note with a way to pick another photo.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import type { RgbaImage } from "@freedomscan/imaging";
import { Button, Dialog, Icon, Spinner } from "@freedomscan/ui";
import { useI18n, type MessageKey } from "../i18n/index.tsx";
import { scan } from "../lib/scan/client.ts";
import { FULL_FRAME, insetQuad, isUsableQuad, type Detection, type NormPoint, type NormQuad } from "../lib/scan/helpers.ts";

/** "check" = opened because the outline is missing or unsure; "adjust" = the person asked. */
export type CornerMode = "check" | "adjust";

const CORNER_LABELS: MessageKey[] = ["scan.corners.tl", "scan.corners.tr", "scan.corners.br", "scan.corners.bl"];
const DEFAULT_QUAD = insetQuad(0.06);
const LOUPE = 112;
const LOUPE_ZOOM = 3;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function drawImage(canvas: HTMLCanvasElement | null, img: RgbaImage) {
  if (!canvas) return;
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d")?.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
}

export function CornerDialog({
  open,
  photoKey,
  current,
  mode,
  onApply,
  onClose,
}: {
  open: boolean;
  /** Engine key of a loaded photo (prepare / docLoad / examLoad). */
  photoKey: string | null;
  /** Corners in use now (set by hand earlier); otherwise the detected outline. */
  current: NormQuad | null;
  mode: CornerMode;
  onApply: (quad: NormQuad) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [image, setImage] = useState<RgbaImage | null>(null);
  const [detection, setDetection] = useState<Detection | null>(null);
  const [quad, setQuad] = useState<NormQuad>(current ?? DEFAULT_QUAD);
  const [failed, setFailed] = useState(false);
  const currentRef = useRef(current);
  currentRef.current = current;

  useEffect(() => {
    if (!open || !photoKey) return;
    let live = true;
    setImage(null);
    setFailed(false);
    scan("photo", { key: photoKey, maxSide: 1400 })
      .then((r) => {
        if (!live) return;
        setImage(r.image);
        setDetection(r.detection);
        setQuad(currentRef.current ?? r.detection?.quad ?? DEFAULT_QUAD);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [open, photoKey]);

  const usable = isUsableQuad(quad);
  const intro = mode === "adjust" ? t("scan.corners.adjustHint") : !image ? undefined : detection ? t("scan.corners.unsure") : t("scan.corners.none");

  // In <body>: the editor opens over other dialogs (the scan review), whose styles must not reach it.
  return createPortal(
    <Dialog
      open={open}
      onClose={onClose}
      title={t("scan.corners.title")}
      description={intro}
      closeLabel={t("shell.close")}
      size="lg"
      className="corner-dialog"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" disabled={!image || !usable} onClick={() => onApply(quad)}>
            {t("scan.corners.apply")}
          </Button>
        </>
      }
    >
      {image ? (
        <CornerEditor image={image} quad={quad} onChange={setQuad} />
      ) : (
        <div className="corner-editor__placeholder" aria-busy={!failed}>
          {failed ? (
            <p className="copy-note copy-note--warn">
              <Icon name="warning" size={16} /> {t("scan.corners.failed")}
            </p>
          ) : (
            <Spinner size={20} label={t("shell.loading")} />
          )}
        </div>
      )}
      <div className="corner-editor__tools">
        <Button size="sm" variant="secondary" icon="scan" disabled={!image} onClick={() => setQuad(detection?.quad ?? DEFAULT_QUAD)}>
          {detection ? t("scan.corners.detected") : t("scan.reset")}
        </Button>
        <Button size="sm" variant="secondary" icon="image" disabled={!image} onClick={() => setQuad(FULL_FRAME)}>
          {t("scan.corners.whole")}
        </Button>
      </div>
      {usable ? (
        <p className="corner-editor__hint">{t("scan.corners.hint")}</p>
      ) : (
        <p className="corner-editor__hint corner-editor__hint--bad" role="status">
          <Icon name="warning" size={16} /> {t("scan.corners.bad")}
        </p>
      )}
    </Dialog>,
    document.body,
  );
}

/** The photo, the outline and its four handles. */
function CornerEditor({ image, quad, onChange }: { image: RgbaImage; quad: NormQuad; onChange: (quad: NormQuad) => void }) {
  const { t } = useI18n();
  const frame = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const grab = useRef<{ index: number; dx: number; dy: number } | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const keysId = useId();

  useEffect(() => drawImage(photo.current, image), [image]);

  // The magnifier: LOUPE_ZOOM × the on-screen size, centred on the active corner.
  useEffect(() => {
    const out = loupe.current;
    const src = photo.current;
    const box = frame.current;
    if (active === null || !out || !src || !box) return;
    const p = quad[active]!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = Math.round(LOUPE * dpr);
    if (out.width !== size) out.width = out.height = size;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    const scale = box.clientWidth / image.width;
    const span = LOUPE / (LOUPE_ZOOM * Math.max(1e-3, scale));
    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, p.x * image.width - span / 2, p.y * image.height - span / 2, span, span, 0, 0, size, size);
  }, [active, quad, image]);

  const move = (index: number, p: NormPoint) => {
    onChange(quad.map((q, i) => (i === index ? { x: clamp01(p.x), y: clamp01(p.y) } : q)) as unknown as NormQuad);
  };

  const at = (e: ReactPointerEvent) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const onDown = (index: number, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.currentTarget.focus();
    const p = at(e);
    grab.current = { index, dx: quad[index]!.x - p.x, dy: quad[index]!.y - p.y };
    setActive(index);
  };

  const onMove = (index: number, e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = grab.current;
    if (!g || g.index !== index) return;
    const p = at(e);
    move(index, { x: p.x + g.dx, y: p.y + g.dy });
  };

  const onUp = () => {
    grab.current = null;
    setActive(null);
  };

  const onKey = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const dx = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    const dy = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    const step = e.shiftKey ? 0.025 : 0.004;
    const p = quad[index]!;
    move(index, { x: p.x + dx * step, y: p.y + dy * step });
    setActive(index);
  };

  const pts = quad.map((p) => `${(p.x * 100).toFixed(3)} ${(p.y * 100).toFixed(3)}`);
  const activePoint = active !== null ? quad[active] : null;
  // Keep the magnifier on the side away from the corner being moved.
  const loupeSide = activePoint && activePoint.x < 0.5 ? "right" : "left";

  return (
    <div className="corner-editor">
      <div ref={frame} className="corner-editor__frame" style={{ aspectRatio: `${image.width} / ${image.height}`, ["--corner-ar" as string]: String(image.width / image.height) } as CSSProperties}>
        <canvas ref={photo} className="corner-editor__photo" aria-hidden="true" />
        <svg className="corner-editor__overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="corner-editor__shade" fillRule="evenodd" d={`M0 0H100V100H0Z M${pts.join(" L")} Z`} />
          <polygon className="corner-editor__outline" points={pts.join(" ")} vectorEffect="non-scaling-stroke" />
        </svg>
        {quad.map((p, i) => (
          <button
            key={CORNER_LABELS[i]}
            type="button"
            className={`corner-handle${active === i ? " corner-handle--active" : ""}`}
            style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            aria-label={t(CORNER_LABELS[i]!)}
            aria-describedby={keysId}
            onPointerDown={(e) => onDown(i, e)}
            onPointerMove={(e) => onMove(i, e)}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onKeyDown={(e) => onKey(i, e)}
            onBlur={() => setActive((a) => (a === i ? null : a))}
          >
            <span className="corner-handle__dot" aria-hidden="true" />
          </button>
        ))}
        <div className={`corner-loupe corner-loupe--${loupeSide}`} hidden={active === null} aria-hidden="true">
          <canvas ref={loupe} />
        </div>
      </div>
      <span id={keysId} hidden>
        {t("scan.corners.hint")}
      </span>
    </div>
  );
}

/** "This photo is blurry" — a note, never a blocker; optionally with "Choose another photo". */
export function BlurNote({ onReplace }: { onReplace?: ((file: File) => void) | undefined }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="photo-note" role="note">
      <Icon name="warning" size={16} />
      <p className="photo-note__text">{t("scan.blurry")}</p>
      {onReplace ? (
        <>
          <Button size="sm" variant="text" icon="camera" onClick={() => input.current?.click()}>
            {t("scan.replace")}
          </Button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) onReplace(file);
            }}
          />
        </>
      ) : null}
    </div>
  );
}
