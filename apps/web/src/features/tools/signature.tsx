/** A signature: drawn with the mouse, a pen or a finger, or a name in a hand that looks written. */
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { Button, SegmentedControl, TextField } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";

const INK = "#111827";
const PAD = { width: 1200, height: 460 };

/** What was written, cut to its ink. */
export interface Ink {
  url: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** The part of a canvas with ink on it; null when it is empty. */
async function inkOf(canvas: HTMLCanvasElement): Promise<Ink | null> {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3]! > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 9;
  out.height = y1 - y0 + 9;
  out.getContext("2d")!.drawImage(canvas, 4 - x0, 4 - y0);
  const { canvasToBlob, blobToBytes } = await import("../../lib/codec.ts");
  return { url: out.toDataURL("image/png"), bytes: await blobToBytes(await canvasToBlob(out, "image/png")), width: out.width, height: out.height };
}

/** Signature pad: mouse, pen and touch, with the corners of fast strokes rounded off. */
function SignaturePad({ canvas, label, onDraw }: { canvas: RefObject<HTMLCanvasElement | null>; label: string; onDraw: () => void }) {
  const last = useRef<{ at: [number, number]; mid: [number, number] } | null>(null);
  const point = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * PAD.width, ((e.clientY - r.top) / r.height) * PAD.height];
  };
  const to = (e: PointerEvent) => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const moves = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const m of moves.length ? moves : [e]) {
      const from = last.current;
      if (!from) return;
      const at = point(m);
      const mid: [number, number] = [(from.at[0] + at[0]) / 2, (from.at[1] + at[1]) / 2];
      ctx.beginPath();
      ctx.moveTo(...from.mid);
      ctx.quadraticCurveTo(...from.at, ...mid);
      ctx.stroke();
      last.current = { at, mid };
    }
  };
  return (
    <canvas
      ref={canvas}
      className="signature-pad"
      {...PAD}
      role="img"
      aria-label={label}
      onPointerDown={(e) => {
        const ctx = e.currentTarget.getContext("2d");
        if (!ctx) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const at = point(e);
        last.current = { at, mid: at };
        Object.assign(ctx, { lineWidth: 8, lineCap: "round", lineJoin: "round", strokeStyle: INK, fillStyle: INK });
        ctx.beginPath();
        ctx.arc(...at, 4, 0, Math.PI * 2);
        ctx.fill();
      }}
      onPointerMove={to}
      onPointerUp={(e) => {
        to(e);
        if (last.current) onDraw();
        last.current = null;
      }}
    />
  );
}

const HAN = /\p{Script=Han}/u;

function written(name: string): HTMLCanvasElement {
  const c = Object.assign(document.createElement("canvas"), PAD);
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = INK;
    // Chinese names in a brush face; there is no cursive one on most systems, and a slanted one looks broken.
    ctx.font = HAN.test(name) ? "150px 'Xingkai TC', 'Xingkai SC', STXingkai, 'Kaiti TC', 'Kaiti SC', BiauKai, DFKai-SB, KaiTi, serif" : "italic 150px 'Snell Roundhand', 'Segoe Script', 'Brush Script MT', cursive";
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillText(name, PAD.width / 2, PAD.height / 2, PAD.width - 60);
  }
  return c;
}

/** Where a signature is made. `onInk`: what was written so far, null while there is nothing. */
export function SignatureMaker({ onInk }: { onInk: (ink: Ink | null) => void }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const [name, setName] = useState("");
  const [drawn, setDrawn] = useState<Ink | null>(null);
  const [typed, setTyped] = useState<Ink | null>(null);
  const pad = useRef<HTMLCanvasElement>(null);
  const ink = mode === "draw" ? drawn : typed;
  const tell = useRef(onInk);
  tell.current = onInk;
  useEffect(() => tell.current(ink), [ink]);
  // A name is written while it is typed.
  useEffect(() => {
    const text = name.trim();
    if (!text) return setTyped(null);
    let gone = false;
    void inkOf(written(text)).then((i) => gone || setTyped(i));
    return () => {
      gone = true;
    };
  }, [name]);
  return (
    <>
      <SegmentedControl
        label={t("tools.sign.how")}
        value={mode}
        onChange={(m) => {
          setMode(m);
          // The pad comes back empty.
          setDrawn(null);
        }}
        options={[
          { value: "draw", label: t("tools.sign.draw"), icon: "pen" },
          { value: "type", label: t("tools.sign.type"), icon: "text" },
        ]}
      />
      {mode === "draw" ? (
        <div className="signature">
          <SignaturePad canvas={pad} label={t("tools.sign.drawLabel")} onDraw={() => void inkOf(pad.current!).then(setDrawn)} />
          {drawn ? (
            <Button
              size="sm"
              variant="text"
              icon="eraser"
              onClick={() => {
                pad.current?.getContext("2d")?.clearRect(0, 0, PAD.width, PAD.height);
                setDrawn(null);
              }}
            >
              {t("tools.sign.clear")}
            </Button>
          ) : (
            <span className="signature__hint" aria-hidden="true">
              {t("tools.sign.here")}
            </span>
          )}
        </div>
      ) : (
        <TextField label={t("tools.sign.name")} value={name} onChange={(e) => setName(e.currentTarget.value)} />
      )}
    </>
  );
}
