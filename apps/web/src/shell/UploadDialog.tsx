import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Button, Checkbox, Dialog, Icon, ProgressBar, useToast } from "@freedomscan/ui";
import { paths } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { displayPath, FolderSelect } from "../components/folders.tsx";
import { useData } from "../data/hooks.ts";
import { useI18n } from "../i18n/index.tsx";
import { IngestError, prepareDocument } from "../features/upload/ingest.ts";
import { errorMessage } from "../lib/errors.ts";

const ACCEPT = "application/pdf,.pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";

/**
 * Add PDFs and photos (§8.3). Files are processed in this browser; the toast says exactly where
 * each document went ("Saved to Finance › Receipts").
 */
export default function UploadDialog({ open, onClose, initialFiles, folderId }: { open: boolean; onClose: () => void; initialFiles: File[]; folderId?: string | undefined }) {
  const { t, locale } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const folders = useData((ds) => ds.listFolders(), []);
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [dest, setDest] = useState<string>(folderId ?? "");
  const [cleanup, setCleanup] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [current, setCurrent] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const startedWithFiles = useRef(initialFiles.length > 0);

  const sep = t("misc.pathSep");

  const run = async (list: File[]) => {
    if (!list.length || !folders.data) return;
    setBusy(true);
    setErrors([]);
    setDone(0);
    const saved: { id: string; path: string; review: boolean }[] = [];
    const errs: string[] = [];
    for (const file of list) {
      setCurrent(file.name);
      try {
        const input = await prepareDocument(file, { locale, folders: folders.data, ...(dest ? { folderId: dest } : {}), cleanup });
        const doc = await data.createDocument(input);
        saved.push({ id: doc.id, path: displayPath(doc.folderPath, sep), review: doc.needsReview });
      } catch (e) {
        const reason =
          e instanceof IngestError
            ? e.reason === "heic"
              ? t("upload.heic")
              : e.reason === "unsupported"
                ? t("upload.unsupported")
                : errorMessage(e)
            : errorMessage(e);
        errs.push(t("upload.failed", { name: file.name, reason }));
      }
      setDone((d) => d + 1);
    }
    setCurrent(null);
    setBusy(false);
    setErrors(errs);
    if (saved.length === 1) {
      const s = saved[0]!;
      toast.show({
        message: t("upload.saved", { path: s.path }),
        tone: "success",
        action: { label: t("act.open"), onClick: () => navigate(paths.doc(s.id)) },
      });
    } else if (saved.length > 1) {
      toast.show({ message: t("upload.savedMany", { count: saved.length }), tone: "success" });
    }
    if (saved.some((s) => s.review)) toast.show({ message: t("upload.needsReview") });
    if (!errs.length) onClose();
  };

  // Files dropped on the window start right away (with automatic folders).
  useEffect(() => {
    if (startedWithFiles.current && folders.data && !busy && done === 0) {
      startedWithFiles.current = false;
      void run(initialFiles);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folders.data]);

  const add = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    setFiles(next);
  };

  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onClose}
      dismissible={!busy}
      title={t("upload.title")}
      closeLabel={t("shell.close")}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" onClick={() => void run(files)} loading={busy} disabled={!files.length || !folders.data}>
            {t("act.save")}
          </Button>
        </>
      }
    >
      <div
        className={`dropzone${over ? " dropzone--over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          (e.nativeEvent as DragEvent & { fsHandled?: boolean }).fsHandled = true;
          setOver(false);
          add(e.dataTransfer.files);
        }}
      >
        <Icon name="upload" size={32} />
        <p className="dropzone__title">{t("upload.drop")}</p>
        <p className="dropzone__hint">
          {t("upload.accepts")} · {t("upload.dropHint")}
        </p>
        <Button variant="secondary" onClick={() => inputRef.current?.click()} disabled={busy}>
          {t("upload.choose")}
        </Button>
        <input ref={inputRef} type="file" multiple accept={ACCEPT} hidden onChange={(e) => add(e.currentTarget.files)} data-testid="upload-input" />
      </div>

      {files.length ? (
        <ul className="file-list" aria-label={t("upload.progress", { done, total: files.length })}>
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="file-list__item">
              <Icon name={f.type === "application/pdf" || /\.pdf$/i.test(f.name) ? "document" : "image"} size={18} />
              <span className="file-list__name">{f.name}</span>
              {!busy ? (
                <Button variant="text" size="sm" icon="close" iconOnly onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                  {`${t("act.remove")}: ${f.name}`}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {folders.data ? (
        <FolderSelect folders={folders.data} value={dest} onChange={setDest} label={t("upload.destination")} emptyOption={t("upload.autoFolder")} />
      ) : null}
      <Checkbox label={t("upload.cleanup")} checked={cleanup} onChange={setCleanup} />

      {busy ? (
        <div className="upload-progress" aria-live="polite">
          <ProgressBar value={done} max={files.length} label={current ? t("upload.processing", { name: current }) : t("shell.loading")} valueText={t("upload.progress", { done, total: files.length })} />
        </div>
      ) : null}
      {errors.length ? (
        <ul className="upload-errors" role="alert">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
    </Dialog>
  );
}
