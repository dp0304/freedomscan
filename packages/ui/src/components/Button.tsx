import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cx } from "./cx.ts";
import { Icon, type IconName } from "./Icon.tsx";

export type ButtonVariant = "primary" | "secondary" | "text" | "danger";
export type ButtonSize = "md" | "sm";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Spinner replaces the label; the button keeps its width (§12.6). Clicks are ignored. */
  loading?: boolean;
  icon?: IconName;
  iconEnd?: IconName;
  /** Square icon-only button. Requires an `aria-label`. */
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
 * Buttons per §12.6: web height 40, radius 10, min width 88. States: normal, pressed
 * (primary-700), disabled (gray-50 bg / gray-500 text), loading (spinner, width unchanged).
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
  ...rest
}: ButtonProps) {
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
        className,
      )}
      disabled={disabled}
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
        {icon ? <Icon name={icon} size={size === "sm" ? 18 : 20} /> : null}
        {children != null && children !== false ? <span className="fs-btn__label">{children}</span> : null}
        {iconEnd ? <Icon name={iconEnd} size={size === "sm" ? 18 : 20} /> : null}
      </span>
      {loading ? (
        <span className="fs-btn__spinner">
          <Spinner size={size === "sm" ? 16 : 18} />
        </span>
      ) : null}
    </button>
  );
}

export interface LinkButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  block?: boolean;
}

/** Anchor styled as a button (for navigation, downloads). */
export function LinkButton({ variant = "secondary", size = "md", icon, block, className, children, ...rest }: LinkButtonProps) {
  return (
    <a className={cx("fs-btn", `fs-btn--${variant}`, size === "sm" && "fs-btn--sm", block && "fs-btn--block", className)} {...rest}>
      <span className="fs-btn__content">
        {icon ? <Icon name={icon} size={size === "sm" ? 18 : 20} /> : null}
        <span className="fs-btn__label">{children}</span>
      </span>
    </a>
  );
}
