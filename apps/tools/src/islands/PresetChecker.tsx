import type { DestinationPreset, Locale } from "@freedomscan/schema";
import { useState } from "react";
import { fmt, formatSize, plural } from "../i18n/format.ts";
import type { PresetsCopy, SharedUi } from "../i18n/types.ts";
import { decodeImage, encodeRgba } from "../lib/browser/canvas.ts";
import { MIME, downloadBytes, readBytes } from "../lib/browser/download.ts";
import { UserFacingError, isNotImplemented } from "../lib/errors.ts";
import { outputName } from "../lib/files.ts";
import { type FileFacts, type FixId, checkFilesAgainstPreset, describeIssue, detectFileKind } from "../lib/presets.ts";
import { imageDpiForPaper } from "../lib/pure.ts";
import { Icon } from "./shared/Icon.tsx";
import { Banner, FilePicker, KeepInLibrary, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { loadPdf, loadRenderDeps, nextId } from "./shared/engine.ts";
import { useTask } from "./shared/useTask.ts";

/**
 * Upload-requirements checker for one institution preset (§8.13, §8.19): checks format, size,
 * page count and "one file" rules, then fixes what it can on the device (compress, split, convert, combine).
 */
export interface PresetCheckerProps {
  locale: Locale;
  ui: SharedUi;
  t: PresetsCopy["ui"];
  preset: Pick<DestinationPreset, "formats" | "maxFileBytes" | "maxTotalBytes" | "maxPagesPerFile" | "combine">;
  appUrl: string;
}

interface Item extends FileFacts {
  id: string;
  file: File;
}

async function facts(file: File): Promise<Item> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const kind = detectFileKind(head, file.name, file.type);
  let pages: number | null = kind === "pdf" ? null : 1;
  if (kind === "pdf") {
    try {
      const pdf = await loadPdf();
      pages = (await pdf.getPdfInfo(await readBytes(file))).pageCount;
    } catch (err) {
      if (!isNotImplemented(err)) console.warn(err);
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
      async (progress) => {
        progress(ui.loadingEngine);
        const pdf = await loadPdf();
        if (id === "convert") {
          let decoded;
          try {
            decoded = (await decodeImage(item.file, { maxSide: 4000 })).image;
          } catch {
            throw new UserFacingError(fmt(ui.notImage, { name: item.name }));
          }
          const bytes = await encodeRgba(decoded, "image/jpeg", 0.85);
          const dpi = imageDpiForPaper(decoded.width, decoded.height, "A4");
          const out = await pdf.imagesToPdf([{ image: { bytes, mimeType: "image/jpeg", width: decoded.width, height: decoded.height, dpi }, size: "A4" }]);
          downloadBytes(out, outputName(item.name, "", "pdf"), MIME.pdf);
          return;
        }
        const bytes = await readBytes(item.file);
        if (id === "compress" && preset.maxFileBytes) {
          const deps = await loadRenderDeps();
          try {
            progress(ui.working);
            const res = await pdf.compressPdf(bytes, { maxBytes: preset.maxFileBytes }, deps);
            downloadBytes(res.pdf, outputName(item.name, "compressed", "pdf"), MIME.pdf);
          } finally {
            deps.rasterizer.dispose();
          }
          return;
        }
        if (id === "split" && preset.maxPagesPerFile) {
          const parts = await pdf.splitPdf(bytes, { everyN: preset.maxPagesPerFile });
          parts.forEach((part, i) => downloadBytes(part, outputName(item.name, `part-${i + 1}`, "pdf"), MIME.pdf));
        }
      },
      { encryptedMessage: fmt(ui.encrypted, { name: item.name }), invalidPdfMessage: fmt(ui.notPdf, { name: item.name }) },
    );
  }

  async function combine() {
    await task.run(async (progress) => {
      progress(ui.loadingEngine);
      const pdf = await loadPdf();
      const parts: Uint8Array[] = [];
      for (const it of items) {
        if (it.kind === "pdf") parts.push(await readBytes(it.file));
        else {
          const img = (await decodeImage(it.file, { maxSide: 4000 })).image;
          const bytes = await encodeRgba(img, "image/jpeg", 0.85);
          const dpi = imageDpiForPaper(img.width, img.height, "A4");
          parts.push(await pdf.imagesToPdf([{ image: { bytes, mimeType: "image/jpeg", width: img.width, height: img.height, dpi }, size: "A4" }]));
        }
      }
      const out = await pdf.mergePdfs(parts);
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
      <StatusLine status={task.status} ui={ui} />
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
