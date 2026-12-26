/** Many documents at once: choosing them, how far the work is, and the way back. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RouteBody } from "@freedomscan/schema";
import { Button, useToast, type ToastOptions } from "@freedomscan/ui";
import { useServices } from "../app/services.tsx";
import { useI18n } from "../i18n/index.tsx";
import { useErrorText } from "./states.tsx";

/** Fewer are done before anybody has read that something is going on. */
const MANY = 100;
/** The toast stays as long as the work takes. */
const STAYS_MS = 24 * 3_600_000;

/** Which documents are chosen. Escape lets them go, unless it closes a dialog or a menu. */
export function useSelection() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const selecting = selected.size > 0;
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open], [role='menu']")) return;
      setSelected(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting]);
  const toggle = (id: string, on: boolean) =>
    setSelected((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return { selected, selecting, setSelected, toggle };
}

/** So many of them are done. */
export interface Far {
  done: number;
  of: number;
}

/**
 * Does something to documents. `far` is only there while many are worked on: a page draws it with <FarLine>. A button
 * that is pressed twice does it once: the second press gets null.
 */
export function useMany() {
  const { data } = useServices();
  const [far, setFar] = useState<Far | null>(null);
  const atWork = useRef(false);
  const change = async (input: RouteBody<"POST /v1/documents/batch">) => {
    if (atWork.current) return null;
    atWork.current = true;
    const of = input.ids.length;
    const tell = (done: number) => of > MANY && setFar({ done, of });
    tell(0);
    try {
      return await data.batch(input, tell);
    } finally {
      atWork.current = false;
      setFar(null);
    }
  };
  return { far, change };
}

/** A line along the edge of what it stands in. It takes no room, so nothing moves when it comes. */
export function FarLine({ far }: { far: Far | null }) {
  const { t } = useI18n();
  return far ? (
    <span className="far-line" role="progressbar" aria-label={t("many.far")} aria-valuemin={0} aria-valuemax={far.of} aria-valuenow={far.done}>
      <span style={{ width: `${(far.done / far.of) * 100}%` }} />
    </span>
  ) : null;
}

/** `follow` hears once how to say that more is done. */
function Undoing({ of, follow }: { of: number; follow: (tell: (done: number) => void) => void }) {
  const { t } = useI18n();
  const [done, setDone] = useState(0);
  useEffect(() => follow(setDone), [follow]);
  return (
    <>
      {t("many.undoing", { count: of })}
      <FarLine far={{ done, of }} />
    </>
  );
}

/** The button "Undo" for the toast that says what was done to `count` documents. `back` tells how many are as they were. */
export function useUndo() {
  const { t } = useI18n();
  const toast = useToast();
  const errorText = useErrorText();
  return (count: number, back: (tell: (done: number) => void) => Promise<unknown>): NonNullable<ToastOptions["action"]> => {
    const undo = async () => {
      let tell: (done: number) => void = () => {};
      const says = count > MANY ? toast.show({ message: <Undoing of={count} follow={(to) => void (tell = to)} />, durationMs: STAYS_MS }) : null;
      try {
        await back((done) => tell(done));
      } catch (e) {
        toast.show({ message: errorText(e), tone: "error" });
      } finally {
        if (says) toast.dismiss(says);
      }
    };
    return { label: t("act.undo"), onClick: () => void undo() };
  };
}

/** Stands over a list while some of it is chosen: how many, and what can be done to them (`children`). `busy`: it is being done, and `far` says how much of it, unless a dialog does. */
export function SelectionBar({ count, busy, far, onClear, children }: { count: number; busy: boolean; far: Far | null; onClear: () => void; children: ReactNode }) {
  const { t, fmt } = useI18n();
  return (
    <div className="selection-bar" role="region" aria-label={t("docs.batchActions")}>
      <Button variant="ghost" size="sm" icon="close" iconOnly disabled={busy} onClick={onClear}>
        {t("act.clearSelection")}
      </Button>
      <span className="selection-bar__count" aria-live="polite" data-short={fmt.number(count)}>
        <span>{t("docs.selected", { count })}</span>
      </span>
      <div className="selection-bar__actions">{children}</div>
      <FarLine far={far} />
    </div>
  );
}
