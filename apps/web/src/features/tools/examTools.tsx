import { useEffect, useRef, useState } from "react";
import type { BrushStroke, RgbaImage } from "@freedomscan/imaging";
import { Button, RadioGroup, SegmentedControl } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { openBytes } from "../../lib/download.ts";
import { buildMiniPdf } from "../../lib/miniPdf.ts";
import { FileDrop, tk, ToolLayout, ToolResult, ToolStatus, useToolRunner, type ToolOutput } from "./common.tsx";

async function fileToImage(file: File): Promise<RgbaImage> {
  const { blobToRgba, isPdfFile } = await import("../../lib/codec.ts");
  if (isPdfFile(file)) {
    const { openPdf, renderPageToCanvas } = await import("../../lib/pdfjs.ts");
    const doc = await openPdf(new Uint8Array(await file.arrayBuffer()));
    try {
      const { canvas, ctx } = await renderPageToCanvas(doc, 1, 200 / 72);
      return { width: canvas.width, height: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
    } finally {
      void doc.loadingTask.destroy();
    }
  }
  return blobToRgba(file, 2600);
}

function drawTo(canvas: HTMLCanvasElement | null, img: RgbaImage | null) {
  if (!canvas || !img) return;
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
}

/** Exam paper → blank paper (§8.6, §13.7): original/blank toggle, brush to erase more or restore. */
export function ExamCleanTool() {
  const { t } = useI18n();
  const [name, setName] = useState("exam");
  const [original, setOriginal] = useState<RgbaImage | null>(null);
  const [cleaned, setCleaned] = useState<{ image: RgbaImage; mask: Uint8Array } | null>(null);
  const [strokes, setStrokes] = useState<BrushStroke[]>([]);
  const [view, setView] = useState<"original" | "blank">("blank");
  const [mode, setMode] = useState<"all" | "answers_only">("all");
  const [brush, setBrush] = useState<"erase" | "restore" | "off">("off");
  const [shown, setShown] = useState<RgbaImage | null>(null);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const current = useRef<BrushStroke | null>(null);
  const { run, busy, error, soon } = useToolRunner();

  // Recompute the brushed result whenever strokes change.
  useEffect(() => {
    if (!original || !cleaned) return setShown(original);
    if (view === "original") return setShown(original);
    if (!strokes.length) return setShown(cleaned.image);
    void import("@freedomscan/imaging")
      .then((imaging) => setShown(imaging.applyBrush(original, cleaned.image, strokes, { mask: cleaned.mask })))
      .catch(() => setShown(cleaned.image));
  }, [original, cleaned, strokes, view]);

  useEffect(() => drawTo(canvasRef.current, shown), [shown]);

  const clean = (m = mode) =>
    run(async () => {
      if (!original) return;
      const imaging = await import("@freedomscan/imaging");
      setCleaned(imaging.removeHandwriting(original, { mode: m }));
      setStrokes([]);
      setView("blank");
      setOut(null);
    });

  const save = (print: boolean) =>
    run(async () => {
      if (!shown) return;
      const { blobToBytes, rgbaToBlob } = await import("../../lib/codec.ts");
      const jpeg = await blobToBytes(await rgbaToBlob(shown, "image/jpeg", 0.9));
      let bytes: Uint8Array;
      try {
        const pdf = await import("@freedomscan/pdf");
        bytes = await pdf.imagesToPdf([{ image: { bytes: jpeg, mimeType: "image/jpeg", width: shown.width, height: shown.height, dpi: 200 }, size: "fit" }], { title: name });
      } catch {
        bytes = buildMiniPdf([{ kind: "image", jpeg, widthPx: shown.width, heightPx: shown.height, widthPt: (shown.width / 200) * 72, heightPt: (shown.height / 200) * 72 }], { title: name }).bytes;
      }
      if (print) openBytes(bytes);
      setOut([{ name: `${name} (${t("tools.exam-clean.blank")}).pdf`, bytes, mime: "application/pdf", pages: 1 }]);
    });

  const toImage = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height };
  };

  return (
    <ToolLayout id="exam-clean">
      {!original ? (
        <FileDrop
          accept="image/*,application/pdf,.pdf"
          label={t("tools.exam-clean.drop")}
          onFiles={(files) => {
            const f = files[0];
            if (!f) return;
            setName(f.name.replace(/\.[^.]+$/, ""));
            void run(async () => {
              const img = await fileToImage(f);
              setOriginal(img);
              setShown(img);
            });
          }}
        />
      ) : (
        <div className="tool-columns">
          <div className="tool-options">
            <RadioGroup
              label={t("tools.exam-clean.mode")}
              value={mode}
              onChange={(m) => {
                setMode(m);
                if (cleaned) void clean(m);
              }}
              options={[
                { value: "all", label: t("tools.exam-clean.all") },
                { value: "answers_only", label: t("tools.exam-clean.answers") },
              ]}
            />
            {!cleaned ? (
              <Button variant="primary" icon="eraser" loading={busy} onClick={() => void clean()}>
                {t("tools.exam-clean.run")}
              </Button>
            ) : (
              <>
                <SegmentedControl
                  label={t("tools.exam-clean.view")}
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "original", label: t("tools.exam-clean.original") },
                    { value: "blank", label: t("tools.exam-clean.blank") },
                  ]}
                />
                <SegmentedControl
                  label={t("tools.exam-clean.brush")}
                  value={brush}
                  onChange={setBrush}
                  options={[
                    { value: "off", label: t("tools.exam-clean.brushOff") },
                    { value: "erase", label: t("tools.exam-clean.erase"), icon: "eraser" },
                    { value: "restore", label: t("tools.exam-clean.restore"), icon: "undo" },
                  ]}
                />
                <Button size="sm" variant="text" icon="undo" disabled={!strokes.length} onClick={() => setStrokes((s) => s.slice(0, -1))}>
                  {t("tools.exam-clean.undo")}
                </Button>
                <div className="tool-actions">
                  <Button variant="secondary" icon="print" loading={busy} onClick={() => void save(true)}>
                    {t("tools.exam-clean.print")}
                  </Button>
                  <Button variant="primary" icon="document" loading={busy} onClick={() => void save(false)}>
                    {t("tools.exam-clean.save")}
                  </Button>
                </div>
              </>
            )}
            <Button variant="text" onClick={() => (setOriginal(null), setCleaned(null), setStrokes([]), setOut(null))}>
              {t("act.change")}
            </Button>
          </div>
          <canvas
            ref={canvasRef}
            className={`exam-canvas${brush !== "off" && view === "blank" ? " exam-canvas--brush" : ""}`}
            role="img"
            aria-label={view === "blank" ? t("tools.exam-clean.blank") : t("tools.exam-clean.original")}
            onPointerDown={(e) => {
              if (brush === "off" || view !== "blank" || !cleaned) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              current.current = { points: [toImage(e)], radius: Math.max(6, Math.round((original.width / 100) * 1.2)), action: brush };
            }}
            onPointerMove={(e) => {
              current.current?.points.push(toImage(e));
            }}
            onPointerUp={() => {
              const s = current.current;
              current.current = null;
              if (s) setStrokes((list) => [...list, s]);
            }}
          />
        </div>
      )}
      <ToolStatus soon={soon} error={error} feature={t(tk("exam-clean", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}
