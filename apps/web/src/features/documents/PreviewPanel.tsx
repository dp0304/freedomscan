import { lazy, Suspense } from "react";
import { useNavigate } from "react-router";
import type { DocumentSummary } from "@freedomscan/schema";
import { Button } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { DocThumb } from "../../components/DocThumb.tsx";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";

/** With it come the rules for reading papers, 340 KB: the list is there before them. */
const InfoPanel = lazy(async () => ({ default: (await import("../document/InfoPanel.tsx")).InfoPanel }));

/** Right column (320) on Documents: preview + key info for the selected document. */
export function DocumentPreviewPanel({ doc, onClose }: { doc: DocumentSummary; onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const detail = useData((ds) => ds.getDocument(doc.id), [doc.id, doc.versionNumber]);
  return (
    <aside className="info-column" aria-label={t("doc.info")}>
      <div className="info-column__head">
        <h2 className="info-column__title">{doc.title}</h2>
        <Button variant="text" size="sm" icon="close" iconOnly onClick={onClose}>
          {t("shell.close")}
        </Button>
      </div>
      <div className="info-column__thumb">
        <DocThumb doc={doc} />
      </div>
      <Button variant="primary" icon="external" block onClick={() => navigate(paths.doc(doc.id))}>
        {t("act.open")}
      </Button>
      {detail.data ? (
        <Suspense fallback={<Loading inline />}>
          <InfoPanel key={detail.data.id} doc={detail.data} compact />
        </Suspense>
      ) : detail.error ? (
        <ErrorState error={detail.error} onRetry={detail.reload} />
      ) : (
        <Loading inline />
      )}
    </aside>
  );
}
