import type { Locale } from "@freedomscan/schema";
import { useState } from "react";
import { fmt } from "../i18n/format.ts";
import type { SharedUi, SignatureUi } from "../i18n/types.ts";
import type { Picture } from "../lib/browser/picture.ts";
import { MIME, downloadBytes } from "../lib/browser/download.ts";
import { outputName } from "../lib/files.ts";
import type { SignatureWish } from "../lib/photo/cutouts.ts";
import type { Photo } from "../lib/photo/engine.ts";
import { useFresh } from "./shared/capture.ts";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, PixelPreview, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { nextId, work } from "./shared/engine.ts";
import { cantOpen, useTask } from "./shared/useTask.ts";

/** Signature photo → transparent PNG (§8.4 簽名, §8.19). @freedomscan/imaging `removeSignatureBackground`. */
export interface SignatureCutoutProps {
  locale: Locale;
  ui: SharedUi;
  t: SignatureUi;
  appUrl: string | null;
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
  const [source, setSource] = useState<{ name: string; photo: Photo; picture: Picture } | null>(null);
  const [sensitivity, setSensitivity] = useState<number | null>(null);
  const [ink, setInk] = useState<Ink>("original");
  const [trim, setTrim] = useState(true);

  /** The newest photo counts: one that is still being opened is not wanted any more. */
  async function onFiles([file]: File[]) {
    if (!file) return;
    task.stop();
    const photo: Photo = { id: nextId("photo"), file };
    const opened = await task.run(async (progress, job) => {
      progress(ui.working);
      return work("picture", { photo }, { signal: job.signal, onMark: job.part(0, 1), rank: 0 }).catch((e) => Promise.reject(cantOpen(e, file.name, ui)));
    });
    if (opened) setSource({ name: file.name, photo, picture: opened });
  }

  // Cut out anew for every photo and setting; while the slider moves, the cutout follows it.
  const wish: SignatureWish | null = source && { photo: source.photo, threshold: sensitivityToThreshold(sensitivity), ink: ink === "original" ? undefined : INK_RGB[ink], trim };
  const cutout = useFresh(source?.photo.id ?? null, JSON.stringify([wish?.threshold, ink, trim]), wish, (w, opts) => (w ? work("signature", w, opts) : Promise.reject(new Error("no photo"))), task.fail);
  const result = cutout.busy ? null : cutout.value;

  async function download() {
    if (!wish || !source) return;
    const png = await task.run((_, job) => work("signatureFile", wish, { signal: job.signal, onMark: job.part(0, 1), rank: 1 }));
    if (png) downloadBytes(png, outputName(source.name, "signature", "png"), MIME.png);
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
            {result ? <PixelPreview image={result} label={t.previewLabel} checker /> : <PixelPreview image={source.picture} label={ui.preview} />}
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
          <label className="check-row">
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
                setSensitivity(null);
                task.reset();
              }}
            >
              {ui.startOver}
            </button>
          </div>
        </div>
      )}
      <StatusLine status={task.status} ui={ui} onStop={task.stop} />
      {result && task.status.kind !== "error" && !task.busy && (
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
