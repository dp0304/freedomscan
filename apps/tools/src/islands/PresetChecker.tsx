import type { DestinationPreset, Locale } from "@freedomscan/schema";
import { useState } from "react";
import { fmt, formatSize, plural } from "../i18n/format.ts";
import type { PresetsCopy, SharedUi } from "../i18n/types.ts";
import { MIME, downloadBytes, fileHead } from "../lib/browser/download.ts";
import { outputName } from "../lib/files.ts";
import { type FileFacts, type FixId, checkFilesAgainstPreset, describeIssue, detectFileKind } from "../lib/presets.ts";
import { imageDpiForPaper } from "../lib/pure.ts";
import { Icon } from "./shared/Icon.tsx";
import { Banner, FilePicker, KeepInLibrary, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { nextId, pagesToPdf, pdfWork, work } from "./shared/engine.ts";
import { type Job, cantOpen, useTask } from "./shared/useTask.ts";

/**
 * Upload-requirements checker for one institution preset (§8.13, §8.19): checks format, size,
 * page count and "one file" rules, then fixes what it can on the device (compress, split, convert, combine).
 */
export interface PresetCheckerProps {
  locale: Locale;
  ui: SharedUi;
  t: PresetsCopy["ui"];
  preset: Pick<DestinationPreset, "formats" | "maxFileBytes" | "maxTotalBytes" | "maxPagesPerFile" | "combine">;
  appUrl: string | null;
}

interface Item extends FileFacts {
  id: string;
  file: File;
}

/** Upload forms want small files. */
const PICTURE_SIDE = 4000;

async function facts(file: File): Promise<Item> {
  const kind = detectFileKind(await fileHead(file), file.name, file.type);
  let pages: number | null = kind === "pdf" ? null : 1;
  if (kind === "pdf") {
    try {
      ({ pages } = await pdfWork("info", { file }));
    } catch (err) {
      console.warn(err);
    }
  }
  return { id: nextId("chk"), file, name: file.name, kind, bytes: file.size, pages };
}

export default function PresetChecker(props: PresetCheckerProps) {
  const { locale, ui, t, preset } = props;
  const task = useTask(ui);
  const [items, setItems] = useState<Item[]>([]);
  const full = { ...preset } as DestinationPreset;
  const report = items.length > 0 ? checkFilesAgainstPreset(items, full) : null;
  const fixLabel: Record<FixId, string> = {
    compress: fmt(t.fixCompress, { max: preset.maxFileBytes ? formatSize(preset.maxFileBytes, locale) : "" }),
    split: fmt(t.fixSplit, { max: preset.maxPagesPerFile ?? "" }),
    convert: t.fixConvert,
  };

  /** A picture → a PDF with one page. */
  async function pictureToPdf(item: Item, { signal, part }: Job, i = 0, of = 1, title?: string): Promise<Uint8Array> {
    const made = await work("jpeg", { file: item.file, rotation: 0, maxSide: PICTURE_SIDE, quality: 0.85 }, { signal, onMark: part(i, of), rank: 1 }).catch((e) => Promise.reject(cantOpen(e, item.name, ui)));
    return pagesToPdf([{ bytes: made.bytes, dpi: imageDpiForPaper(made.width, made.height, "A4"), size: "A4" }], title);
  }

  async function onFiles(files: File[]) {
    await task.run(async (progress) => {
      progress(ui.working);
      const added: Item[] = [];
      for (const f of files) added.push(await facts(f));
      setItems((prev) => [...prev, ...added]);
    });
  }

  async function fix(item: Item, id: FixId) {
    await task.run(
      async (progress, job) => {
        if (id === "convert") {
          progress(ui.working);
          downloadBytes(await pictureToPdf(item, job, 0, 1, item.name), outputName(item.name, "", "pdf"), MIME.pdf);
          return;
        }
        progress(ui.loadingEngine);
        const { file } = item;
        const opts = { signal: job.signal, onMark: job.part(0, 1), onStart: () => progress(ui.working), rank: 1 } as const;
        if (id === "compress" && preset.maxFileBytes) {
          const res = await pdfWork("compress", { file, maxBytes: preset.maxFileBytes }, opts);
          downloadBytes(res.pdf, outputName(item.name, "compressed", "pdf"), MIME.pdf);
          return;
        }
        if (id === "split" && preset.maxPagesPerFile) {
          const parts = await pdfWork("split", { file, everyN: preset.maxPagesPerFile }, opts);
          parts.forEach((part, i) => downloadBytes(part, outputName(item.name, `part-${i + 1}`, "pdf"), MIME.pdf));
        }
      },
      { encryptedMessage: fmt(ui.encrypted, { name: item.name }), invalidPdfMessage: fmt(ui.notPdf, { name: item.name }) },
    );
  }

  async function combine() {
    await task.run(async (progress, job) => {
      progress(ui.working);
      const files: Blob[] = [];
      for (const [i, it] of items.entries()) files.push(it.kind === "pdf" ? it.file : new Blob([(await pictureToPdf(it, job, i, items.length + 1)) as BlobPart]));
      const out = await pdfWork("merge", { files }, { signal: job.signal, rank: 1 });
      downloadBytes(out, outputName(items[0]?.name ?? "documents", "combined", "pdf"), MIME.pdf);
    });
  }

  return (
    <div className="tool-ui">
      <FilePicker
        accept="application/pdf,image/*,.heic,.tif,.tiff"
        multiple
        compact={items.length > 0}
        label={items.length > 0 ? ui.addMore : ui.chooseFiles}
        hint={ui.dropHint}
        onFiles={(f) => void onFiles(f)}
        disabled={task.busy}
      />
      <StatusLine status={task.status} ui={ui} onStop={task.stop} />
      {report && (
        <section className="checker stack" aria-labelledby="checker-title">
          <h3 id="checker-title">
            {t.checkTitle} · {plural(locale, items.length, ui.files)}
          </h3>
          {report.ok && (
            <Banner tone="success">
              <p>{t.allGood}</p>
            </Banner>
          )}
          <ul className="file-list">
            {report.files.map((r, i) => {
              const item = items[i];
              if (!item) return null;
              return (
                <li key={item.id} className="file-row">
                  <div className="file-main">
                    <Icon name={r.issues.length === 0 ? "check" : "warn"} />
                    <span className="file-name">{item.name}</span>
                    <span className="file-meta">{formatSize(item.bytes, locale)}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`${ui.remove}: ${item.name}`}
                      onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                  {r.issues.length > 0 && (
                    <ul className="issues">
                      {r.issues.map((issue) => (
                        <li key={issue.id}>{describeIssue(issue, preset, locale, t)}</li>
                      ))}
                    </ul>
                  )}
                  {r.fixes.length > 0 && (
                    <div className="actions">
                      {r.fixes.map((f) => (
                        <button key={f} type="button" className="btn btn-secondary btn-small" disabled={task.busy} onClick={() => void fix(item, f)}>
                          {fixLabel[f]}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {report.total && (
            <Banner tone="warning">
              <p>{fmt(t.totalBad, { size: formatSize(report.total.bytes, locale), max: formatSize(report.total.max, locale) })}</p>
            </Banner>
          )}
          {report.combine && (
            <Banner tone="info">
              <p>{t.combineHint}</p>
              <button type="button" className="btn btn-secondary btn-small" disabled={task.busy} onClick={() => void combine()}>
                {t.fixCombine}
              </button>
            </Banner>
          )}
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </section>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}
