import { Icon } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import "./news.css";

/** Quiet: a number when there is something new, nothing that moves. */
export function Bell({ count, open, onClick }: { count: number; open: boolean; onClick: () => void }) {
  const { t, fmt } = useI18n();
  const label = count ? t("news.count", { count }) : t("shell.notifications");
  return (
    <button type="button" className="fs-btn fs-btn--ghost fs-btn--icon bell" aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={label} onClick={onClick}>
      <Icon name="bell" size={20} />
      {count ? (
        <span className="bell__count" aria-hidden="true">
          {count > 99 ? `${fmt.number(99)}+` : fmt.number(count)}
        </span>
      ) : null}
    </button>
  );
}
