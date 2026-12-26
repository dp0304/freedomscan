import type { DocumentKind } from "@freedomscan/imaging";
import type { InboxItem } from "@freedomscan/schema";
import { useState, type Ref } from "react";
import { useApp } from "../context.ts";
import { buildUploads } from "../capture/buildPdf.ts";
import { PageCollector, type CameraState } from "../capture/PageCollector.tsx";
import type { MessageKey } from "../i18n/types.ts";
import { faceOf } from "../ui/Art.tsx";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import { pageCount, type ChecklistAction, type ChecklistState } from "./checklist.ts";
import { ItemArt } from "./ItemArt.tsx";

const MODE_HINTS: Partial<Record<NonNullable<InboxItem["suggestedMode"]>, MessageKey>> = {
  id_card: "item.hint.id_card",
  insurance_card: "item.hint.id_card",
  business_card: "item.hint.id_card",
  passport: "item.hint.passport",
  receipt: "item.hint.receipt",
  book: "item.hint.book",
};

const SHAPES: Partial<Record<NonNullable<InboxItem["suggestedMode"]>, DocumentKind>> = {
  id_card: "card",
  insurance_card: "card",
  business_card: "card",
  passport: "passport",
};

export interface ItemViewProps {
  item: InboxItem;
  state: ChecklistState;
  dispatch(a: ChecklistAction): void;
  prefer?: "camera" | "upload";
  camera: CameraState;
  onCamera(next: CameraState): void;
  onDone(): void;
  onBack(): void;
  headingRef?: Ref<HTMLHeadingElement>;
}

/** One checklist item: scan or upload pages, review thumbnails, confirm (§8.12 steps 1–3). */
export function ItemView({ item, state, dispatch, prefer, camera, onCamera, onDone, onBack, headingRef }: ItemViewProps) {
  const { i18n } = useApp();
  const { t } = i18n;
  const s = state.byId[item.id];
  const pages = s?.pages ?? [];
  const count = pageCount(s);
  const [preparing, setPreparing] = useState(false);
  const notice = state.notice?.itemId === item.id ? t("item.someSkipped", { count: state.notice.rejected, max: state.notice.max }) : null;
  const shape = item.suggestedMode ? SHAPES[item.suggestedMode] : undefined;
  const hintKey = item.suggestedMode ? MODE_HINTS[item.suggestedMode] : undefined;
  const hasPages = pages.length > 0;

  async function confirm() {
    if (s?.status === "ready") return onDone();
    setPreparing(true);
    try {
      const { files, usedFallback } = await buildUploads(item.name, pages, { title: item.name, language: i18n.locale });
      dispatch({ type: "confirm", itemId: item.id, files, usedFallback });
      onDone();
    } finally {
      setPreparing(false);
    }
  }

  return (
    <section aria-labelledby="item-title">
      <Button variant="text" icon="arrow_back" className="back-link" onClick={onBack}>
        {t("item.backToList")}
      </Button>
      <header className="intro">
        <ItemArt item={item} size={48} />
        <div className="intro-text">
          <h1 id="item-title" className="title" tabIndex={-1} ref={headingRef}>
            {item.name}
          </h1>
          <p className="intro-meta">
            <span className={`badge ${item.required ? "badge-required" : "badge-optional"}`}>{item.required ? t("common.required") : t("common.optional")}</span>
            {item.maxPages ? <span>{t("inbox.maxPages", { count: item.maxPages })}</span> : null}
            {s?.status === "ready" ? (
              <span className="status is-ready">
                <Icon name="check" size={16} /> {t("inbox.status.ready", { count })}
              </span>
            ) : null}
          </p>
        </div>
      </header>
      {item.description ? <p className="lead">{item.description}</p> : null}

      <PageCollector
        pages={pages}
        maxPages={item.maxPages ?? null}
        prefer={prefer}
        camera={camera}
        onCamera={onCamera}
        face={faceOf(item)}
        {...(shape ? { expect: shape } : {})}
        hint={hintKey ? t(hintKey) : undefined}
        notice={notice}
        disabled={preparing}
        onAdd={(p) => dispatch({ type: "add_pages", itemId: item.id, pages: p })}
        onRemove={(p) => dispatch({ type: "remove_page", itemId: item.id, pageId: p.id })}
        onRestore={(p, index) => dispatch({ type: "insert_page", itemId: item.id, page: p, index })}
        onReplace={(pageId, page) => dispatch({ type: "replace_page", itemId: item.id, pageId, page })}
        action={
          hasPages ? (
            <>
              <Button variant="hero" block icon="check" onClick={() => void confirm()} loading={preparing}>
                {t("item.confirm", { count })}
              </Button>
              {preparing ? (
                <p className="muted small center" role="status">
                  {t("item.preparing")}
                </p>
              ) : null}
            </>
          ) : null
        }
      />
    </section>
  );
}
