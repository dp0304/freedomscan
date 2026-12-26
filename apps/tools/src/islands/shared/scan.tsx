import { useEffect, useId, useRef, type ReactNode, type Ref } from "react";
import { type Picture, drawPicture } from "../../lib/browser/picture.ts";
import { Icon } from "./Icon.tsx";

/**
 * Building blocks of the multi-page scan tools (photo → scan, carbon copies, exams): the paper
 * preview on its well, the page strip, look tiles and labelled sliders. Paper stays white in dark
 * mode (visual language: "paper is the hero"); selection is a ring plus a check badge, never colour
 * alone.
 */

/** Draws a picture into a canvas that CSS scales; a skeleton page while there is nothing to draw. */
export function Paper(props: { image: Picture | null; label?: string; className?: string; canvasRef?: Ref<HTMLCanvasElement> }) {
  const own = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (own.current && props.image) drawPicture(props.image, own.current);
  }, [props.image]);
  if (!props.image) {
    return (
      <span className={`paper-skeleton${props.className ? ` ${props.className}` : ""}`} aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </span>
    );
  }
  const setRef = (el: HTMLCanvasElement | null) => {
    own.current = el;
    const r = props.canvasRef;
    if (typeof r === "function") r(el);
    else if (r) (r as { current: HTMLCanvasElement | null }).current = el;
  };
  return (
    <canvas
      ref={setRef}
      className={`paper${props.className ? ` ${props.className}` : ""}`}
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : true}
    />
  );
}

/** The large preview: white paper on a sunken well, with a quiet busy veil while it re-renders. */
export function Stage(props: { image: Picture | null; label: string; busy: boolean; overlay?: ReactNode; canvasRef?: Ref<HTMLCanvasElement> }) {
  return (
    <div className="stage" aria-busy={props.busy}>
      <div className="stage-paper">
        <Paper image={props.image} label={props.label} className="stage-canvas" canvasRef={props.canvasRef} />
        {props.overlay}
        {props.busy && (
          <span className="stage-busy" aria-hidden="true">
            <span className="spinner" />
          </span>
        )}
      </div>
    </div>
  );
}

export interface StripPage {
  id: string;
  thumb: Picture | null;
  /** Shown as a small warning mark (with text for screen readers). */
  warning?: string;
}

/** Page thumbnails (buttons; the selected one is pressed) with an optional trailing slot (add more). */
export function PageStrip(props: {
  label: string;
  pages: StripPage[];
  selected: string | null;
  showLabel: (n: number) => string;
  onSelect(id: string): void;
  trailing?: ReactNode;
  /** Photos that are still being read: an empty page for each. */
  coming?: number;
}) {
  return (
    <div className="page-strip-wrap">
      <ol className="page-strip" aria-label={props.label}>
        {props.pages.map((p, i) => {
          const on = p.id === props.selected;
          return (
            <li key={p.id}>
              <button
                type="button"
                className={`page-thumb${on ? " is-selected" : ""}`}
                aria-pressed={on}
                aria-label={p.warning ? `${props.showLabel(i + 1)}. ${p.warning}` : props.showLabel(i + 1)}
                onClick={() => props.onSelect(p.id)}
              >
                <span className="page-thumb-well">
                  <Paper image={p.thumb} />
                  {on && (
                    <span className="tile-check" aria-hidden="true">
                      <Icon name="check" size={14} />
                    </span>
                  )}
                </span>
                <span className="page-thumb-num" aria-hidden="true">
                  {p.warning && <Icon name="warn" size={14} />}
                  {i + 1}
                </span>
              </button>
            </li>
          );
        })}
        {Array.from({ length: Math.min(props.coming ?? 0, 12) }, (_, i) => (
          <li key={`coming-${i}`} className="page-coming" aria-hidden="true">
            <span className="page-thumb-well">
              <Paper image={null} />
            </span>
            <span className="page-thumb-num">{props.pages.length + i + 1}</span>
          </li>
        ))}
        {props.trailing && <li className="page-strip-add">{props.trailing}</li>}
      </ol>
    </div>
  );
}

export interface LookOption<T extends string> {
  value: T;
  label: string;
  thumb: Picture | null;
}

/** Look tiles: a radio group (arrow keys move between looks), each with a live mini preview. */
export function LookStrip<T extends string>(props: {
  legend: string;
  hint?: string;
  value: T;
  options: LookOption<T>[];
  onChange(v: T): void;
  disabled?: boolean;
  footer?: ReactNode;
}) {
  const name = useId();
  const hintId = useId();
  return (
    <fieldset className="looks" disabled={props.disabled} aria-describedby={props.hint ? hintId : undefined}>
      <legend>{props.legend}</legend>
      <div className="look-strip">
        {props.options.map((o) => {
          const on = o.value === props.value;
          return (
            <label key={o.value} className={`look-tile${on ? " is-selected" : ""}`}>
              <input
                type="radio"
                className="visually-hidden"
                name={name}
                value={o.value}
                checked={on}
                onChange={() => props.onChange(o.value)}
              />
              <span className="look-well">
                <Paper image={o.thumb} />
                {on && (
                  <span className="tile-check" aria-hidden="true">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </span>
              <span className="look-name">{o.label}</span>
            </label>
          );
        })}
      </div>
      {props.footer}
      {props.hint && (
        <p className="field-hint" id={hintId}>
          {props.hint}
        </p>
      )}
    </fieldset>
  );
}

/** Labelled range input with a live read-out (native keyboard: arrows, Page Up/Down, Home/End). */
export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  display: string;
  onChange(v: number): void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="slider">
      <div className="slider-head">
        <label htmlFor={id}>{props.label}</label>
        <output htmlFor={id} aria-hidden="true">
          {props.display}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        aria-valuetext={props.display}
        disabled={props.disabled}
        onChange={(e) => props.onChange(Number(e.currentTarget.value))}
      />
    </div>
  );
}
