import type { InboxItem, PublicInboxView } from "@freedomscan/schema";
import type { Ref } from "react";
import { useApp } from "../context.ts";
import { Button } from "../ui/controls.tsx";
import { Hero } from "../ui/Hero.tsx";
import { Icon } from "../ui/icons.tsx";
import { pageCount, type ChecklistState, type ChecklistSummary } from "./checklist.ts";
import { ItemArt } from "./ItemArt.tsx";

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
      <Hero
        id="inbox-title"
        headingRef={headingRef}
        eyebrow={view.name}
        title={t("inbox.title", { owner })}
        scene="packet"
        foot={
          <>
            <span className="hero-bar" aria-hidden="true">
              <span style={{ width: `${summary.total ? (summary.done / summary.total) * 100 : 0}%` }} />
            </span>
            <p aria-live="polite">
              {t("inbox.progress", { done: summary.done, total: summary.total })}
              {" · "}
              {summary.missingRequired.length > 0 ? t("inbox.requiredLeft", { count: summary.missingRequired.length }) : t("inbox.allRequiredDone")}
            </p>
          </>
        }
      >
        <p className="hero-line">
          <Icon name="clock" size={18} />
          <span>{t("inbox.due", { date: i18n.formatDate(view.expiresAt, "medium") })}</span>
        </p>
      </Hero>

      <h2 className="section-title">{t("inbox.checklist")}</h2>
      <ul className="rows">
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
              <button type="button" className="row" onClick={() => onOpenItem(item)}>
                <ItemArt item={item} status={status} />
                <span className="row-body">
                  <span className="row-title">{item.name}</span>
                  <span className="row-meta">
                    <span className={`status is-${status}`}>{statusText}</span>
                    {item.maxPages ? (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>{t("inbox.maxPages", { count: item.maxPages })}</span>
                      </>
                    ) : null}
                  </span>
                  {item.description ? <span className="row-meta">{item.description}</span> : null}
                </span>
                <span className={`badge ${item.required ? "badge-required" : "badge-optional"}`}>{item.required ? t("common.required") : t("common.optional")}</span>
                <Icon name="chevron_right" size={20} className="row-chevron" />
              </button>
            </li>
          );
        })}
      </ul>

      <div className="stack-buttons">
        {summary.canSubmit ? (
          <Button variant="hero" icon="arrow_forward" block onClick={onReview}>
            {t("inbox.review")}
          </Button>
        ) : next ? (
          <>
            <Button variant="hero" icon="camera" block onClick={() => onOpenItem(next, "camera")}>
              {started ? t("inbox.next", { item: next.name }) : t("inbox.scanItems")}
            </Button>
            <Button variant="secondary" icon="upload" block onClick={() => onOpenItem(next, "upload")}>
              {t("inbox.uploadFromPhone")}
            </Button>
          </>
        ) : null}
      </div>

      <div className="trust" data-hue="emerald">
        <p className="trust-title">
          <Icon name="shield" size={22} />
          <span>{t("inbox.onlyTo", { owner })}</span>
        </p>
        <p>{t("inbox.localFirst")}</p>
        <p>{t("inbox.noAccount")}</p>
      </div>
    </section>
  );
}
