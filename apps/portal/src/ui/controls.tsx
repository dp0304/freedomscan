import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { Icon, type IconName } from "./icons.tsx";

/** `hero` (brand gradient) is for the one thing a page is about; at most one is on screen. */
export type ButtonVariant = "hero" | "primary" | "secondary" | "text";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  icon?: IconName;
  /** Spinner replaces the label; width stays the same (§12.6). */
  loading?: boolean;
  block?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ variant = "primary", icon, loading, block, className, children, disabled, type, ...rest }: ButtonProps) {
  const cls = ["btn", `btn-${variant}`, block ? "btn-block" : "", loading ? "is-loading" : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <button type={type ?? "button"} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      <span className="btn-label">
        {icon ? <Icon name={icon} size={22} /> : null}
        {children}
      </span>
      {loading ? <Spinner className="btn-spinner" /> : null}
    </button>
  );
}

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <span className={className ? `spinner ${className}` : "spinner"} role={label ? "status" : undefined} aria-label={label}>
      <span aria-hidden="true" />
    </span>
  );
}

export type Tone = "info" | "success" | "warning" | "error";
const TONE_ICON: Record<Tone, IconName> = { info: "info", success: "check_circle", warning: "warning", error: "error" };

/** Inline banner (§12.6): icon + text, never color alone; errors are announced. */
export function Banner({ tone = "info", children, action, live }: { tone?: Tone; children: ReactNode; action?: ReactNode; live?: boolean }) {
  const role = tone === "error" ? "alert" : live ? "status" : undefined;
  return (
    <div className={`banner banner-${tone}`} role={role}>
      <Icon name={TONE_ICON[tone]} className="banner-icon" size={20} />
      <div className="banner-body">{children}</div>
      {action ? <div className="banner-action">{action}</div> : null}
    </div>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="progress">
      <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}>
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  help?: ReactNode;
  error?: string | null;
  trailing?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

/** Labeled input with help and error text wired to aria-describedby. */
export function TextField({ label, help, error, trailing, className, ...input }: TextFieldProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errId = `${id}-err`;
  const describedBy = [help ? helpId : "", error ? errId : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`field${error ? " has-error" : ""}${className ? ` ${className}` : ""}`}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className={`field-control${trailing ? " has-trailing" : ""}`}>
        <input id={id} className="input" aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} />
        {trailing}
      </div>
      {help ? (
        <p className="field-help" id={helpId}>
          {help}
        </p>
      ) : null}
      {error ? (
        <p className="field-error" id={errId} role="alert">
          <Icon name="error" size={16} /> {error}
        </p>
      ) : null}
    </div>
  );
}
