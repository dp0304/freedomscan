/** Groups and lines of the info panel. */
import type { ReactNode } from "react";
import { cx, Icon } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";

export function Group({ id, title, children, action }: { id: string; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="info-group" aria-labelledby={id}>
      <div className="info-group__head">
        <h2 id={id} className="info-group__title">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One fact: its name on the left, what is known beside it, what can be done about it at the end. */
export function Row({
  name,
  label,
  children,
  action,
  open = false,
  dim = false,
  pick,
  onEdit,
}: {
  /** Finds the line again, for the cursor that comes back to it. */
  name?: string;
  label: string;
  children: ReactNode;
  action?: ReactNode;
  /** Somebody still has to look at it. */
  open?: boolean;
  /** Nothing is known. */
  dim?: boolean;
  pick?: { active: boolean; title: string; onPick: () => void };
  /** It can be corrected: with the pen, or a double click. */
  onEdit?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const body = (
    <>
      <span className="info-row__label">{label}</span>
      <span className="info-row__value">{children}</span>
    </>
  );
  return (
    <div className={cx("info-row", open && "info-row--open", dim && "info-row--dim", (pick || onEdit) && "info-row--live", pick?.active && "info-row--active")} data-row={name}>
      {pick ? (
        // (the second click of a double one is not meant to put the light out again)
        <button type="button" className="info-row__main" onClick={(e) => e.detail < 2 && pick.onPick()} onDoubleClick={onEdit} aria-pressed={pick.active} title={pick.title}>
          {body}
        </button>
      ) : (
        <div className="info-row__main" onDoubleClick={onEdit}>
          {body}
        </div>
      )}
      {action || onEdit ? (
        <div className="info-row__action">
          {onEdit ? (
            <button type="button" className="info-eye info-pen" onClick={onEdit} title={t("fieldRow.edit")} aria-label={`${t("fieldRow.edit")}: ${label}`}>
              <Icon name="pen" size={16} />
            </button>
          ) : null}
          {action}
        </div>
      ) : null}
    </div>
  );
}
