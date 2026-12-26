import type { ImageInput, PageSpec } from "@freedomscan/pdf";
import type { Locale } from "@freedomscan/schema";
import { useEffect, useRef, useState } from "react";
import { counted, fmt, formatSize, plural } from "../i18n/format.ts";
import type { JpgToPdfUi, SharedUi } from "../i18n/types.ts";
import { MIME, downloadBytes, readBytes } from "../lib/browser/download.ts";
import type { AskOptions } from "../lib/jobs/client.ts";
import { defaultPaper, jpegOrientation, outputName } from "../lib/files.ts";
import { detectFileKind } from "../lib/presets.ts";
import { imageDpiForPaper, moveItem } from "../lib/pure.ts";
import { useReading } from "./shared/capture.ts";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, OrderedFiles, PrivacyInline, StatusLine, makeButton } from "./shared/components.tsx";
import { nextId, pdfWork, work } from "./shared/engine.ts";
import { Icon } from "./shared/Icon.tsx";
import { cantOpen, useTask } from "./shared/useTask.ts";

/** Images → one PDF (§8.4 圖片轉 PDF). */
export interface JpgToPdfProps {
  locale: Locale;
  ui: SharedUi;
  t: JpgToPdfUi;
  appUrl: string | null;
}

type Paper = "A4" | "Letter" | "fit";
type Rotation = 0 | 90 | 180 | 270;

interface Item {
  id: string;
  file: File;
  url: string;
  width: number;
  height: number;
  rotation: Rotation;
}

/** Enough for a page of small print, and as much as a phone can hold: see `CANVAS_PIXELS`. */
const MAX_SIDE = 6000;

/** JPEG/PNG go in untouched when upright; everything else (HEIC, WebP, EXIF-rotated, user-rotated) is re-encoded. */
async function toImageInput(item: Item, paper: Paper, opts: AskOptions): Promise<ImageInput> {
  const bytes = await readBytes(item.file);
  const kind = detectFileKind(bytes.subarray(0, 16), item.file.name, item.file.type);
  if (item.rotation === 0 && (kind === "png" || (kind === "jpg" && jpegOrientation(bytes) === 1))) {
    const { width, height } = item;
    return { bytes, mimeType: kind === "png" ? "image/png" : "image/jpeg", width, height, dpi: imageDpiForPaper(width, height, paper) };
  }
  const made = await work("jpeg", { file: item.file, rotation: item.rotation, maxSide: MAX_SIDE, quality: 0.92 }, opts);
  return { ...made, mimeType: "image/jpeg", dpi: imageDpiForPaper(made.width, made.height, paper) };
}

export default function JpgToPdf(props: JpgToPdfProps) {
  const { locale, ui, t } = props;
  const task = useTask(ui);
  const [items, setItems] = useState<Item[]>([]);
  const [paper, setPaper] = useState<Paper>("A4");
  const [result, setResult] = useState<Uint8Array | null>(null);
  const urls = useRef(new Set<string>());

  useEffect(() => {
    setPaper(defaultPaper(navigator.languages ?? [navigator.language]));
    const owned = urls.current;
    return () => {
      for (const u of owned) URL.revokeObjectURL(u);
    };
  }, []);

  // Every picture is opened as it comes: what this browser can't read is said at once, not when the PDF is made.
  const reading = useReading<Item>(ui, locale, {
    async read(file, opts) {
      const size = await work("size", { file }, opts);
      return { id: nextId("img"), file, ...size, url: URL.createObjectURL(file), rotation: 0 };
    },
    add(item) {
      urls.current.add(item.url);
      setItems((prev) => [...prev, item]);
    },
  });

  function onFiles(files: File[]) {
    setResult(null);
    task.reset();
    reading.take(files);
  }

  function remove(id: string) {
    setItems((prev) => {
      const gone = prev.find((x) => x.id === id);
      if (gone) {
        URL.revokeObjectURL(gone.url);
        urls.current.delete(gone.url);
      }
      return prev.filter((x) => x.id !== id);
    });
    setResult(null);
  }

  function rotate(id: string) {
    setItems((prev) => prev.map((x) => (x.id === id ? { ...x, rotation: (((x.rotation + 90) % 360) as Rotation) } : x)));
    setResult(null);
  }

  async function create() {
    setResult(null);
    const out = await task.run(async (progress, job) => {
      const pages: PageSpec[] = [];
      for (const [i, item] of items.entries()) {
        progress(counted(`${ui.working} {n}/{total}`, i + 1, items.length, ui.working));
        const onMark = job.part(i, items.length);
        onMark({ step: "open", from: 0, to: 0.5 });
        const image = await toImageInput(item, paper, { signal: job.signal, onMark, rank: 1 }).catch((e) => Promise.reject(cantOpen(e, item.file.name, ui)));
        pages.push({ image, size: paper });
      }
      const title = items[0]?.file.name.replace(/\.[^.]+$/, "");
      const { jpegsToPdf } = await import("@freedomscan/pdf/photos");
      const small = jpegsToPdf(pages.map(({ image, size }) => ({ bytes: image.bytes, dpi: image.dpi, size })), { title });
      if (small) return small;
      // A PNG keeps every pixel, and that takes the PDF library.
      return pdfWork("images", { pages, title }, { signal: job.signal, rank: 1 });
    });
    if (out) setResult(out);
  }

  const rows = items.map((it) => ({
    id: it.id,
    name: it.file.name,
    meta: formatSize(it.file.size, locale),
    thumb: (
      <span className="thumb" aria-hidden="true">
        <img
          src={it.url}
          alt=""
          style={{ transform: `rotate(${it.rotation}deg)` }}
          onError={(e) => {
            e.currentTarget.style.visibility = "hidden";
          }}
        />
      </span>
    ),
    extra: (
      <button
        type="button"
        className="icon-btn"
        onClick={() => rotate(it.id)}
        aria-label={`${ui.rotate}: ${it.file.name}`}
        title={ui.rotate}
        disabled={task.busy}
      >
        <Icon name="rotate" />
      </button>
    ),
  }));

  const accept = "image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif";

  return (
    <div className="tool-ui">
      {items.length === 0 ? (
        <FilePicker accept={accept} multiple camera label={ui.chooseFiles} cameraLabel={ui.takePhoto} hint={ui.dropHint} note={t.formatsNote} onFiles={onFiles} />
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
            onRemove={remove}
          />
          <FilePicker accept={accept} multiple compact label={ui.addMore} onFiles={onFiles} disabled={task.busy} />
          <ChoiceChips
            legend={ui.paperSize}
            value={paper}
            disabled={task.busy}
            onChange={(v) => {
              setPaper(v);
              setResult(null);
            }}
            options={[
              { value: "A4", label: ui.paperA4 },
              { value: "Letter", label: ui.paperLetter },
              { value: "fit", label: ui.paperFit },
            ]}
          />
          <div className="actions">
            <button type="button" className={makeButton(!!result)} onClick={create} disabled={task.busy || !!reading.now}>
              {t.create}
            </button>
            <button
              type="button"
              className="btn btn-text"
              disabled={task.busy}
              onClick={() => {
                reading.clear();
                for (const it of items) URL.revokeObjectURL(it.url);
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
      <StatusLine status={task.status} ui={ui} onStop={task.stop} reading={reading} readingWords={`${ui.working} {n}/{total}`} />
      {result && items[0] && (
        <div className="result stack">
          <Banner tone="success">
            <p>
              {fmt(ui.ready, { name: outputName(items[0].file.name, "", "pdf") })} {plural(locale, items.length, ui.pages)} ·{" "}
              {formatSize(result.length, locale)}
            </p>
          </Banner>
          <div className="actions">
            <DownloadButton
              label={ui.downloadPdf}
              onClick={() => downloadBytes(result, outputName(items[0]?.file.name ?? "images", "", "pdf"), MIME.pdf)}
            />
          </div>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}
