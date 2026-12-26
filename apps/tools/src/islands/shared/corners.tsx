import type { Point, Quad } from "@freedomscan/imaging";
import type { Locale } from "@freedomscan/schema";
import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { fmt } from "../../i18n/format.ts";
import type { CornersUi } from "../../i18n/types.ts";
import type { Picture } from "../../lib/browser/picture.ts";
import { clampPoint, fullQuad, isConvexQuad, nudgeCorner } from "../../lib/scan.ts";
import { Icon } from "./Icon.tsx";
import { Paper } from "./scan.tsx";

/**
 * Corner editor (§8.2.1 crop): the photo on a dark well (camera/crop is always dark), the outside of
 * the outline dimmed, four handles. Handles follow the pointer (pointer capture, so a drag keeps
 * going off the handle) with a magnifier while dragging; each is a button whose arrow keys move it by
 * 0.5% of the photo (Shift: 2.5%). Apply is the one primary action; it is disabled, with the reason
 * in text, while the corners are crossed.
 *
 * Corners are in the coordinates of the photo the caller decoded (`width × height`), in screen order:
 * top-left, top-right, bottom-right, bottom-left.
 */
export interface CornerEditorProps {
  ui: CornersUi;
  /** What is being edited ("Page 2 of 3", "Back"), shown after the heading. */
  label: string;
  /** Display copy of the photo (any size, same aspect as `width × height`). */
  photo: Picture;
  width: number;
  height: number;
  /** The detection, or a 5% inset: where the handles start and what Reset goes back to. */
  start: Quad;
  /** Corners in use, when opened from "Adjust corners" (else `start`). */
  current?: Quad;
  /** Why it opened by itself (no outline found / an uncertain one). */
  reason?: "notFound" | "unsure";
  busy?: boolean;
  /** Extra content under the hint (e.g. the blur note). */
  note?: ReactNode;
  onApply(q: Quad): void;
  /** Present when opened by hand: closes without changes. */
  onCancel?(): void;
}

const LOUPE_CSS = 112;
const LOUPE_ZOOM = 2.5;

export function CornerEditor(props: CornerEditorProps) {
  const { ui, width, height } = props;
  const [pts, setPts] = useState<Quad>(() => (props.current ?? props.start).map((p) => ({ ...p })) as Quad);
  const [active, setActive] = useState<number | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const photoCanvas = useRef<HTMLCanvasElement | null>(null);
  const loupe = useRef<HTMLCanvasElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const drag = useRef<{ index: number; pointer: number; dx: number; dy: number } | null>(null);
  const titleId = useId();
  const hintId = useId();
  const keysId = useId();
  const errorId = useId();
  const names = [ui.topLeft, ui.topRight, ui.bottomRight, ui.bottomLeft];
  const convex = isConvexQuad(pts);

  // Announce the editor: focus its heading when it opens.
  useEffect(() => {
    heading.current?.focus({ preventScroll: false });
  }, []);

  // Magnifier while dragging: the photo around the dragged corner, zoomed, with a cross-hair.
  useEffect(() => {
    const c = loupe.current;
    const src = photoCanvas.current;
    const b = box.current;
    if (active === null || !c || !src || !b) return;
    const p = pts[active];
    const rect = b.getBoundingClientRect();
    if (rect.width <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const size = Math.round(LOUPE_CSS * dpr);
    if (c.width !== size) {
      c.width = size;
      c.height = size;
    }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    // Source window: LOUPE_CSS / ZOOM css px of the shown photo, in the display copy's pixels.
    const perCss = src.width / rect.width;
    const win = (LOUPE_CSS / LOUPE_ZOOM) * perCss;
    const cx = (p.x / width) * src.width;
    const cy = (p.y / height) * src.height;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, cx - win / 2, cy - win / 2, win, win, 0, 0, size, size);
    const m = size / 2;
    ctx.lineWidth = Math.max(1, dpr);
    for (const [color, off] of [
      ["rgba(0,0,0,0.55)", dpr],
      ["#ffffff", 0],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(m + off, m - 14 * dpr + off);
      ctx.lineTo(m + off, m + 14 * dpr + off);
      ctx.moveTo(m - 14 * dpr + off, m + off);
      ctx.lineTo(m + 14 * dpr + off, m + off);
      ctx.stroke();
    }
  }, [active, pts, width, height]);

  function setCorner(i: number, p: Point) {
    setPts((prev) => {
      const next = prev.map((q) => ({ ...q })) as Quad;
      next[i] = clampPoint(p, width, height);
      return next;
    });
  }

  /** Pointer position → photo coordinates. */
  function toPhoto(e: ReactPointerEvent<HTMLElement>): Point | null {
    const b = box.current?.getBoundingClientRect();
    if (!b || b.width <= 0 || b.height <= 0) return null;
    return { x: ((e.clientX - b.left) / b.width) * width, y: ((e.clientY - b.top) / b.height) * height };
  }

  function onPointerDown(e: ReactPointerEvent<HTMLButtonElement>, i: number) {
    if (props.busy || (e.pointerType === "mouse" && e.button !== 0)) return;
    const at = toPhoto(e);
    if (!at) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
    // Keep the offset between the pointer and the corner, so the corner doesn't jump to the finger.
    drag.current = { index: i, pointer: e.pointerId, dx: pts[i].x - at.x, dy: pts[i].y - at.y };
    setActive(i);
  }

  function onPointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const at = toPhoto(e);
    if (at) setCorner(d.index, { x: at.x + d.dx, y: at.y + d.dy });
  }

  function onPointerEnd(e: ReactPointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer !== e.pointerId) return;
    drag.current = null;
    setActive(null);
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>, i: number) {
    const next = nudgeCorner(pts[i], e.key, e.shiftKey, width, height);
    if (!next) return;
    e.preventDefault();
    setCorner(i, next);
  }

  const pct = (p: Point) => ({ left: `${(p.x / width) * 100}%`, top: `${(p.y / height) * 100}%` });
  const poly = pts.map((p) => `${p.x / width},${p.y / height}`).join(" ");
  const aspect = width / height;
  const dragged = active !== null ? pts[active] : null;

  return (
    <section className="corner-editor" aria-labelledby={titleId}>
      <div className="corner-head">
        <h3 className="corner-title" id={titleId} ref={heading} tabIndex={-1}>
          <Icon name="corners" />
          <span>
            {ui.adjust}
            <span className="corner-of"> · {props.label}</span>
          </span>
        </h3>
        {props.reason && (
          <p className="copy-note is-warn">
            <Icon name="warn" size={18} />
            <span>{props.reason === "notFound" ? ui.notFound : ui.unsure}</span>
          </p>
        )}
        <p className="field-hint" id={hintId}>
          {ui.hint}
        </p>
        {props.note}
      </div>

      <div className="corner-well">
        <div className="corner-photo" ref={box} style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, calc(var(--corner-max-h) * ${aspect.toFixed(4)}))` }}>
          <Paper image={props.photo} className="corner-canvas" canvasRef={photoCanvas} />
          <svg className="corner-svg" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <path className="corner-shade" fillRule="evenodd" d={`M0 0H1V1H0Z M${poly.replaceAll(" ", " L")}Z`} />
            <polygon className={`corner-outline${convex ? "" : " is-crossed"}`} points={poly} />
          </svg>
          {pts.map((p, i) => (
            <button
              key={i}
              type="button"
              className={`corner-handle${active === i ? " is-dragging" : ""}`}
              style={pct(p)}
              aria-label={names[i]}
              aria-describedby={`${hintId} ${keysId}`}
              disabled={props.busy}
              onPointerDown={(e) => onPointerDown(e, i)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onLostPointerCapture={onPointerEnd}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              <span className="corner-dot" aria-hidden="true" />
            </button>
          ))}
          {dragged && (
            <canvas
              ref={loupe}
              className={`corner-loupe${dragged.x / width < 0.5 ? " is-right" : ""}`}
              style={{ width: LOUPE_CSS, height: LOUPE_CSS }}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      <p className="visually-hidden" id={keysId}>
        {ui.keys}
      </p>

      {!convex && (
        <p className="copy-note is-warn corner-error" id={errorId}>
          <Icon name="warn" size={18} />
          <span>{ui.crossed}</span>
        </p>
      )}
      <div className="actions corner-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!convex || props.busy}
          aria-describedby={convex ? undefined : errorId}
          onClick={() => props.onApply(pts.map((p) => ({ ...p })) as Quad)}
        >
          <Icon name="check" />
          {ui.apply}
        </button>
        <button type="button" className="btn btn-secondary" disabled={props.busy} onClick={() => setPts(props.start.map((p) => ({ ...p })) as Quad)}>
          <Icon name="reset" />
          {ui.reset}
        </button>
        <button type="button" className="btn btn-secondary" disabled={props.busy} onClick={() => setPts(fullQuad(width, height))}>
          <Icon name="corners" />
          {ui.wholePhoto}
        </button>
        {props.onCancel && (
          <button type="button" className="btn btn-text" disabled={props.busy} onClick={props.onCancel}>
            {ui.cancel}
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * "Choose another photo": a plain file input for images (no `capture`, so phones offer the camera
 * and the library alike), styled as a small secondary button.
 */
export function ChoosePhoto(props: { label: string; disabled?: boolean; onFile(file: File): void }) {
  return (
    <label className={`btn btn-secondary btn-small${props.disabled ? " is-disabled" : ""}`}>
      <input
        type="file"
        className="visually-hidden"
        accept="image/*"
        disabled={props.disabled}
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (f) props.onFile(f);
        }}
      />
      <Icon name="camera" size={18} />
      {props.label}
    </label>
  );
}

/** A gentle, non-blocking note: icon, text and an optional action under it. */
export function PageNote(props: { tone?: "info" | "warn"; children: ReactNode; action?: ReactNode }) {
  const warn = props.tone === "warn";
  return (
    <div className={`copy-note${warn ? " is-warn" : ""}`}>
      <Icon name={warn ? "warn" : "info"} size={18} />
      <div className="copy-note-body">
        <span>{props.children}</span>
        {props.action}
      </div>
    </div>
  );
}

/** The page shown is not the last word: something that does it better is still being fetched. */
export function FetchingNote({ text, progress, locale }: { text: string; progress: number; locale: Locale }) {
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(progress);
  return (
    <div className="copy-note is-fetching">
      <span className="spinner" aria-hidden="true" />
      <div className="copy-note-body">
        <span>{fmt(text, { percent })}</span>
      </div>
    </div>
  );
}
