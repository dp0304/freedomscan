/**
 * ID cards on one page, 1:1 (§8.7 證件正反面合在一頁): front above back at the exact ID-1 size
 * (85.60 × 53.98 mm) on A4 or Letter, so printing at 100% gives a true-size copy; optional
 * "for … use only" watermark tiled diagonally over the cards.
 */
import { ID1_CARD_MM, PAPER_MM, type PaperSize } from "@freedomscan/schema";
import type { Rect, Rgb, RgbaImage } from "./types.ts";
import { native } from "./internal/native.ts";
import { drawPage, type Step, type TextOver, textOver } from "./internal/printing.ts";
import { assertImage, fail, mmToPx } from "./internal/util.ts";

export { ID1_CARD_MM, PAPER_MM };

/**
 * Renders `text` at roughly `sizePx` font size and returns a tight image whose ALPHA channel is
 * the glyph coverage (color ignored). Pure TypeScript can't rasterize fonts, so apps inject one
 * (browser: OffscreenCanvas fillText; React Native: Skia). If the returned image is fully opaque,
 * coverage is taken from darkness instead (black text on white).
 */
export type TextRenderer = (text: string, sizePx: number) => RgbaImage;

export interface IdCardLayoutOptions {
  paper: PaperSize;
  /** Default 300. */
  dpi?: number;
  /** e.g. "僅供辦理護照使用" / "For passport application only". Needs `renderText`. */
  watermark?: string;
  renderText?: TextRenderer;
  /** 0..1, default 0.35. */
  watermarkOpacity?: number;
  /** Default mid gray [96, 96, 96]. */
  watermarkColor?: Rgb;
  /** Text direction in degrees (screen, y down). Default −30 (rising to the right). */
  watermarkAngle?: number;
  /** Text size in mm. Default 4.5 mm. */
  watermarkSizeMm?: number;
  /** Cover only the cards (default) or the whole page. */
  watermarkScope?: "cards" | "page";
  /** Gap between front and back in mm. Default 20. */
  gapMm?: number;
  /** Page color. Default white. */
  background?: Rgb;
  /** Thin light-gray outline around each card (cutting guide). Default false. */
  cardBorder?: boolean;
}

export interface IdCardLayout {
  dpi: number;
  page: { width: number; height: number };
  front: Rect;
  back: Rect | null;
}

/**
 * Exact page geometry in pixels. Card size = floor(mm × dpi / 25.4) so a print is never larger
 * than the real card (300 dpi → 1011 × 637); paper = round(…) (A4 300 dpi → 2480 × 3508).
 * A card image taller than wide is laid out in portrait (vertical cards exist). `hasBack` defaults to true.
 */
export function computeIdCardLayout(
  paper: PaperSize,
  opts: { dpi?: number; gapMm?: number; hasBack?: boolean; frontPortrait?: boolean; backPortrait?: boolean } = {},
): IdCardLayout {
  const dpi = opts.dpi ?? 300;
  if (!(dpi > 0)) fail("layoutIdCard", "dpi must be positive");
  const mm = PAPER_MM[paper];
  if (!mm) fail("layoutIdCard", `unknown paper ${paper as string}`);
  const pageW = Math.round(mmToPx(mm.width, dpi));
  const pageH = Math.round(mmToPx(mm.height, dpi));
  const cw = Math.floor(mmToPx(ID1_CARD_MM.width, dpi));
  const ch = Math.floor(mmToPx(ID1_CARD_MM.height, dpi));
  const size = (portrait?: boolean) => (portrait ? { width: ch, height: cw } : { width: cw, height: ch });
  const f = size(opts.frontPortrait);
  const b = (opts.hasBack ?? true) ? size(opts.backPortrait) : null;
  const gap = Math.round(mmToPx(opts.gapMm ?? 20, dpi));
  const total = f.height + (b ? gap + b.height : 0);
  const top = Math.max(0, Math.round((pageH - total) / 2));
  const front: Rect = { x: Math.round((pageW - f.width) / 2), y: top, ...f };
  const back: Rect | null = b ? { x: Math.round((pageW - b.width) / 2), y: top + f.height + gap, ...b } : null;
  return { dpi, page: { width: pageW, height: pageH }, front, back };
}

/** The middle of a picture in the shape of `at` ("cover"). */
function cover(img: RgbaImage, at: Rect): Step {
  const target = at.width / at.height;
  let width = img.width;
  let height = img.height;
  if (width / height > target) width = height * target;
  else height = width / target;
  return { draw: "picture", image: img, part: { x: (img.width - width) / 2, y: (img.height - height) / 2, width, height }, at, radius: 0 };
}

export interface WatermarkOptions {
  opacity?: number;
  color?: Rgb;
  angle?: number;
  /** Extra spacing along the text direction / between lines, in multiples of the text height. */
  spacing?: number;
}

/** With everything that was left out. */
export const watermarkOf = (opts: WatermarkOptions): TextOver => ({ opacity: opts.opacity ?? 0.35, color: opts.color ?? [96, 96, 96], angle: opts.angle ?? -30, spacing: opts.spacing ?? 1.5 });

/**
 * Tile a rendered text mask diagonally over `rect` of `img` (in place): parallel staggered lines
 * of text rotated by `angle`, alpha-blended with `color` at `opacity`.
 */
export function tileWatermark(img: RgbaImage, rect: Rect, text: RgbaImage, opts: WatermarkOptions = {}): void {
  assertImage(text, "tileWatermark");
  const done = native()?.watermarked(img, rect, text, watermarkOf(opts));
  if (done) img.data.set(done.data);
  else textOver(img, rect, text, watermarkOf(opts));
}

/** Front + back at true size on A4/Letter (print at 100% → 1:1), optional diagonal watermark. */
export function layoutIdCard(front: RgbaImage, back: RgbaImage | null, opts: IdCardLayoutOptions): RgbaImage {
  assertImage(front, "layoutIdCard(front)");
  if (back) assertImage(back, "layoutIdCard(back)");
  const layout = computeIdCardLayout(opts.paper, {
    dpi: opts.dpi,
    gapMm: opts.gapMm,
    hasBack: !!back,
    frontPortrait: front.height > front.width,
    backPortrait: back ? back.height > back.width : false,
  });
  const steps: Step[] = [cover(front, layout.front)];
  if (back && layout.back) steps.push(cover(back, layout.back));
  const cards = layout.back ? [layout.front, layout.back] : [layout.front];
  if (opts.cardBorder) steps.push(...cards.map((at): Step => ({ draw: "outline", at, color: [190, 190, 190], width: 1 })));
  const text = opts.watermark?.trim();
  if (text && opts.renderText) {
    const sizePx = Math.max(8, Math.round(mmToPx(opts.watermarkSizeMm ?? 4.5, layout.dpi)));
    const mask = opts.renderText(text, sizePx);
    if (mask && mask.width > 0 && mask.height > 0) {
      const how = watermarkOf({ opacity: opts.watermarkOpacity, color: opts.watermarkColor, angle: opts.watermarkAngle });
      const places = opts.watermarkScope === "page" ? [{ x: 0, y: 0, ...layout.page }] : cards;
      steps.push(...places.map((over): Step => ({ draw: "text", text: mask, over, ...how })));
    }
  }
  return drawPage(layout.page.width, layout.page.height, opts.background ?? [255, 255, 255], steps);
}
