/** The pages of a form, one below the other. What is filled in is painted as it will be saved; over every blank lies a field of its own, for the keyboard and for people who read a page by its labels. */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import type { Doubt } from "@freedomscan/core";
import { isFilled, shownText } from "@freedomscan/core/sheet";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import type { Layer } from "@freedomscan/studio/types";
import { Icon } from "@freedomscan/ui";
import { useI18n } from "../../../i18n/index.tsx";
import { PageImage, usePageDrawer } from "../bench.tsx";
import { type Answers, layersIn, placed, shiftOf } from "./answers.ts";
import { assetsOf } from "./formOut.ts";
import { fieldLook, meantAt, nextCell, partLook, placeStyle, type Target } from "./look.ts";
import type { Form, FormSheet } from "./useForm.ts";
import { useBlankName } from "./words.ts";

/** The answers of a page, painted by the same code that saves them. */
function Painted({ layers, high, signed }: { layers: readonly Layer[]; high: number; signed: Answers["signed"] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver !== "function") return;
    const watch = new ResizeObserver(([e]) => setWidth(Math.round(e!.contentRect.width * Math.min(3, devicePixelRatio || 1))));
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!width) return;
    let gone = false;
    void Promise.all([import("@freedomscan/studio/paint"), assetsOf({ signed })]).then(([paint, assets]) => {
      const canvas = ref.current;
      if (gone || !canvas) return;
      canvas.width = width;
      canvas.height = Math.round((width * high) / 1000);
      const g = canvas.getContext("2d");
      if (g) paint.paintLayers(g, layers, { width: canvas.width, height: canvas.height, assets });
    });
    return () => {
      gone = true;
    };
  }, [layers, width, high, signed]);
  return <canvas ref={ref} className="form-paint" aria-hidden="true" />;
}

interface BlankProps {
  b: FoundBlank;
  form: Form;
  sheet: FormSheet;
  open: boolean;
  doubt: Doubt | undefined;
  onNext: (b: FoundBlank, by: 1 | -1) => void;
  onSign: (b: FoundBlank) => void;
}

/** Into the suggestions below the field, where there are any. */
function toHelp(e: KeyboardEvent<HTMLElement>): boolean {
  const first = e.currentTarget.closest(".sheet")?.querySelector<HTMLElement>(".blank-help button");
  if (!first) return false;
  e.preventDefault();
  first.focus();
  return true;
}

function BlankOnPage({ b, form, sheet, open, doubt, onNext, onSign }: BlankProps) {
  const { t } = useI18n();
  const nameOf = useBlankName(form);
  const keys = useId();
  const at = placed(b, shiftOf(form.answers, b));
  const value = form.valueOf(b);
  const size = shiftOf(form.answers, b).size;
  const page = size === 1 ? sheet.page : { ...sheet.page, size: sheet.page.size * size };
  const name = nameOf(b);
  const common = {
    "data-blank": b.name,
    "data-state": doubt ? "look" : isFilled(value) ? "done" : "empty",
    "aria-label": name,
    ...(b.again ? { tabIndex: -1 } : {}),
  } as const;

  if (b.kind === "checkbox") {
    // The box itself is small; a little more around it is easier to hit.
    const [x0, y0, x1, y1] = at.box;
    const [px, py] = [0.18 * (x1 - x0), 0.18 * (y1 - y0)];
    const words = sheet.words.get(b.name);
    return (
      <>
        <input {...common} id={keys} type="checkbox" className="blank blank--tick" title={name} style={placeStyle([x0 - px, y0 - py, x1 + px, y1 + py])} checked={value === true} onChange={() => form.write(b, value !== true)} />
        {words ? <label htmlFor={keys} className="blank-words" style={placeStyle(words)} /> : null}
      </>
    );
  }
  if (b.kind === "signature") {
    return (
      <button {...common} type="button" className="blank blank--sign" style={placeStyle(at.box)} aria-label={`${t("form.sign")}: ${name}`} onClick={() => onSign(b)}>
        {value === true ? null : (
          <span>
            <Icon name="pen" size={14} /> {t("form.sign")}
          </span>
        )}
      </button>
    );
  }
  if (b.kind === "dropdown") {
    return (
      <select {...common} className="blank blank--list" title={name} style={fieldLook(at, "0", page).style} value={typeof value === "string" ? value : ""} onChange={(e) => form.write(b, e.currentTarget.value)}>
        <option value="" />
        {(b.options ?? []).map((o, i) => (
          <option key={o} value={o}>
            {b.optionLabels?.[i] ?? o}
          </option>
        ))}
      </select>
    );
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const field = e.currentTarget;
    const rows = field.tagName === "TEXTAREA";
    if (e.key === "Enter" && (!rows || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onNext(b, e.shiftKey ? -1 : 1);
    } else if (e.key === "ArrowDown" && (!rows || field.selectionStart === field.value.length)) toHelp(e);
    else if (e.key === "Escape") field.blur();
  };
  const typing = { onKeyDown, autoComplete: "off", spellCheck: false, "aria-describedby": open ? keys : undefined } as const;
  const hint = open ? (
    <span id={keys} hidden>
      {t("form.suggestions.keys")}
    </span>
  ) : null;

  if (b.units) {
    const parts = Array.isArray(value) ? (value as readonly string[]) : [];
    const put = (i: number, text: string, field: HTMLInputElement) => {
      // "3/", "3 " and "3." all mean: on to the next one.
      const on = /[\s/.\-年月日]$/.test(text);
      const words = text.replace(/[\s/.\-年月日]+$/, "");
      form.write(b, b.units!.map((_, j) => (j === i ? words : (parts[j] ?? ""))));
      const full = b.units![i] === "year" ? words.length >= 4 : b.units![i] !== "era" && words.length >= 2;
      const next = field.nextElementSibling;
      if ((full || (on && words)) && next instanceof HTMLInputElement) next.focus();
    };
    return (
      <span role="group" aria-label={name} className="blank-date">
        {b.units.map((unit, i) => (
          <input
            key={i}
            {...common}
            {...typing}
            type="text"
            inputMode={unit === "era" ? "text" : "numeric"}
            className={`blank blank--part${at.parts[i]!.cells ? " blank--cells" : ""}`}
            aria-label={`${name}: ${t(`form.part.${unit}`)}`}
            style={partLook(at, i, parts[i] ?? "", page)}
            value={parts[i] ?? ""}
            onChange={(e) => put(i, e.currentTarget.value, e.currentTarget)}
            onKeyDown={(e) => {
              const before = e.currentTarget.previousElementSibling;
              if (e.key === "Backspace" && !e.currentTarget.value && before instanceof HTMLInputElement) {
                e.preventDefault();
                before.focus();
              } else onKeyDown(e);
            }}
          />
        ))}
        {hint}
      </span>
    );
  }

  const text = shownText(value);
  const look = fieldLook(at, text, page);
  const field = {
    ...common,
    ...typing,
    className: `blank${look.rows ? " blank--rows" : ""}${b.cells ? " blank--cells" : ""}`,
    style: look.style,
    value: text,
    onChange: (e: { currentTarget: HTMLInputElement | HTMLTextAreaElement; nativeEvent: Event }) => {
      const { value: typed } = e.currentTarget;
      const most = b.maxLength;
      // One character in each cell, and nothing is taken away from a word that is still being put together.
      if (b.cells && most && !(e.nativeEvent as InputEvent).isComposing) form.write(b, Array.from(typed.replace(/\s/g, "")).slice(0, most).join(""));
      else form.write(b, typed);
    },
    ...(b.field !== undefined && b.maxLength && !b.cells ? { maxLength: b.maxLength } : {}),
  };
  const cell = open && b.cells ? nextCell(at, Array.from(text.replace(/\s/g, "")).length) : null;
  return (
    <>
      {look.rows ? <textarea {...field} /> : <input {...field} type="text" {...(b.cells ? { onSelect: (e) => e.currentTarget.setSelectionRange(text.length, text.length) } : {})} />}
      {cell ? <span className="blank-cell" style={placeStyle(cell)} aria-hidden="true" /> : null}
      {hint}
    </>
  );
}

/** Its own words show in a field while they are written; in small cells the painted ones do. */
const writesItself = (b: FoundBlank): boolean => (b.kind === "text" && !b.cells && !(b.units && b.parts.some((p) => p.cells)));

function Sheet({ form, sheet, drawer, color, open, doubts, help, ...rest }: Omit<PaperProps, "bytes" | "onOpen" | "ref"> & { sheet: FormSheet; drawer: ReturnType<typeof usePageDrawer>; doubts: ReadonlyMap<string, Doubt> }) {
  const { t } = useI18n();
  const { onAdd, ...asks } = rest;
  const { answers } = form;
  const own = useMemo(() => form.all.filter((b) => b.page === sheet.n), [form.all, sheet.n]);
  const here = own.find((b) => b.name === open);
  const layers = useMemo(() => own.filter((b) => !(b.name === open && writesItself(b))).flatMap((b) => layersIn(answers, b, sheet.page, color)), [own, answers, sheet.page, color, open]);
  /** When the pointer came down: the blank somebody was writing in, and whether it was a finger. */
  const down = useRef<{ writing: string | undefined; finger: boolean }>({ writing: undefined, finger: false });
  const press = (e: MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const [x, y] = [e.clientX - r.left, e.clientY - r.top];
    const { writing, finger } = down.current;
    // On a phone a tick box is five pixels wide: who comes down beside it means it. Zoomed in, a finger aims better.
    const zoom = window.visualViewport?.scale ?? 1;
    const targets = own
      // Beside the field somebody writes in means: out of it.
      .filter((b) => b.name !== writing)
      .map((b): Target => {
        const { box, parts } = placed(b, shiftOf(answers, b));
        if (b.kind === "checkbox") return { b, boxes: [box, sheet.words.get(b.name) ?? box], reach: finger ? 22 / zoom : 5 };
        return { b, boxes: parts.length ? parts.map((p) => p.box) : [box], reach: finger ? 10 / zoom : 0 };
      });
    const near = meantAt(targets, x, y, r);
    const field = near && fieldOf(e.currentTarget.parentElement, near.name);
    if (field) {
      field.focus({ preventScroll: true });
      if (near.kind === "checkbox" || near.kind === "signature") field.click();
    }
    // The first click beside a blank only ends the writing in it.
    else if (!writing) onAdd(sheet.n, x / r.width, y / r.height);
  };
  return (
    <PageImage drawer={drawer} page={sheet.n} width={820} label={t("tools.pages.pageLabel", { n: sheet.n })}>
      <span className="form-ground" onPointerDown={(e) => (down.current = { writing: form.all.find((b) => b.name === open && b.kind !== "checkbox" && b.kind !== "signature")?.name, finger: e.pointerType !== "mouse" })} onClick={press} />
      {own.map((b) => (
        <BlankOnPage key={b.name} b={b} form={form} sheet={sheet} open={b.name === open} doubt={doubts.get(b.name)} {...asks} />
      ))}
      <Painted layers={layers} high={sheet.page.high} signed={answers.signed} />
      {here ? help(here) : null}
    </PageImage>
  );
}

export interface PaperProps {
  form: Form;
  bytes: Uint8Array;
  color: string;
  open: string | null;
  onOpen: (name: string | null) => void;
  onNext: (b: FoundBlank, by: 1 | -1) => void;
  onSign: (b: FoundBlank) => void;
  /** Somebody clicked where the form has no blank; shares of the page. */
  onAdd: (page: number, x: number, y: number) => void;
  /** What is offered for the open blank. */
  help: (b: FoundBlank) => ReactNode;
  ref?: RefObject<HTMLOListElement | null>;
}

/** The finished form, as large as it was filled in. */
export function FinishedForm({ bytes, pages }: { bytes: Uint8Array; pages: number }) {
  const { t } = useI18n();
  const drawer = usePageDrawer(bytes);
  return (
    <ol className="form-pages">
      {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
        <li key={n}>
          <PageImage drawer={drawer} page={n} width={820} label={t("tools.pages.pageLabel", { n })} />
        </li>
      ))}
    </ol>
  );
}

/** Where a blank is written in: the first of its places for a date. */
export const fieldOf = (root: HTMLElement | null, name: string): HTMLElement | undefined => [...(root?.querySelectorAll<HTMLElement>("[data-blank]") ?? [])].find((e) => e.dataset["blank"] === name);

export function FormPaper({ form, bytes, onOpen, ref, ...rest }: PaperProps) {
  const drawer = usePageDrawer(bytes, { blankForms: true });
  const doubts = useMemo(() => new Map(form.doubts.map((d) => [d.blank.name, d.doubt])), [form.doubts]);
  const undo = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z" || e.nativeEvent.isComposing) return;
    // The browser's own undo knows one field, not the form.
    e.preventDefault();
    (e.shiftKey ? form.redo : form.undo)?.();
  };
  return (
    <ol
      ref={ref}
      className="form-pages"
      onKeyDown={undo}
      onFocus={(e) => {
        const name = (e.target as HTMLElement).dataset["blank"];
        if (name) onOpen(name);
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as HTMLElement | null;
        if (!to?.closest("[data-blank], .blank-help")) onOpen(null);
      }}
    >
      {form.sheets.map((s) => (
        <li key={s.n} data-looking={s.status === "waiting" || undefined} style={{ "--n": s.n } as CSSProperties}>
          <Sheet form={form} sheet={s} drawer={drawer} doubts={doubts} {...rest} />
        </li>
      ))}
    </ol>
  );
}
