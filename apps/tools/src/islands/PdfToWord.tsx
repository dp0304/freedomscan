import type { Locale } from "@freedomscan/schema";
import { useState } from "react";
import { fmt, formatSize } from "../i18n/format.ts";
import type { PdfToWordUi, SharedUi } from "../i18n/types.ts";
import { MIME, downloadBytes, readBytes } from "../lib/browser/download.ts";
import { outputName } from "../lib/files.ts";
import { detectFileKind } from "../lib/presets.ts";
import { Banner, DownloadButton, FilePicker, KeepInLibrary, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { loadPdf } from "./shared/engine.ts";
import { Icon } from "./shared/Icon.tsx";
import { useTask } from "./shared/useTask.ts";

/** PDF → Word, on-device quality (§8.4 conversions). @freedomscan/pdf `pdfToDocx` (+ `extractText` for the scan hint). */
export interface PdfToWordProps {
  locale: Locale;
  ui: SharedUi;
  t: PdfToWordUi;
  appUrl: string;
}

export default function PdfToWord(props: PdfToWordProps) {
  const { locale, ui, t } = props;
  const task = useTask(ui);
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [docx, setDocx] = useState<Uint8Array | null>(null);
  const [scanned, setScanned] = useState(false);

  async function onFiles(files: File[]) {
    const f = files[0];
    if (!f) return;
    setDocx(null);
    setScanned(false);
    const bytes = await readBytes(f);
    if (detectFileKind(bytes.subarray(0, 16), f.name, f.type) !== "pdf") {
      task.setStatus({ kind: "error", message: fmt(ui.notPdf, { name: f.name }) });
      return;
    }
    task.reset();
    setFile({ name: f.name, bytes });
  }

  async function convert() {
    if (!file) return;
    setDocx(null);
    const out = await task.run(
      async (progress) => {
        progress(ui.loadingEngine);
        const pdf = await loadPdf();
        progress(ui.working);
        const result = await pdf.pdfToDocx(file.bytes);
        // Scanned PDFs have no text layer; say so instead of handing over an empty document.
        try {
          const pages = await pdf.extractText(file.bytes);
          setScanned(pages.length > 0 && pages.every((p) => p.text.trim().length === 0));
        } catch {
          setScanned(false);
        }
        return result;
      },
      { encryptedMessage: fmt(ui.encrypted, { name: file.name }), invalidPdfMessage: fmt(ui.notPdf, { name: file.name }) },
    );
    if (out) setDocx(out);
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
            <span className="file-meta">{formatSize(file.bytes.length, locale)}</span>
          </p>
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={convert} disabled={task.busy}>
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
      <StatusLine status={task.status} ui={ui} />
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
