import { useEffect, useMemo, useState } from "react";
import type { Box, IdPhotoSpec, PaperSize } from "@freedomscan/schema";
import type { IdPhotoCheck, RgbaImage } from "@freedomscan/imaging";
import { Badge, Banner, Button, Icon, SegmentedControl, SelectField, TextField } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { buildMiniPdf } from "../../lib/miniPdf.ts";
import { BoxEditor, FileDrop, tk, ToolLayout, ToolResult, ToolStatus, useToolRunner, type ToolOutput } from "./common.tsx";

const codec = () => import("../../lib/codec.ts");
const imagingLib = () => import("@freedomscan/imaging");

/** Canvas text renderer for watermarks drawn by @freedomscan/imaging (any script, system fonts). */
function renderText(text: string, sizePx: number): RgbaImage {
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = `600 ${sizePx}px system-ui, sans-serif`;
  const w = Math.ceil(measure.measureText(text).width) + 8;
  const h = Math.ceil(sizePx * 1.4);
  const c = document.createElement("canvas");
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  const ctx = c.getContext("2d")!;
  ctx.font = measure.font;
  ctx.fillStyle = "#000";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 4, h / 2);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  return { width: c.width, height: c.height, data: d.data };
}

async function toPdf(page: RgbaImage, title: string, dpi: number): Promise<Uint8Array> {
  const { blobToBytes, rgbaToBlob } = await codec();
  const jpeg = await blobToBytes(await rgbaToBlob(page, "image/jpeg", 0.9));
  try {
    const pdf = await import("@freedomscan/pdf");
    return await pdf.imagesToPdf([{ image: { bytes: jpeg, mimeType: "image/jpeg", width: page.width, height: page.height, dpi }, size: "fit" }], { title });
  } catch {
    return buildMiniPdf([{ kind: "image", jpeg, widthPx: page.width, heightPx: page.height, widthPt: (page.width / dpi) * 72, heightPt: (page.height / dpi) * 72 }], { title }).bytes;
  }
}

function Thumb({ img, label }: { img: RgbaImage | null; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!img) return setUrl(null);
    void codec().then((c) => c.rgbaToDataUrl(img, "image/jpeg").then(setUrl));
  }, [img]);
  return url ? <img className="id-thumb" src={url} alt={label} /> : null;
}

// ------------------------------------------------------------------------------------- ID card
export function IdCardTool() {
  const { t } = useI18n();
  const { config } = useServices();
  const [front, setFront] = useState<RgbaImage | null>(null);
  const [back, setBack] = useState<RgbaImage | null>(null);
  const [paper, setPaper] = useState<PaperSize>(config.region === "intl-us" ? "Letter" : "A4");
  const [watermark, setWatermark] = useState("");
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();

  const load = (set: (img: RgbaImage) => void) => async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const { blobToRgba } = await codec();
    let img: RgbaImage = await blobToRgba(f, 2000);
    try {
      const imaging = await imagingLib();
      const quad = imaging.detectDocument(img);
      if (quad && quad.confidence >= 0.6) img = imaging.warpPerspective(img, quad.quad);
    } catch {
      // keep the photo as is
    }
    set(img);
  };

  const make = () =>
    run(async () => {
      if (!front) return;
      const imaging = await imagingLib();
      const dpi = 200;
      const page = imaging.layoutIdCard(front, back, { paper, dpi, ...(watermark.trim() ? { watermark: watermark.trim(), renderText } : {}) });
      const bytes = await toPdf(page, t(tk("id-card", "title")), dpi);
      const { blobToBytes, rgbaToBlob } = await codec();
      const jpg = await blobToBytes(await rgbaToBlob(page, "image/jpeg", 0.9));
      setOut([
        { name: `${t(tk("id-card", "title"))}.pdf`, bytes, mime: "application/pdf", pages: 1 },
        { name: `${t(tk("id-card", "title"))}.jpg`, bytes: jpg, mime: "image/jpeg" },
      ]);
    });

  return (
    <ToolLayout id="id-card">
      <div className="tool-columns">
        <div>
          <h2 className="section-header__title">{t("tools.id-card.front")}</h2>
          {front ? <Thumb img={front} label={t("tools.id-card.front")} /> : <FileDrop accept="image/*" label={t("tools.id-card.dropFront")} onFiles={(f) => void load(setFront)(f)} />}
        </div>
        <div>
          <h2 className="section-header__title">{t("tools.id-card.back")}</h2>
          {back ? <Thumb img={back} label={t("tools.id-card.back")} /> : <FileDrop accept="image/*" label={t("tools.id-card.dropBack")} onFiles={(f) => void load(setBack)(f)} />}
        </div>
      </div>
      <div className="tool-options">
        <SegmentedControl
          label={t("tools.id-card.paper")}
          value={paper}
          onChange={setPaper}
          options={[
            { value: "A4", label: "A4" },
            { value: "Letter", label: "Letter" },
          ]}
        />
        <TextField label={t("tools.id-card.watermark")} hint={t("tools.id-card.watermarkHint")} value={watermark} onChange={(e) => setWatermark(e.currentTarget.value)} />
        <p className="field-note">{t("tools.id-card.scale")}</p>
        <div className="tool-actions">
          {front || back ? (
            <Button
              variant="secondary"
              onClick={() => {
                setFront(null);
                setBack(null);
                setOut(null);
              }}
            >
              {t("act.change")}
            </Button>
          ) : null}
          <Button variant="primary" icon="idCard" disabled={!front} loading={busy} onClick={() => void make()}>
            {t("tools.id-card.run")}
          </Button>
        </div>
      </div>
      <ToolStatus soon={soon} error={error} feature={t(tk("id-card", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------------------- ID photo
/** Used only while @freedomscan/regions has no spec database yet (source not yet verified). */
const FALLBACK_SPECS: IdPhotoSpec[] = [
  {
    id: "us-passport",
    country: "US",
    purpose: "passport",
    name: "US passport 2×2 in",
    widthMm: 51,
    heightMm: 51,
    pixels: { width: 600, height: 600 },
    headHeightMm: { min: 25, max: 35 },
    eyeLineFromBottomMm: { min: 28, max: 35 },
    backgrounds: ["white", "off_white"],
    glassesAllowed: false,
    source: { url: null, checkedAt: null },
  },
  {
    id: "schengen-visa",
    country: "EU",
    purpose: "visa",
    name: "Schengen visa 35×45 mm",
    widthMm: 35,
    heightMm: 45,
    headHeightMm: { min: 32, max: 36 },
    backgrounds: ["light_gray", "white"],
    glassesAllowed: true,
    source: { url: null, checkedAt: null },
  },
  {
    id: "cn-id-card",
    country: "CN",
    purpose: "id_card",
    name: "居民身份證 26×32 mm",
    widthMm: 26,
    heightMm: 32,
    pixels: { width: 358, height: 441 },
    backgrounds: ["white"],
    glassesAllowed: false,
    source: { url: null, checkedAt: null },
  },
];

export function IdPhotoTool() {
  const { t } = useI18n();
  const { config } = useServices();
  const [specs, setSpecs] = useState<IdPhotoSpec[]>(FALLBACK_SPECS);
  const [specId, setSpecId] = useState(FALLBACK_SPECS[0]!.id);
  const [photo, setPhoto] = useState<{ img: RgbaImage; url: string } | null>(null);
  const [face, setFace] = useState<Box[]>([]);
  const [bg, setBg] = useState<string>("white");
  const [result, setResult] = useState<{ outputs: ToolOutput[]; checks: IdPhotoCheck[]; url: string } | null>(null);
  const { run, busy, error, soon } = useToolRunner();

  useEffect(() => {
    void import("@freedomscan/regions")
      .then((r) => r.listIdPhotoSpecs({ edition: config.edition }))
      .then((list) => {
        if (list.length) {
          setSpecs(list);
          setSpecId(list[0]!.id);
        }
      })
      .catch(() => undefined);
  }, [config.edition]);

  const spec = useMemo(() => specs.find((s) => s.id === specId) ?? specs[0]!, [specs, specId]);
  useEffect(() => {
    if (!spec.backgrounds.includes(bg as IdPhotoSpec["backgrounds"][number])) setBg(spec.backgrounds[0]!);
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
      const replaced = imaging.replaceBackground(img, mask, bg as IdPhotoSpec["backgrounds"][number]);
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
        outputs: [
          { name: `${spec.id}-${out.width}x${out.height}.jpg`, bytes: single, mime: "image/jpeg" },
          { name: `${spec.id}-4x6.jpg`, bytes: sheetJpg, mime: "image/jpeg" },
        ],
      });
    });

  const statusIcon = (c: IdPhotoCheck) => (c.status === "pass" ? "success" : c.status === "warn" ? "warning" : "help");

  return (
    <ToolLayout id="id-photo">
      <div className="tool-options tool-options--row">
        <SelectField label={t("tools.id-photo.spec")} value={specId} onChange={(e) => setSpecId(e.currentTarget.value)} options={specs.map((s) => ({ value: s.id, label: s.name }))} />
        <SegmentedControl
          label={t("tools.id-photo.background")}
          value={bg}
          onChange={setBg}
          options={spec.backgrounds.map((b) => ({ value: b, label: t(`tools.id-photo.bg.${b}` as MessageKey) }))}
        />
      </div>
      {!photo ? (
        <FileDrop accept="image/*" label={t("tools.id-photo.drop")} hint={t("tools.id-photo.noBeauty")} onFiles={(f) => void load(f)} />
      ) : (
        <div className="tool-columns">
          <div>
            <p className="field-note">{t("tools.id-photo.face")}</p>
            <BoxEditor src={photo.url} aspect={photo.img.height / photo.img.width} boxes={face} onChange={setFace} single label={t("tools.id-photo.face")} />
            <div className="tool-actions">
              <Button variant="secondary" onClick={() => setPhoto(null)}>
                {t("act.change")}
              </Button>
              <Button variant="primary" icon="portrait" disabled={!face[0]} loading={busy} onClick={() => void make()}>
                {t("tools.id-photo.run")}
              </Button>
            </div>
          </div>
          {result ? (
            <div>
              <img className="id-photo-result" src={result.url} alt={t(tk("id-photo", "title"))} />
              <h2 className="section-header__title">{t("tools.id-photo.checks")}</h2>
              <ul className="check-list">
                {result.checks.map((c) => (
                  <li key={c.id} className={`check check--${c.status}`}>
                    <Icon name={statusIcon(c)} size={18} />
                    <span>{t(`tools.id-photo.check.${c.id}` as MessageKey)}</span>
                    <Badge tone={c.status === "pass" ? "success" : c.status === "warn" ? "warning" : "neutral"}>{t(`tools.id-photo.status.${c.status}` as MessageKey)}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
      <ToolStatus soon={soon} error={error} feature={t(tk("id-photo", "title"))} />
      {result ? <ToolResult outputs={result.outputs} note={<Banner tone="info">{t("tools.id-photo.disclaimer")}</Banner>} /> : null}
    </ToolLayout>
  );
}
