import { useEffect, useRef, useState } from "react";
import type { Box } from "@freedomscan/schema";
import { Button, SegmentedControl, SelectField, TextField } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { BoxEditor, PdfPicker, renderDeps, tk, ToolLayout, ToolResult, ToolStatus, usePagePreview, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";

const pdfLib = () => import("@freedomscan/pdf");

function PageSelect({ pages, value, onChange, label }: { pages: number; value: number; onChange: (p: number) => void; label: string }) {
  return (
    <SelectField
      label={label}
      value={String(value)}
      onChange={(e) => onChange(Number(e.currentTarget.value))}
      options={Array.from({ length: pages }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
    />
  );
}

/** Signature pad: pointer drawing on a transparent canvas (mouse, pen, touch). */
function SignaturePad({ canvasRef, label, onDraw }: { canvasRef: React.RefObject<HTMLCanvasElement | null>; label: string; onDraw: () => void }) {
  const drawing = useRef(false);
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height] as const;
  };
  return (
    <canvas
      ref={canvasRef}
      className="signature-pad"
      width={600}
      height={200}
      role="img"
      aria-label={label}
      onPointerDown={(e) => {
        const ctx = e.currentTarget.getContext("2d");
        if (!ctx) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drawing.current = true;
        const [x, y] = point(e);
        ctx.lineWidth = 3.5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = "#111827";
        ctx.beginPath();
        ctx.moveTo(x, y);
      }}
      onPointerMove={(e) => {
        if (!drawing.current) return;
        const ctx = e.currentTarget.getContext("2d");
        const [x, y] = point(e);
        ctx?.lineTo(x, y);
        ctx?.stroke();
      }}
      onPointerUp={() => {
        if (drawing.current) onDraw();
        drawing.current = false;
      }}
    />
  );
}

async function canvasPng(canvas: HTMLCanvasElement) {
  const { canvasToBlob, blobToBytes } = await import("../../lib/codec.ts");
  return { bytes: await blobToBytes(await canvasToBlob(canvas, "image/png")), width: canvas.width, height: canvas.height };
}

function typedSignature(name: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 600;
  c.height = 200;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#111827";
    ctx.font = "italic 72px 'Segoe Script', 'Brush Script MT', 'Snell Roundhand', cursive";
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillText(name, 300, 100, 580);
  }
  return c;
}

export function SignTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const [name, setName] = useState("");
  const [drawn, setDrawn] = useState(false);
  const [page, setPage] = useState(1);
  const [box, setBox] = useState<Box[]>([]);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const padRef = useRef<HTMLCanvasElement>(null);
  const { run, busy, error, soon, setError } = useToolRunner();
  const preview = usePagePreview(src?.bytes ?? null, page);
  const hasSignature = mode === "draw" ? drawn : Boolean(name.trim());

  const clear = () => {
    const c = padRef.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    setDrawn(false);
  };

  const sign = () =>
    run(async () => {
      if (!src) return;
      if (!hasSignature) return setError(t("tools.sign.needSignature"));
      if (!box[0]) return setError(t("tools.sign.needPlace"));
      const canvas = mode === "draw" ? padRef.current! : typedSignature(name.trim());
      const png = await canvasPng(canvas);
      const pdf = await pdfLib();
      const bytes = await pdf.stampImage(src.bytes, { image: { ...png, mimeType: "image/png" }, page, box: box[0] });
      setOut([{ name: `${src.name} (${t("tools.sign.suffix")}).pdf`, bytes, mime: "application/pdf", pages: src.pages }]);
    });

  return (
    <ToolLayout id="sign">
      {!src ? <PdfPicker onPick={(s) => setSrc(s[0] ?? null)} /> : null}
      {src ? (
        <div className="tool-columns">
          <div className="tool-options">
            <SegmentedControl
              label={t("tools.sign.how")}
              value={mode}
              onChange={setMode}
              options={[
                { value: "draw", label: t("tools.sign.draw"), icon: "pen" },
                { value: "type", label: t("tools.sign.type"), icon: "text" },
              ]}
            />
            {mode === "draw" ? (
              <>
                <SignaturePad canvasRef={padRef} label={t("tools.sign.drawLabel")} onDraw={() => setDrawn(true)} />
                <Button size="sm" variant="text" icon="eraser" onClick={clear}>
                  {t("tools.sign.clear")}
                </Button>
              </>
            ) : (
              <TextField label={t("tools.sign.name")} value={name} onChange={(e) => setName(e.currentTarget.value)} />
            )}
            <PageSelect pages={src.pages} value={page} onChange={(p) => (setPage(p), setBox([]))} label={t("tools.sign.page")} />
            <p className="field-note">{t("tools.sign.place")}</p>
            <div className="tool-actions">
              <Button variant="secondary" onClick={() => setSrc(null)}>
                {t("act.change")}
              </Button>
              <Button variant="primary" icon="pen" loading={busy} onClick={() => void sign()}>
                {t("tools.sign.run")}
              </Button>
            </div>
          </div>
          <BoxEditor src={preview.url} aspect={preview.aspect} boxes={box} onChange={setBox} single label={t("tools.sign.place")} />
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("sign", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

export function RedactTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [page, setPage] = useState(1);
  const [areas, setAreas] = useState<Record<number, Box[]>>({});
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();
  const preview = usePagePreview(src?.bytes ?? null, page);
  const total = Object.values(areas).reduce((n, l) => n + l.length, 0);
  useEffect(() => {
    setAreas({});
    setPage(1);
    setOut(null);
  }, [src]);

  const redact = () =>
    run(async () => {
      if (!src || !total) return;
      const regions = Object.entries(areas).flatMap(([p, boxes]) => boxes.map((box) => ({ page: Number(p), box })));
      const pdf = await pdfLib();
      const bytes = await pdf.redact(src.bytes, regions, await renderDeps());
      setOut([{ name: `${src.name} (${t("tools.redact.suffix")}).pdf`, bytes, mime: "application/pdf", pages: src.pages }]);
    });

  return (
    <ToolLayout id="redact">
      {!src ? <PdfPicker onPick={(s) => setSrc(s[0] ?? null)} /> : null}
      {src ? (
        <div className="tool-columns">
          <div className="tool-options">
            <p>{t("tools.redact.draw")}</p>
            <PageSelect pages={src.pages} value={page} onChange={setPage} label={t("tools.redact.page")} />
            <p className="field-note" aria-live="polite">
              {t("tools.redact.areas", { count: total })}
            </p>
            <Button size="sm" variant="text" icon="undo" disabled={!areas[page]?.length} onClick={() => setAreas((a) => ({ ...a, [page]: (a[page] ?? []).slice(0, -1) }))}>
              {t("tools.redact.undo")}
            </Button>
            <div className="tool-actions">
              <Button variant="secondary" onClick={() => setSrc(null)}>
                {t("act.change")}
              </Button>
              <Button variant="danger" icon="redact" disabled={!total} loading={busy} onClick={() => void redact()}>
                {t("tools.redact.run")}
              </Button>
            </div>
          </div>
          <BoxEditor
            src={preview.url}
            aspect={preview.aspect}
            boxes={areas[page] ?? []}
            onChange={(boxes) => setAreas((a) => ({ ...a, [page]: boxes }))}
            tone="danger"
            label={t("tools.redact.surface", { page })}
          />
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("redact", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}
