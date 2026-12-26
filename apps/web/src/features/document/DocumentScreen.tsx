import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type { Field } from "@freedomscan/schema";
import { Button, MenuButton, useToast, type MenuItem } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { displayPath } from "../../components/folders.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { ReadingPanel, useReading } from "../../components/Reading.tsx";
import { DocumentGone, ErrorState, isGone, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { modKeyLabel } from "../../lib/useMediaQuery.ts";
import { downloadBytes, openBytes, safeFileName } from "../../lib/download.ts";
import { useReaderState } from "../../lib/read/reader.ts";
import { ConfirmDialog, MoveDialog } from "../documents/dialogs.tsx";
import { ShareDialog } from "../links/ShareDialog.tsx";
import { useNoticeMove } from "../rules/useNoticeMove.ts";
import { AloudBar, canSpeak, sentencesIn } from "./aloud/AloudBar.tsx";
import type { Sentence } from "./aloud/sentences.ts";
import { AskDialog, RenameDialog } from "./dialogs.tsx";
import { InfoPanel } from "./InfoPanel.tsx";
import { PdfViewer } from "./PdfViewer.tsx";

/** Document page (§13.9): viewer + info panel; `?page=` jumps, `?q=` highlights search hits, `?reminder=` opens one of its reminders. */
export default function DocumentScreen() {
  const { id = "" } = useParams();
  const { t, labels, locale } = useI18n();
  const { data, config, session } = useServices();
  const toast = useToast();
  const noticeMove = useNoticeMove();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const detail = useData((ds) => ds.getDocument(id), [id]);
  const doc = detail.data;
  // A version never changes: whatever else happens in the library, the pages that are open are not fetched and drawn again.
  const opened = useRef<{ of: string; bytes: Uint8Array } | null>(null);
  const file = useData(async (ds) => {
    if (!doc) return null;
    const of = `${id}/${doc.versionNumber}`;
    if (opened.current?.of === of) return opened.current.bytes;
    const bytes = await ds.getDocumentFile(id, doc.versionNumber);
    opened.current = { of, bytes };
    return bytes;
  }, [id, doc?.versionNumber]);
  const text = useData((ds) => (doc ? ds.getDocumentText(id) : Promise.resolve(null)), [id, doc?.versionNumber]);
  const folders = useData((ds) => ds.listFolders(), []);
  const reading = useReading();
  const canRead = (useReaderState()?.kind ?? "none") !== "none";
  const [pageCount, setPageCount] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const [field, setField] = useState<Field | null>(null);
  const [infoOpen, setInfoOpen] = useState(true);
  // The info column sits beside the page when the panel is wider than 900 px (app.css); on
  // narrower panels it overlays the page, so it starts closed there.
  useLayoutEffect(() => {
    const width = document.querySelector<HTMLElement>(".shell__panel")?.clientWidth ?? 0;
    // (somebody came for one of its reminders: that stands there)
    if (width > 0 && width <= 900 && !params.has("reminder")) setInfoOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Read aloud: the player is there, and what it says at the moment. */
  const [aloud, setAloud] = useState(false);
  const [sentence, setSentence] = useState<Sentence | null>(null);
  const [dialog, setDialog] = useState<null | "ask" | "share" | "move" | "rename" | "trash">(null);

  // Once: whoever closes the panel and opens it again wants to see the document.
  const remind = params.get("reminder");
  useEffect(() => {
    if (!doc || !remind) return;
    const next = new URLSearchParams(params);
    next.delete("reminder");
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, remind]);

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
        {isGone(detail.error) ? <DocumentGone /> : <ErrorState error={detail.error} onRetry={detail.reload} />}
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

  const move = async (folderId: string) => {
    const before = doc.folderId;
    try {
      const moved = await data.updateDocument(doc.id, { folderId });
      setDialog(null);
      let forget = async () => {};
      toast.show({
        message: t("saved.movedTo", { count: 1, path: displayPath(moved.folderPath, sep) }),
        tone: "success",
        action: { label: t("act.undo"), onClick: () => void data.updateDocument(doc.id, { folderId: before }).then(() => forget()) },
      });
      if (folderId !== before) forget = noticeMove([doc], folderId);
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };

  const written = text.data?.filter((p) => p.text.trim()).length;
  const readText = async () => {
    const bytes = file.data;
    if (!bytes) return;
    try {
      const { intoPlace, keepReading } = await import("../upload/recognize.ts");
      const open = await reading.open(bytes);
      if (!open) return;
      await open.close();
      // "Not now". (What could be read of the others is worth keeping.)
      if (open.unread.length && !open.read.size) return;
      const kept = await keepReading(data, doc, bytes, open, { locale, region: config.region, reason: t("doc.readText.version") });
      const place = kept?.place;
      const name = place && (place.missing ? labels.folderKey(place.missing.key, place.missing.year) : place.folder.name);
      toast.show({
        message: t(kept ? "doc.readText.done" : "doc.readText.none"),
        ...(kept ? { tone: "success" as const } : {}),
        ...(place && name ? { action: { label: t("doc.readText.move", { folder: name }), onClick: () => void intoPlace(data, place).then((f) => move(f.id)) }, durationMs: 10_000 } : {}),
      });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };

  /** Buttons of their own as long as there is room for them (`topbar-actions` in app.css). */
  const first: MenuItem[] = [
    { id: "download", label: t("act.download"), icon: "download", disabled: !file.data, onSelect: download },
    { id: "share", label: t("act.share"), icon: "share", onSelect: () => setDialog("share") },
  ];
  const menu: MenuItem[] = [
    { id: "rename", label: t("act.rename"), icon: "pen", onSelect: () => setDialog("rename") },
    { id: "move", label: t("act.moveTo"), icon: "folder", onSelect: () => setDialog("move") },
    { id: "print", label: t("act.print"), icon: "print", onSelect: () => file.data && openBytes(file.data) },
    { id: "tools", label: t("doc.openInTools"), icon: "tools", onSelect: () => navigate(paths.toolsFor(doc.id)) },
    ...(canRead && written !== undefined && written < total ? [{ id: "read", label: t("doc.readText"), icon: "text" as const, disabled: !file.data || reading.step !== null, onSelect: () => void readText() }] : []),
    { id: "ask", label: t("doc.ask"), icon: "chat", onSelect: () => setDialog("ask") },
    ...(canSpeak() ? [{ id: "aloud", label: t("aloud.title"), icon: "speaker" as const, disabled: !file.data, onSelect: () => setAloud(true) }] : []),
    { id: "trash", label: t("act.delete"), icon: "trash", danger: true, separator: true, onSelect: () => setDialog("trash") },
  ];

  return (
    <div className={`page page--doc${infoOpen ? " page--with-info" : ""}`}>
      <PageHeader
        title={doc.title}
        back={{ to: paths.folder(doc.folderId), label: displayPath(doc.folderPath, sep) }}
        trailing={
          <div className="topbar-actions topbar-actions--doc">
            <Button className="topbar-actions__btn" variant="ghost" icon="download" title={t("act.download")} onClick={download} disabled={!file.data}>
              {t("act.download")}
            </Button>
            <Button variant="ghost" icon="info" iconOnly aria-pressed={infoOpen} aria-controls="doc-info" onClick={() => setInfoOpen((o) => !o)}>
              {t("shell.info")}
            </Button>
            <MenuButton className="topbar-actions__menu" label={t("doc.moreActions")} items={menu} />
            <MenuButton className="topbar-actions__overflow" label={t("doc.moreActions")} items={[...first, ...menu.map((m, i) => (i ? m : { ...m, separator: true }))]} />
            <Button className="topbar-actions__btn topbar-actions__btn--named" variant="secondary" icon="share" onClick={() => setDialog("share")}>
              {t("act.share")}
            </Button>
          </div>
        }
      />
      <div className="doc-main">
        {file.error ? (
          <div className="doc-main__error">
            <ErrorState error={file.error} onRetry={file.reload} />
          </div>
        ) : null}
        <ReadingPanel reading={reading} />
        <div className="doc-desk">
          {file.data ? (
            <PdfViewer
              bytes={file.data}
              page={page}
              onPageChange={setPage}
              onPageCount={setPageCount}
              zoom={zoom}
              onZoomChange={setZoom}
              terms={terms}
              aloud={sentence}
              highlight={field?.box ? { page: field.page ?? 1, box: field.box, label: labels.field(field.key, doc.type) } : null}
              title={doc.title}
            />
          ) : !file.error ? (
            <div className="viewer">
              <Loading label={t("doc.loadingViewer")} />
            </div>
          ) : null}
          <div className="doc-toolbar" role="toolbar" aria-label={t("doc.toolbar")}>
            {/* Most papers are a single page: nothing to turn then. */}
            {total > 1 ? (
              <>
                <Button variant="ghost" size="sm" icon="chevronLeft" iconOnly disabled={page <= 1} onClick={() => setPage(page - 1)}>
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
                <span className="page-total">
                  <span aria-hidden="true">/ {total}</span>
                  <span className="fs-visually-hidden" aria-live="polite">
                    {t("doc.page", { page, total })}
                  </span>
                </span>
                <Button variant="ghost" size="sm" icon="chevronRight" iconOnly disabled={page >= total} onClick={() => setPage(page + 1)}>
                  {t("doc.nextPage")}
                </Button>
                <span className="doc-toolbar__sep" aria-hidden="true" />
              </>
            ) : null}
            <Button variant="ghost" size="sm" icon="zoomOut" iconOnly onClick={() => setZoom((z) => Math.max(0.25, (z ?? 1) / 1.25))}>
              {t("doc.zoomOut")}
            </Button>
            <Button variant="ghost" size="sm" className="doc-toolbar__zoom" onClick={() => setZoom(null)} aria-pressed={zoom === null}>
              {zoom === null ? t("doc.fitWidth") : t("doc.zoomLevel", { percent: Math.round(zoom * 100) })}
            </Button>
            <Button variant="ghost" size="sm" icon="zoomIn" iconOnly onClick={() => setZoom((z) => Math.min(4, (z ?? 1) * 1.25))}>
              {t("doc.zoomIn")}
            </Button>
            {canSpeak() ? (
              <>
                <span className="doc-toolbar__sep" aria-hidden="true" />
                <Button variant="ghost" size="sm" icon="speaker" iconOnly aria-pressed={aloud} disabled={!file.data} onClick={() => setAloud((on) => !on)}>
                  {t("aloud.title")}
                </Button>
              </>
            ) : null}
          </div>
        </div>
        {aloud && file.data ? (
          <AloudBar
            of={file.data}
            load={sentencesIn(file.data, reading)}
            page={page}
            onSentence={(s) => {
              setSentence(s);
              // The page goes along, unless somebody has turned to another one meanwhile.
              if (s && s.page !== page && (!sentence || sentence.page === page)) setPage(s.page);
            }}
            onShow={(s) => setPage(s.page)}
            onClose={() => setAloud(false)}
          />
        ) : null}
      </div>
      {infoOpen ? (
        <aside className="info-column" id="doc-info" aria-label={t("doc.info")}>
          {canRead && written === 0 && !reading.step ? (
            <div className="info-unread">
              <p>{t("doc.unread")}</p>
              <Button size="sm" variant="secondary" icon="text" disabled={!file.data} onClick={() => void readText()}>
                {t("doc.readText")}
              </Button>
            </div>
          ) : null}
          <InfoPanel key={doc.id} doc={doc} activeField={field?.key ?? null} onSelectField={selectField} onMove={() => setDialog("move")} {...(session ? { onAsk: () => setDialog("ask") } : {})} remind={remind} />
          {written ? <p className="field-note info-column__note">{t("doc.copyText", { key: modKeyLabel() === "⌘" ? "⌘C" : "Ctrl+C" })}</p> : null}
        </aside>
      ) : null}

      {dialog === "ask" ? <AskDialog open doc={doc} onClose={() => setDialog(null)} onCitation={(p) => setPage(p)} /> : null}
      {dialog === "share" ? <ShareDialog open doc={doc} file={file.data} onDownload={download} onClose={() => setDialog(null)} /> : null}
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
          onMove={move}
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
