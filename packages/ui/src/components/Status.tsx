import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { SyncState } from "@freedomscan/schema";
import { cx } from "./cx.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Button } from "./Button.tsx";

// ---------------------------------------------------------------------------
// FilterChip (§12.6): height 32, full radius; unselected = outline only;
// selected = primary-50 background + primary-700 text + a check (not color alone).
// ---------------------------------------------------------------------------
export interface FilterChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  selected: boolean;
  onChange?: (selected: boolean) => void;
  count?: number;
  icon?: IconName;
  /** Shows a × and calls onRemove instead of toggling (for applied filters). */
  onRemove?: () => void;
  removeLabel?: string;
}

export function FilterChip({ selected, onChange, count, icon, onRemove, removeLabel = "Remove", className, children, onClick, ...rest }: FilterChipProps) {
  if (onRemove) {
    return (
      <span className={cx("fs-chip", "fs-chip--selected", "fs-chip--removable", className)}>
        {icon ? <Icon name={icon} size={16} /> : null}
        <span className="fs-chip__label">{children}</span>
        <button type="button" className="fs-chip__remove" aria-label={`${removeLabel}: ${typeof children === "string" ? children : ""}`.trim()} onClick={onRemove}>
          <Icon name="close" size={14} />
        </button>
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cx("fs-chip", selected && "fs-chip--selected", className)}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) onChange?.(!selected);
      }}
      {...rest}
    >
      {selected ? <Icon name="check" size={16} /> : icon ? <Icon name={icon} size={16} /> : null}
      <span className="fs-chip__label">{children}</span>
      {count != null ? <span className="fs-chip__count">{count}</span> : null}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Badge: icon + text. Status is never conveyed by color alone (§12.1.4, §12.8).
// ---------------------------------------------------------------------------
export type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "primary";

const TONE_ICON: Record<Tone, IconName | null> = {
  neutral: null,
  info: "info",
  success: "success",
  warning: "warning",
  danger: "error",
  primary: null,
};

export interface BadgeProps {
  tone?: Tone;
  icon?: IconName | null;
  children: ReactNode;
  className?: string;
  title?: string;
}

export function Badge({ tone = "neutral", icon, children, className, title }: BadgeProps) {
  const iconName = icon === undefined ? TONE_ICON[tone] : icon;
  return (
    <span className={cx("fs-badge", `fs-badge--${tone}`, className)} title={title}>
      {iconName ? <Icon name={iconName} size={14} /> : null}
      <span>{children}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// SyncStatus (§12.6, §14.3): synced, syncing (animated), offline, failed (danger), conflict (warning).
// ---------------------------------------------------------------------------
export const DEFAULT_SYNC_LABELS: Record<SyncState, string> = {
  local: "Saved on this device",
  syncing: "Syncing",
  synced: "Synced",
  offline: "Offline",
  conflict: "Conflict",
  failed: "Sync failed",
};

const SYNC_ICON: Record<SyncState, IconName> = {
  local: "monitor",
  syncing: "sync",
  synced: "success",
  offline: "cloudOff",
  conflict: "warning",
  failed: "error",
};

export interface SyncStatusProps {
  state: SyncState;
  /** e.g. "just now", "3 documents waiting". */
  detail?: string;
  labels?: Partial<Record<SyncState, string>>;
  compact?: boolean;
  className?: string;
}

export function SyncStatus({ state, detail, labels, compact = false, className }: SyncStatusProps) {
  const text = labels?.[state] ?? DEFAULT_SYNC_LABELS[state];
  return (
    <span className={cx("fs-sync", `fs-sync--${state}`, compact && "fs-sync--compact", className)} data-state={state}>
      <Icon name={SYNC_ICON[state]} size={compact ? 16 : 18} className={state === "syncing" ? "fs-spin" : undefined} />
      <span className="fs-sync__text">
        {text}
        {detail ? <span className="fs-sync__detail"> · {detail}</span> : null}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// ProgressBar (§12.6): linear bar + page count. Indeterminate when value is undefined.
// ---------------------------------------------------------------------------
export interface ProgressBarProps {
  value?: number;
  max?: number;
  label: string;
  /** e.g. "3 of 12 pages". Shown and announced. */
  valueText?: string;
  className?: string;
}

export function ProgressBar({ value, max = 100, label, valueText, className }: ProgressBarProps) {
  const indeterminate = value == null;
  const pct = indeterminate ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className={cx("fs-progress", indeterminate && "fs-progress--indeterminate", className)}>
      <div className="fs-progress__top">
        <span className="fs-progress__label">{label}</span>
        {valueText ? <span className="fs-progress__value">{valueText}</span> : null}
      </div>
      <div
        className="fs-progress__track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={indeterminate ? undefined : value}
        aria-valuetext={valueText}
      >
        <div className="fs-progress__fill" style={indeterminate ? undefined : { width: `${pct}%` }} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Banner (§12.6): info / success / warning / error, inline (never a modal).
// ---------------------------------------------------------------------------
export type BannerTone = "info" | "success" | "warning" | "error";
const BANNER_ICON: Record<BannerTone, IconName> = { info: "info", success: "success", warning: "warning", error: "error" };

export interface BannerProps {
  tone?: BannerTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: { label: string; onClick: () => void; loading?: boolean };
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
  /** Override the default live-region role (error → alert, others → status). Use "none" for static banners. */
  role?: "alert" | "status" | "none";
}

export function Banner({ tone = "info", title, children, action, onDismiss, dismissLabel = "Dismiss", className, role }: BannerProps) {
  const resolvedRole = role ?? (tone === "error" ? "alert" : "status");
  return (
    <div className={cx("fs-banner", `fs-banner--${tone}`, className)} role={resolvedRole === "none" ? undefined : resolvedRole}>
      <Icon name={BANNER_ICON[tone]} size={20} className="fs-banner__icon" />
      <div className="fs-banner__body">
        {title ? <p className="fs-banner__title">{title}</p> : null}
        {children ? <div className="fs-banner__text">{children}</div> : null}
      </div>
      {action ? (
        <Button variant="text" size="sm" className="fs-banner__action" onClick={action.onClick} loading={action.loading}>
          {action.label}
        </Button>
      ) : null}
      {onDismiss ? (
        <button type="button" className="fs-banner__dismiss" aria-label={dismissLabel} onClick={onDismiss}>
          <Icon name="close" size={18} />
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// EmptyState (§12.6, §13.17): 120px line illustration, title, one line, primary action.
// ---------------------------------------------------------------------------
export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  /** Illustration variant; all are single-color line drawings (§12.9). */
  illustration?: "documents" | "search" | "cloud" | "tool" | "lock" | "inbox" | "none";
  action?: { label: string; onClick: () => void; icon?: IconName };
  secondaryActions?: { label: string; onClick: () => void; icon?: IconName }[];
  className?: string;
  headingLevel?: 2 | 3;
}

function Illustration({ kind }: { kind: NonNullable<EmptyStateProps["illustration"]> }) {
  if (kind === "none") return null;
  const common = {
    width: 120,
    height: 120,
    viewBox: "0 0 120 120",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "fs-empty__art",
  };
  // Brand concept (§12.9): the four corners of a scan frame, the top-right one opening outward.
  const frame = <path d="M22 38V28a6 6 0 0 1 6-6h10M98 82v10a6 6 0 0 1-6 6H82M38 98H28a6 6 0 0 1-6-6V82M82 22h10l12-12" />;
  switch (kind) {
    case "documents":
      return (
        <svg {...common}>
          {frame}
          <path d="M44 34h24l10 10v40a2 2 0 0 1-2 2H44a2 2 0 0 1-2-2V36a2 2 0 0 1 2-2z" />
          <path d="M68 34v10h10M50 56h20M50 64h20M50 72h12" />
        </svg>
      );
    case "search":
      return (
        <svg {...common}>
          {frame}
          <circle cx="56" cy="56" r="18" />
          <path d="m69 69 15 15" />
        </svg>
      );
    case "cloud":
      return (
        <svg {...common}>
          {frame}
          <path d="M44 78a12 12 0 0 1-1.6-23.9 15 15 0 0 1 28.9 3.6A10.5 10.5 0 0 1 72 78z" />
        </svg>
      );
    case "lock":
      return (
        <svg {...common}>
          {frame}
          <rect x="42" y="54" width="36" height="28" rx="4" />
          <path d="M50 54v-8a10 10 0 0 1 20 0v8M60 64v8" />
        </svg>
      );
    case "inbox":
      return (
        <svg {...common}>
          {frame}
          <path d="M38 64l7-20a4 4 0 0 1 3.8-2.7h22.4A4 4 0 0 1 75 44l7 20v14a4 4 0 0 1-4 4H42a4 4 0 0 1-4-4z" />
          <path d="M38 64h12l3 5h14l3-5h12" />
        </svg>
      );
    case "tool":
    default:
      return (
        <svg {...common}>
          {frame}
          <path d="M66 40a12 12 0 0 0-11.5 15.7L38.8 71.4a5 5 0 0 0 7.1 7.1l15.7-15.7A12 12 0 0 0 78 52l-7.4 7.4-7-1-1-7L70 44a12 12 0 0 0-4-4z" />
        </svg>
      );
  }
}

export function EmptyState({ title, description, illustration = "documents", action, secondaryActions, className, headingLevel = 2 }: EmptyStateProps) {
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className={cx("fs-empty", className)}>
      <Illustration kind={illustration} />
      <H className="fs-empty__title">{title}</H>
      {description ? <p className="fs-empty__text">{description}</p> : null}
      {action || secondaryActions?.length ? (
        <div className="fs-empty__actions">
          {action ? (
            <Button icon={action.icon} onClick={action.onClick}>
              {action.label}
            </Button>
          ) : null}
          {secondaryActions?.map((a) => (
            <Button key={a.label} variant="secondary" icon={a.icon} onClick={a.onClick}>
              {a.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
