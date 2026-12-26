import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { Button, cx, Icon, MenuButton, type ButtonVariant, type IconName } from "@freedomscan/ui";
import { useI18n } from "../i18n/index.tsx";
import { useTopbar } from "../shell/ShellContext.tsx";

/** A page-level action shown in the top bar (collapses to an icon, then into a ⋯ menu). */
export interface PageAction {
  id: string;
  label: string;
  icon: IconName;
  onSelect: () => void;
  variant?: Extract<ButtonVariant, "primary" | "secondary" | "ghost" | "tonal" | "danger">;
  disabled?: boolean;
  loading?: boolean;
  /** Stands in the ⋯ menu only, also where there is room for a button. */
  inMenu?: boolean;
}

/**
 * Page title + actions. They render into the content panel's top bar (title on the left,
 * actions on the right); `subtitle` and `children` stay at the top of the page content.
 * The h1 takes focus after navigation, so screen reader users hear where they landed.
 */
export function PageHeader({
  title,
  meta,
  subtitle,
  actions,
  trailing,
  back,
  children,
}: {
  title: ReactNode;
  /** Short context next to the title in the top bar, e.g. "20 documents". */
  meta?: ReactNode;
  /** An intro sentence at the top of the page. */
  subtitle?: ReactNode;
  actions?: PageAction[];
  /** Custom top-bar controls after the actions (toggles, menus). */
  trailing?: ReactNode;
  back?: { to: string; label: string };
  children?: ReactNode;
}) {
  const slots = useTopbar();
  const heading = (
    <div className="topbar-title">
      {back ? (
        <>
          <Link className="topbar-title__back" to={back.to} title={back.label}>
            <Icon name="chevronLeft" size={16} strokeWidth={2} />
            <span className="topbar-title__back-label">{back.label}</span>
          </Link>
          <span className="topbar-title__sep" aria-hidden="true">
            /
          </span>
        </>
      ) : null}
      <h1 className="topbar-title__text" tabIndex={-1} data-page-title="" title={typeof title === "string" ? title : undefined}>
        {title}
      </h1>
      {meta ? <span className="topbar-title__meta">{meta}</span> : null}
    </div>
  );
  const toolbar = actions?.length ? <TopbarActions actions={actions} /> : (trailing ?? null);
  const intro =
    subtitle || children ? (
      <div className="page-intro">
        {subtitle ? <p className="page-intro__text">{subtitle}</p> : null}
        {children}
      </div>
    ) : null;

  if (!slots.title) {
    return (
      <>
        <header className="page-header">
          {heading}
          {toolbar}
        </header>
        {intro}
      </>
    );
  }
  return (
    <>
      {createPortal(heading, slots.title)}
      {toolbar && slots.actions ? createPortal(toolbar, slots.actions) : null}
      {intro}
    </>
  );
}

/** The actions of a page, from the part of it that knows whether there are any. */
export function PageActions({ actions }: { actions: PageAction[] }) {
  const slots = useTopbar();
  const bar = <TopbarActions actions={actions} />;
  return slots.actions ? createPortal(bar, slots.actions) : bar;
}

/**
 * Labelled buttons on wide panels, icon buttons with tooltips when tighter, a ⋯ menu when narrow (CSS container queries).
 * A single one keeps its words as long as there is room, a lonely + says nothing, and never hides behind a ⋯.
 */
function TopbarActions({ actions }: { actions: PageAction[] }) {
  const { t } = useI18n();
  const menu = (list: PageAction[]) => list.map((a) => ({ id: a.id, label: a.label, icon: a.icon, danger: a.variant === "danger", disabled: a.disabled || a.loading, onSelect: a.onSelect }));
  const rest = actions.filter((a) => a.inMenu);
  const buttons = actions.filter((a) => !a.inMenu);
  const alone = actions.length === 1;
  return (
    <div className="topbar-actions">
      {buttons.map((a) => (
        <Button
          key={a.id}
          className={cx("topbar-actions__btn", buttons.length === 1 && "topbar-actions__btn--named", alone && "topbar-actions__btn--alone")}
          variant={a.variant ?? "secondary"}
          icon={a.icon}
          disabled={a.disabled}
          loading={a.loading}
          title={a.label}
          onClick={a.onSelect}
        >
          {a.label}
        </Button>
      ))}
      {rest.length ? <MenuButton className="topbar-actions__menu" variant="secondary" label={t("doc.moreActions")} items={menu(rest)} /> : null}
      {alone ? null : <MenuButton className="topbar-actions__overflow" label={t("doc.moreActions")} items={menu(actions)} />}
    </div>
  );
}

/** Section heading inside a page, with an optional trailing link/action. */
export function SectionHeader({ id, title, note, action, level = 2, count }: { id?: string; title: ReactNode; /** A few quiet words after it. */ note?: ReactNode; action?: ReactNode; level?: 2 | 3; count?: number }) {
  const H = level === 2 ? "h2" : "h3";
  return (
    <div className="section-header">
      <H id={id} className="section-header__title">
        {title}
        {count != null ? <span className="section-header__count">{count}</span> : null}
      </H>
      {note ? <p className="section-header__note">{note}</p> : null}
      {action ? <div className="section-header__action">{action}</div> : null}
    </div>
  );
}
