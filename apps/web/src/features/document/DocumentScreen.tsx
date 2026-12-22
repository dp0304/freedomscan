import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { Field } from "@freedomscan/schema";
import { Button, MenuButton, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { displayPath } from "../../components/folders.tsx";
import { ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { downloadBytes, openBytes, safeFileName } from "../../lib/download.ts";
import { ConfirmDialog, MoveDialog } from "../documents/dialogs.tsx";
import { AskDialog, RenameDialog, ShareDialog } from "./dialogs.tsx";
import { InfoPanel } from "./InfoPanel.tsx";
import { PdfViewer } from "./PdfViewer.tsx";

/** Document page (§13.9): viewer + info panel; `?page=` jumps, `?q=` highlights search hits. */
export default function DocumentScreen() {
  const { id = "" } = useParams();
  const { t, labels } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const detail = useData((ds) => ds.getDocument(id), [id]);
  const doc = detail.data;
  const file = useData((ds) => (doc ? ds.getDocumentFile(id, doc.versionNumber) : Promise.resolve(null)), [id, doc?.versionNumber]);
  const folders = useData((ds) => ds.listFolders(), []);
  const [pageCount, setPageCount] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const [field, setField] = useState<Field | null>(null);
  const [infoOpen, setInfoOpen] = useState(true);
  const [dialog, setDialog] = useState<null | "ask" | "share" | "move" | "rename" | "trash">(null);

  const page = Math.max(1, Number(params.get("page") ?? "1") || 1);
  const q = params.get("q") ?? "";
  const terms = useMemo(() => q.split(/\s+/).filter((w) => w && !w.includes(":") && !/[<>=]/.test(w)).map((w) => w.replace(/^["#]|"$/g, "")), [q]);

  const setPage = (p: number) => {
    const next = new URLSearchParams(params);
    next.set("page", String(p));
    setParams(next, { replace: true });
  };

  if (detail.error) {
    return (
      <div className="page page--narrow">
        <ErrorState error={detail.error} onRetry={detail.reload} />
      </div>
    );
  }
  if (!doc) return <Loading />;

  const sep = t("misc.pathSep");
  const total = pageCount || doc.pages || 1;
  const selectField = (f: Field | null) => {
    setField(f);
    if (f?.page && f.page !== page) setPage(f.page);
  };

  const download = () => {
    if (!file.data) return;
    const name = safeFileName(doc.title);
    downloadBytes(file.data, name);
    toast.show({ message: t("saved.downloadStarted", { name }) });
  };

  return (
    <div className={`page page--doc${infoOpen ? " page--with-info" : ""}`}>
      <div className="doc-main">
        <header className="doc-header">
          <nav aria-label={t("doc.folder")} className="breadcrumb">
            <Link to={paths.folder(doc.folderId)} className="text-link">
              {displayPath(doc.folderPath, sep)}
            </Link>
          </nav>
          <h1 className="doc-header__title" tabIndex={-1} data-page-title="">
            {doc.title}
          </h1>
          <div className="doc-toolbar" role="toolbar" aria-label={t("doc.toolbar")}>
            <div className="doc-toolbar__group">
              <Button variant="text" size="sm" icon="chevronLeft" iconOnly disabled={page <= 1} onClick={() => setPage(page - 1)}>
                {t("doc.prevPage")}
              </Button>
              <label className="page-input">
                <span className="fs-visually-hidden">{t("doc.pageInput")}</span>
                <input
                  type="number"
                  min={1}
                  max={total}
                  value={page}
                  onChange={(e) => {
                    const v = Number(e.currentTarget.value);
                    if (v >= 1 && v <= total) setPage(v);
                  }}
                />
              </label>
              <span className="page-total" aria-live="polite">
                {t("doc.page", { page, total })}
              </span>
              <Button variant="text" size="sm" icon="chevronRight" iconOnly disabled={page >= total} onClick={() => setPage(page + 1)}>
                {t("doc.nextPage")}
              </Button>
            </div>
            <div className="doc-toolbar__group">
              <Button variant="text" size="sm" icon="zoomOut" iconOnly onClick={() => setZoom((z) => Math.max(0.25, (z ?? 1) / 1.25))}>
                {t("doc.zoomOut")}
              </Button>
              <Button variant="text" size="sm" onClick={() => setZoom(null)} aria-pressed={zoom === null}>
                {zoom === null ? t("doc.fitWidth") : t("doc.zoomLevel", { percent: Math.round(zoom * 100) })}
              </Button>
              <Button variant="text" size="sm" icon="zoomIn" iconOnly onClick={() => setZoom((z) => Math.min(4, (z ?? 1) * 1.25))}>
                {t("doc.zoomIn")}
              </Button>
            </div>
            <div className="doc-toolbar__group doc-toolbar__group--end">
              <Button variant="secondary" size="sm" icon="download" onClick={download} disabled={!file.data}>
                {t("act.download")}
              </Button>
              <Button variant="secondary" size="sm" icon="share" onClick={() => setDialog("share")}>
                {t("act.share")}
              </Button>
              <Button variant="text" size="sm" icon="info" iconOnly aria-pressed={infoOpen} aria-controls="doc-info" onClick={() => setInfoOpen((o) => !o)}>
                {t("shell.info")}
              </Button>
              <MenuButton
                label={t("doc.moreActions")}
                size="sm"
                items={[
                  { id: "rename", label: t("act.rename"), icon: "pen", onSelect: () => setDialog("rename") },
                  { id: "move", label: t("act.moveTo"), icon: "folder", onSelect: () => setDialog("move") },
                  { id: "print", label: t("act.print"), icon: "print", onSelect: () => file.data && openBytes(file.data) },
                  { id: "tools", label: t("doc.openInTools"), icon: "tools", onSelect: () => navigate(paths.tools) },
                  { id: "ask", label: t("doc.ask"), icon: "chat", onSelect: () => setDialog("ask") },
                  { id: "trash", label: t("act.delete"), icon: "trash", danger: true, onSelect: () => setDialog("trash") },
                ]}
              />
            </div>
          </div>
        </header>
        {file.error ? <ErrorState error={file.error} onRetry={file.reload} /> : null}
        {file.data ? (
          <PdfViewer
            bytes={file.data}
            page={page}
            onPageChange={setPage}
            onPageCount={setPageCount}
            zoom={zoom}
            onZoomChange={setZoom}
            terms={terms}
            highlight={field?.box ? { page: field.page ?? 1, box: field.box, label: labels.field(field.key) } : null}
            title={doc.title}
          />
        ) : !file.error ? (
          <Loading label={t("doc.loadingViewer")} />
        ) : null}
        <p className="field-note doc-note">{t("doc.copyText")}</p>
      </div>
      {infoOpen ? (
        <aside className="info-column" id="doc-info" aria-label={t("doc.info")}>
          <InfoPanel doc={doc} activeField={field?.key ?? null} onSelectField={selectField} onMove={() => setDialog("move")} onAsk={() => setDialog("ask")} />
        </aside>
      ) : null}

      {dialog === "ask" ? <AskDialog open doc={doc} onClose={() => setDialog(null)} onCitation={(p) => setPage(p)} /> : null}
      {dialog === "share" ? <ShareDialog open doc={doc} onClose={() => setDialog(null)} /> : null}
      {dialog === "rename" ? (
        <RenameDialog
          open
          title={doc.title}
          onClose={() => setDialog(null)}
          onRename={async (title) => {
            await data.updateDocument(doc.id, { title });
            setDialog(null);
            toast.show({ message: t("saved.renamed"), tone: "success" });
          }}
        />
      ) : null}
      {dialog === "move" && folders.data ? (
        <MoveDialog
          open
          count={1}
          folders={folders.data}
          initial={doc.folderId}
          onClose={() => setDialog(null)}
          onMove={async (folderId) => {
            const before = doc.folderId;
            try {
              const moved = await data.updateDocument(doc.id, { folderId });
              setDialog(null);
              toast.show({
                message: t("saved.movedTo", { count: 1, path: displayPath(moved.folderPath, sep) }),
                tone: "success",
                action: { label: t("act.undo"), onClick: () => void data.updateDocument(doc.id, { folderId: before }) },
              });
            } catch (e) {
              toast.show({ message: errorText(e), tone: "error" });
            }
          }}
        />
      ) : null}
      {dialog === "trash" ? (
        <ConfirmDialog
          open
          title={t("act.delete")}
          body={t("doc.moveToTrashConfirm", { title: doc.title })}
          confirmLabel={t("act.delete")}
          danger
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await data.trashDocument(doc.id);
            setDialog(null);
            toast.show({ message: t("saved.trashed", { count: 1 }), action: { label: t("act.undo"), onClick: () => void data.restoreDocument(doc.id) } });
            navigate(paths.folder(doc.folderId));
          }}
        />
      ) : null}
    </div>
  );
}
