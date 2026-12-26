import { useWorkBar } from "@freedomscan/ui/progress";
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { counted } from "../../i18n/format.ts";
import type { SharedUi } from "../../i18n/types.ts";
import { type Picture, drawPicture } from "../../lib/browser/picture.ts";
import { Icon } from "./Icon.tsx";
import type { Reading } from "./capture.ts";
import type { Progress, TaskStatus } from "./useTask.ts";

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
          <Icon name="upload" />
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

export interface StatusLineProps {
  ui: SharedUi;
  status: TaskStatus;
  /** There is a button that ends what is running. */
  onStop?: () => void;
  /** Photos that are read meanwhile (`useReading`), and the words for it: "Reading photo {n} of {total}…". */
  reading?: { now: Reading | null; status: TaskStatus; stop(): void };
  readingWords?: string;
}

/** What somebody waits for, else the photos being read, else what went wrong. While something runs it stays in sight at the lower edge of the window. */
export function StatusLine({ status, ui, onStop, reading, readingWords = "" }: StatusLineProps) {
  const now = status.kind === "working" ? null : reading?.now;
  const wrong = status.kind === "error" ? status : reading?.status.kind === "error" ? reading.status : null;
  return (
    <div className="status-region" role="status" aria-live="polite">
      {status.kind === "working" && <WorkCard ui={ui} title={status.note ?? ui.working} progress={status.progress} onStop={onStop} />}
      {now && <WorkCard ui={ui} title={counted(readingWords, now.n, now.total, ui.steps.open)} progress={now.progress} onStop={reading?.stop} />}
      {!now && wrong && (
        <div className="banner banner-danger">
          <Icon name="warn" />
          <p>{wrong.message}</p>
        </div>
      )}
    </div>
  );
}

/** What is being done, how far it is, and the way out. */
function WorkCard({ ui, title, progress, onStop }: { ui: SharedUi; title: string; progress: Progress | undefined; onStop?: (() => void) | undefined }) {
  const step = progress?.step && ui.steps[progress.step];
  return (
    <div className="work">
      {!progress && <span className="spinner" aria-hidden="true" />}
      <div className="work-words">
        <strong>{title}</strong>
        {/* (read out once a page, not at every step) */}
        {step && step !== title && <span aria-hidden="true">{step}</span>}
      </div>
      {onStop && (
        <button type="button" className="btn btn-secondary btn-small" onClick={onStop}>
          <Icon name="stop" size={16} />
          {ui.stop}
        </button>
      )}
      {progress && <WorkBar label={title} progress={progress} />}
    </div>
  );
}

function WorkBar({ label, progress: { from, to } }: { label: string; progress: Progress }) {
  const fill = useWorkBar<HTMLSpanElement>(from, to);
  return (
    <span className="work-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(from * 100)}>
      <span className="work-fill" ref={fill} />
    </span>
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
// Pixel preview (draws a picture into a canvas; CSS scales it to the column)
// ---------------------------------------------------------------------------

export function PixelPreview(props: { image: Picture | null; label: string; checker?: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current && props.image) drawPicture(props.image, ref.current);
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

/** A name that is too long for its line breaks where its parts do ("IMG_20261225_" / "0912.jpg"). */
const breakable = (name: string) =>
  (name.match(/[^-_. ]+[-_. ]*|[-_. ]+/g) ?? []).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));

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
              <span className="file-name">{breakable(r.name)}</span>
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

/** The button that makes the file. Once there is one, the blue button is the one that downloads it. */
export const makeButton = (made: boolean) => `btn ${made ? "btn-secondary" : "btn-primary"}`;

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

export function KeepInLibrary({ ui, appUrl }: { ui: SharedUi; appUrl: string | null }) {
  if (!appUrl) return null;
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
