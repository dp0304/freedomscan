import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { cx } from "./cx.ts";
import { Icon } from "./Icon.tsx";
import { Button } from "./Button.tsx";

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
  size?: "sm" | "md" | "lg";
  /** Escape / backdrop click / × close the dialog. Default true. Consent screens set false. */
  dismissible?: boolean;
  closeLabel?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
}

/**
 * Dialog (web) / bottom sheet (narrow screens) per §12.6: handle, title, content, actions;
 * at most 90% of the viewport; radius 16. Uses the native <dialog> element so focus is
 * contained (inert background), Escape works, and focus returns to the opener on close.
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
      (target ?? dialog).focus?.();
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
      const back = opener.current as HTMLElement | null;
      if (back && typeof back.focus === "function" && back.isConnected) back.focus();
    }
  }, [open, initialFocus]);

  // Unmounting while open: restore focus.
  useEffect(
    () => () => {
      const back = opener.current as HTMLElement | null;
      if (ref.current?.open && back?.isConnected) back.focus?.();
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
          <header className="fs-dialog__header">
            <h2 id={titleId} className="fs-dialog__title">
              {title}
            </h2>
            {dismissible ? (
              <button type="button" className="fs-dialog__close" aria-label={closeLabel} onClick={() => onCloseRef.current()}>
                <Icon name="close" size={20} />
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
