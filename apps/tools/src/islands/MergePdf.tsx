import type { Locale } from "@freedomscan/schema";
import { useState } from "react";
import { fmt, formatSize, plural } from "../i18n/format.ts";
import type { MergeUi, SharedUi } from "../i18n/types.ts";
import { MIME, downloadBytes, readBytes } from "../lib/browser/download.ts";
import { isNotImplemented } from "../lib/errors.ts";
import { outputName } from "../lib/files.ts";
import { detectFileKind } from "../lib/presets.ts";
import { moveItem } from "../lib/pure.ts";
import { Banner, DownloadButton, FilePicker, KeepInLibrary, OrderedFiles, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { loadPdf, nextId } from "./shared/engine.ts";
import { useTask } from "./shared/useTask.ts";

/** Merge PDFs in a chosen order (§8.4 merge). @freedomscan/pdf `mergePdfs`; page counts via `getPdfInfo`. */
export interface MergePdfProps {
  locale: Locale;
  ui: SharedUi;
  t: MergeUi;
  appUrl: string;
}

interface Item {
  id: string;
  name: string;
  bytes: Uint8Array;
  pages: number | null;
}

export default function MergePdf(props: MergePdfProps) {
  const { locale, ui, t } = props;
  const task = useTask(ui);
  const [items, setItems] = useState<Item[]>([]);
  const [result, setResult] = useState<Uint8Array | null>(null);

  async function onFiles(files: File[]) {
    setResult(null);
    const added: Item[] = [];
    const rejected: string[] = [];
    for (const f of files) {
      const bytes = await readBytes(f);
      if (detectFileKind(bytes.subarray(0, 16), f.name, f.type) === "pdf") added.push({ id: nextId(), name: f.name, bytes, pages: null });
      else rejected.push(f.name);
    }
    setItems((prev) => [...prev, ...added]);
    if (rejected.length) task.setStatus({ kind: "error", message: fmt(ui.notPdf, { name: rejected.join(", ") }) });
    else task.reset();
    // Page counts are a nicety: fill them in when the library can read them.
    if (added.length) {
      try {
        const pdf = await loadPdf();
        for (const item of added) {
          try {
            const info = await pdf.getPdfInfo(item.bytes);
            setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, pages: info.pageCount } : x)));
          } catch (err) {
            if (isNotImplemented(err)) break;
          }
        }
      } catch {
        // library not loadable yet — counts stay hidden
      }
    }
  }

  async function merge() {
    if (items.length < 2) return;
    setResult(null);
    const out = await task.run(
      async (progress) => {
        progress(ui.loadingEngine);
        const pdf = await loadPdf();
        progress(ui.working);
        return pdf.mergePdfs(items.map((i) => i.bytes));
      },
      { encryptedMessage: fmt(ui.encrypted, { name: items.map((i) => i.name).join(", ") }) },
    );
    if (out) setResult(out);
  }

  const rows = items.map((i) => ({
    id: i.id,
    name: i.name,
    meta: [formatSize(i.bytes.length, locale), i.pages !== null ? plural(locale, i.pages, ui.pages) : null].filter(Boolean).join(" · "),
  }));

  return (
    <div className="tool-ui">
      {items.length === 0 ? (
        <FilePicker accept="application/pdf,.pdf" multiple label={ui.chooseFiles} hint={ui.dropHint} onFiles={onFiles} />
      ) : (
        <div className="stack">
          <p className="hint">{t.orderHint}</p>
          <OrderedFiles
            label={plural(locale, items.length, ui.files)}
            rows={rows}
            ui={ui}
            onMove={(id, d) => {
              setItems((prev) => moveItem(prev, id, d));
              setResult(null);
            }}
            onRemove={(id) => {
              setItems((prev) => prev.filter((x) => x.id !== id));
              setResult(null);
            }}
          />
          <FilePicker accept="application/pdf,.pdf" multiple compact label={ui.addMore} onFiles={onFiles} disabled={task.busy} />
          {items.length < 2 && <p className="hint">{t.needTwo}</p>}
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={merge} disabled={task.busy || items.length < 2}>
              {t.merge}
            </button>
            <button
              type="button"
              className="btn btn-text"
              disabled={task.busy}
              onClick={() => {
                setItems([]);
                setResult(null);
                task.reset();
              }}
            >
              {ui.startOver}
            </button>
          </div>
        </div>
      )}
      <StatusLine status={task.status} ui={ui} />
      {result && items[0] && (
        <div className="result stack">
          <Banner tone="success">
            <p>{fmt(ui.ready, { name: outputName(items[0].name, "merged", "pdf") })}</p>
          </Banner>
          <div className="actions">
            <DownloadButton
              label={ui.downloadPdf}
              onClick={() => downloadBytes(result, outputName(items[0]?.name ?? "document", "merged", "pdf"), MIME.pdf)}
            />
          </div>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}
