import { useEffect, useId, useMemo, useState } from "react";
import { idPhotoSpecName } from "@freedomscan/i18n/core";
import { listIdPhotoSpecs } from "@freedomscan/regions";
import type { Box, Edition, IdPhotoSpec } from "@freedomscan/schema";
import type { IdPhotoCheck, RgbaImage } from "@freedomscan/imaging";
import { Badge, Banner, Button, Icon, SelectField } from "@freedomscan/ui";
import { tk } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { homeCountry } from "../../lib/country.ts";
import { PanelActions, StageWork } from "./bench.tsx";
import { BoxEditor } from "./boxes.tsx";
import { FileDrop, ToolLayout, ToolResult, ToolStatus, useToolRunner, type ToolOutput } from "./common.tsx";

const codec = () => import("../../lib/codec.ts");
const imagingLib = async () => {
  const [imaging, { loadNative }] = await Promise.all([import("@freedomscan/imaging"), import("../../lib/scan/native.ts")]);
  await loadNative();
  return imaging;
};

// ------------------------------------------------------------------------------------- ID photo
/** Every known size, the visitor's own country first. */
function photoSpecs(edition: Edition): IdPhotoSpec[] {
  const home = homeCountry();
  const list = listIdPhotoSpecs({ edition });
  return [...list.filter((s) => s.country === home), ...list.filter((s) => s.country !== home)];
}

type Backdrop = IdPhotoSpec["backgrounds"][number];
/** What the photo gets (BACKGROUND_RGB of the imaging package, which is too large to come along for six colours). */
const SHADE: Record<Backdrop, string> = { white: "255 255 255", off_white: "245 245 240", light_gray: "220 220 220", light: "240 240 240", blue: "67 142 219", red: "210 40 40" };

/** What an office accepts behind the head, in its colour. With one of them there is nothing to choose, only something to know. */
function BackdropField({ allowed, value, onChange }: { allowed: readonly Backdrop[]; value: Backdrop; onChange: (value: Backdrop) => void }) {
  const { t } = useI18n();
  const id = useId();
  const face = (b: Backdrop) => (
    <>
      <span className="backdrop__color" style={{ background: `rgb(${SHADE[b]})` }} aria-hidden="true" />
      {t(`tools.id-photo.bg.${b}` as MessageKey)}
    </>
  );
  return (
    <div className="fs-field-input">
      <span className="fs-field-input__label" id={id}>
        {t("tools.id-photo.background")}
      </span>
      {allowed.length === 1 ? (
        <p className="backdrop backdrop--only">{face(allowed[0]!)}</p>
      ) : (
        <div className="backdrops" role="group" aria-labelledby={id}>
          {allowed.map((b) => (
            <button key={b} type="button" aria-pressed={b === value} className="backdrop" onClick={() => onChange(b)}>
              {face(b)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function IdPhotoTool() {
  const { t, locale } = useI18n();
  const { config } = useServices();
  const specs = useMemo(() => photoSpecs(config.edition), [config.edition]);
  const [specId, setSpecId] = useState(specs[0]!.id);
  const [photo, setPhoto] = useState<{ img: RgbaImage; url: string } | null>(null);
  const [face, setFace] = useState<Box[]>([]);
  const [bg, setBg] = useState<Backdrop>("white");
  const [result, setResult] = useState<{ outputs: ToolOutput[]; checks: IdPhotoCheck[]; url: string; sheet: string } | null>(null);
  const { run, busy, error } = useToolRunner();

  const spec = useMemo(() => specs.find((s) => s.id === specId) ?? specs[0]!, [specs, specId]);
  useEffect(() => {
    if (!spec.backgrounds.includes(bg)) setBg(spec.backgrounds[0]!);
  }, [spec, bg]);

  const load = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const c = await codec();
    const img = await c.blobToRgba(f, 2400);
    setPhoto({ img, url: await c.rgbaToDataUrl(img, "image/jpeg") });
    setFace([]);
    setResult(null);
  };

  const make = () =>
    run(async () => {
      if (!photo || !face[0]) return;
      const imaging = await imagingLib();
      const { img } = photo;
      const [x0, y0, x1, y1] = face[0];
      const faceBox = { box: { x: x0 * img.width, y: y0 * img.height, width: (x1 - x0) * img.width, height: (y1 - y0) * img.height }, confidence: 1 };
      const dpi = 300;
      const mask = imaging.estimateForegroundMask(img, faceBox);
      const replaced = imaging.replaceBackground(img, mask, bg);
      const out = imaging.cropIdPhoto(replaced, faceBox, spec, { dpi, mask });
      const plan = imaging.planIdPhotoCrop(img.width, img.height, faceBox, spec, { dpi, mask });
      const s = plan.scale;
      const mapped = {
        box: { x: (faceBox.box.x - plan.source.x) * s, y: (faceBox.box.y - plan.source.y) * s, width: faceBox.box.width * s, height: faceBox.box.height * s },
        confidence: 1,
      };
      const checks = imaging.checkIdPhoto(out, mapped, null, spec, { dpi, sourceScale: s });
      const sheet = imaging.layoutPrintSheet(out, spec, { sheet: "4x6", dpi, cutLines: true });
      const c = await codec();
      const single = await c.blobToBytes(await c.rgbaToBlob(out, "image/jpeg", 0.95));
      const sheetJpg = await c.blobToBytes(await c.rgbaToBlob(sheet, "image/jpeg", 0.95));
      setResult({
        checks,
        url: await c.rgbaToDataUrl(out, "image/jpeg"),
        sheet: await c.rgbaToDataUrl(sheet, "image/jpeg"),
        outputs: [
          { name: `${spec.id}-${out.width}x${out.height}.jpg`, bytes: single, mime: "image/jpeg" },
          { name: `${spec.id}-4x6.jpg`, bytes: sheetJpg, mime: "image/jpeg" },
        ],
      });
    });

  const statusIcon = (c: IdPhotoCheck) => (c.status === "pass" ? "success" : c.status === "warn" ? "warning" : "help");

  const options = (
    <>
      <SelectField
        label={t("tools.id-photo.spec")}
        value={specId}
        onChange={(e) => (setSpecId(e.currentTarget.value), setResult(null))}
        options={specs.map((s) => ({ value: s.id, label: `${idPhotoSpecName(s, locale)} · ${s.widthMm}×${s.heightMm} mm` }))}
      />
      <BackdropField allowed={spec.backgrounds} value={bg} onChange={(b) => (setBg(b), setResult(null))} />
    </>
  );

  return (
    <ToolLayout id="id-photo">
      {!photo ? (
        <>
          <div className="tool-options tool-options--row">{options}</div>
          <FileDrop accept="image/*" label={t("tools.id-photo.drop")} hint={t("tools.id-photo.noBeauty")} onFiles={(f) => void load(f)} />
          <ToolStatus error={error} />
        </>
      ) : (
        <div className="tool-bench">
          <aside className="tool-panel" aria-label={t(tk("id-photo", "title"))}>
            <section className="scan-section">
              {options}
              {result ? null : <p className="scan-section__note">{t("tools.id-photo.face")}</p>}
            </section>
            <ToolStatus error={error} />
            {result ? (
              <>
                <section className="scan-section">
                  <h2 className="scan-section__title">{t("tools.id-photo.checks")}</h2>
                  <ul className="check-list">
                    {result.checks.map((c) => (
                      <li key={c.id} className={`check check--${c.status}`}>
                        <Icon name={statusIcon(c)} size={18} />
                        <span>{t(`tools.id-photo.check.${c.id}` as MessageKey)}</span>
                        <Badge tone={c.status === "pass" ? "success" : c.status === "warn" ? "warning" : "neutral"}>{t(`tools.id-photo.status.${c.status}` as MessageKey)}</Badge>
                      </li>
                    ))}
                  </ul>
                </section>
                <ToolResult outputs={result.outputs} note={<Banner tone="info">{t("tools.id-photo.disclaimer")}</Banner>} />
                <Button variant="text" icon="undo" onClick={() => setResult(null)}>
                  {t("tools.id-photo.again")}
                </Button>
              </>
            ) : (
              <PanelActions>
                <Button variant="primary" icon="portrait" disabled={!face[0]} loading={busy} onClick={() => void make()}>
                  {t("tools.id-photo.run")}
                </Button>
              </PanelActions>
            )}
            <Button variant="text" onClick={() => (setPhoto(null), setResult(null))}>
              {t("tools.common.startOver")}
            </Button>
          </aside>
          <div className="tool-stage" aria-busy={busy}>
            {result ? (
              <div className="id-photo-results">
                <img className="id-photo-result" src={result.url} alt={t(tk("id-photo", "title"))} />
                <img className="id-photo-sheet" src={result.sheet} alt={t("tools.id-photo.sheet")} />
              </div>
            ) : (
              <StageWork aspect={photo.img.height / photo.img.width} whole>
                <BoxEditor src={photo.url} aspect={photo.img.height / photo.img.width} boxes={face} onChange={setFace} single label={t("tools.id-photo.face")} />
              </StageWork>
            )}
          </div>
        </div>
      )}
    </ToolLayout>
  );
}
