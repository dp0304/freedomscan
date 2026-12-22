import type { BackgroundColor, IdPhotoCheck, RgbaImage } from "@freedomscan/imaging";
import type { IdPhotoSpec, Locale } from "@freedomscan/schema";
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { fmt, formatSize } from "../i18n/format.ts";
import type { IdPhotoCopy, SharedUi } from "../i18n/types.ts";
import { decodeImage, encodeRgba, scaleRgba } from "../lib/browser/canvas.ts";
import { MIME, downloadBytes } from "../lib/browser/download.ts";
import { UserFacingError } from "../lib/errors.ts";
import { encodeWithinBytes, outputName } from "../lib/files.ts";
import { DEFAULT_GUIDES, type Guides, clampGuides, faceInCrop, guideKeyDelta, guidesToFace } from "../lib/pure.ts";
import { Icon } from "./shared/Icon.tsx";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, PixelPreview, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { loadImaging } from "./shared/engine.ts";
import { useTask } from "./shared/useTask.ts";

/**
 * ID photo for one spec (§8.7, App. E): the user marks head top, eyes, chin and face center (no ML,
 * works everywhere), we replace the background, crop to the spec's head size and eye line, run the
 * compliance checks, and lay out a 4×6 in print sheet. Never retouches faces.
 */
export interface IdPhotoMakerProps {
  locale: Locale;
  ui: SharedUi;
  t: IdPhotoCopy["ui"];
  spec: IdPhotoSpec;
  /** Localized spec name, e.g. "United States passport" (used in file names). */
  specName: string;
  backgrounds: { value: BackgroundColor; label: string }[];
  /** e.g. "File size: up to 240 KB" when the spec limits it (shown if the photo can't meet it). */
  fileSizeRule: string | null;
  appUrl: string;
}

/** Same values as @freedomscan/imaging `BACKGROUND_RGB` (kept local so the swatches don't load the engine). */
const SWATCH: Record<BackgroundColor, string> = {
  white: "rgb(255 255 255)",
  off_white: "rgb(245 245 240)",
  light_gray: "rgb(220 220 220)",
  light: "rgb(240 240 240)",
  blue: "rgb(67 142 219)",
  red: "rgb(210 40 40)",
};

interface Source {
  name: string;
  image: RgbaImage;
  preview: RgbaImage;
}

interface Result {
  photo: RgbaImage;
  jpeg: Uint8Array;
  fits: boolean;
  checks: IdPhotoCheck[];
}

const GUIDE_KEYS: (keyof Guides)[] = ["top", "eyes", "chin", "center"];

export default function IdPhotoMaker(props: IdPhotoMakerProps) {
  const { locale, ui, t, spec } = props;
  const task = useTask(ui);
  const [source, setSource] = useState<Source | null>(null);
  const [guides, setGuides] = useState<Guides>(DEFAULT_GUIDES);
  const [active, setActive] = useState<keyof Guides>("top");
  const [background, setBackground] = useState<BackgroundColor>(props.backgrounds[0]?.value ?? "white");
  const [result, setResult] = useState<Result | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const dragging = useRef<keyof Guides | null>(null);

  const guideLabel: Record<keyof Guides, string> = { top: t.guideTop, eyes: t.guideEyes, chin: t.guideChin, center: t.guideCenter };
  const dpi = spec.dpi ?? 300;
  const baseName = props.specName.replace(/[\\/:*?"<>|]+/g, " ").trim() || "id-photo";

  async function onFiles(files: File[]) {
    const file = files[0];
    if (!file) return;
    setResult(null);
    const loaded = await task.run(async () => {
      try {
        const { image } = await decodeImage(file, { maxSide: 2000 });
        return { name: file.name, image, preview: scaleRgba(image, 720) };
      } catch {
        throw new UserFacingError(fmt(ui.notImage, { name: file.name }));
      }
    });
    if (loaded) {
      setSource(loaded);
      setGuides(DEFAULT_GUIDES);
      task.reset();
    }
  }

  const moveGuide = (key: keyof Guides, value: number) => {
    setGuides((g) => clampGuides({ ...g, [key]: value }, key));
    setResult(null);
  };

  const fractionAt = (e: { clientX: number; clientY: number }, key: keyof Guides) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return null;
    return key === "center" ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height;
  };

  const onPointerDown = (key: keyof Guides) => (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    dragging.current = key;
    setActive(key);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const key = dragging.current;
    if (!key) return;
    const v = fractionAt(e, key);
    if (v !== null) moveGuide(key, v);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    dragging.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const onKeyDown = (key: keyof Guides) => (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = guideKeyDelta(e.key, e.shiftKey, key === "center" ? "x" : "y");
    if (delta === null) return;
    e.preventDefault();
    // Functional update: key repeats can arrive faster than re-renders.
    setGuides((g) => clampGuides({ ...g, [key]: g[key] + delta }, key));
    setResult(null);
  };
  /** Single-pointer alternative to dragging (WCAG 2.5.7): tap the photo to move the selected line there. */
  const onFrameClick = (e: MouseEvent<HTMLDivElement>) => {
    const v = fractionAt(e, active);
    if (v !== null) moveGuide(active, v);
  };

  async function make() {
    const src = source;
    if (!src) return;
    const out = await task.run(async (progress) => {
      progress(ui.loadingEngine);
      const im = await loadImaging();
      progress(ui.working);
      const face = guidesToFace(guides, src.image.width, src.image.height);
      const mask = im.estimateForegroundMask(src.image, face);
      const replaced = im.replaceBackground(src.image, mask, background);
      const plan = im.planIdPhotoCrop(src.image.width, src.image.height, face, spec, { dpi, mask });
      const photo = im.cropIdPhoto(replaced, face, spec, { dpi, mask });
      const checks = im.checkIdPhoto(photo, faceInCrop(face, plan), null, spec, { sourceScale: plan.scale, dpi });
      const encoded = await encodeWithinBytes((q) => encodeRgba(photo, "image/jpeg", q), {
        minBytes: spec.minFileBytes,
        maxBytes: spec.maxFileBytes,
      });
      return { photo, jpeg: encoded.bytes, fits: encoded.fits, checks } satisfies Result;
    });
    if (out) setResult(out);
  }

  async function downloadSheet() {
    const photo = result?.photo;
    if (!photo) return;
    await task.run(async () => {
      const im = await loadImaging();
      const sheet = im.layoutPrintSheet(photo, spec, { sheet: "4x6", dpi: 300, cutLines: true });
      const bytes = await encodeRgba(sheet, "image/jpeg", 0.95);
      downloadBytes(bytes, outputName(baseName, "4x6", "jpg"), MIME.jpg);
    });
  }

  const statusIcon = (s: IdPhotoCheck["status"]) => (s === "pass" ? "check" : s === "warn" ? "warn" : "info");

  return (
    <div className="tool-ui">
      <ul className="tips">
        <li>{t.expression}</li>
        {!spec.glassesAllowed && <li>{t.glassesOff}</li>}
        <li>{t.noRetouch}</li>
      </ul>
      {!source ? (
        <FilePicker accept="image/*" camera label={ui.chooseFile} cameraLabel={ui.takePhoto} hint={ui.dropHint} onFiles={(f) => void onFiles(f)} disabled={task.busy} />
      ) : (
        <div className="stack">
          <fieldset className="guides">
            <legend>{t.guidesTitle}</legend>
            <p className="field-hint">{t.guidesHint}</p>
            <div className="guide-frame" ref={frame} onClick={onFrameClick}>
              <PixelPreview image={source.preview} label={ui.preview} />
              {GUIDE_KEYS.map((key) => {
                const pct = Math.round(guides[key] * 1000) / 10;
                const vertical = key === "center";
                // role=slider on a positioned line: <input type=range> can't sit over the photo like this.
                return (
                  <div
                    key={key}
                    role="slider"
                    tabIndex={0}
                    aria-label={guideLabel[key]}
                    aria-orientation={vertical ? "horizontal" : "vertical"}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                    aria-valuetext={`${pct}%`}
                    className={`guide guide-${key}${active === key ? " is-active" : ""}`}
                    style={vertical ? { left: `${pct}%` } : { top: `${pct}%` }}
                    onFocus={() => setActive(key)}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={onPointerDown(key)}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                    onKeyDown={onKeyDown(key)}
                  >
                    <span className="guide-label">{guideLabel[key]}</span>
                  </div>
                );
              })}
            </div>
          </fieldset>
          <ChoiceChips<BackgroundColor>
            legend={t.background}
            value={background}
            disabled={task.busy}
            onChange={(v) => {
              setBackground(v);
              setResult(null);
            }}
            options={props.backgrounds.map((b) => ({ value: b.value, label: b.label, swatch: SWATCH[b.value] }))}
          />
          <div className="actions">
            <button type="button" className="btn btn-primary" disabled={task.busy} onClick={() => void make()}>
              {t.make}
            </button>
            <button
              type="button"
              className="btn btn-text"
              disabled={task.busy}
              onClick={() => {
                setSource(null);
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
      {result && (
        <section className="result stack" aria-labelledby="idphoto-result">
          <h3 id="idphoto-result">{t.resultTitle}</h3>
          <div className="idphoto-result">
            <PixelPreview image={result.photo} label={`${t.resultTitle} — ${props.specName}`} className="idphoto-preview" />
            <div className="stack-small">
              <h4>{t.checksTitle}</h4>
              <ul className="checks">
                {result.checks.map((c) => (
                  <li key={c.id} className={`check check-${c.status}`}>
                    <Icon name={statusIcon(c.status)} />
                    <span>
                      <strong>{t.checks[c.id]}</strong>: {t.status[c.status]}
                      {c.detail && locale === "en" && c.status !== "pass" ? ` — ${c.detail}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="muted">{t.acceptanceNote}</p>
              <p className="muted">
                {result.photo.width}×{result.photo.height} px · {formatSize(result.jpeg.length, locale)}
              </p>
            </div>
          </div>
          {!result.fits && props.fileSizeRule && (
            <Banner tone="warning">
              <p>
                {props.fileSizeRule} · {formatSize(result.jpeg.length, locale)}
              </p>
            </Banner>
          )}
          <div className="actions">
            <DownloadButton label={t.downloadPhoto} onClick={() => downloadBytes(result.jpeg, outputName(baseName, "", "jpg"), MIME.jpg)} />
            <DownloadButton secondary label={t.downloadSheet} onClick={() => void downloadSheet()} disabled={task.busy} />
          </div>
          <p className="muted">{t.sheetNote}</p>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </section>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}
