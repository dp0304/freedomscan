import type { InboxItem, PublicInboxView } from "@freedomscan/schema";
import type { Ref } from "react";
import { useApp } from "../context.ts";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import { pageCount, type ChecklistState, type ChecklistSummary } from "./checklist.ts";

export interface ChecklistViewProps {
  view: PublicInboxView;
  state: ChecklistState;
  summary: ChecklistSummary;
  onOpenItem(item: InboxItem, start?: "camera" | "upload"): void;
  onReview(): void;
  headingRef?: Ref<HTMLHeadingElement>;
}

/** §13.13 — "Anna Lee is requesting documents": name + deadline, checklist, actions, trust line. */
export function ChecklistView({ view, state, summary, onOpenItem, onReview, headingRef }: ChecklistViewProps) {
  const { i18n } = useApp();
  const { t } = i18n;
  const owner = view.ownerDisplayName;
  const started = state.items.some((i) => (state.byId[i.id]?.pages.length ?? 0) > 0);
  const next = summary.next ?? state.items[0] ?? null;

  return (
    <section aria-labelledby="inbox-title">
      <header className="intro">
        <h1 id="inbox-title" className="title" tabIndex={-1} ref={headingRef}>
          {t("inbox.title", { owner })}
        </h1>
        <p className="intro-meta">
          <span>{view.name}</span>
          <span aria-hidden="true"> · </span>
          <span>{t("inbox.due", { date: i18n.formatDate(view.expiresAt, "medium") })}</span>
        </p>
      </header>

      <h2 className="section-title">{t("inbox.checklist")}</h2>
      <p className="muted small" aria-live="polite">
        {t("inbox.progress", { done: summary.done, total: summary.total })}
        {" · "}
        {summary.missingRequired.length > 0 ? t("inbox.requiredLeft", { count: summary.missingRequired.length }) : t("inbox.allRequiredDone")}
      </p>
      <ul className="checklist">
        {state.items.map((item) => {
          const s = state.byId[item.id];
          const status = s?.status ?? "empty";
          const pages = pageCount(s);
          const statusText =
            status === "ready"
              ? t("inbox.status.ready", { count: pages })
              : status === "draft"
                ? t("inbox.status.draft", { count: pages })
                : t("inbox.status.empty");
          return (
            <li key={item.id}>
              <button type="button" className={`check-row is-${status}`} onClick={() => onOpenItem(item)}>
                <Icon
                  name={status === "ready" ? "check_circle" : status === "draft" ? "half_circle" : "circle"}
                  className={`check-icon is-${status}`}
                />
                <span className="check-body">
                  <span className="check-title">
                    <span className="check-name">{item.name}</span>
                    <span className={`badge ${item.required ? "badge-required" : "badge-optional"}`}>
                      {item.required ? t("common.required") : t("common.optional")}
                    </span>
                  </span>
                  <span className="check-meta">
                    <span className={`check-status is-${status}`}>{statusText}</span>
                    {item.maxPages ? (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>{t("inbox.maxPages", { count: item.maxPages })}</span>
                      </>
                    ) : null}
                  </span>
                  {item.description ? <span className="check-desc">{item.description}</span> : null}
                </span>
                <Icon name="chevron_right" className="check-chevron" />
              </button>
            </li>
          );
        })}
      </ul>

      <div className="stack-buttons">
        {summary.canSubmit ? (
          <Button icon="arrow_forward" block onClick={onReview}>
            {t("inbox.review")}
          </Button>
        ) : next ? (
          <>
            <Button icon="camera" block onClick={() => onOpenItem(next, "camera")}>
              {started ? t("inbox.next", { item: next.name }) : t("inbox.scanItems")}
            </Button>
            <Button variant="secondary" icon="upload" block onClick={() => onOpenItem(next, "upload")}>
              {t("inbox.uploadFromPhone")}
            </Button>
          </>
        ) : null}
      </div>

      <div className="trust">
        <p className="trust-line">
          <Icon name="shield" size={20} />
          <span>{t("inbox.onlyTo", { owner })}</span>
        </p>
        <p className="muted small">{t("inbox.localFirst")}</p>
        <p className="muted small">{t("inbox.noAccount")}</p>
      </div>
    </section>
  );
}
