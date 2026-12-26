/** The line of a value while somebody writes another one into it: Enter keeps, Escape drops, leaving the field keeps. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { cx, Icon } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { numberText, periodDays, periodOf, sameValue, type AskKind, type FieldValue, type Typed } from "./value.ts";

/** Something to take with one click instead of writing it. */
export interface Offer {
  value: string | number;
  label: string;
  page?: number;
  currency?: string;
}
export interface Kept {
  value: FieldValue;
  /** It was picked: it stands on this page. */
  page?: number;
  currency?: string;
  /** With a key, a click, or by going somewhere else: then the cursor is there already. */
  left: boolean;
}

/** Keys on glass have no Shift + Enter. */
const onGlass = (): boolean => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export function ValueEditor({
  label,
  kind,
  value,
  text: start = "",
  read = (text) => ({ value: text.trim() || null }),
  choices = [],
  sign,
  offers,
  onKeep,
  onDrop,
}: {
  label: string;
  kind: AskKind;
  value: FieldValue | undefined;
  /** The text it starts with, where one is written. */
  text?: string;
  /** What a text means. */
  read?: (text: string) => Typed;
  choices?: readonly { value: string; label: string }[];
  /** The money an amount is in. */
  sign?: string | undefined;
  /** What else stands on the pages. */
  offers?: (() => Promise<Offer[]>) | undefined;
  onKeep: (kept: Kept) => void;
  onDrop: (left: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const over = useRef(false);
  const [text, setText] = useState(start);
  const [days, setDays] = useState<[string, string]>(() => (kind === "date" ? [typeof value === "string" ? value.slice(0, 10) : "", ""] : periodDays(value)));
  const [writing, setWriting] = useState(kind !== "choice");
  const [wrong, setWrong] = useState<string | null>(null);
  const [found, setFound] = useState<Offer[]>([]);
  const glass = useRef(onGlass()).current;
  const dated = kind === "date" || kind === "period";

  useLayoutEffect(() => {
    const field = box.current?.querySelector<HTMLElement>("[data-first]");
    field?.focus({ preventScroll: true });
    if (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type !== "date")) field.select();
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, [writing]);

  // As high as the text, where the browser doesn't do that by itself.
  useLayoutEffect(() => {
    const area = box.current?.querySelector("textarea");
    if (!area || (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content"))) return;
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight}px`;
  }, [text, writing]);

  useEffect(() => {
    let here = true;
    void offers?.().then((list) => here && setFound(list), () => undefined);
    return () => {
      here = false;
    };
    // (once: what stands on the pages doesn't change while somebody writes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pressed = useRef(false);
  useEffect(() => {
    const down = () => void (pressed.current = true);
    const up = () => void (pressed.current = false);
    const of = { capture: true };
    addEventListener("pointerdown", down, of);
    for (const end of ["pointerup", "pointercancel"]) addEventListener(end, up, of);
    return () => {
      removeEventListener("pointerdown", down, of);
      for (const end of ["pointerup", "pointercancel"]) removeEventListener(end, up, of);
    };
  }, []);

  const keep = (kept: Kept) => {
    over.current = true;
    onKeep(kept);
  };
  const drop = (left: boolean) => {
    if (over.current) return;
    over.current = true;
    onDrop(left);
  };

  const finish = (left: boolean) => {
    if (over.current) return;
    let typed: Typed = { value: value ?? null };
    if (dated) {
      const inputs = [...(box.current?.querySelectorAll<HTMLInputElement>('input[type="date"]') ?? [])];
      // (a year of two digits is one of the Romans)
      if (inputs.some((x) => x.validity?.badInput) || days.some((d) => d && d < "1800")) return setWrong(t("fieldRow.notDay"));
      typed = { value: kind === "date" ? days[0] || null : periodOf(...days) };
    } else if (writing && text !== start) typed = read(text);
    if ("wrong" in typed) return setWrong(t("fieldRow.notNumber", { example: numberText(1234.5, locale) }));
    if (left && sameValue(typed.value, value) && !typed.currency) return drop(true);
    keep({ ...typed, left });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // The Enter and the Escape that end a Chinese word belong to the word.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const at = e.target as HTMLElement;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      drop(false);
    } else if (e.key === "Enter" && at.matches("input, textarea")) {
      if (kind === "list" && (e.shiftKey || glass)) return;
      e.preventDefault();
      finish(false);
    } else if (at.getAttribute("role") === "radio" && /^(Arrow|Home$|End$)/.test(e.key)) {
      const all = [...(at.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
      const here = all.indexOf(at);
      const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (here + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
      e.preventDefault();
      all[to]?.focus();
    }
  };

  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    // To another part of the line, or another window came to the front: then the cursor is still in here.
    if (e.currentTarget.contains(e.relatedTarget) || e.currentTarget.contains(document.activeElement)) return;
    if (!pressed.current) return finish(true);
    // The line gets lower when it closes: not while the button of the mouse is down on something below it.
    addEventListener("pointerup", () => setTimeout(() => finish(true)), { once: true, capture: true });
  };

  const day = (at: 0 | 1, name: string, first: boolean) => (
    <span className="value-edit__box">
      <input
        id={first ? id : undefined}
        type="date"
        aria-label={name}
        aria-invalid={wrong ? true : undefined}
        data-first={first || undefined}
        min="1800-01-01"
        max="2199-12-31"
        data-empty={!days[at] || undefined}
        value={days[at]}
        onChange={(e) => {
          const next: [string, string] = [...days];
          next[at] = e.currentTarget.value;
          setDays(next);
          setWrong(null);
        }}
      />
    </span>
  );
  const change = (e: { currentTarget: { value: string } }) => {
    setText(e.currentTarget.value);
    setWrong(null);
  };
  const chosen = typeof value === "string" && value ? value : null;
  const words = chosen && !choices.some((c) => c.value === chosen) ? [...choices, { value: chosen, label: start || chosen }] : choices;
  const has = !sameValue(value, null);

  return (
    <div ref={box} className="info-row value-edit" role="group" aria-label={label} onKeyDown={onKeyDown} onBlur={onBlur}>
      <div className="value-edit__head">
        <label className="value-edit__label" htmlFor={id}>
          {label}
        </label>
        {/* (pressing them must not take the cursor out of the field: that would keep what is to be dropped) */}
        <button type="button" className="info-eye" title={t("fieldRow.drop")} aria-label={t("fieldRow.drop")} onMouseDown={(e) => e.preventDefault()} onClick={() => drop(false)}>
          <Icon name="close" size={16} />
        </button>
        {writing ? (
          <button type="button" className="info-eye value-edit__keep" title={t("fieldRow.keep")} aria-label={t("fieldRow.keep")} onMouseDown={(e) => e.preventDefault()} onClick={() => finish(false)}>
            <Icon name="check" size={16} strokeWidth={2} />
          </button>
        ) : null}
      </div>

      {!writing ? (
        <div className="value-edit__offers" role="radiogroup" aria-label={label}>
          {words.map((c, i) => {
            const on = c.value === chosen;
            const first = chosen ? on : i === 0;
            return (
              <button key={c.value} type="button" role="radio" aria-checked={on} tabIndex={first ? 0 : -1} data-first={first || undefined} className={cx("value-pill", on && "value-pill--on")} onClick={() => keep({ value: c.value, left: false })}>
                {c.label}
              </button>
            );
          })}
          <button type="button" className="value-pill value-pill--quiet" onClick={() => setWriting(true)}>
            {t("fieldRow.other")}
          </button>
          {has ? (
            <button type="button" className="value-pill value-pill--quiet" onClick={() => keep({ value: null, left: false })}>
              {t("act.remove")}
            </button>
          ) : null}
        </div>
      ) : kind === "date" ? (
        day(0, label, true)
      ) : kind === "period" ? (
        <div className="value-edit__two">
          {day(0, t("fieldRow.from"), true)}
          <span aria-hidden="true">–</span>
          {day(1, t("fieldRow.to"), false)}
        </div>
      ) : kind === "number" || kind === "money" ? (
        <span className="value-edit__box">
          {sign ? <span className="value-edit__sign">{sign}</span> : null}
          <input id={id} data-first type="text" inputMode="decimal" autoComplete="off" enterKeyHint="done" aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? `${id}w` : undefined} value={text} onChange={change} />
        </span>
      ) : (
        <span className="value-edit__box value-edit__box--text">
          <textarea id={id} data-first rows={1} autoComplete="off" spellCheck={false} enterKeyHint={kind === "list" ? "enter" : "done"} value={text} onChange={change} />
        </span>
      )}

      {wrong ? (
        <p className="value-edit__wrong" id={`${id}w`} role="alert">
          {wrong}
        </p>
      ) : null}
      {kind === "list" ? <p className="value-edit__note">{t(glass ? "fieldRow.listHintTouch" : "fieldRow.listHint")}</p> : null}
      {writing && (found.length || (dated && has)) ? (
        <div className="value-edit__offers">
          {found.length ? <span className="value-edit__note">{t(dated ? "fieldRow.daysFound" : "fieldRow.amountsFound")}</span> : null}
          {found.map((f) => (
            <button key={f.value} type="button" className="value-pill" onClick={() => keep({ value: f.value, left: false, ...(f.page !== undefined ? { page: f.page } : {}), ...(f.currency ? { currency: f.currency } : {}) })}>
              {f.label}
            </button>
          ))}
          {dated && has ? (
            <button type="button" className="value-pill value-pill--quiet" onClick={() => keep({ value: null, left: false })}>
              {t("act.remove")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
