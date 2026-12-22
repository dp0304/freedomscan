import type { ImageInput } from "@freedomscan/pdf";
import type { Locale } from "@freedomscan/schema";
import { useEffect, useRef, useState } from "react";
import { fmt, formatSize, plural } from "../i18n/format.ts";
import type { JpgToPdfUi, SharedUi } from "../i18n/types.ts";
import { decodeImage, encodeRgba, rotateRgba } from "../lib/browser/canvas.ts";
import { MIME, downloadBytes, readBytes } from "../lib/browser/download.ts";
import { UserFacingError } from "../lib/errors.ts";
import { defaultPaper, jpegOrientation, outputName } from "../lib/files.ts";
import { detectFileKind } from "../lib/presets.ts";
import { imageDpiForPaper, moveItem } from "../lib/pure.ts";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, OrderedFiles, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { loadPdf, nextId } from "./shared/engine.ts";
import { Icon } from "./shared/Icon.tsx";
import { useTask } from "./shared/useTask.ts";

/** Images → one PDF (§8.4 圖片轉 PDF). @freedomscan/pdf `imagesToPdf`. */
export interface JpgToPdfProps {
  locale: Locale;
  ui: SharedUi;
  t: JpgToPdfUi;
  appUrl: string;
}

type Paper = "A4" | "Letter" | "fit";
type Rotation = 0 | 90 | 180 | 270;

interface Item {
  id: string;
  file: File;
  url: string;
  rotation: Rotation;
}

async function imageDims(file: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const dims = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return dims;
}

/** JPEG/PNG go in untouched when upright; everything else (HEIC, WebP, EXIF-rotated, user-rotated) is re-encoded. */
async function toImageInput(item: Item, paper: Paper, notImage: string): Promise<ImageInput> {
  const bytes = await readBytes(item.file);
  const kind = detectFileKind(bytes.subarray(0, 16), item.file.name, item.file.type);
  try {
    if (item.rotation === 0 && (kind === "png" || (kind === "jpg" && jpegOrientation(bytes) === 1))) {
      const { width, height } = await imageDims(item.file);
      return { bytes, mimeType: kind === "png" ? "image/png" : "image/jpeg", width, height, dpi: imageDpiForPaper(width, height, paper) };
    }
    const { image } = await decodeImage(item.file, { maxSide: 6000 });
    const upright = rotateRgba(image, item.rotation);
    const jpeg = await encodeRgba(upright, "image/jpeg", 0.92);
    return {
      bytes: jpeg,
      mimeType: "image/jpeg",
      width: upright.width,
      height: upright.height,
      dpi: imageDpiForPaper(upright.width, upright.height, paper),
    };
  } catch (err) {
    if (err instanceof Error && /not implemented/i.test(err.message)) throw err;
    throw new UserFacingError(notImage);
  }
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

  function onFiles(files: File[]) {
    setResult(null);
    task.reset();
    const added = files.map((file) => {
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      return { id: nextId("img"), file, url, rotation: 0 as Rotation };
    });
    setItems((prev) => [...prev, ...added]);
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
    if (items.length === 0) return;
    setResult(null);
    const out = await task.run(async (progress) => {
      progress(ui.loadingEngine);
      const pdf = await loadPdf();
      const pages = [];
      for (const [i, item] of items.entries()) {
        progress(`${ui.working} ${i + 1}/${items.length}`);
        const image = await toImageInput(item, paper, fmt(ui.notImage, { name: item.file.name }));
        pages.push({ image, size: paper === "fit" ? ("fit" as const) : paper });
      }
      return pdf.imagesToPdf(pages, { title: items[0]?.file.name.replace(/\.[^.]+$/, "") });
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
            <button type="button" className="btn btn-primary" onClick={create} disabled={task.busy}>
              {t.create}
            </button>
            <button
              type="button"
              className="btn btn-text"
              disabled={task.busy}
              onClick={() => {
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
      <StatusLine status={task.status} ui={ui} />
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
