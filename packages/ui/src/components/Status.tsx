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
  /** A 6 px leading dot instead of an icon. */
  dot?: boolean;
  children: ReactNode;
  className?: string;
  title?: string;
}

/** Status pill: 22 tall, `label` text, a leading 12 px icon or 6 px dot, tonal fill. */
export function Badge({ tone = "neutral", icon, dot = false, children, className, title }: BadgeProps) {
  const iconName = dot ? null : icon === undefined ? TONE_ICON[tone] : icon;
  return (
    <span className={cx("fs-badge", `fs-badge--${tone}`, className)} title={title}>
      {dot ? <span className="fs-badge__dot" aria-hidden="true" /> : null}
      {iconName ? <Icon name={iconName} size={12} strokeWidth={2.25} /> : null}
      <span className="fs-badge__text">{children}</span>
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
// EmptyState: a 120 px illustration composed of paper sheets (−6° / 4°), scan-frame corners in
// `primary` and one small gradient accent; `headline` title, ≤ 36ch body, one primary action.
// ---------------------------------------------------------------------------
export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  /** Which accent the illustration carries. */
  illustration?: "documents" | "search" | "cloud" | "tool" | "lock" | "inbox" | "trash" | "none";
  /** A picture of its own instead of the paper sheets. */
  art?: ReactNode;
  action?: { label: string; onClick: () => void; icon?: IconName };
  secondaryActions?: { label: string; onClick: () => void; icon?: IconName }[];
  className?: string;
  /** 1 where the empty state is all the page has to say. */
  headingLevel?: 1 | 2 | 3;
  /** Smaller art and spacing, for empty panels and cards. */
  compact?: boolean;
}

const ACCENT_ICON: Record<Exclude<NonNullable<EmptyStateProps["illustration"]>, "none">, IconName> = {
  documents: "scan",
  search: "search",
  cloud: "cloud",
  tool: "tools",
  lock: "lock",
  inbox: "inbox",
  trash: "trash",
};

export function EmptyArt({ kind = "documents", className }: { kind?: Exclude<NonNullable<EmptyStateProps["illustration"]>, "none">; className?: string }) {
  return (
    <div className={cx("fs-empty__art", className)} aria-hidden="true">
      <span className="fs-empty__sheet fs-empty__sheet--back" />
      <span className="fs-empty__sheet fs-empty__sheet--front">
        <span className="fs-empty__lines" />
      </span>
      <svg className="fs-empty__corners" viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 34V24a6 6 0 0 1 6-6h10M86 18h10a6 6 0 0 1 6 6v10M102 86v10a6 6 0 0 1-6 6H86M34 102H24a6 6 0 0 1-6-6V86" />
      </svg>
      <span className="fs-empty__accent">
        <Icon name={ACCENT_ICON[kind]} size={18} strokeWidth={2} />
      </span>
    </div>
  );
}

export function EmptyState({ title, description, illustration = "documents", art, action, secondaryActions, className, headingLevel = 2, compact = false }: EmptyStateProps) {
  const H = `h${headingLevel}` as const;
  return (
    <div className={cx("fs-empty", compact && "fs-empty--compact", className)}>
      {art ? <div className="fs-empty__picture">{art}</div> : illustration === "none" ? null : <EmptyArt kind={illustration} />}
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
            <Button key={a.label} variant={action ? "ghost" : "secondary"} icon={a.icon} onClick={a.onClick}>
              {a.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
