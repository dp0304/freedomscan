/**
 * Things drawn on top of pages (§8.4, §8.11): watermarks, image stamps/signatures and flattened
 * annotations (highlighter, text, freehand ink, stamps like "已付款"). Drawn in display space,
 * so they appear upright on rotated/cropped pages. Every tool returns NEW bytes.
 */
import type { PDFDocument } from "@cantoo/pdf-lib";
import type { Box } from "@freedomscan/schema";
import type { Annotation, FontSource, ImageInput, PdfBytes, WatermarkOptions } from "../types.ts";
import { invalidArg, isPdfError } from "../errors.ts";
import { loadPdf, pageIndices, savePdf } from "../pdf.ts";
import { PageCanvas, type Rgb } from "../draw.ts";
import { resolveFonts, textWidth, type ResolvedFont } from "../fonts.ts";
import { embedImage } from "../image/pdf-image.ts";
import { orientedImageMatrix } from "../image/sniff.ts";
import { boxToDisplayRect, normalizeBox, type Rect } from "../geometry.ts";
import { breakLines } from "../layout/linebreak.ts";
import { clamp01 } from "../util/num.ts";
import { stripControlChars } from "../util/text.ts";

function color(c: [number, number, number] | undefined, fallback: Rgb): Rgb {
  if (!c) return fallback;
  if (!Array.isArray(c) || c.length !== 3 || c.some((v) => typeof v !== "number" || !Number.isFinite(v))) throw invalidArg("color must be [r, g, b] with values 0..1");
  return [clamp01(c[0]), clamp01(c[1]), clamp01(c[2])];
}

/** Matrix placing an image (with EXIF orientation) centered in `rect`, keeping its aspect ratio. */
function containMatrix(rect: Rect, w: number, h: number, orientation: number, angleDeg = 0) {
  const rw = rect.x1 - rect.x0;
  const rh = rect.y1 - rect.y0;
  const s = Math.min(rw / w, rh / h);
  const dw = w * s;
  const dh = h * s;
  const cx = rect.x0 + rw / 2;
  const cy = rect.y0 + rh / 2;
  const m = orientedImageMatrix(orientation, -dw / 2, -dh / 2, dw, dh);
  const a = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  // rotate around the center, then translate
  return [m[0] * cos - m[1] * sin, m[0] * sin + m[1] * cos, m[2] * cos - m[3] * sin, m[2] * sin + m[3] * cos, m[4] * cos - m[5] * sin + cx, m[4] * sin + m[5] * cos + cy] as [number, number, number, number, number, number];
}

/** The fonts for a text, or the text as a picture when none covers it. */
async function textOrPicture(doc: PDFDocument, text: string, wm: WatermarkOptions, fill: [number, number, number]) {
  if (!text) return { chain: [], painted: null };
  try {
    return { chain: (await resolveFonts(doc, text, { font: wm.font, purpose: "watermark" })).regular, painted: null };
  } catch (e) {
    if (!wm.paint || !isPdfError(e, "font_required")) throw e;
    const picture = await wm.paint(text, { color: fill });
    return { chain: [], painted: { image: await embedImage(doc, picture), em: picture.em } };
  }
}

/** Text or image watermark, centered or tiled, marked as an /Artifact (excluded from text extraction). */
export async function addWatermark(pdf: PdfBytes, wm: WatermarkOptions): Promise<PdfBytes> {
  if (!wm || (!wm.text && !wm.image)) throw invalidArg("A watermark needs text or an image");
  const doc = await loadPdf(pdf);
  const indices = [...new Set(pageIndices(wm.pages, doc.getPageCount()))];
  const opacity = wm.opacity === undefined ? 0.3 : clamp01(wm.opacity);
  const angle = wm.angleDeg ?? 45;
  if (!Number.isFinite(angle)) throw invalidArg("angleDeg must be a number");
  const text = wm.text ? stripControlChars(wm.text).trim() : "";
  const fill = color(wm.color, [0.45, 0.45, 0.45]);
  const { chain, painted } = await textOrPicture(doc, text, wm, fill);
  const image = wm.image ? await embedImage(doc, wm.image) : null;
  if (wm.fontSizePt !== undefined && !(wm.fontSizePt > 0 && wm.fontSizePt <= 500)) throw invalidArg("fontSizePt must be between 0 and 500");

  for (const idx of indices) {
    const c = new PageCanvas(doc, doc.getPage(idx));
    const { width: W, height: H } = c;
    c.push("q", c.gs({ fill: opacity, stroke: opacity }));
    const a = (angle * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const drawTextAt = (cx: number, cy: number, size: number) => {
      if (painted) {
        const [w, h] = [(painted.image.displayWidth / painted.em) * size, (painted.image.displayHeight / painted.em) * size];
        return c.image(painted.image.ref, containMatrix({ x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 }, w, h, 1, angle));
      }
      const w = textWidth(chain, text, size);
      // start so that the text's center lands on (cx, cy)
      const dx = -w / 2;
      const dy = -size * 0.35;
      c.text(chain, text, cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, size, { color: fill, angleDeg: angle });
    };
    if (text) {
      const unit = (painted ? painted.image.displayWidth / painted.em : textWidth(chain, text, 1)) || 1;
      if (wm.tiled) {
        const size = wm.fontSizePt ?? Math.max(10, Math.min(28, Math.min(W, H) / 18));
        const w = unit * size;
        const stepX = Math.abs(w * cos) + size * 4;
        const stepY = Math.abs(w * sin) + size * 4;
        let row = 0;
        for (let y = stepY / 2; y < H + stepY; y += stepY, row++) {
          for (let x = (row % 2 ? stepX / 2 : 0) + stepX / 4; x < W + stepX; x += stepX) drawTextAt(x, y, size);
        }
      } else {
        // Fit the rotated text inside ~80% of the page.
        const span = Math.abs(cos) * W + Math.abs(sin) * H;
        const fit = Math.min((0.8 * span) / unit, (0.8 * Math.min(W, H)) / Math.max(0.3, unit * Math.abs(sin) + Math.abs(cos)) / 2);
        const size = wm.fontSizePt ?? Math.max(8, Math.min(fit, 96));
        drawTextAt(W / 2, H / 2, size);
      }
    }
    if (image) {
      const ratio = image.displayWidth / image.displayHeight;
      if (wm.tiled) {
        const tw = Math.min(W, H) / 4;
        const th = tw / ratio;
        for (let y = 0; y < H; y += th * 2) {
          for (let x = 0; x < W; x += tw * 2) {
            c.image(image.ref, containMatrix({ x0: x + tw / 2, y0: y + th / 2, x1: x + tw * 1.5, y1: y + th * 1.5 }, image.displayWidth, image.displayHeight, image.orientation, wm.angleDeg ?? 0));
          }
        }
      } else {
        const tw = W * 0.5;
        const th = Math.min(H * 0.5, tw / ratio);
        c.image(image.ref, containMatrix({ x0: (W - tw) / 2, y0: (H - th) / 2, x1: (W + tw) / 2, y1: (H + th) / 2 }, image.displayWidth, image.displayHeight, image.orientation, wm.angleDeg ?? 0));
      }
    }
    c.push("Q");
    c.commit({ artifact: "Watermark" });
  }
  return savePdf(doc);
}

/** Place an image (signature with transparency, stamp) at a normalized box, keeping its aspect ratio. */
export async function stampImage(pdf: PdfBytes, stamp: { image: ImageInput; page: number; box: Box; fit?: "contain" | "fill" }): Promise<PdfBytes> {
  if (!stamp?.image) throw invalidArg("stampImage needs an image");
  const doc = await loadPdf(pdf);
  const [idx] = pageIndices([stamp.page], doc.getPageCount(), "page");
  const box = normalizeBox(stamp.box);
  const img = await embedImage(doc, stamp.image);
  const c = new PageCanvas(doc, doc.getPage(idx!));
  const rect = boxToDisplayRect(c.frame, box);
  if (stamp.fit === "fill") c.image(img.ref, orientedImageMatrix(img.orientation, rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0));
  else c.image(img.ref, containMatrix(rect, img.displayWidth, img.displayHeight, img.orientation));
  c.commit();
  return savePdf(doc);
}

function fitText(chain: ResolvedFont[], text: string, width: number, height: number, maxSize: number, lineFactor = 1.25) {
  for (let size = maxSize; size >= 4; size = Math.max(4, size * 0.9)) {
    const lines = breakLines([{ text, style: 0 }], width, (t) => textWidth(chain, t, size));
    if (lines.length * size * lineFactor <= height || size === 4) return { size, lines };
  }
  return { size: 4, lines: breakLines([{ text, style: 0 }], width, (t) => textWidth(chain, t, 4)) };
}

/** Draw annotations into page content (flattened, so every viewer shows them). */
export async function annotate(pdf: PdfBytes, annotations: Annotation[], opts: { font?: FontSource } = {}): Promise<PdfBytes> {
  if (!Array.isArray(annotations)) throw invalidArg("annotations must be an array");
  const doc = await loadPdf(pdf);
  const count = doc.getPageCount();
  const allText = annotations.map((a) => (a?.kind === "text" ? a.text : a?.kind === "stamp" ? a.label : "")).join("\n");
  const fonts = allText.trim() ? await resolveFonts(doc, allText, { font: opts.font, purpose: "annotation", styles: true }) : null;
  const canvases = new Map<number, PageCanvas>();
  const canvasFor = (page: number) => {
    const [idx] = pageIndices([page], count, "page");
    let c = canvases.get(idx!);
    if (!c) {
      c = new PageCanvas(doc, doc.getPage(idx!));
      canvases.set(idx!, c);
    }
    return c;
  };

  for (const a of annotations) {
    const c = canvasFor(a?.page);
    switch (a.kind) {
      case "highlight": {
        if (!Array.isArray(a.boxes) || a.boxes.length === 0) throw invalidArg("highlight needs boxes");
        const col = color(a.color, [1, 0.87, 0.2]);
        c.push("q", c.gs({ fill: 0.45, blend: "Multiply" }));
        for (const b of a.boxes) {
          const r = boxToDisplayRect(c.frame, normalizeBox(b));
          c.rect(r.x0, r.y0, r.x1, r.y1, { fill: col });
        }
        c.push("Q");
        break;
      }
      case "text": {
        const text = stripControlChars(a.text ?? "", true).trim();
        if (!text) break;
        const r = boxToDisplayRect(c.frame, normalizeBox(a.box));
        const chain = fonts!.regular;
        const { size, lines } = fitText(chain, text, r.x1 - r.x0, r.y1 - r.y0, a.fontSizePt ?? 12);
        const col = color(a.color, [0.1, 0.1, 0.1]);
        lines.forEach((line, i) => {
          const t = line.fragments.map((f) => f.text).join("");
          c.text(chain, t, r.x0, r.y1 - size * (0.95 + i * 1.25), size, { color: col });
        });
        break;
      }
      case "ink": {
        if (!Array.isArray(a.paths)) throw invalidArg("ink needs paths");
        const col = color(a.color, [0.08, 0.2, 0.55]);
        const width = a.widthPt ?? 2;
        if (!(width > 0 && width < 100)) throw invalidArg("widthPt must be between 0 and 100");
        for (const path of a.paths) {
          if (!Array.isArray(path) || path.length === 0) continue;
          const pts = path.map((p) => {
            if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw invalidArg("ink points need numeric x and y (0..1)");
            return [clamp01(p.x) * c.width, (1 - clamp01(p.y)) * c.height] as [number, number];
          });
          c.polyline(pts, { color: col, width });
        }
        break;
      }
      case "stamp": {
        const label = stripControlChars(a.label ?? "").trim();
        if (!label) throw invalidArg("stamp needs a label");
        const r = boxToDisplayRect(c.frame, normalizeBox(a.box));
        const col = color(a.color, [0.8, 0.1, 0.12]);
        const w = r.x1 - r.x0;
        const h = r.y1 - r.y0;
        const border = Math.max(1, Math.min(w, h) * 0.06);
        c.rect(r.x0 + border / 2, r.y0 + border / 2, r.x1 - border / 2, r.y1 - border / 2, { stroke: col, lineWidth: border, radius: Math.min(w, h) * 0.18 });
        const chain = fonts!.bold;
        const unit = textWidth(chain, label, 1) || 1;
        const size = Math.max(4, Math.min((h - 2 * border) * 0.6, (w - 4 * border) / unit));
        const tw = unit * size;
        c.text(chain, label, r.x0 + (w - tw) / 2, r.y0 + h / 2 - size * 0.35, size, { color: col, fauxBold: fonts!.fauxBold });
        break;
      }
      default:
        throw invalidArg(`Unknown annotation kind ${JSON.stringify((a as { kind?: unknown })?.kind)}`);
    }
  }
  for (const c of canvases.values()) c.commit();
  return savePdf(doc);
}
