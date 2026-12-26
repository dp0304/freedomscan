import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "../tokens.ts";
import { cx } from "./cx.ts";
import { Icon, type IconName } from "./Icon.tsx";

export type ToastTone = "neutral" | "success" | "error";

export interface ToastOptions {
  message: ReactNode;
  tone?: ToastTone;
  /** Destructive actions must offer "Undo" (§12.6). */
  action?: { label: string; onClick: () => void };
  /** Another answer, before that one: "No thanks". It closes the toast as well, so there is no × then. */
  other?: { label: string; onClick: () => void };
  /** Default 4000 ms (§12.6 / motion.toastMs). Timers pause while hovered or focused. */
  durationMs?: number;
}

interface ToastItem extends ToastOptions {
  id: string;
}

export interface ToastApi {
  show(options: ToastOptions): string;
  dismiss(id: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

const TONE_ICON: Record<ToastTone, IconName | null> = { neutral: null, success: "success", error: "error" };

function ToastView({ item, paused, onDone, dismissLabel }: { item: ToastItem; paused: boolean; onDone: (id: string) => void; dismissLabel: string }) {
  const remaining = useRef(item.durationMs ?? motion.toastMs);
  const startedAt = useRef(0);

  useEffect(() => {
    if (paused) return;
    startedAt.current = Date.now();
    const timer = setTimeout(() => onDone(item.id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(500, remaining.current - (Date.now() - startedAt.current));
    };
  }, [paused, item.id, onDone]);

  const tone = item.tone ?? "neutral";
  const icon = TONE_ICON[tone];
  const answer = (a: NonNullable<ToastOptions["action"]>, className: string) => (
    <button
      type="button"
      className={className}
      onClick={() => {
        a.onClick();
        onDone(item.id);
      }}
    >
      {a.label}
    </button>
  );
  return (
    <li className={cx("fs-toast", `fs-toast--${tone}`)} role={tone === "error" ? "alert" : "status"}>
      {icon ? <Icon name={icon} size={20} className="fs-toast__icon" /> : null}
      <div className="fs-toast__message">{item.message}</div>
      {item.other ? answer(item.other, "fs-toast__action fs-toast__action--other") : null}
      {item.action ? answer(item.action, "fs-toast__action") : null}
      {item.other ? null : (
        <button type="button" className="fs-toast__close" aria-label={dismissLabel} onClick={() => onDone(item.id)}>
          <Icon name="close" size={16} />
        </button>
      )}
    </li>
  );
}

export interface ToastProviderProps {
  children: ReactNode;
  /** Accessible name of the notification region. */
  label?: string;
  dismissLabel?: string;
  max?: number;
}

export function ToastProvider({ children, label = "Notifications", dismissLabel = "Dismiss", max = 3 }: ToastProviderProps) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [paused, setPaused] = useState(false);
  const counter = useRef(0);

  const dismiss = useCallback((id: string) => setItems((list) => list.filter((t) => t.id !== id)), []);
  const show = useCallback(
    (options: ToastOptions) => {
      counter.current += 1;
      const id = `toast-${counter.current}`;
      setItems((list) => [...list, { ...options, id }].slice(-max));
      return id;
    },
    [max],
  );
  const api = useMemo<ToastApi>(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="fs-toasts"
        role="region"
        aria-label={label}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
        }}
      >
        <ol className="fs-toasts__list">
          {items.map((item) => (
            <ToastView key={item.id} item={item} paused={paused} onDone={dismiss} dismissLabel={dismissLabel} />
          ))}
        </ol>
      </div>
    </ToastContext.Provider>
  );
}
