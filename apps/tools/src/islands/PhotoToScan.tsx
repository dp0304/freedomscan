import type { FilterMode, RgbaImage } from "@freedomscan/imaging";
import type { PageSpec } from "@freedomscan/pdf";
import type { Locale } from "@freedomscan/schema";
import { useEffect, useState } from "react";
import { fmt, formatSize, plural } from "../i18n/format.ts";
import type { PhotoToScanUi, SharedUi } from "../i18n/types.ts";
import { decodeImage, encodeRgba, scaleRgba } from "../lib/browser/canvas.ts";
import { MIME, downloadBytes } from "../lib/browser/download.ts";
import { UserFacingError } from "../lib/errors.ts";
import { defaultPaper, outputName } from "../lib/files.ts";
import { imageDpiForPaper, moveItem } from "../lib/pure.ts";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, OrderedFiles, PixelPreview, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { loadImaging, loadPdf, nextId } from "./shared/engine.ts";
import { useTask } from "./shared/useTask.ts";

/**
 * Photo → scanned PDF/JPG (§8.2.1 edge detection + perspective, §8.3 step 1 filters, §8.19).
 * @freedomscan/imaging `detectDocument` → `warpPerspective` → `applyFilter`; @freedomscan/pdf `imagesToPdf`.
 */
export interface PhotoToScanProps {
  locale: Locale;
  ui: SharedUi;
  t: PhotoToScanUi;
  appUrl: string;
}

type Paper = "A4" | "Letter" | "fit";

interface Page {
  id: string;
  name: string;
  /** Flattened page (or the whole photo when no edges were found). */
  flat: RgbaImage;
  found: boolean;
  output: RgbaImage;
  preview: RgbaImage;
}

const PREVIEW_SIDE = 900;

export default function PhotoToScan(props: PhotoToScanProps) {
  const { locale, ui, t } = props;
  const task = useTask(ui);
  const [pages, setPages] = useState<Page[]>([]);
  const [filter, setFilter] = useState<FilterMode>("auto");
  const [paper, setPaper] = useState<Paper>("A4");
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);

  useEffect(() => setPaper(defaultPaper(navigator.languages ?? [navigator.language])), []);

  async function onFiles(files: File[]) {
    setPdfBytes(null);
    await task.run(async (progress) => {
      progress(ui.loadingEngine);
      const im = await loadImaging();
      const added: Page[] = [];
      for (const [i, file] of files.entries()) {
        progress(`${ui.working} ${i + 1}/${files.length}`);
        let source: RgbaImage;
        try {
          source = (await decodeImage(file, { maxSide: 3000 })).image;
        } catch {
          throw new UserFacingError(fmt(ui.notImage, { name: file.name }));
        }
        const detection = im.detectDocument(source);
        const flat = detection ? im.warpPerspective(source, detection.quad) : source;
        const output = im.applyFilter(flat, filter);
        added.push({ id: nextId("pg"), name: file.name, flat, found: detection !== null, output, preview: scaleRgba(output, PREVIEW_SIDE) });
      }
      setPages((prev) => [...prev, ...added]);
    });
  }

  async function changeFilter(mode: FilterMode) {
    setFilter(mode);
    setPdfBytes(null);
    if (pages.length === 0) return;
    await task.run(async (progress) => {
      const im = await loadImaging();
      const next: Page[] = [];
      for (const [i, p] of pages.entries()) {
        progress(`${ui.working} ${i + 1}/${pages.length}`);
        const output = im.applyFilter(p.flat, mode);
        next.push({ ...p, output, preview: scaleRgba(output, PREVIEW_SIDE) });
      }
      setPages(next);
    });
  }

  async function makePdf() {
    if (pages.length === 0) return;
    const out = await task.run(async (progress) => {
      const pdf = await loadPdf();
      const specs: PageSpec[] = [];
      for (const [i, p] of pages.entries()) {
        progress(`${ui.working} ${i + 1}/${pages.length}`);
        const bytes = await encodeRgba(p.output, "image/jpeg", 0.85);
        specs.push({
          image: { bytes, mimeType: "image/jpeg", width: p.output.width, height: p.output.height, dpi: imageDpiForPaper(p.output.width, p.output.height, paper) },
          size: paper === "fit" ? "fit" : paper,
        });
      }
      return pdf.imagesToPdf(specs, { title: pages[0]?.name.replace(/\.[^.]+$/, "") });
    });
    if (out) {
      setPdfBytes(out);
      downloadBytes(out, outputName(pages[0]?.name ?? "scan", "scan", "pdf"), MIME.pdf);
    }
  }

  async function downloadJpg(page: Page, index: number) {
    const bytes = await encodeRgba(page.output, "image/jpeg", 0.9);
    downloadBytes(bytes, outputName(page.name, `scan-${index + 1}`, "jpg"), MIME.jpg);
  }

  const rows = pages.map((p, i) => ({
    id: p.id,
    name: fmt(t.pageN, { n: i + 1 }),
    meta: p.found ? t.edgesFound : t.edgesNotFound,
    children: (
      <div className="page-card">
        <PixelPreview image={p.preview} label={`${fmt(t.pageN, { n: i + 1 })} — ${ui.preview}`} />
        <button type="button" className="btn btn-secondary btn-small" onClick={() => void downloadJpg(p, i)} disabled={task.busy}>
          {ui.downloadJpg}
        </button>
      </div>
    ),
  }));

  return (
    <div className="tool-ui">
      {pages.length === 0 ? (
        <FilePicker
          accept="image/*"
          multiple
          camera
          label={ui.chooseFiles}
          cameraLabel={ui.takePhoto}
          hint={ui.dropHint}
          note={t.tip}
          onFiles={onFiles}
          disabled={task.busy}
        />
      ) : (
        <div className="stack">
          <ChoiceChips<FilterMode>
            legend={t.look}
            value={filter}
            disabled={task.busy}
            onChange={(v) => void changeFilter(v)}
            options={[
              { value: "auto", label: t.filters.auto },
              { value: "color", label: t.filters.color },
              { value: "grayscale", label: t.filters.grayscale },
              { value: "bw", label: t.filters.bw },
            ]}
          />
          <OrderedFiles
            label={plural(locale, pages.length, ui.pages)}
            rows={rows}
            ui={ui}
            onMove={(id, d) => {
              setPages((prev) => moveItem(prev, id, d));
              setPdfBytes(null);
            }}
            onRemove={(id) => {
              setPages((prev) => prev.filter((p) => p.id !== id));
              setPdfBytes(null);
            }}
          />
          <FilePicker accept="image/*" multiple camera compact label={ui.addMore} cameraLabel={ui.takePhoto} onFiles={onFiles} disabled={task.busy} />
          <ChoiceChips<Paper>
            legend={ui.paperSize}
            value={paper}
            disabled={task.busy}
            onChange={(v) => {
              setPaper(v);
              setPdfBytes(null);
            }}
            options={[
              { value: "A4", label: ui.paperA4 },
              { value: "Letter", label: ui.paperLetter },
              { value: "fit", label: ui.paperFit },
            ]}
          />
          <div className="actions">
            <DownloadButton label={ui.downloadPdf} onClick={() => void makePdf()} disabled={task.busy} />
            <button
              type="button"
              className="btn btn-text"
              disabled={task.busy}
              onClick={() => {
                setPages([]);
                setPdfBytes(null);
                task.reset();
              }}
            >
              {ui.startOver}
            </button>
          </div>
        </div>
      )}
      <StatusLine status={task.status} ui={ui} />
      {pdfBytes && pages[0] && (
        <div className="result stack">
          <Banner tone="success">
            <p>
              {fmt(ui.ready, { name: outputName(pages[0].name, "scan", "pdf") })} {formatSize(pdfBytes.length, locale)}
            </p>
          </Banner>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}
