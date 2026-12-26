import { useState } from "react";
import { TRASH_RETENTION_DAYS, type DocumentSummary } from "@freedomscan/schema";
import { Button, EmptyState, ListRow, useToast } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { displayPath } from "../../components/folders.tsx";
import { Place, usePlaceHeight } from "../../components/LongList.tsx";
import { SelectionBar, useMany, useSelection } from "../../components/Many.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { daysBetween, useI18n } from "../../i18n/index.tsx";
import { addDays } from "../../lib/dates.ts";
import { useMediaQuery } from "../../lib/useMediaQuery.ts";
import { ConfirmDialog } from "../documents/dialogs.tsx";

/** Trash (§8.8.3): for 30 days what lies here can be restored, one by one or many at once, or deleted for good. */
export default function TrashScreen() {
  const { t } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useData((ds) => ds.listTrash(), []);
  const { selected, setSelected, toggle } = useSelection();
  const { far, change } = useMany();
  /** What is to be deleted for good, once somebody has said yes to it. */
  const [purge, setPurge] = useState<{ docs: DocumentSummary[]; all?: boolean } | null>(null);
  /** The name needs the room more than the word on the button. */
  const narrow = useMediaQuery("(max-width: 640px)");
  const rows = usePlaceHeight(null);
  const sep = t("misc.pathSep");

  const docs = list.data ?? [];
  /** (Another device may have emptied the trash meanwhile.) */
  const chosen = docs.filter((d) => selected.has(d.id));
  const selecting = chosen.length > 0;

  /** What is no longer here isn't chosen any more, all the others still are. */
  const settle = (some: DocumentSummary[], failed: string[]) => {
    const gone = new Set(some.map((d) => d.id));
    for (const id of failed) gone.delete(id);
    setSelected((now) => new Set([...now].filter((id) => !gone.has(id))));
    if (failed.length) toast.show({ message: t("err.someFailed", { count: failed.length }), tone: "error" });
  };

  const restore = async (some: DocumentSummary[]) => {
    try {
      if (some.length === 1) {
        const r = await data.restoreDocument(some[0]!.id);
        settle(some, []);
        toast.show({ message: t("saved.restored", { path: displayPath(r.folderPath, sep) }), tone: "success" });
        return;
      }
      const r = await change({ ids: some.map((d) => d.id), action: "restore" });
      if (!r) return;
      if (r.ok) toast.show({ message: t("trash.restored", { count: r.ok }), tone: "success" });
      settle(some, r.failed);
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };

  return (
    <div className="page page--narrow">
      <PageHeader
        title={t("trash.title")}
        actions={docs.length ? [{ id: "empty", label: t("trash.empty"), icon: "trash", variant: "secondary", disabled: far !== null, onSelect: () => setPurge({ docs, all: true }) }] : []}
      />
      <div className={`trash-bar${selecting ? " trash-bar--selecting" : ""}`}>
        {/* It keeps its place while something is chosen, or the list would move. (An empty trash says it in its middle.) */}
        {docs.length ? <p className="page-intro__text">{t("trash.hint")}</p> : null}
        {selecting ? (
          <SelectionBar count={chosen.length} busy={far !== null} far={purge ? null : far} onClear={() => setSelected(new Set())}>
            <Button size="sm" variant="tonal" icon="undo" disabled={far !== null} onClick={() => void restore(chosen)}>
              {t("act.restore")}
            </Button>
            <Button size="sm" variant="tonal" icon="trash" disabled={far !== null} onClick={() => setPurge({ docs: chosen })}>
              {t("act.deleteForever")}
            </Button>
            <Button size="sm" variant="ghost" disabled={far !== null} onClick={() => setSelected(new Set(docs.map((d) => d.id)))}>
              {t("act.selectAll")}
            </Button>
          </SelectionBar>
        ) : null}
      </div>
      {list.loading && !list.data ? <Loading /> : null}
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {list.data && list.data.length === 0 ? <EmptyState illustration="trash" title={t("trash.emptyTitle")} description={t("trash.hint")} /> : null}
      {docs.length ? (
        <ul className={`row-list row-list--card row-list--trash${selecting ? " row-list--selecting" : ""}`} ref={rows}>
          {docs.map((d, i) => {
            const days = d.trashedAt ? Math.max(0, daysBetween(new Date(), addDays(new Date(d.trashedAt), TRASH_RETENTION_DAYS))) : TRASH_RETENTION_DAYS;
            return (
              <Place key={d.id} at={i}>
                {() => (
                  <ListRow
                    title={<span title={d.title}>{d.title}</span>}
                    thumbnail={<DocThumb doc={d} size="row" />}
                    meta={
                      <>
                        {displayPath(d.folderPath, sep)} · <span className={days <= 3 ? "trash-soon" : undefined}>{t("trash.daysLeft", { count: days })}</span>
                      </>
                    }
                    selectable
                    selected={selected.has(d.id)}
                    onSelectedChange={(on) => toggle(d.id, on)}
                    selectLabel={t("docs.selectDoc", { title: d.title })}
                    trailing={
                      <span className="row-actions">
                        <Button size="sm" variant="secondary" icon="undo" iconOnly={narrow} aria-label={`${t("act.restore")}: ${d.title}`} disabled={far !== null} onClick={() => void restore([d])}>
                          {t("act.restore")}
                        </Button>
                        <Button size="sm" variant="ghost" icon="trash" iconOnly aria-label={`${t("act.deleteForever")}: ${d.title}`} title={t("act.deleteForever")} disabled={far !== null} onClick={() => setPurge({ docs: [d] })}>
                          {t("act.deleteForever")}
                        </Button>
                      </span>
                    }
                  />
                )}
              </Place>
            );
          })}
        </ul>
      ) : null}
      {purge ? (
        <ConfirmDialog
          open
          title={t(purge.all ? "trash.empty" : "act.deleteForever")}
          body={purge.docs.length === 1 ? t("trash.deleteForeverConfirm", { title: purge.docs[0]!.title }) : t("trash.emptyConfirm", { count: purge.docs.length })}
          confirmLabel={t("act.deleteForever")}
          danger
          far={far}
          onClose={() => setPurge(null)}
          onConfirm={async () => {
            const r = await change({ ids: purge.docs.map((d) => d.id), action: "purge" });
            if (!r) return;
            setPurge(null);
            if (r.ok) toast.show({ message: t("trash.deleted") });
            settle(purge.docs, r.failed);
          }}
        />
      ) : null}
    </div>
  );
}
