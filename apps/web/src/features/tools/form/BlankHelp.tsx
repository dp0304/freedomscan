/** Below the blank somebody writes in: what the data card has for it, today and a calendar, and how to move what stands there. */
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { Doubt } from "@freedomscan/core";
import { type BlankValue, isFilled } from "@freedomscan/core/sheet";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import type { ProfileCard } from "@freedomscan/schema";
import { Icon, type IconName } from "@freedomscan/ui";
import { useI18n } from "../../../i18n/index.tsx";
import { isoDate } from "../../../lib/dates.ts";
import { placed, shiftOf, type Shift } from "./answers.ts";
import { type Form } from "./useForm.ts";
import { useBlankName } from "./words.ts";

/** Marks for a place where no box was found. */
const MARKS = ["✓", "✕", "●"] as const;
/** More than this would be a list to read, not a choice to make. */
const MOST = 5;

const same = (a: BlankValue, b: BlankValue): boolean => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : (a || "") === (b || ""));

interface Offer {
  key: string;
  label: string;
  icon?: IconName;
  value: BlankValue;
}

interface HelpProps {
  form: Form;
  b: FoundBlank;
  cards: readonly ProfileCard[];
  /** The card that was used last. */
  mine: ProfileCard | null;
  doubt: Doubt | undefined;
  /** Back into the blank. */
  onBack: () => void;
  /** It is gone. */
  onGone: () => void;
}

export function BlankHelp({ form, b, cards, mine, doubt, onBack, onGone }: HelpProps) {
  const { t } = useI18n();
  const name = useBlankName(form)(b);
  const calendar = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ x: number; y: number; from: Shift; wide: number; high: number } | null>(null);
  // At the foot of the window it would open out of sight.
  useEffect(() => void box.current?.scrollIntoView?.({ block: "nearest" }), []);
  const value = form.valueOf(b);
  const free = !form.blanks.includes(b);
  const shift = shiftOf(form.answers, b);
  // In a field of a PDF the file says where the words stand.
  const movable = b.field === undefined && b.kind !== "checkbox" && (free || isFilled(value));
  const day = form.isDay(b);
  const today = day ? form.day(b, isoDate(new Date())) : null;
  const offers: Offer[] = [
    ...(today && !same(today, value) ? [{ key: "today", label: t("form.today"), icon: "clock" as const, value: today }] : []),
    ...form.choices(b, cards, mine).filter((c) => c.key !== "today" && !same(c.value, value)).slice(0, MOST).map((c): Offer => ({ key: `${c.who?.id ?? ""}${c.key}${c.text}`, label: c.text.replace(/\n/g, " "), value: c.value, ...(c.who ? { icon: "users" as const } : {}) })),
    ...(free ? MARKS.map((m): Offer => ({ key: m, label: m, value: m })) : []),
  ];
  if (!offers.length && !day && !movable && !doubt) return null;

  const put = (v: BlankValue) => {
    form.settle();
    form.write(b, v);
    form.settle();
    onBack();
  };
  const move = (x: number, y: number, size = 1) => form.move(b, { x: shift.x + x, y: shift.y + y, size: shift.size * size });
  const grip = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      const sheet = e.currentTarget.closest(".sheet")!.getBoundingClientRect();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, from: shift, wide: sheet.width, high: sheet.height };
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const d = drag.current;
      if (d) form.move(b, { x: d.from.x + (e.clientX - d.x) / d.wide, y: d.from.y + (e.clientY - d.y) / d.high, size: d.from.size });
    },
    onPointerUp() {
      drag.current = null;
      form.settle();
      onBack();
    },
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      const step = e.shiftKey ? 0.02 : 0.003;
      const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const)[e.key as "ArrowLeft"];
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      move(by[0] * step, by[1] * step * 0.7);
    },
  };
  /** One stop for the keyboard: the arrows go through what is offered. */
  const walk = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      return onBack();
    }
    const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    const at = all.indexOf(e.target as HTMLElement);
    if (at + by < 0) onBack();
    else all[Math.min(all.length - 1, at + by)]?.focus();
  };

  const [x0, y0, , y1] = placed(b, shift).box;
  return (
    // Below the blank, above it at the foot of the page. The room before it gives way where the paper ends.
    <span className="blank-help-line" style={y1 > 0.93 ? { bottom: `calc(${(1 - y0) * 100}% + 7px)` } : { top: `calc(${y1 * 100}% + 7px)` }}>
      <span style={{ flexBasis: `${Math.max(0, x0) * 100}%` }} />
      <span
        ref={box}
        className="blank-help"
        role="group"
        aria-label={t("form.suggestions", { name })}
        onKeyDown={walk}
        // A click here must not take the hands off the blank.
        onPointerDown={(e) => (e.target as HTMLElement).closest(".blank-help__grip, input") || e.preventDefault()}
      >
        {doubt ? (
          <span className="blank-help__doubt" role="status">
            <Icon name="warning" size={14} /> {t(`form.doubt.${doubt}`)}
          </span>
        ) : null}
        {offers.length || day ? (
          <span className="blank-help__row">
            {offers.map((o) => (
              <button key={o.key} type="button" tabIndex={-1} className="blank-help__chip" onClick={() => put(o.value)}>
                {o.icon ? <Icon name={o.icon} size={14} /> : null}
                <span>{o.label}</span>
              </button>
            ))}
            {day ? (
              <span className="blank-help__day">
                <button
                  type="button"
                  tabIndex={-1}
                  className="blank-help__chip"
                  onClick={() => {
                    const field = calendar.current;
                    field?.focus();
                    // Not in every browser; the field itself is there in any case.
                    try {
                      field?.showPicker();
                    } catch {
                      /* the field has the focus and can be typed into */
                    }
                  }}
                >
                  <Icon name="calendar" size={14} />
                  <span>{t("form.calendar")}</span>
                </button>
                <input
                  ref={calendar}
                  type="date"
                  tabIndex={-1}
                  aria-label={t("form.calendar")}
                  onChange={(e) => {
                    const v = e.currentTarget.value && form.day(b, e.currentTarget.value);
                    if (v) put(v);
                  }}
                />
              </span>
            ) : null}
          </span>
        ) : null}
        {movable ? (
          <span className="blank-help__row blank-help__row--tools">
            <button type="button" tabIndex={-1} className="blank-help__tool blank-help__grip" aria-label={t("form.move")} title={t("form.move")} {...grip}>
              <Icon name="grip" size={16} />
            </button>
            <button type="button" tabIndex={-1} className="blank-help__tool" aria-label={t("form.smaller")} title={t("form.smaller")} onClick={() => move(0, 0, 1 / 1.12)}>
              <Icon name="minus" size={16} />
            </button>
            <button type="button" tabIndex={-1} className="blank-help__tool" aria-label={t("form.larger")} title={t("form.larger")} onClick={() => move(0, 0, 1.12)}>
              <Icon name="plus" size={16} />
            </button>
            <button
              type="button"
              tabIndex={-1}
              className="blank-help__tool"
              aria-label={t("form.remove")}
              title={t("form.remove")}
              onClick={() => {
                if (free) {
                  form.drop(b);
                  return onGone();
                }
                put(b.kind === "signature" ? false : b.units ? b.units.map(() => "") : "");
              }}
            >
              <Icon name="trash" size={16} />
            </button>
          </span>
        ) : null}
      </span>
    </span>
  );
}
