import type { CompressResult } from "@freedomscan/pdf";
import type { Locale } from "@freedomscan/schema";
import { useState } from "react";
import { fmt, formatSize } from "../i18n/format.ts";
import type { CompressUi, SharedUi } from "../i18n/types.ts";
import { MIME, downloadBytes, readBytes } from "../lib/browser/download.ts";
import { outputName } from "../lib/files.ts";
import { detectFileKind } from "../lib/presets.ts";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { loadPdf, loadRenderDeps } from "./shared/engine.ts";
import { Icon } from "./shared/Icon.tsx";
import { useTask } from "./shared/useTask.ts";

/** Compress a PDF to a size limit (§8.4 compress, §8.19). @freedomscan/pdf `compressPdf` + pdf.js rasterizer. */
export interface CompressPdfProps {
  locale: Locale;
  ui: SharedUi;
  t: CompressUi;
  appUrl: string;
  /** Preset limits, e.g. [{ bytes: 200000, label: "200 KB" }, …]. */
  targets: { bytes: number; label: string }[];
  /** Preselected limit (the "Compress PDF to 200 KB" pages). */
  initialTarget?: number;
}

interface Loaded {
  name: string;
  bytes: Uint8Array;
}

const MIN_TARGET = 10_000;

export default function CompressPdf(props: CompressPdfProps) {
  const { locale, ui, t, targets } = props;
  const task = useTask(ui);
  const [file, setFile] = useState<Loaded | null>(null);
  const [choice, setChoice] = useState<string>(String(props.initialTarget ?? targets[0]?.bytes ?? 1_000_000));
  const [customKb, setCustomKb] = useState("300");
  const [result, setResult] = useState<CompressResult | null>(null);

  const targetBytes = choice === "custom" ? Math.round(Number(customKb) * 1000) : Number(choice);
  const validTarget = Number.isFinite(targetBytes) && targetBytes >= MIN_TARGET;
  const size = (n: number) => formatSize(n, locale);

  async function onFiles(files: File[]) {
    const f = files[0];
    if (!f) return;
    setResult(null);
    const bytes = await readBytes(f);
    if (detectFileKind(bytes.subarray(0, 16), f.name, f.type) !== "pdf") {
      task.setStatus({ kind: "error", message: fmt(ui.notPdf, { name: f.name }) });
      return;
    }
    task.reset();
    setFile({ name: f.name, bytes });
  }

  async function compress() {
    if (!file || !validTarget) return;
    setResult(null);
    const r = await task.run(
      async (progress) => {
        progress(ui.loadingEngine);
        const [pdf, deps] = await Promise.all([loadPdf(), loadRenderDeps()]);
        progress(ui.working);
        try {
          return await pdf.compressPdf(file.bytes, { maxBytes: targetBytes }, deps);
        } finally {
          void deps.rasterizer.dispose();
        }
      },
      { encryptedMessage: fmt(ui.encrypted, { name: file.name }), invalidPdfMessage: fmt(ui.notPdf, { name: file.name }) },
    );
    if (r) setResult(r);
  }

  function startOver() {
    setFile(null);
    setResult(null);
    task.reset();
  }

  const options = [...targets.map((x) => ({ value: String(x.bytes), label: x.label })), { value: "custom", label: t.custom }];

  return (
    <div className="tool-ui">
      {!file ? (
        <FilePicker accept="application/pdf,.pdf" label={ui.chooseFile} hint={ui.dropHint} onFiles={onFiles} />
      ) : (
        <div className="stack">
          <p className="file-summary">
            <Icon name="file" />
            <span className="file-name">{file.name}</span>
            <span className="file-meta">{fmt(t.currentSize, { size: size(file.bytes.length) })}</span>
          </p>
          <ChoiceChips
            legend={t.target}
            value={choice}
            options={options}
            disabled={task.busy}
            onChange={(v) => {
              setChoice(v);
              setResult(null);
            }}
          />
          {choice === "custom" && (
            <label className="field">
              <span className="field-label">{t.customLabel}</span>
              <input
                type="number"
                inputMode="numeric"
                min={MIN_TARGET / 1000}
                step={10}
                value={customKb}
                onChange={(e) => {
                  setCustomKb(e.currentTarget.value);
                  setResult(null);
                }}
              />
            </label>
          )}
          {validTarget && file.bytes.length <= targetBytes && !result && (
            <Banner tone="info">
              <p>{fmt(t.alreadySmall, { size: size(file.bytes.length), target: size(targetBytes) })}</p>
            </Banner>
          )}
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={compress} disabled={task.busy || !validTarget}>
              {t.compress}
            </button>
            <button type="button" className="btn btn-text" onClick={startOver} disabled={task.busy}>
              {ui.startOver}
            </button>
          </div>
        </div>
      )}
      <StatusLine status={task.status} ui={ui} />
      {file && result && (
        <div className="result stack">
          {result.achieved ? (
            <Banner tone="success">
              <p>{fmt(t.achieved, { before: size(file.bytes.length), after: size(result.bytes) })}</p>
            </Banner>
          ) : (
            <Banner tone="warning">
              <p>{fmt(t.notAchieved, { target: size(targetBytes), after: size(result.bytes) })}</p>
              {result.reason && (
                <>
                  <p className="banner-sub">{t.reasonTitle}</p>
                  <p>{result.reason}</p>
                </>
              )}
              {result.suggestions && result.suggestions.length > 0 && (
                <>
                  <p className="banner-sub">{t.suggestionsTitle}</p>
                  <ul>
                    {result.suggestions.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                </>
              )}
            </Banner>
          )}
          <div className="actions">
            <DownloadButton
              label={result.achieved ? ui.downloadPdf : t.downloadSmallest}
              onClick={() => downloadBytes(result.pdf, outputName(file.name, "compressed", "pdf"), MIME.pdf)}
            />
          </div>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      {file && <p className="note">{t.note}</p>}
      <PrivacyInline ui={ui} />
    </div>
  );
}
