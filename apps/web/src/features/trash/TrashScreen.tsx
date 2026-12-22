import { useState } from "react";
import { TRASH_RETENTION_DAYS, type DocumentSummary } from "@freedomscan/schema";
import { Badge, Button, EmptyState, ListRow, useToast } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { displayPath } from "../../components/folders.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { daysBetween, useI18n } from "../../i18n/index.tsx";
import { addDays } from "../../lib/dates.ts";
import { ConfirmDialog } from "../documents/dialogs.tsx";

/** Trash (§8.8.3): 30 days to restore; local mode can delete forever. */
export default function TrashScreen() {
  const { t, fmt } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useData((ds) => ds.listTrash(), []);
  const [purge, setPurge] = useState<DocumentSummary | null>(null);
  const sep = t("misc.pathSep");

  const restore = async (d: DocumentSummary) => {
    try {
      const r = await data.restoreDocument(d.id);
      toast.show({ message: t("saved.restored", { path: displayPath(r.folderPath, sep) }), tone: "success" });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };

  return (
    <div className="page page--narrow">
      <PageHeader title={t("trash.title")} subtitle={t("trash.hint")} />
      {list.loading && !list.data ? <Loading /> : null}
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {list.data && list.data.length === 0 ? <EmptyState illustration="none" title={t("trash.emptyTitle")} /> : null}
      <ul className="row-list">
        {(list.data ?? []).map((d) => {
          const left = d.trashedAt ? Math.max(0, daysBetween(new Date(), addDays(new Date(d.trashedAt), TRASH_RETENTION_DAYS))) : TRASH_RETENTION_DAYS;
          return (
            <li key={d.id}>
              <ListRow
                title={d.title}
                leadingIcon="document"
                meta={`${displayPath(d.folderPath, sep)} · ${d.trashedAt ? fmt.date(d.trashedAt) : ""}`}
                badges={<Badge tone={left <= 3 ? "warning" : "neutral"}>{t("trash.daysLeft", { count: left })}</Badge>}
                trailing={
                  <span className="row-actions">
                    <Button size="sm" variant="secondary" icon="undo" onClick={() => void restore(d)}>
                      {t("act.restore")}
                    </Button>
                    <Button size="sm" variant="text" onClick={() => setPurge(d)}>
                      {t("act.deleteForever")}
                    </Button>
                  </span>
                }
              />
            </li>
          );
        })}
      </ul>
      {purge ? (
        <ConfirmDialog
          open
          title={t("act.deleteForever")}
          body={t("trash.deleteForeverConfirm", { title: purge.title })}
          confirmLabel={t("act.deleteForever")}
          danger
          onClose={() => setPurge(null)}
          onConfirm={async () => {
            await data.purgeDocument(purge.id);
            setPurge(null);
            toast.show({ message: t("trash.deleted") });
          }}
        />
      ) : null}
    </div>
  );
}
