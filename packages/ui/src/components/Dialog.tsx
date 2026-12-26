import { useEffect, useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { cx } from "./cx.ts";
import { Icon } from "./Icon.tsx";
import { Button } from "./Button.tsx";

/**
 * Whether the last thing the person did was a tap or a click. Safari takes every focus set while a dialog opens for the
 * keyboard's and rings the first control, which then looks chosen already; other browsers keep this in mind by themselves.
 */
let tapped = false;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => void (tapped = true), true);
  document.addEventListener("keydown", () => void (tapped = false), true);
}
/** What waits for letters: shown as such however the dialog was opened. */
const TYPED = 'textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="range"])';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Action buttons, right-aligned (stacked on narrow screens). */
  footer?: ReactNode;
  /** "dialog" = centered on web, bottom sheet on narrow screens; "sheet" = always a bottom sheet. */
  variant?: "dialog" | "sheet";
  size?: "sm" | "md" | "lg" | "xl";
  /** Escape / backdrop click / × close the dialog. Default true. Consent screens set false. */
  dismissible?: boolean;
  closeLabel?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  /** Keep the title for screen readers but draw no header (command palette, custom layouts). */
  hideHeader?: boolean;
}

/**
 * Dialog (web) / bottom sheet (narrow screens): `elevated`, `lg` radius, `lg` shadow over a
 * blurred scrim; widths 440 / 560 / 720 (1160 for full editors); `headline` title + close; actions right, primary last.
 * Uses the native <dialog> element so focus is contained (inert background), Escape works,
 * and focus returns to the opener on close.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  variant = "dialog",
  size = "md",
  dismissible = true,
  closeLabel = "Close",
  initialFocus,
  className,
  hideHeader = false,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      if (typeof dialog.showModal === "function") {
        try {
          dialog.showModal();
        } catch {
          dialog.setAttribute("open", "");
        }
      } else {
        dialog.setAttribute("open", "");
      }
      const target =
        initialFocus?.current ??
        dialog.querySelector<HTMLElement>("[data-autofocus]") ??
        dialog.querySelector<HTMLElement>(
          'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]):not(.fs-dialog__close), [href], [tabindex]:not([tabindex="-1"])',
        );
      (target ?? dialog).focus?.(tapped && !target?.matches(TYPED) ? { focusVisible: false } : undefined);
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
      const back = opener.current as HTMLElement | null;
      if (back && typeof back.focus === "function" && back.isConnected) back.focus();
    }
  }, [open, initialFocus]);

  // Taken away while it is open: closed first, while it is still there. Nothing behind an open dialog takes the focus.
  useLayoutEffect(
    () => () => {
      const dialog = ref.current;
      if (!dialog?.open) return;
      if (typeof dialog.close === "function") dialog.close();
      const back = opener.current as HTMLElement | null;
      if (back?.isConnected) back.focus?.();
    },
    [],
  );

  return (
    <dialog
      ref={ref}
      className={cx("fs-dialog", `fs-dialog--${variant}`, `fs-dialog--${size}`, className)}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        // A file field in here that was closed without a choice says "cancel", too, and that comes up to the dialog: it stays.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (dismissible) onCloseRef.current();
      }}
      onClick={(e) => {
        if (dismissible && e.target === e.currentTarget) onCloseRef.current();
      }}
      onKeyDown={(e) => {
        // happy-dom / older engines: make Escape work even without the native cancel event.
        if (e.key === "Escape") {
          e.stopPropagation();
          if (dismissible) {
            e.preventDefault();
            onCloseRef.current();
          }
        }
      }}
    >
      {open ? (
        <div className="fs-dialog__panel">
          {variant === "sheet" ? <div className="fs-dialog__handle" aria-hidden="true" /> : <div className="fs-dialog__handle fs-dialog__handle--narrow" aria-hidden="true" />}
          <header className={cx("fs-dialog__header", hideHeader && "fs-visually-hidden")}>
            <h2 id={titleId} className="fs-dialog__title">
              {title}
            </h2>
            {dismissible && !hideHeader ? (
              <button type="button" className="fs-dialog__close" aria-label={closeLabel} onClick={() => onCloseRef.current()}>
                <Icon name="close" size={18} />
              </button>
            ) : null}
          </header>
          <div className="fs-dialog__body">
            {description ? (
              <p id={descId} className="fs-dialog__description">
                {description}
              </p>
            ) : null}
            {children}
          </div>
          {footer ? <footer className="fs-dialog__footer">{footer}</footer> : null}
        </div>
      ) : null}
    </dialog>
  );
}

/** Bottom sheet (mobile pattern; also usable on web for pickers). */
export function BottomSheet(props: Omit<DialogProps, "variant">) {
  return <Dialog {...props} variant="sheet" />;
}

// ---------------------------------------------------------------------------
// ConsentDialog (§12.6, §13.16): plain-language explanation, Agree and Disagree equally
// prominent (same variant, same size, same width), link to the full policy. Not dismissible:
// the person makes a choice.
// ---------------------------------------------------------------------------
export interface ConsentDialogProps {
  open: boolean;
  title: string;
  /** Plain-language summary: what is collected and why. */
  children: ReactNode;
  agreeLabel?: string;
  disagreeLabel?: string;
  onAgree: () => void;
  onDisagree: () => void;
  links?: { label: string; href: string }[];
}

export function ConsentDialog({
  open,
  title,
  children,
  agreeLabel = "Agree",
  disagreeLabel = "Disagree",
  onAgree,
  onDisagree,
  links = [],
}: ConsentDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={() => undefined}
      dismissible={false}
      title={title}
      size="sm"
      className="fs-consent"
      footer={
        <div className="fs-consent__choices">
          <Button variant="secondary" block onClick={onDisagree}>
            {disagreeLabel}
          </Button>
          <Button variant="secondary" block onClick={onAgree}>
            {agreeLabel}
          </Button>
        </div>
      }
    >
      <div className="fs-consent__body">{children}</div>
      {links.length ? (
        <p className="fs-consent__links">
          {links.map((l) => (
            <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
              {l.label}
            </a>
          ))}
        </p>
      ) : null}
    </Dialog>
  );
}
