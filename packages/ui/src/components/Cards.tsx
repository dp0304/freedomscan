import type { MouseEvent, ReactElement, ReactNode } from "react";
import { cx } from "./cx.ts";
import { Icon, type IconName } from "./Icon.tsx";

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

function SelectBox({ selected, onChange, label, className }: { selected: boolean; onChange?: (v: boolean) => void; label: string; className?: string }) {
  return (
    <label className={cx("fs-select-box", className)}>
      <input type="checkbox" checked={selected} onChange={(e) => onChange?.(e.currentTarget.checked)} aria-label={label} />
      <span className="fs-select-box__mark" aria-hidden="true">
        <Icon name="check" size={14} strokeWidth={2.5} />
      </span>
    </label>
  );
}

/** A sheet of paper with skeleton text lines — never a blank rectangle. */
function ThumbPlaceholder() {
  return (
    <span className="fs-thumb-placeholder" aria-hidden="true">
      <span className="fs-thumb-placeholder__lines" />
    </span>
  );
}

// ---------------------------------------------------------------------------
// DocumentCard (grid): the paper sits in a well (aspect 4:5); below it the title (2 lines,
// full title in the tooltip) and footnote metadata; status pills only when there is something
// to say. Hover shows the select circle and quick actions; selected rings the well.
// ---------------------------------------------------------------------------
export interface DocumentCardProps extends PrimaryActionProps {
  title: string;
  /** What is written on the card when a part of the title stands elsewhere on it; the tooltip has it all. */
  name?: string;
  meta?: ReactNode;
  thumbnail?: ReactNode;
  /** @deprecated The fallback is always a sketched page now. */
  thumbnailIcon?: IconName;
  /** Status pills, e.g. <Badge tone="warning">Please confirm</Badge>. */
  badges?: ReactNode;
  /** Quick actions shown on hover / focus at the top-right of the well (small ghost buttons). */
  actions?: ReactNode;
  /** Selection mode is on: the select circle stays visible. */
  selectable?: boolean;
  selected?: boolean;
  /** When set, the select circle is available on hover even outside selection mode. */
  onSelectedChange?: (selected: boolean) => void;
  selectLabel?: string;
  className?: string;
}

export function DocumentCard({
  title,
  name = title,
  meta,
  thumbnail,
  thumbnailIcon: _thumbnailIcon,
  badges,
  actions,
  selectable = false,
  selected = false,
  onSelectedChange,
  selectLabel,
  className,
  ...action
}: DocumentCardProps) {
  return (
    <article
      className={cx(
        "fs-doc-card",
        selectable && "fs-doc-card--selecting",
        selected && "fs-doc-card--selected",
        action.active && "fs-doc-card--active",
        className,
      )}
    >
      <div className="fs-doc-card__well">{thumbnail ?? <ThumbPlaceholder />}</div>
      <div className="fs-doc-card__text">
        <span className="fs-doc-card__title-wrap" title={title}>
          <PrimaryAction {...action} className="fs-doc-card__title fs-stretched">
            {name}
          </PrimaryAction>
        </span>
        {meta ? <div className="fs-doc-card__meta">{meta}</div> : null}
        {badges ? <div className="fs-doc-card__badges">{badges}</div> : null}
      </div>
      {actions ? <div className="fs-doc-card__actions">{actions}</div> : null}
      {selectable || selected || onSelectedChange ? (
        <SelectBox className="fs-doc-card__select" selected={selected} onChange={onSelectedChange} label={selectLabel ?? `Select ${title}`} />
      ) : null}
    </article>
  );
}

// ---------------------------------------------------------------------------
// ListRow: 64 tall, 36×48 paper thumbnail, title + footnote metadata, trailing chevron or "more".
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
  thumbnailIcon: _thumbnailIcon,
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
        <div className="fs-row__thumb">{thumbnail ?? <ThumbPlaceholder />}</div>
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
