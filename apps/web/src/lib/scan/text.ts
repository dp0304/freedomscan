/**
 * Watermark and caption text for @freedomscan/imaging (TextRenderer): drawn with the platform's
 * own fonts on a canvas, so any script works — "仅供办理签证使用", "僅供辦理銀行業務使用", Latin.
 * The result is a black-on-transparent glyph mask; the library tints and tiles it.
 */
import type { RgbaImage, TextRenderer } from "@freedomscan/imaging";

type Canvas2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
type MakeCanvas = (width: number, height: number) => { getContext(type: "2d"): Canvas2D | null; width: number; height: number };

const FONT_STACK = 'system-ui, -apple-system, "PingFang SC", "PingFang TC", "Hiragino Sans GB", "Microsoft YaHei", "Microsoft JhengHei", "Noto Sans CJK SC", sans-serif';

export function canvasTextRenderer(make: MakeCanvas): TextRenderer {
  return (text: string, sizePx: number): RgbaImage => {
    const size = Math.max(6, Math.round(sizePx));
    const font = `600 ${size}px ${FONT_STACK}`;
    const probe = make(1, 1).getContext("2d");
    if (!probe) throw new Error("no 2d context");
    probe.font = font;
    const pad = Math.ceil(size * 0.2);
    const width = Math.max(1, Math.ceil(probe.measureText(text).width) + pad * 2);
    const height = Math.max(1, Math.ceil(size * 1.4));
    const canvas = make(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.font = font;
    ctx.fillStyle = "black";
    ctx.textBaseline = "middle";
    ctx.fillText(text, pad, height / 2);
    return { width, height, data: ctx.getImageData(0, 0, width, height).data };
  };
}

/** Renderer for the page (main thread): OffscreenCanvas when there is one, else a <canvas>. */
export function pageTextRenderer(): TextRenderer | undefined {
  if (typeof OffscreenCanvas === "function") return canvasTextRenderer((w, h) => new OffscreenCanvas(w, h));
  if (typeof document === "undefined") return undefined;
  return canvasTextRenderer((w, h) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  });
}
