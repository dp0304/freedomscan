/**
 * `@freedomscan/pdf/canvas-text` — text as a picture, written by the browser with whatever fonts
 * the system has. That covers every script without a font of 5–20 MB in the page or in the PDF.
 */
import type { TextPainter } from "../types.ts";
import { canvasBytes, makeCanvas, type Ctx2D } from "./canvas.ts";

/** Pixels of the font size: 96 at 24 pt make 288 dpi. */
const EM = 96;
/** Widest picture; long lines are written smaller, not cut. */
const WIDEST = 4096;
const LINE = 1.3;
const FONT = "system-ui, -apple-system, 'Segoe UI', 'PingFang TC', 'Microsoft JhengHei', 'Noto Sans CJK TC', 'Noto Sans TC', sans-serif";

/** Where a line may end: between words, and between any two signs of scripts without spaces. */
function pieces(text: string): string[] {
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return text.split(/(?<=\s)|(?=[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef])/u);
  return Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(text), (s) => s.segment);
}

function lines(ctx: Ctx2D, text: string, room: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\r\n?|\n/)) {
    let line = "";
    for (const piece of pieces(paragraph)) {
      if (line && ctx.measureText((line + piece).trimEnd()).width > room) {
        out.push(line.trimEnd());
        line = piece.trimStart();
      } else line += piece;
      // One long word, a web address: broken where the room ends.
      while (line.length > 1 && ctx.measureText(line.trimEnd()).width > room) {
        let n = line.length - 1;
        while (n > 1 && ctx.measureText(line.slice(0, n)).width > room) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export function createTextPainter(): TextPainter {
  return async (text, { color = [0, 0, 0], maxWidth = Infinity } = {}) => {
    const probe = makeCanvas(1, 1).ctx;
    probe.font = `${EM}px ${FONT}`;
    const written = lines(probe, text, maxWidth * EM);
    const widest = Math.max(1, ...written.map((l) => probe.measureText(l).width));
    const em = Math.max(8, Math.floor(Math.min(EM, (EM * (WIDEST - 8)) / widest)));
    const width = Math.ceil((widest * em) / EM) + 2;
    const height = Math.ceil(written.length * em * LINE);
    const { canvas, ctx } = makeCanvas(width, height);
    ctx.font = `${em}px ${FONT}`;
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = `rgb(${color.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255)).join(" ")})`;
    written.forEach((l, i) => ctx.fillText(l, 1, em * (i * LINE + 0.98)));
    return { bytes: await canvasBytes(canvas, "image/png"), mimeType: "image/png", width, height, em };
  };
}
