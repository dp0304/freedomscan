import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cx } from "./cx.ts";
import { Icon, type IconName } from "./Icon.tsx";

/**
 * primary = the one filled action per view; hero = the gradient scan button (one per screen);
 * secondary = white with a ring; tonal = primary-subtle; ghost = quiet icon/text button;
 * text = inline link-like action in the primary colour; danger = destructive, where somebody says yes to it;
 * danger-quiet = what opens that question: on a page it must not be the loudest thing.
 */
export type ButtonVariant = "primary" | "hero" | "secondary" | "tonal" | "ghost" | "text" | "danger" | "danger-quiet";
export type ButtonSize = "md" | "sm";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Spinner replaces the leading icon (or overlays the label); the width stays fixed. Clicks are ignored. */
  loading?: boolean;
  icon?: IconName;
  iconEnd?: IconName;
  /** Square icon-only button. Requires an `aria-label` (also shown as the tooltip). */
  iconOnly?: boolean;
  block?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Spinner({ size = 18, label }: { size?: number; label?: string }) {
  return (
    <span
      className="fs-spinner"
      style={{ width: size, height: size }}
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

export function VisuallyHidden({ children, as: As = "span" }: { children: ReactNode; as?: "span" | "div" | "h2" }) {
  return <As className="fs-visually-hidden">{children}</As>;
}

/**
 * Buttons (visual-language.md › Buttons): 40 tall (32 small), `control` radius, `subhead` label.
 * Icon-only buttons are 36 (32 small) square; their label is kept for screen readers and shown as
 * the tooltip. Loading swaps the leading icon for a spinner
 * (or overlays the label when there is no icon) so the width never changes.
 */
export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  iconEnd,
  iconOnly = false,
  block = false,
  className,
  children,
  type = "button",
  onClick,
  disabled,
  title,
  ...rest
}: ButtonProps) {
  const iconSize = size === "sm" ? 16 : 18;
  const overlay = loading && !icon;
  return (
    <button
      type={type}
      className={cx(
        "fs-btn",
        `fs-btn--${variant}`,
        size === "sm" && "fs-btn--sm",
        iconOnly && "fs-btn--icon",
        block && "fs-btn--block",
        loading && "fs-btn--loading",
        overlay && "fs-btn--loading-overlay",
        className,
      )}
      disabled={disabled}
      title={title ?? (iconOnly ? (rest["aria-label"] ?? (typeof children === "string" ? children : undefined)) : undefined)}
      aria-busy={loading || undefined}
      aria-disabled={loading ? true : undefined}
      onClick={(e) => {
        if (loading) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      {...rest}
    >
      <span className="fs-btn__content">
        {icon ? loading ? <Spinner size={iconSize - 2} /> : <Icon name={icon} size={iconOnly ? 20 : iconSize} /> : null}
        {children != null && children !== false ? (
          <span className={iconOnly ? "fs-visually-hidden" : "fs-btn__label"}>{children}</span>
        ) : null}
        {iconEnd ? <Icon name={iconEnd} size={iconSize} className="fs-btn__end" /> : null}
      </span>
      {overlay ? (
        <span className="fs-btn__spinner">
          <Spinner size={iconSize} />
        </span>
      ) : null}
    </button>
  );
}

export interface LinkButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  iconEnd?: IconName;
  block?: boolean;
}

/** Anchor styled as a button (for navigation, downloads). */
export function LinkButton({ variant = "secondary", size = "md", icon, iconEnd, block, className, children, ...rest }: LinkButtonProps) {
  const iconSize = size === "sm" ? 16 : 18;
  return (
    <a className={cx("fs-btn", `fs-btn--${variant}`, size === "sm" && "fs-btn--sm", block && "fs-btn--block", className)} {...rest}>
      <span className="fs-btn__content">
        {icon ? <Icon name={icon} size={iconSize} /> : null}
        <span className="fs-btn__label">{children}</span>
        {iconEnd ? <Icon name={iconEnd} size={iconSize} className="fs-btn__end" /> : null}
      </span>
    </a>
  );
}

/** Keyboard key hint (⌘K, /, Esc). Decorative unless given a label. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={cx("fs-kbd", className)}>{children}</kbd>;
}
