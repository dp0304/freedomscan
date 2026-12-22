/**
 * ID cards on one page, 1:1 (§8.7 證件正反面合在一頁): front above back at the exact ID-1 size
 * (85.60 × 53.98 mm) on A4 or Letter, so printing at 100% gives a true-size copy; optional
 * "for … use only" watermark tiled diagonally over the cards.
 */
import { ID1_CARD_MM, PAPER_MM, type PaperSize } from "@freedomscan/schema";
import type { Rect, Rgb, RgbaImage } from "./types.ts";
import { fillRgba } from "./basics.ts";
import { resampleRect } from "./internal/resample.ts";
import { assertImage, clamp, fail, mmToPx } from "./internal/util.ts";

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

/** Center-crop `img` to the rect's aspect ("cover") and resample into it. */
function placeCover(page: RgbaImage, img: RgbaImage, r: Rect): void {
  const target = r.width / r.height;
  let sw = img.width;
  let sh = img.height;
  if (sw / sh > target) sw = sh * target;
  else sh = sw / target;
  const sx = (img.width - sw) / 2;
  const sy = (img.height - sh) / 2;
  const card = resampleRect(img, sx, sy, sw, sh, r.width, r.height);
  const pd = page.data;
  const cd = card.data;
  for (let y = 0; y < r.height; y++) {
    const py = r.y + y;
    if (py < 0 || py >= page.height) continue;
    for (let x = 0; x < r.width; x++) {
      const px = r.x + x;
      if (px < 0 || px >= page.width) continue;
      const p = (py * page.width + px) * 4;
      const q = (y * r.width + x) * 4;
      const a = cd[q + 3] / 255;
      pd[p] = cd[q] * a + pd[p] * (1 - a);
      pd[p + 1] = cd[q + 1] * a + pd[p + 1] * (1 - a);
      pd[p + 2] = cd[q + 2] * a + pd[p + 2] * (1 - a);
      pd[p + 3] = 255;
    }
  }
}

function outline(page: RgbaImage, r: Rect, rgb: Rgb): void {
  const set = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= page.width || y >= page.height) return;
    const p = (y * page.width + x) * 4;
    page.data[p] = rgb[0];
    page.data[p + 1] = rgb[1];
    page.data[p + 2] = rgb[2];
    page.data[p + 3] = 255;
  };
  for (let x = r.x - 1; x <= r.x + r.width; x++) {
    set(x, r.y - 1);
    set(x, r.y + r.height);
  }
  for (let y = r.y - 1; y <= r.y + r.height; y++) {
    set(r.x - 1, y);
    set(r.x + r.width, y);
  }
}

/** Glyph coverage plane (0..1) from a renderer's output. */
function coverageOf(img: RgbaImage): Float32Array {
  const n = img.width * img.height;
  const d = img.data;
  const cov = new Float32Array(n);
  let opaque = true;
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3] !== 255) {
      opaque = false;
      break;
    }
  }
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    cov[i] = opaque ? 1 - (0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]) / 255 : d[p + 3] / 255;
  }
  return cov;
}

export interface WatermarkOptions {
  opacity?: number;
  color?: Rgb;
  angle?: number;
  /** Extra spacing along the text direction / between lines, in multiples of the text height. */
  spacing?: number;
}

/**
 * Tile a rendered text mask diagonally over `rect` of `img` (in place): parallel staggered lines
 * of text rotated by `angle`, alpha-blended with `color` at `opacity`.
 */
export function tileWatermark(img: RgbaImage, rect: Rect, text: RgbaImage, opts: WatermarkOptions = {}): void {
  assertImage(text, "tileWatermark");
  const cov = coverageOf(text);
  const mw = text.width;
  const mh = text.height;
  const opacity = clamp(opts.opacity ?? 0.35, 0, 1);
  const color = opts.color ?? [96, 96, 96];
  const th = ((opts.angle ?? -30) * Math.PI) / 180;
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  const gap = (opts.spacing ?? 1.5) * mh;
  const stepU = mw + gap;
  const stepV = mh + gap;
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(img.width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(img.height, Math.ceil(rect.y + rect.height));
  const d = img.data;
  for (let y = y0; y < y1; y++) {
    const dy = y + 0.5 - cy;
    for (let x = x0; x < x1; x++) {
      const dx = x + 0.5 - cx;
      const v = -dx * sin + dy * cos + stepV / 2;
      const row = Math.floor(v / stepV);
      let u = dx * cos + dy * sin + (row & 1 ? stepU / 2 : 0) + stepU / 2;
      u -= Math.floor(u / stepU) * stepU;
      const mv = v - row * stepV;
      if (u >= mw - 1 || mv >= mh - 1) continue;
      const ix = u | 0;
      const iy = mv | 0;
      const fx = u - ix;
      const fy = mv - iy;
      const k = iy * mw + ix;
      const c =
        cov[k] * (1 - fx) * (1 - fy) + cov[k + 1] * fx * (1 - fy) + cov[k + mw] * (1 - fx) * fy + cov[k + mw + 1] * fx * fy;
      if (c <= 0.002) continue;
      const a = c * opacity;
      const p = (y * img.width + x) * 4;
      d[p] = d[p] * (1 - a) + color[0] * a;
      d[p + 1] = d[p + 1] * (1 - a) + color[1] * a;
      d[p + 2] = d[p + 2] * (1 - a) + color[2] * a;
    }
  }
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
  const { width: W, height: H } = layout.page;
  const page: RgbaImage = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  const bgc = opts.background ?? [255, 255, 255];
  fillRgba(page.data, [bgc[0], bgc[1], bgc[2], 255]);
  placeCover(page, front, layout.front);
  if (back && layout.back) placeCover(page, back, layout.back);
  if (opts.cardBorder) {
    outline(page, layout.front, [190, 190, 190]);
    if (layout.back) outline(page, layout.back, [190, 190, 190]);
  }
  const text = opts.watermark?.trim();
  if (text && opts.renderText) {
    const sizePx = Math.max(8, Math.round(mmToPx(opts.watermarkSizeMm ?? 4.5, layout.dpi)));
    const mask = opts.renderText(text, sizePx);
    if (mask && mask.width > 0 && mask.height > 0) {
      const wm: WatermarkOptions = {
        opacity: opts.watermarkOpacity,
        color: opts.watermarkColor,
        angle: opts.watermarkAngle,
      };
      if (opts.watermarkScope === "page") tileWatermark(page, { x: 0, y: 0, width: W, height: H }, mask, wm);
      else {
        tileWatermark(page, layout.front, mask, wm);
        if (layout.back) tileWatermark(page, layout.back, mask, wm);
      }
    }
  }
  return page;
}
