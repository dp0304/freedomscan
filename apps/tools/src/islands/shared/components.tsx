import type { RgbaImage } from "@freedomscan/imaging";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { SharedUi } from "../../i18n/types.ts";
import { rgbaToCanvas } from "../../lib/browser/canvas.ts";
import { Icon } from "./Icon.tsx";
import type { TaskStatus } from "./useTask.ts";

// ---------------------------------------------------------------------------
// File picker: real <input type=file> (keyboard + screen reader friendly), drag & drop as a bonus,
// and a camera button on touch devices (`capture`, §8.19 photo tools).
// ---------------------------------------------------------------------------

export interface FilePickerProps {
  accept: string;
  multiple?: boolean;
  camera?: boolean;
  label: string;
  cameraLabel?: string;
  hint?: string;
  note?: string;
  disabled?: boolean;
  compact?: boolean;
  onFiles(files: File[]): void;
}

export function FilePicker(props: FilePickerProps) {
  const { accept, multiple = false, camera = false, compact = false, disabled = false } = props;
  const [over, setOver] = useState(false);
  const noteId = useId();

  const take = (list: FileList | null | undefined) => {
    if (!list || list.length === 0 || disabled) return;
    const files = Array.from(list);
    props.onFiles(multiple ? files : files.slice(0, 1));
  };

  return (
    <div
      className={`dropzone${over ? " is-over" : ""}${compact ? " is-compact" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!over) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer?.files);
      }}
    >
      {!compact && <Icon name="upload" size={28} />}
      <div className="dropzone-actions">
        <label className={`btn ${compact ? "btn-secondary" : "btn-primary"}${disabled ? " is-disabled" : ""}`}>
          <input
            type="file"
            className="visually-hidden"
            accept={accept}
            multiple={multiple}
            disabled={disabled}
            aria-describedby={props.note ? noteId : undefined}
            onChange={(e) => {
              take(e.currentTarget.files);
              e.currentTarget.value = "";
            }}
          />
          <Icon name={compact ? "upload" : "file"} />
          {props.label}
        </label>
        {camera && (
          <label className={`btn btn-secondary camera-only${disabled ? " is-disabled" : ""}`}>
            <input
              type="file"
              className="visually-hidden"
              accept="image/*"
              capture="environment"
              disabled={disabled}
              onChange={(e) => {
                take(e.currentTarget.files);
                e.currentTarget.value = "";
              }}
            />
            <Icon name="camera" />
            {props.cameraLabel}
          </label>
        )}
      </div>
      {props.hint && !compact && <p className="dropzone-hint">{props.hint}</p>}
      {props.note && (
        <p className="dropzone-note" id={noteId}>
          {props.note}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status line (one polite live region per tool; status is never conveyed by color alone)
// ---------------------------------------------------------------------------

export function StatusLine({ status, ui }: { status: TaskStatus; ui: SharedUi }) {
  return (
    <div className="status-region" role="status" aria-live="polite">
      {status.kind === "working" && (
        <p className="banner banner-info">
          <span className="spinner" aria-hidden="true" />
          <span>{status.note ?? ui.working}</span>
        </p>
      )}
      {status.kind === "soon" && (
        <div className="banner banner-info">
          <Icon name="info" />
          <div>
            <strong>{ui.comingSoonTitle}</strong>
            <p>{ui.comingSoonBody}</p>
          </div>
        </div>
      )}
      {status.kind === "error" && (
        <div className="banner banner-danger">
          <Icon name="warn" />
          <p>{status.message}</p>
        </div>
      )}
    </div>
  );
}

export function Banner({ tone, children }: { tone: "success" | "warning" | "info" | "danger"; children: ReactNode }) {
  const icon = tone === "success" ? "check" : tone === "info" ? "info" : "warn";
  return (
    <div className={`banner banner-${tone}`}>
      <Icon name={icon} />
      <div>{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pixel preview (draws an RgbaImage into a canvas; CSS scales it to the column)
// ---------------------------------------------------------------------------

export function PixelPreview(props: { image: RgbaImage | null; label: string; checker?: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current && props.image) rgbaToCanvas(props.image, ref.current);
  }, [props.image]);
  if (!props.image) return null;
  return (
    <canvas
      ref={ref}
      className={`preview${props.checker ? " checker" : ""}${props.className ? ` ${props.className}` : ""}`}
      role="img"
      aria-label={props.label}
    />
  );
}

// ---------------------------------------------------------------------------
// Choice chips (radio group). Selected = filled + check mark, not color alone (§12.8).
// ---------------------------------------------------------------------------

export function ChoiceChips<T extends string>(props: {
  legend: string;
  value: T;
  options: readonly { value: T; label: string; swatch?: string }[];
  onChange(value: T): void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="choice" disabled={props.disabled}>
      <legend>{props.legend}</legend>
      <div className="chips">
        {props.options.map((o) => {
          const selected = o.value === props.value;
          return (
            <label key={o.value} className={`chip${selected ? " is-selected" : ""}`}>
              <input
                type="radio"
                className="visually-hidden"
                name={name}
                value={o.value}
                checked={selected}
                onChange={() => props.onChange(o.value)}
              />
              {o.swatch && <span className="swatch" style={{ background: o.swatch }} aria-hidden="true" />}
              {selected && <Icon name="check" size={16} />}
              <span>{o.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Ordered file list with move up / down / remove (keyboard operable; drag is not required)
// ---------------------------------------------------------------------------

export interface FileRow {
  id: string;
  name: string;
  meta?: string;
  thumb?: ReactNode;
  extra?: ReactNode;
  children?: ReactNode;
}

export function OrderedFiles(props: {
  rows: FileRow[];
  ui: SharedUi;
  onMove?(id: string, delta: -1 | 1): void;
  onRemove?(id: string): void;
  label: string;
}) {
  const { rows, ui } = props;
  return (
    <ol className="file-list" aria-label={props.label}>
      {rows.map((r, i) => (
        <li key={r.id} className="file-row">
          <div className="file-head">
            {r.thumb}
            <div className="file-main">
              <span className="file-name">{r.name}</span>
              {r.meta && <span className="file-meta">{r.meta}</span>}
            </div>
            <div className="file-actions">
              {r.extra}
              {props.onMove && (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => props.onMove?.(r.id, -1)}
                    disabled={i === 0}
                    aria-label={`${ui.moveUp}: ${r.name}`}
                    title={ui.moveUp}
                  >
                    <Icon name="up" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => props.onMove?.(r.id, 1)}
                    disabled={i === rows.length - 1}
                    aria-label={`${ui.moveDown}: ${r.name}`}
                    title={ui.moveDown}
                  >
                    <Icon name="down" />
                  </button>
                </>
              )}
              {props.onRemove && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => props.onRemove?.(r.id)}
                  aria-label={`${ui.remove}: ${r.name}`}
                  title={ui.remove}
                >
                  <Icon name="close" />
                </button>
              )}
            </div>
          </div>
          {r.children}
        </li>
      ))}
    </ol>
  );
}

export function DownloadButton(props: { label: string; onClick(): void; secondary?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      className={`btn ${props.secondary ? "btn-secondary" : "btn-primary"}`}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      <Icon name="download" />
      {props.label}
    </button>
  );
}

export function KeepInLibrary({ ui, appUrl }: { ui: SharedUi; appUrl: string }) {
  return (
    <p className="keep">
      {ui.keepInLibrary} <a href={appUrl}>{ui.keepInLibraryLink}</a>
    </p>
  );
}

export function PrivacyInline({ ui }: { ui: SharedUi }) {
  return (
    <p className="privacy-inline">
      <Icon name="shield" size={18} />
      {ui.privacyInline}
    </p>
  );
}
