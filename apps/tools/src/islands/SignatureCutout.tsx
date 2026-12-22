import type { RgbaImage } from "@freedomscan/imaging";
import type { Locale } from "@freedomscan/schema";
import { useEffect, useState } from "react";
import { fmt } from "../i18n/format.ts";
import type { SharedUi, SignatureUi } from "../i18n/types.ts";
import { decodeImage, encodeRgba } from "../lib/browser/canvas.ts";
import { MIME, downloadBytes } from "../lib/browser/download.ts";
import { UserFacingError } from "../lib/errors.ts";
import { outputName } from "../lib/files.ts";
import { trimTransparent } from "../lib/pure.ts";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, PixelPreview, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { loadImaging } from "./shared/engine.ts";
import { useTask } from "./shared/useTask.ts";

/** Signature photo → transparent PNG (§8.4 簽名, §8.19). @freedomscan/imaging `removeSignatureBackground`. */
export interface SignatureCutoutProps {
  locale: Locale;
  ui: SharedUi;
  t: SignatureUi;
  appUrl: string;
}

type Ink = "original" | "black" | "blue";
const INK_RGB: Record<Exclude<Ink, "original">, [number, number, number]> = {
  black: [20, 20, 24],
  blue: [22, 54, 160],
};

/**
 * Sensitivity 0–100 → the library's paper-normalized luma threshold (pixels ≤ T are ink).
 * Higher sensitivity = stricter = lower T, which removes paper texture (and eventually thin strokes).
 * `null` = automatic (Otsu).
 */
export function sensitivityToThreshold(s: number | null): number | undefined {
  if (s === null) return undefined;
  return Math.round(240 - (Math.min(100, Math.max(0, s)) / 100) * 180);
}

export default function SignatureCutout(props: SignatureCutoutProps) {
  const { ui, t } = props;
  const task = useTask(ui);
  const [source, setSource] = useState<{ name: string; image: RgbaImage } | null>(null);
  const [sensitivity, setSensitivity] = useState<number | null>(null);
  const [ink, setInk] = useState<Ink>("original");
  const [trim, setTrim] = useState(true);
  const [result, setResult] = useState<RgbaImage | null>(null);

  async function onFiles(files: File[]) {
    const f = files[0];
    if (!f) return;
    setResult(null);
    await task.run(async () => {
      try {
        const { image } = await decodeImage(f, { maxSide: 2000 });
        setSource({ name: f.name, image });
      } catch {
        throw new UserFacingError(fmt(ui.notImage, { name: f.name }));
      }
    });
  }

  // Re-run the cutout whenever the source or a setting changes (debounced for the slider).
  // Not via task.run: a newer setting must replace a running preview, not be dropped.
  const { setStatus, fail } = task;
  useEffect(() => {
    if (!source) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setStatus({ kind: "working" });
      try {
        const im = await loadImaging();
        if (cancelled) return;
        const out = im.removeSignatureBackground(source.image, {
          threshold: sensitivityToThreshold(sensitivity),
          inkColor: ink === "original" ? undefined : INK_RGB[ink],
        });
        if (cancelled) return;
        setResult(trim ? trimTransparent(out, 12) : out);
        setStatus({ kind: "done" });
      } catch (err) {
        if (!cancelled) fail(err);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [source, sensitivity, ink, trim, setStatus, fail]);

  async function download() {
    if (!result || !source) return;
    const png = await encodeRgba(result, "image/png");
    downloadBytes(png, outputName(source.name, "signature", "png"), MIME.png);
  }

  return (
    <div className="tool-ui">
      {!source ? (
        <FilePicker
          accept="image/*"
          camera
          label={ui.chooseFile}
          cameraLabel={ui.takePhoto}
          hint={ui.dropHint}
          note={t.tip}
          onFiles={onFiles}
        />
      ) : (
        <div className="stack">
          <div className="preview-frame">
            {result ? <PixelPreview image={result} label={t.previewLabel} checker /> : <PixelPreview image={source.image} label={ui.preview} />}
          </div>
          <label className="field">
            <span className="field-label">{t.sensitivity}</span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={sensitivity ?? 50}
              onChange={(e) => setSensitivity(Number(e.currentTarget.value))}
            />
            <span className="field-hint">{t.sensitivityHint}</span>
          </label>
          <ChoiceChips<Ink>
            legend={t.inkColor}
            value={ink}
            onChange={setInk}
            options={[
              { value: "original", label: t.inks.original },
              { value: "black", label: t.inks.black, swatch: "rgb(20,20,24)" },
              { value: "blue", label: t.inks.blue, swatch: "rgb(22,54,160)" },
            ]}
          />
          <label className="check">
            <input type="checkbox" checked={trim} onChange={(e) => setTrim(e.currentTarget.checked)} />
            <span>{t.trim}</span>
          </label>
          <div className="actions">
            <DownloadButton label={ui.downloadPng} onClick={download} disabled={!result || task.busy} />
            <button
              type="button"
              className="btn btn-text"
              onClick={() => {
                setSource(null);
                setResult(null);
                setSensitivity(null);
                task.reset();
              }}
            >
              {ui.startOver}
            </button>
          </div>
        </div>
      )}
      <StatusLine status={task.status} ui={ui} />
      {result && task.status.kind === "done" && (
        <div className="result stack">
          <Banner tone="success">
            <p>{fmt(ui.ready, { name: outputName(source?.name ?? "signature", "signature", "png") })}</p>
          </Banner>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}
