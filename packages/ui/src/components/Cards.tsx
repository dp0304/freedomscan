import type { MouseEvent, ReactElement, ReactNode } from "react";
import { confidenceLevel, type ConfidenceLevel } from "@freedomscan/schema";
import { cx } from "./cx.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Badge } from "./Status.tsx";

/** Lets apps render their router link (e.g. react-router `<Link>`) for the primary action. */
export type RenderLink = (props: { className: string; children: ReactNode; "aria-current"?: "page" }) => ReactElement;

interface PrimaryActionProps {
  href?: string;
  renderLink?: RenderLink;
  onOpen?: (e: MouseEvent<HTMLElement>) => void;
  active?: boolean;
}

function PrimaryAction({ href, renderLink, onOpen, active, className, children }: PrimaryActionProps & { className: string; children: ReactNode }) {
  const current = active ? ("page" as const) : undefined;
  if (renderLink) return renderLink({ className, children, "aria-current": current });
  if (href)
    return (
      <a className={className} href={href} onClick={onOpen} aria-current={current}>
        {children}
      </a>
    );
  return (
    <button type="button" className={className} onClick={onOpen} aria-current={current}>
      {children}
    </button>
  );
}

function SelectBox({ selected, onChange, label }: { selected: boolean; onChange?: (v: boolean) => void; label: string }) {
  return (
    <label className="fs-select-box">
      <input type="checkbox" checked={selected} onChange={(e) => onChange?.(e.currentTarget.checked)} aria-label={label} />
      <span className="fs-select-box__mark" aria-hidden="true">
        <Icon name="check" size={14} />
      </span>
    </label>
  );
}

function ThumbPlaceholder({ icon = "document", size }: { icon?: IconName; size: number }) {
  return (
    <span className="fs-thumb-placeholder">
      <Icon name={icon} size={size} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// DocumentCard (grid) §12.6: 3:4 thumbnail, radius 10, gray-200 border, title ≤ 2 lines
// 15 semibold, metadata 13 gray-700, status badge top-right, checkbox top-left when selecting.
// Thumbnails keep paper color in dark mode (§12.2).
// ---------------------------------------------------------------------------
export interface DocumentCardProps extends PrimaryActionProps {
  title: string;
  meta?: ReactNode;
  thumbnail?: ReactNode;
  thumbnailIcon?: IconName;
  /** Status badges (top-right), e.g. <Badge tone="warning">Please confirm</Badge>. */
  badges?: ReactNode;
  selectable?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  selectLabel?: string;
  className?: string;
}

export function DocumentCard({
  title,
  meta,
  thumbnail,
  thumbnailIcon,
  badges,
  selectable = false,
  selected = false,
  onSelectedChange,
  selectLabel,
  className,
  ...action
}: DocumentCardProps) {
  return (
    <article className={cx("fs-doc-card", selectable && "fs-doc-card--selecting", selected && "fs-doc-card--selected", action.active && "fs-doc-card--active", className)}>
      <div className="fs-doc-card__thumb">{thumbnail ?? <ThumbPlaceholder icon={thumbnailIcon} size={32} />}</div>
      {badges ? <div className="fs-doc-card__badges">{badges}</div> : null}
      <div className="fs-doc-card__text">
        <PrimaryAction {...action} className="fs-doc-card__title fs-stretched">
          {title}
        </PrimaryAction>
        {meta ? <div className="fs-doc-card__meta">{meta}</div> : null}
      </div>
      {selectable || selected ? (
        <div className="fs-doc-card__select">
          <SelectBox selected={selected} onChange={onSelectedChange} label={selectLabel ?? `Select ${title}`} />
        </div>
      ) : null}
    </article>
  );
}

// ---------------------------------------------------------------------------
// ListRow §12.6: height 64, 40×52 thumbnail, title + metadata, trailing chevron or "more".
// ---------------------------------------------------------------------------
export interface ListRowProps extends PrimaryActionProps {
  title: ReactNode;
  meta?: ReactNode;
  thumbnail?: ReactNode;
  thumbnailIcon?: IconName;
  /** Replaces the default chevron (e.g. a "More" menu button or badges). */
  trailing?: ReactNode;
  badges?: ReactNode;
  selectable?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  selectLabel?: string;
  className?: string;
  /** Smaller leading icon instead of a document thumbnail (settings rows, folders). */
  leadingIcon?: IconName;
}

export function ListRow({
  title,
  meta,
  thumbnail,
  thumbnailIcon,
  trailing,
  badges,
  selectable = false,
  selected = false,
  onSelectedChange,
  selectLabel,
  className,
  leadingIcon,
  ...action
}: ListRowProps) {
  const interactive = Boolean(action.href || action.renderLink || action.onOpen);
  return (
    <div className={cx("fs-row", selected && "fs-row--selected", action.active && "fs-row--active", className)}>
      {selectable || selected ? (
        <SelectBox selected={selected} onChange={onSelectedChange} label={selectLabel ?? `Select ${typeof title === "string" ? title : ""}`} />
      ) : null}
      {leadingIcon ? (
        <span className="fs-row__icon">
          <Icon name={leadingIcon} size={20} />
        </span>
      ) : (
        <div className="fs-row__thumb">{thumbnail ?? <ThumbPlaceholder icon={thumbnailIcon} size={20} />}</div>
      )}
      <div className="fs-row__text">
        {interactive ? (
          <PrimaryAction {...action} className="fs-row__title fs-stretched">
            {title}
          </PrimaryAction>
        ) : (
          <span className="fs-row__title">{title}</span>
        )}
        {meta ? <div className="fs-row__meta">{meta}</div> : null}
      </div>
      {badges ? <div className="fs-row__badges">{badges}</div> : null}
      <div className="fs-row__trailing">{trailing ?? (interactive ? <Icon name="chevronRight" size={20} /> : null)}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// FieldRow §12.6: label 13 gray-700, value 17; medium confidence → yellow "Please confirm";
// clicking highlights the source box on the page (primary-500 2px frame + 10% fill).
// Sensitive values are masked (•••• 1234) with an explicit Show toggle.
// ---------------------------------------------------------------------------
export interface FieldRowLabels {
  pleaseConfirm: string;
  notSure: string;
  confirmed: string;
  show: string;
  hide: string;
  confirm: string;
  showSource: string;
}

export const DEFAULT_FIELD_ROW_LABELS: FieldRowLabels = {
  pleaseConfirm: "Please confirm",
  notSure: "Not sure — please check",
  confirmed: "Confirmed",
  show: "Show",
  hide: "Hide",
  confirm: "Looks right",
  showSource: "Show where this was found",
};

export interface FieldRowProps {
  label: string;
  value: ReactNode;
  confidence?: number;
  confirmed?: boolean;
  /** When set, the value is shown masked until revealed. */
  masked?: { masked: string; revealed: boolean; onToggle: () => void };
  onSelect?: () => void;
  active?: boolean;
  onConfirm?: () => void;
  labels?: Partial<FieldRowLabels>;
  className?: string;
}

export function FieldRow({ label, value, confidence, confirmed, masked, onSelect, active, onConfirm, labels, className }: FieldRowProps) {
  const L = { ...DEFAULT_FIELD_ROW_LABELS, ...labels };
  const level: ConfidenceLevel | null = confidence == null || confirmed ? null : confidenceLevel(confidence);
  const shown = masked ? (masked.revealed ? value : masked.masked) : value;
  const body = (
    <>
      <span className="fs-field__label">{label}</span>
      <span className={cx("fs-field__value", masked && !masked.revealed && "fs-field__value--masked")}>{shown}</span>
    </>
  );
  return (
    <div className={cx("fs-field", active && "fs-field--active", level && `fs-field--${level}`, className)} data-confidence={level ?? undefined}>
      {onSelect ? (
        <button type="button" className="fs-field__main" onClick={onSelect} aria-pressed={active ?? false} title={L.showSource}>
          {body}
        </button>
      ) : (
        <div className="fs-field__main">{body}</div>
      )}
      <div className="fs-field__aside">
        {level === "medium" ? <Badge tone="warning">{L.pleaseConfirm}</Badge> : null}
        {level === "low" ? (
          <Badge tone="warning" icon="help">
            {L.notSure}
          </Badge>
        ) : null}
        {confirmed ? (
          <Badge tone="success" icon="check">
            {L.confirmed}
          </Badge>
        ) : null}
        {level && level !== "high" && onConfirm ? (
          <button type="button" className="fs-field__confirm" onClick={onConfirm}>
            {L.confirm}
          </button>
        ) : null}
        {masked ? (
          <button type="button" className="fs-field__reveal" onClick={masked.onToggle} aria-pressed={masked.revealed} aria-label={`${masked.revealed ? L.hide : L.show}: ${label}`}>
            <Icon name={masked.revealed ? "eyeOff" : "eye"} size={18} />
          </button>
        ) : null}
      </div>
    </div>
  );
}
