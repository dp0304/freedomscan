import type { Locale } from "@freedomscan/schema";
import { useState } from "react";
import { fmt, formatSize } from "../i18n/format.ts";
import type { PdfToWordUi, SharedUi } from "../i18n/types.ts";
import { MIME, downloadBytes, fileHead } from "../lib/browser/download.ts";
import { outputName } from "../lib/files.ts";
import { detectFileKind } from "../lib/presets.ts";
import { Banner, DownloadButton, FilePicker, KeepInLibrary, PrivacyInline, StatusLine, makeButton } from "./shared/components.tsx";
import { pdfWork } from "./shared/engine.ts";
import { Icon } from "./shared/Icon.tsx";
import { useTask } from "./shared/useTask.ts";

/** PDF → Word, on-device quality (§8.4 conversions): the job "docx" of lib/pdf/engine.ts. */
export interface PdfToWordProps {
  locale: Locale;
  ui: SharedUi;
  t: PdfToWordUi;
  appUrl: string | null;
}

export default function PdfToWord(props: PdfToWordProps) {
  const { locale, ui, t } = props;
  const task = useTask(ui);
  const [file, setFile] = useState<File | null>(null);
  const [docx, setDocx] = useState<Uint8Array | null>(null);
  const [scanned, setScanned] = useState(false);

  async function onFiles(files: File[]) {
    const f = files[0];
    if (!f) return;
    setDocx(null);
    setScanned(false);
    if (detectFileKind(await fileHead(f), f.name, f.type) !== "pdf") {
      task.setStatus({ kind: "error", message: fmt(ui.notPdf, { name: f.name }) });
      return;
    }
    task.reset();
    setFile(f);
  }

  async function convert() {
    if (!file) return;
    setDocx(null);
    const out = await task.run(
      (progress, job) => {
        progress(ui.loadingEngine);
        return pdfWork("docx", { file }, { signal: job.signal, onStart: () => progress(ui.working), rank: 1 });
      },
      { encryptedMessage: fmt(ui.encrypted, { name: file.name }), invalidPdfMessage: fmt(ui.notPdf, { name: file.name }) },
    );
    if (!out) return;
    setDocx(out.docx);
    // Scanned PDFs have no text layer; say so instead of handing over an empty document.
    setScanned(out.scanned);
  }

  return (
    <div className="tool-ui">
      {!file ? (
        <FilePicker accept="application/pdf,.pdf" label={ui.chooseFile} hint={ui.dropHint} onFiles={onFiles} />
      ) : (
        <div className="stack">
          <p className="file-summary">
            <Icon name="file" />
            <span className="file-name">{file.name}</span>
            <span className="file-meta">{formatSize(file.size, locale)}</span>
          </p>
          <div className="actions">
            <button type="button" className={makeButton(!!docx)} onClick={convert} disabled={task.busy}>
              {t.convert}
            </button>
            <button
              type="button"
              className="btn btn-text"
              disabled={task.busy}
              onClick={() => {
                setFile(null);
                setDocx(null);
                task.reset();
              }}
            >
              {ui.startOver}
            </button>
          </div>
        </div>
      )}
      <StatusLine status={task.status} ui={ui} onStop={task.stop} />
      {file && docx && (
        <div className="result stack">
          {scanned ? (
            <Banner tone="warning">
              <p>{t.scannedWarning}</p>
            </Banner>
          ) : (
            <Banner tone="success">
              <p>{fmt(ui.ready, { name: outputName(file.name, "", "docx") })}</p>
            </Banner>
          )}
          <div className="actions">
            <DownloadButton label={ui.downloadDocx} onClick={() => downloadBytes(docx, outputName(file.name, "", "docx"), MIME.docx)} />
          </div>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      {file && <p className="note">{t.note}</p>}
      <PrivacyInline ui={ui} />
    </div>
  );
}
