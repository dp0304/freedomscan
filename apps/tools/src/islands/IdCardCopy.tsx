import type { RgbaImage } from "@freedomscan/imaging";
import type { Locale } from "@freedomscan/schema";
import { useEffect, useId, useState } from "react";
import { fmt, formatSize } from "../i18n/format.ts";
import type { IdCardUi, SharedUi } from "../i18n/types.ts";
import { decodeImage, encodeRgba, renderTextRgba, rotateRgba, scaleRgba } from "../lib/browser/canvas.ts";
import { MIME, downloadBytes } from "../lib/browser/download.ts";
import { UserFacingError } from "../lib/errors.ts";
import { defaultPaper, outputName } from "../lib/files.ts";
import { Icon } from "./shared/Icon.tsx";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, PixelPreview, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { loadImaging, loadPdf } from "./shared/engine.ts";
import { useTask } from "./shared/useTask.ts";

/**
 * ID card front + back on one page at true size (§8.7): detect the card, flatten it, lay it out on
 * A4/Letter at 300 dpi with an optional diagonal watermark (@freedomscan/imaging `layoutIdCard`).
 */
export interface IdCardCopyProps {
  locale: Locale;
  ui: SharedUi;
  t: IdCardUi;
  appUrl: string;
}

type Paper = "A4" | "Letter";
type SideKey = "front" | "back";

interface Side {
  name: string;
  image: RgbaImage;
  found: boolean;
  preview: RgbaImage;
}

const makeSide = (name: string, image: RgbaImage, found: boolean): Side => ({ name, image, found, preview: scaleRgba(image, 480) });

const DPI = 300;
/** ID-1 aspect is 85.60 / 53.98 ≈ 1.586; accept a generous band around it after flattening. */
const CARD_ASPECT = { min: 1.3, max: 1.9 };

async function loadSide(file: File, ui: SharedUi): Promise<Side> {
  const im = await loadImaging();
  let image: RgbaImage;
  try {
    image = (await decodeImage(file, { maxSide: 2400 })).image;
  } catch {
    throw new UserFacingError(fmt(ui.notImage, { name: file.name }));
  }
  const detection = im.detectDocument(image, { minConfidence: 0.3 });
  if (detection) {
    const flat = im.warpPerspective(image, detection.quad);
    const aspect = Math.max(flat.width, flat.height) / Math.max(1, Math.min(flat.width, flat.height));
    if (aspect >= CARD_ASPECT.min && aspect <= CARD_ASPECT.max) return makeSide(file.name, flat, true);
  }
  return makeSide(file.name, image, false);
}

export default function IdCardCopy(props: IdCardCopyProps) {
  const { locale, ui, t } = props;
  const task = useTask(ui);
  const [sides, setSides] = useState<Record<SideKey, Side | null>>({ front: null, back: null });
  const [paper, setPaper] = useState<Paper>("A4");
  const [watermark, setWatermark] = useState("");
  const [page, setPage] = useState<{ image: RgbaImage; preview: RgbaImage; pdf: Uint8Array } | null>(null);
  const watermarkId = useId();
  const hintId = useId();

  useEffect(() => setPaper(defaultPaper(navigator.languages ?? [navigator.language])), []);

  const setSide = (key: SideKey, side: Side | null) => {
    setSides((prev) => ({ ...prev, [key]: side }));
    setPage(null);
  };

  async function onFile(key: SideKey, files: File[]) {
    const file = files[0];
    if (!file) return;
    const side = await task.run(async (progress) => {
      progress(ui.loadingEngine);
      return loadSide(file, ui);
    });
    if (side) {
      setSide(key, side);
      task.reset();
    }
  }

  async function create() {
    const front = sides.front;
    if (!front) return;
    const result = await task.run(async () => {
      const im = await loadImaging();
      const pdf = await loadPdf();
      const image = im.layoutIdCard(front.image, sides.back?.image ?? null, {
        paper,
        dpi: DPI,
        watermark: watermark.trim() || undefined,
        renderText: renderTextRgba,
      });
      const jpeg = await encodeRgba(image, "image/jpeg", 0.92);
      const bytes = await pdf.imagesToPdf(
        [{ image: { bytes: jpeg, mimeType: "image/jpeg", width: image.width, height: image.height, dpi: DPI }, size: paper }],
        { title: front.name.replace(/\.[^.]+$/, "") },
      );
      return { image, preview: scaleRgba(image, 900), pdf: bytes };
    });
    if (result) setPage(result);
  }

  const name = (ext: "pdf" | "jpg") => outputName(sides.front?.name ?? "id-card", "copy", ext);

  const slot = (key: SideKey, label: string) => {
    const side = sides[key];
    return (
      <fieldset className="card-slot">
        <legend>{label}</legend>
        {side ? (
          <div className="stack-small">
            <PixelPreview image={side.preview} label={`${label} — ${ui.preview}`} className="card-preview" />
            {!side.found && <Banner tone="info">{t.cardNotFound}</Banner>}
            <div className="actions">
              <button
                type="button"
                className="btn btn-secondary btn-small"
                disabled={task.busy}
                onClick={() => setSide(key, makeSide(side.name, rotateRgba(side.image, 90), side.found))}
              >
                <Icon name="rotate" />
                {ui.rotate}
              </button>
              <button type="button" className="btn btn-text btn-small" disabled={task.busy} onClick={() => setSide(key, null)}>
                <Icon name="close" />
                {ui.remove}
              </button>
            </div>
          </div>
        ) : (
          <FilePicker
            accept="image/*"
            camera
            compact
            label={ui.chooseFile}
            cameraLabel={ui.takePhoto}
            onFiles={(files) => void onFile(key, files)}
            disabled={task.busy}
          />
        )}
      </fieldset>
    );
  };

  return (
    <div className="tool-ui">
      <div className="stack">
        <div className="card-slots">
          {slot("front", t.front)}
          {slot("back", t.back)}
        </div>
        <div className="field">
          <label htmlFor={watermarkId}>{t.watermark}</label>
          <input
            id={watermarkId}
            type="text"
            className="input"
            value={watermark}
            maxLength={80}
            placeholder={t.watermarkPlaceholder}
            aria-describedby={hintId}
            onChange={(e) => {
              setWatermark(e.currentTarget.value);
              setPage(null);
            }}
          />
          <p className="field-hint" id={hintId}>
            {t.watermarkHint}
          </p>
        </div>
        <ChoiceChips<Paper>
          legend={ui.paperSize}
          value={paper}
          disabled={task.busy}
          onChange={(v) => {
            setPaper(v);
            setPage(null);
          }}
          options={[
            { value: "A4", label: ui.paperA4 },
            { value: "Letter", label: ui.paperLetter },
          ]}
        />
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={!sides.front || task.busy} onClick={() => void create()}>
            {t.create}
          </button>
        </div>
      </div>
      <StatusLine status={task.status} ui={ui} />
      {page && (
        <div className="result stack">
          <PixelPreview image={page.preview} label={`${t.create} — ${ui.preview}`} className="page-preview" />
          <Banner tone="info">{t.printNote}</Banner>
          <div className="actions">
            <DownloadButton label={ui.downloadPdf} onClick={() => downloadBytes(page.pdf, name("pdf"), MIME.pdf)} />
            <DownloadButton
              secondary
              label={ui.downloadJpg}
              onClick={() => void encodeRgba(page.image, "image/jpeg", 0.92).then((b) => downloadBytes(b, name("jpg"), MIME.jpg))}
            />
          </div>
          <p className="muted">
            {fmt(ui.ready, { name: name("pdf") })} {formatSize(page.pdf.length, locale)}
          </p>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}
