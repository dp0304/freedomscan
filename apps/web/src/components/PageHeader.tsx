import type { ReactNode } from "react";
import { Link } from "react-router";
import { Icon } from "@freedomscan/ui";

/**
 * Page title row. The h1 takes focus after navigation (the shell moves focus to it), so screen
 * reader users hear where they landed.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  back,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  back?: { to: string; label: string };
  children?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header__row">
        <div className="page-header__titles">
          {back ? (
            <Link className="page-header__back" to={back.to}>
              <Icon name="chevronLeft" size={18} />
              <span>{back.label}</span>
            </Link>
          ) : null}
          <h1 className="page-header__title" tabIndex={-1} data-page-title="">
            {title}
          </h1>
          {subtitle ? <p className="page-header__subtitle">{subtitle}</p> : null}
        </div>
        {actions ? <div className="page-header__actions">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}

/** Section heading inside a page, with an optional trailing link/action. */
export function SectionHeader({ id, title, action, level = 2 }: { id?: string; title: ReactNode; action?: ReactNode; level?: 2 | 3 }) {
  const H = level === 2 ? "h2" : "h3";
  return (
    <div className="section-header">
      <H id={id} className="section-header__title">
        {title}
      </H>
      {action ? <div className="section-header__action">{action}</div> : null}
    </div>
  );
}
