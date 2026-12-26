import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Button, Checkbox, Dialog, Icon, ProgressBar, useToast } from "@freedomscan/ui";
import { paths } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { displayPath, FolderSelect } from "../components/folders.tsx";
import { readingFor, ReadingPanel, useLoadingLabel, useReading } from "../components/Reading.tsx";
import { ErrorState, useErrorText } from "../components/states.tsx";
import { useData } from "../data/hooks.ts";
import { useI18n } from "../i18n/index.tsx";
import { IngestError, prepareDocument, prepareMergedPhotos, type PhotoScan, saveDocument } from "../features/upload/ingest.ts";
import { ScanReview, type ReviewedPhoto, type ScanReviewHandle } from "../features/upload/ScanReview.tsx";
import { isImageFile, isPdfFile } from "../lib/codec.ts";
import { useReaderState } from "../lib/read/reader.ts";
import { useTouchDevice } from "../lib/useMediaQuery.ts";
import { FileTiles } from "./FileTiles.tsx";

const ACCEPT = "application/pdf,.pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";

const isPhoto = (f: File) => isImageFile(f) && !isPdfFile(f);

/**
 * Add PDFs and photos (§8.3). Files are processed in this browser; the toast says exactly where
 * each document went ("Saved to Finance › Receipts"). Photos go through the "scan look" step
 * first (filters, one-tap fix, sliders), unless cleanup is turned off. Several photos become ONE
 * multi-page document by default, like a scan session; saving them separately is one click away.
 * Photos and scans are read on the way, so they can be found, and get their name and folder.
 */
export default function UploadDialog({ open, onClose, initialFiles, folderId }: { open: boolean; onClose: () => void; initialFiles: File[]; folderId?: string | undefined }) {
  const { t, locale, fmt } = useI18n();
  const { data, config, prefs, updatePrefs } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const folders = useData((ds) => ds.listFolders(), []);
  const touch = useTouchDevice();
  const reader = useReaderState();
  const reading = useReading();
  const loadingLabel = useLoadingLabel();
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [dest, setDest] = useState<string>(folderId ?? "");
  const [cleanup, setCleanup] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [current, setCurrent] = useState<string | null>(null);
  /** How much of the current file is read; null: nothing is being read. */
  const [part, setPart] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [step, setStep] = useState<"files" | "review">("files");
  /** Pages the reviewed photos make (book spreads count twice). */
  const [sheets, setSheets] = useState(0);
  const review = useRef<ScanReviewHandle>(null);
  const startedWithFiles = useRef(initialFiles.length > 0);
  // Whoever asked to add something has pressed a button already: the files come next, not a second button that says so.
  // The dialog behind is there for dropping, and for whoever changes their mind.
  const asked = useRef(startedWithFiles.current);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    inputRef.current?.click();
  }, []);
  const photos = files.filter(isPhoto);
  const wantsReview = (list: File[]) => cleanup && list.some(isPhoto);

  const sep = t("misc.pathSep");

  const reasonOf = (e: unknown) =>
    e instanceof IngestError ? t(({ heic: "upload.heic", unsupported: "upload.unsupported", unreadable: "err.unreadable" } as const)[e.reason]) : errorText(e);

  /** Save the files; with `merge`, all photos go into one multi-page document. */
  const run = (list: File[], reviewed: ReviewedPhoto[] = [], merge = false) => reading.run((skip) => save(list, reviewed, merge, skip));

  const save = async (list: File[], reviewed: ReviewedPhoto[], merge: boolean, skip: AbortSignal) => {
    if (!list.length || !folders.data) return;
    setBusy(true);
    setErrors([]);
    setDone(0);
    const saved: { id: string; path: string; review: boolean; rule?: string | undefined }[] = [];
    const errs: string[] = [];
    /** These may work the next time (no network, no space). What can't be read never does: naming it is all there is to do. */
    const failed = new Set<File>();
    const notAdded = (file: File, e: unknown) => {
      if (!(e instanceof IngestError)) failed.add(file);
      errs.push(t("upload.failed", { name: file.name, reason: reasonOf(e) }));
    };
    let unread = false;
    const read = readingFor(reading, skip, {
      agreed: prefs.readText === true,
      onAnswer: (yes) => updatePrefs({ readText: yes }),
      onFail: () => (unread = true),
      onProgress: (p) => !skip.aborted && setPart(p),
      without: prefs.withoutScripts,
      onWithout: (withoutScripts) => updatePrefs({ withoutScripts }),
    });
    const next = () => {
      setPart(null);
      setDone((d) => d + 1);
    };
    const common = { locale, region: config.region, folders: folders.data, ...(dest ? { folderId: dest } : {}), cleanup, ...(prefs.readText === false ? {} : { read }) };
    const scans = new Map<File, PhotoScan>(reviewed.map((r) => [r.file, { key: r.key, settings: r.settings, sheet: r.sheet, applied: r.applied, resolved: r.resolved, photo: r.photo }]));
    const merged = merge ? list.filter(isPhoto) : [];
    if (merged.length > 1) {
      try {
        const input = await prepareMergedPhotos(merged, {
          ...common,
          scans,
          onStart: (f) => setCurrent(f.name),
          onDone: next,
          onError: notAdded,
        });
        if (input) {
          const doc = await saveDocument(data, input, t("doc.readText.version"));
          saved.push({ id: doc.id, path: displayPath(doc.folderPath, sep), review: doc.needsReview, rule: doc.rule?.id });
        }
      } catch (e) {
        for (const f of merged) failed.add(f);
        errs.push(t("upload.failed", { name: merged[0]!.name, reason: reasonOf(e) }));
      }
    }
    for (const file of merged.length > 1 ? list.filter((f) => !merged.includes(f)) : list) {
      setCurrent(file.name);
      try {
        const look = scans.get(file);
        const input = await prepareDocument(file, { ...common, ...(look ? { scan: look } : {}) });
        const doc = await saveDocument(data, input, t("doc.readText.version"));
        saved.push({ id: doc.id, path: displayPath(doc.folderPath, sep), review: doc.needsReview, rule: doc.rule?.id });
      } catch (e) {
        notAdded(file, e);
      }
      next();
    }
    setCurrent(null);
    setBusy(false);
    setErrors(errs);
    if (errs.length) {
      // What was saved must not be saved again.
      const left = list.filter((f) => failed.has(f));
      setFiles(left);
      if (!left.some(isPhoto)) setStep("files");
    }
    // One message says all: where it is, and that somebody should look at it.
    const look = saved.some((s) => s.review) ? { also: t("upload.needsReview"), durationMs: 8000 } : null;
    const said = (message: string): string => (look ? t("upload.savedAnd", { message, also: look.also }) : message);
    if (saved.length === 1) {
      const s = saved[0]!;
      const { rule } = s;
      toast.show({
        message: said(t(rule ? "ru.saved.by" : "upload.saved", { path: s.path })),
        tone: "success",
        ...(look ? { durationMs: look.durationMs } : {}),
        ...(rule ? { durationMs: 8000, other: { label: t("ru.offer.show"), onClick: () => navigate(paths.rules({ edit: rule })) } } : {}),
        action: { label: t("act.open"), onClick: () => navigate(paths.doc(s.id)) },
      });
    } else if (saved.length > 1) {
      toast.show({ message: said(t("upload.savedMany", { count: saved.length })), tone: "success", ...(look ? { durationMs: look.durationMs } : {}) });
    }
    if (unread) toast.show({ message: t("upload.notRead"), tone: "error" });
    if (!errs.length) onClose();
  };

  // Files dropped on the window start right away (with automatic folders).
  useEffect(() => {
    if (startedWithFiles.current && folders.data && !busy && done === 0) {
      startedWithFiles.current = false;
      if (wantsReview(initialFiles)) setStep("review");
      else void run(initialFiles);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folders.data]);

  const add = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    setFiles(next);
  };

  /** Come into sight by themselves: whoever pressed the button below may have scrolled past them. */
  const problems = errors.length ? (
    <ul key={errors.join()} className="upload-errors" role="alert" ref={(list) => list?.scrollIntoView?.({ block: "nearest" })}>
      {errors.map((e) => (
        <li key={e}>{e}</li>
      ))}
    </ul>
  ) : null;
  const question = reading.step?.kind === "ask" ? <ReadingPanel reading={reading} /> : null;
  const load = reading.step?.kind === "load" ? reading.step : null;
  const loading = load?.done ?? null;
  const doing = load ? loadingLabel(load.script) : current ? t(part === null ? "upload.processing" : "upload.reading", { name: current }) : t("shell.loading");
  const progress = busy ? (
    <div className="upload-progress">
      <span className="fs-visually-hidden" aria-live="polite">
        {doing}
      </span>
      {loading !== null ? (
        <ProgressBar value={Math.round(loading * 100)} label={doing} valueText={`${Math.round(loading * 100)}%`} />
      ) : (
        <ProgressBar value={done + (part ?? 0)} max={files.length} label={doing} {...(files.length > 1 ? { valueText: t("upload.progress", { done: Math.min(done + 1, files.length), total: files.length }) } : {})} />
      )}
      {loading !== null || part !== null ? (
        <Button size="sm" variant="secondary" onClick={reading.stop}>
          {t("upload.skipReading")}
        </Button>
      ) : null}
    </div>
  ) : null;

  const readText =
    reader && reader.kind !== "none" ? (
      <Checkbox
        className="upload-read"
        label={t("upload.readText")}
        description={reader.kind === "missing" ? `${t("upload.readText.hint")} · ${t("upload.readText.size", { size: fmt.bytes(reader.bytes) })}` : t("upload.readText.hint")}
        checked={prefs.readText !== false}
        onChange={(on) => updatePrefs({ readText: on })}
        disabled={busy}
      />
    ) : null;

  if (step === "review") {
    return (
      <Dialog
        open={open}
        onClose={busy ? () => {} : onClose}
        dismissible={!busy}
        title={t("scan.title")}
        closeLabel={t("shell.close")}
        size="xl"
        className="upload-dialog--review fs-dark"
        footer={
          question ?? (
            <>
              {progress ?? readText}
              <Button variant="secondary" icon="arrowLeft" onClick={() => setStep("files")} disabled={busy}>
                {t("scan.back")}
              </Button>
              {photos.length > 1 ? (
                <>
                  <Button variant="secondary" disabled={busy || !folders.data} onClick={() => void run(files, review.current?.collect() ?? [], false)}>
                    {t("scan.saveSeparate", { count: files.length })}
                  </Button>
                  <Button variant="primary" icon="layers" loading={busy} disabled={!folders.data} onClick={() => void run(files, review.current?.collect() ?? [], true)}>
                    {t("scan.saveMerged", { count: sheets || photos.length })}
                  </Button>
                </>
              ) : (
                <Button variant="primary" loading={busy} disabled={!folders.data} onClick={() => void run(files, review.current?.collect() ?? [])}>
                  {t("scan.save", { count: files.length })}
                </Button>
              )}
            </>
          )
        }
      >
        <ScanReview ref={review} files={photos} onSheets={setSheets} onReplace={(from, to) => setFiles((list) => list.map((f) => (f === from ? to : f)))} />
        {problems}
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onClose}
      dismissible={!busy}
      title={t("upload.title")}
      closeLabel={t("shell.close")}
      size="md"
      footer={
        question ?? (
          <>
            {progress}
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {t("act.cancel")}
            </Button>
            {wantsReview(files) ? (
              <Button variant="primary" iconEnd="arrowRight" onClick={() => setStep("review")} disabled={!files.length || !folders.data || busy}>
                {t("act.continue")}
              </Button>
            ) : photos.length > 1 ? (
              <>
                <Button variant="secondary" onClick={() => void run(files, [], false)} disabled={busy || !folders.data}>
                  {t("scan.saveSeparate", { count: files.length })}
                </Button>
                <Button variant="primary" icon="layers" onClick={() => void run(files, [], true)} loading={busy} disabled={!folders.data}>
                  {t("scan.saveMerged", { count: photos.length })}
                </Button>
              </>
            ) : (
              <Button variant="primary" onClick={() => void run(files)} loading={busy} disabled={!files.length || !folders.data}>
                {t("act.save")}
              </Button>
            )}
          </>
        )
      }
    >
      {problems}
      <div
        className={`dropzone${over ? " dropzone--over" : ""}${files.length ? " dropzone--slim" : ""}`}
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
        <span className="dropzone__icon" aria-hidden="true">
          <Icon name="upload" size={22} />
        </span>
        <p className="dropzone__title">{t(touch ? "tools.common.pickAny" : "upload.drop")}</p>
        <p className="dropzone__hint">
          {t("upload.accepts")} · {t("upload.dropHint")}
        </p>
        <Button variant="secondary" onClick={() => inputRef.current?.click()} disabled={busy}>
          {t("upload.choose")}
        </Button>
        <input ref={inputRef} type="file" multiple accept={ACCEPT} hidden onChange={(e) => add(e.currentTarget.files)} data-testid="upload-input" />
      </div>

      {files.length ? (
        <FileTiles files={files} label={t("tools.merge.count", { count: files.length })} onRemove={busy ? undefined : (i) => setFiles(files.filter((_, j) => j !== i))} />
      ) : null}

      {folders.data ? (
        <FolderSelect folders={folders.data} value={dest} onChange={setDest} label={t("upload.destination")} emptyOption={t("upload.autoFolder")} />
      ) : folders.error ? (
        // (nothing can be saved without them)
        <ErrorState error={folders.error} onRetry={folders.reload} />
      ) : null}
      <Checkbox label={t("upload.cleanup")} checked={cleanup} onChange={setCleanup} disabled={busy} />
      {readText}
    </Dialog>
  );
}
