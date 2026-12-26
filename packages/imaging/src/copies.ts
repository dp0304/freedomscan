/**
 * True-size copies (证件复印件 / 复印件): any mix of cards and booklet pages — ID cards, licences,
 * passport data pages, visas, arrival cards, 户口本 pages — laid out at their exact physical size
 * on A4 / Letter pages, so a 100 % print is a 1:1 copy. Sizes come from a registry that records
 * where each number comes from (`verified`); anything else can be given in millimetres.
 *
 * Pixel sizes follow `layoutIdCard`: document = floor(mm × dpi / 25.4) (a print is never larger
 * than the original), page = round(…). Images are never upscaled silently: a source with fewer
 * pixels than the true size needs produces a warning with its effective dpi.
 */
import type { Rect, Rgb, RgbaImage } from "./types.ts";
import { fillRgba, rotate } from "./basics.ts";
import { type TextRenderer, tileWatermark, type WatermarkOptions } from "./idcard.ts";
import { estimatePaperBackground, forEachBackgroundRow } from "./internal/background.ts";
import { isSkin } from "./internal/color.ts";
import type { FaceBox } from "./idphoto.ts";
import { DOCUMENT_SIZES_MM, type DocumentSize, type DocumentSizeId } from "./sizes.ts";
import { openMask } from "./internal/binmorph.ts";
import { labelComponents } from "./internal/components.ts";
import { dilate8, luma8 } from "./internal/paper.ts";
import { fastDownscale, resampleRect } from "./internal/resample.ts";
import { assertImage, clamp, fail, mmToPx } from "./internal/util.ts";

export { DOCUMENT_SIZES_MM, type DocumentSize, type DocumentSizeId } from "./sizes.ts";

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

export interface CopyItem {
  image: RgbaImage;
  /** Physical size, width × height as the document is read. Wins over `sizeId`. */
  sizeMm?: { width: number; height: number };
  sizeId?: DocumentSizeId;
  /** Caption printed under the copy (needs `renderText`). */
  label?: string;
  /**
   * Round the copy's corners to this radius, mm, painting the page colour outside them — a card
   * photocopied on paper. Default: the size's `cornerRadiusMm` (3.18 for ISO/IEC 7810 cards, also
   * when no size is given), else 0. Only applied when the image is stretched to the exact size
   * (not when an off-aspect image is fitted inside the frame).
   */
  cornerRadiusMm?: number;
}

export type CopiesPaper = "a4" | "letter" | "A4" | "Letter" | { widthMm: number; heightMm: number };

export interface CopiesOptions {
  /** Default "a4". */
  paper?: CopiesPaper;
  /** Default 300. */
  dpi?: number;
  /** Space between copies, mm. Default 12. */
  gapMm?: number;
  /** Page margin, mm (printers can't print to the edge). Default 10. */
  marginMm?: number;
  /** Page orientation; "auto" picks the one needing fewer pages (ties → portrait). Default "portrait". */
  orientation?: "portrait" | "landscape" | "auto";
  /** Treatment for each copy before placing, e.g. the app's photocopy / B&W filter. */
  filter?: (img: RgbaImage) => RgbaImage;
  /** e.g. "仅供办理签证使用" — tiled diagonally over each copy (or the page). Needs `renderText`. */
  watermark?: string;
  renderText?: TextRenderer;
  watermarkOpacity?: number;
  watermarkColor?: Rgb;
  watermarkAngle?: number;
  /** Watermark text height, mm. Default 4.5. */
  watermarkSizeMm?: number;
  /** Default "items". */
  watermarkScope?: "items" | "page";
  /** Caption text height, mm. Default 3. */
  labelSizeMm?: number;
  /** Thin light-gray cutting outline around each copy (just outside it). Default false. */
  border?: boolean;
  /** Width of that outline, mm (≥ 1 px at any dpi). Default 0.2 — visible on paper. */
  borderMm?: number;
  /** Page colour. Default white. */
  background?: Rgb;
  /**
   * Relative aspect mismatch between image and physical size that is still stretched to the exact
   * size (a slightly imperfect crop). Above it the image is fitted inside the true-size frame and a
   * warning is added. Default 0.04.
   */
  stretchTolerance?: number;
}

export interface CopyPlacement {
  /** Index into `items`. */
  item: number;
  page: number;
  /** Pixel rectangle of the copy on its page (exact physical size unless "too_large"). */
  rect: Rect;
  /** Caption rectangle, when a label was drawn. */
  labelRect?: Rect;
  /** Placed turned by 90° clockwise (only to fit the page). */
  rotated: boolean;
  /** Physical size as placed (after any rotation), mm. */
  widthMm: number;
  heightMm: number;
  /** Source pixels per inch at true size (lower axis). < dpi means the copy was upscaled. */
  sourceDpi: number;
}

export type CopyWarningCode = "upscaled" | "aspect" | "too_large" | "unverified_size";

export interface CopyWarning {
  item: number;
  code: CopyWarningCode;
  message: string;
}

export interface CopiesLayout {
  dpi: number;
  page: { width: number; height: number };
  pages: RgbaImage[];
  placements: CopyPlacement[];
  warnings: CopyWarning[];
}

function paperMm(paper: CopiesPaper | undefined): { w: number; h: number } {
  if (paper === undefined || paper === "a4" || paper === "A4") return { w: 210, h: 297 };
  if (paper === "letter" || paper === "Letter") return { w: 215.9, h: 279.4 };
  if (typeof paper === "object" && paper.widthMm > 0 && paper.heightMm > 0) return { w: paper.widthMm, h: paper.heightMm };
  return fail("layoutCopies", `unknown paper ${String(paper)}`);
}

interface Block {
  item: number;
  /** Copy size in px (as placed). */
  w: number;
  h: number;
  /** Caption height incl. spacing (0 without a label). */
  lh: number;
  rotated: boolean;
  wMm: number;
  hMm: number;
  scaled: boolean;
}

interface Planned {
  pageW: number;
  pageH: number;
  placements: { block: Block; page: number; x: number; y: number }[];
  pages: number;
}

function plan(blocks: Block[], pageW: number, pageH: number, margin: number, gap: number): Planned {
  const uw = pageW - 2 * margin;
  const uh = pageH - 2 * margin;
  const out: Planned["placements"] = [];
  // 1) One centred column (front above back — the usual photocopy layout) when it fits a page.
  const colH = blocks.reduce((s, b) => s + b.h + b.lh, 0) + gap * Math.max(0, blocks.length - 1);
  if (blocks.length && colH <= uh && blocks.every((b) => b.w <= uw)) {
    let y = margin + Math.floor((uh - colH) / 2);
    for (const b of blocks) {
      out.push({ block: b, page: 0, x: margin + Math.floor((uw - b.w) / 2), y });
      y += b.h + b.lh + gap;
    }
    return { pageW, pageH, placements: out, pages: 1 };
  }
  // 2) Shelf packing in reading order; rows centred, each page's block centred vertically.
  type Row = { blocks: Block[]; w: number; h: number };
  const pages: Row[][] = [[]];
  let row: Row = { blocks: [], w: 0, h: 0 };
  let usedH = 0;
  const closeRow = () => {
    if (!row.blocks.length) return;
    const page = pages[pages.length - 1];
    const need = (page.length ? gap : 0) + row.h;
    if (page.length && usedH + need > uh) {
      pages.push([row]);
      usedH = row.h;
    } else {
      page.push(row);
      usedH += need;
    }
    row = { blocks: [], w: 0, h: 0 };
  };
  for (const b of blocks) {
    const add = (row.blocks.length ? gap : 0) + b.w;
    if (row.blocks.length && row.w + add > uw) closeRow();
    row.w += (row.blocks.length ? gap : 0) + b.w;
    row.h = Math.max(row.h, b.h + b.lh);
    row.blocks.push(b);
  }
  closeRow();
  pages.forEach((rows, p) => {
    const total = rows.reduce((s, r) => s + r.h, 0) + gap * Math.max(0, rows.length - 1);
    let y = margin + Math.max(0, Math.floor((uh - total) / 2));
    for (const r of rows) {
      let x = margin + Math.max(0, Math.floor((uw - r.w) / 2));
      for (const b of r.blocks) {
        out.push({ block: b, page: p, x, y: y + Math.floor((r.h - b.h - b.lh) / 2) });
        x += b.w + gap;
      }
      y += r.h + gap;
    }
  });
  return { pageW, pageH, placements: out, pages: pages.length };
}

/** Glyph coverage (0..1) of a TextRenderer result (alpha, or darkness when fully opaque). */
function coverage(img: RgbaImage): Float32Array {
  const n = img.width * img.height;
  const d = img.data;
  let opaque = true;
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3] !== 255) {
      opaque = false;
      break;
    }
  }
  const cov = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    cov[i] = opaque ? 1 - (0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]) / 255 : d[p + 3] / 255;
  }
  return cov;
}

function drawCaption(page: RgbaImage, text: RgbaImage, r: Rect): void {
  const cov = coverage(text);
  const s = Math.min(1, r.width / text.width, r.height / text.height);
  const w = Math.max(1, Math.round(text.width * s));
  const h = Math.max(1, Math.round(text.height * s));
  const ox = r.x + Math.floor((r.width - w) / 2);
  const oy = r.y + Math.floor((r.height - h) / 2);
  const d = page.data;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(text.height - 1, Math.floor((y + 0.5) / s));
    const py = oy + y;
    if (py < 0 || py >= page.height) continue;
    for (let x = 0; x < w; x++) {
      const px = ox + x;
      if (px < 0 || px >= page.width) continue;
      const a = cov[sy * text.width + Math.min(text.width - 1, Math.floor((x + 0.5) / s))];
      if (a <= 0) continue;
      const p = (py * page.width + px) * 4;
      d[p] *= 1 - a;
      d[p + 1] *= 1 - a;
      d[p + 2] *= 1 - a;
    }
  }
}

/** Outline `t` px wide just outside `r`. */
function strokeRect(page: RgbaImage, r: Rect, rgb: Rgb, t = 1): void {
  const set = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= page.width || y >= page.height) return;
    const p = (y * page.width + x) * 4;
    page.data[p] = rgb[0];
    page.data[p + 1] = rgb[1];
    page.data[p + 2] = rgb[2];
  };
  for (let k = 1; k <= t; k++) {
    for (let x = r.x - k; x < r.x + r.width + k; x++) {
      set(x, r.y - k);
      set(x, r.y + r.height + k - 1);
    }
    for (let y = r.y - k; y < r.y + r.height + k; y++) {
      set(r.x - k, y);
      set(r.x + r.width + k - 1, y);
    }
  }
}

/**
 * Lay out copies at true physical size on one or more pages. Items keep their order; a single
 * centred column when everything fits one page (ID front above back, passport page + visa + entry
 * card, two 户口本 pages), otherwise rows across pages. A copy is turned 90° only if that is the
 * only way it fits; a document larger than the printable area is scaled down with a warning.
 */
export function layoutCopies(items: CopyItem[], opts: CopiesOptions = {}): CopiesLayout {
  if (!Array.isArray(items) || !items.length) fail("layoutCopies", "items must be a non-empty array");
  const dpi = opts.dpi ?? 300;
  if (!(dpi > 0 && dpi <= 1200)) fail("layoutCopies", "dpi must be in (0, 1200]");
  const paper = paperMm(opts.paper);
  const marginMm = opts.marginMm ?? 10;
  const gapMm = opts.gapMm ?? 12;
  if (!(marginMm >= 0) || !(gapMm >= 0)) fail("layoutCopies", "marginMm and gapMm must be ≥ 0");
  const tol = opts.stretchTolerance ?? 0.04;
  const warnings: CopyWarning[] = [];
  const px = (mm: number) => Math.floor(mmToPx(mm, dpi));
  const text = opts.renderText;
  const labelPx = Math.max(6, Math.round(mmToPx(opts.labelSizeMm ?? 3, dpi)));
  const gap = Math.round(mmToPx(gapMm, dpi));
  const margin = Math.round(mmToPx(marginMm, dpi));

  // Physical sizes, orientation from the image.
  const sizes = items.map((it, i) => {
    assertImage(it.image, `layoutCopies(items[${i}])`);
    let wMm: number;
    let hMm: number;
    if (it.sizeMm) {
      wMm = it.sizeMm.width;
      hMm = it.sizeMm.height;
    } else if (it.sizeId) {
      const s = DOCUMENT_SIZES_MM[it.sizeId] as DocumentSize | undefined;
      if (!s) fail("layoutCopies", `unknown sizeId ${String(it.sizeId)}`);
      wMm = s.widthMm;
      hMm = s.heightMm;
      if (!s.verified) {
        warnings.push({
          item: i,
          code: "unverified_size",
          message: `${s.label}: ${s.widthMm} × ${s.heightMm} mm is a typical size, not a verified standard — measure the original (${s.source})`,
        });
      }
    } else {
      wMm = DOCUMENT_SIZES_MM.id1.widthMm;
      hMm = DOCUMENT_SIZES_MM.id1.heightMm;
    }
    if (!(wMm > 0 && hMm > 0)) fail("layoutCopies", `items[${i}] has no valid size`);
    const sizeRadius = it.sizeMm
      ? 0
      : it.sizeId
        ? ((DOCUMENT_SIZES_MM[it.sizeId] as DocumentSize).cornerRadiusMm ?? 0)
        : DOCUMENT_SIZES_MM.id1.cornerRadiusMm;
    const rMm = it.cornerRadiusMm ?? sizeRadius;
    if (!(rMm >= 0)) fail("layoutCopies", `items[${i}].cornerRadiusMm must be ≥ 0`);
    // A portrait image of a landscape document (or vice versa) is the document turned.
    const imgPortrait = it.image.height > it.image.width;
    if (imgPortrait !== hMm > wMm) [wMm, hMm] = [hMm, wMm];
    return { wMm, hMm, rMm };
  });

  const build = (pw: number, ph: number) => {
    const uw = pw - 2 * margin;
    const uh = ph - 2 * margin;
    const blocks: Block[] = sizes.map(({ wMm, hMm }, i) => {
      const lh = items[i].label && text ? labelPx * 2 : 0;
      let w = px(wMm);
      let h = px(hMm);
      let rotated = false;
      let scaled = false;
      let bw = wMm;
      let bh = hMm;
      if (w > uw || h + lh > uh) {
        if (h <= uw && w + lh <= uh) {
          [w, h] = [h, w];
          bw = hMm;
          bh = wMm;
          rotated = true;
        } else {
          const s = Math.min(uw / w, (uh - lh) / h);
          w = Math.max(1, Math.floor(w * s));
          h = Math.max(1, Math.floor(h * s));
          scaled = true;
        }
      }
      return { item: i, w, h, lh, rotated, wMm: bw, hMm: bh, scaled };
    });
    return plan(blocks, pw, ph, margin, gap);
  };
  const pw = Math.round(mmToPx(paper.w, dpi));
  const ph = Math.round(mmToPx(paper.h, dpi));
  const orient = opts.orientation ?? "portrait";
  let layout = build(orient === "landscape" ? ph : pw, orient === "landscape" ? pw : ph);
  if (orient === "auto") {
    const alt = build(ph, pw);
    if (alt.pages < layout.pages) layout = alt;
  }

  const bgc = opts.background ?? [255, 255, 255];
  const pages: RgbaImage[] = [];
  for (let p = 0; p < layout.pages; p++) {
    const page: RgbaImage = {
      width: layout.pageW,
      height: layout.pageH,
      data: new Uint8ClampedArray(layout.pageW * layout.pageH * 4),
    };
    fillRgba(page.data, [bgc[0], bgc[1], bgc[2], 255]);
    pages.push(page);
  }
  const wmText = opts.watermark?.trim();
  const wmMask =
    wmText && text ? text(wmText, Math.max(8, Math.round(mmToPx(opts.watermarkSizeMm ?? 4.5, dpi)))) : null;
  const wmOpts: WatermarkOptions = { opacity: opts.watermarkOpacity, color: opts.watermarkColor, angle: opts.watermarkAngle };
  const placements: CopyPlacement[] = [];
  for (const pl of layout.placements) {
    const { block: b } = pl;
    const it = items[b.item];
    let src = opts.filter ? opts.filter(it.image) : it.image;
    if (b.rotated) src = rotate(src, 90);
    const rect: Rect = { x: pl.x, y: pl.y, width: b.w, height: b.h };
    // Exact size: stretch a slightly-off crop; fit (contain) a clearly different aspect.
    const target = b.w / b.h;
    const aspect = src.width / src.height;
    const mismatch = Math.abs(aspect / target - 1);
    let dst = rect;
    if (mismatch > tol) {
      const s = Math.min(b.w / src.width, b.h / src.height);
      const w = Math.max(1, Math.round(src.width * s));
      const h = Math.max(1, Math.round(src.height * s));
      dst = { x: rect.x + Math.floor((b.w - w) / 2), y: rect.y + Math.floor((b.h - h) / 2), width: w, height: h };
      warnings.push({
        item: b.item,
        code: "aspect",
        message: `image aspect ${aspect.toFixed(3)} differs ${(mismatch * 100).toFixed(1)} % from the document's ${target.toFixed(3)}; fitted inside the true-size frame — crop the image to the document edges`,
      });
    }
    const scaled = resampleRect(src, 0, 0, src.width, src.height, dst.width, dst.height);
    const pd = pages[pl.page].data;
    const sd = scaled.data;
    const PW = layout.pageW;
    // Rounded corners (px at the placed scale), only when the image fills the exact-size frame.
    const radius = dst === rect ? Math.min((sizes[b.item].rMm / b.wMm) * b.w, b.w / 2, b.h / 2) : 0;
    for (let y = 0; y < dst.height; y++) {
      const py = dst.y + y;
      if (py < 0 || py >= layout.pageH) continue;
      const cy = radius > 0 ? (y + 0.5 < radius ? radius : y + 0.5 > dst.height - radius ? dst.height - radius : -1) : -1;
      for (let x = 0; x < dst.width; x++) {
        const qx = dst.x + x;
        if (qx < 0 || qx >= PW) continue;
        const p = (py * PW + qx) * 4;
        const q = (y * dst.width + x) * 4;
        let a = sd[q + 3] / 255;
        if (cy >= 0) {
          const cx = x + 0.5 < radius ? radius : x + 0.5 > dst.width - radius ? dst.width - radius : -1;
          // Inside a corner square: coverage of the pixel by the arc (1 px anti-aliasing).
          if (cx >= 0) a *= clamp(radius - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5, 0, 1);
        }
        pd[p] = sd[q] * a + pd[p] * (1 - a);
        pd[p + 1] = sd[q + 1] * a + pd[p + 1] * (1 - a);
        pd[p + 2] = sd[q + 2] * a + pd[p + 2] * (1 - a);
      }
    }
    if (opts.border) strokeRect(pages[pl.page], rect, [190, 190, 190], Math.max(1, Math.round(mmToPx(opts.borderMm ?? 0.2, dpi))));
    if (wmMask && (opts.watermarkScope ?? "items") === "items") tileWatermark(pages[pl.page], rect, wmMask, wmOpts);
    let labelRect: Rect | undefined;
    if (it.label && text && b.lh) {
      labelRect = { x: rect.x, y: rect.y + rect.height + Math.round(labelPx * 0.4), width: rect.width, height: labelPx };
      const glyphs = text(it.label, labelPx);
      if (glyphs && glyphs.width > 0 && glyphs.height > 0) drawCaption(pages[pl.page], glyphs, labelRect);
    }
    const sourceDpi = Math.min(src.width / (b.wMm / 25.4), src.height / (b.hMm / 25.4));
    if (b.scaled) {
      warnings.push({
        item: b.item,
        code: "too_large",
        message: `${b.wMm.toFixed(1)} × ${b.hMm.toFixed(1)} mm doesn't fit the printable area; scaled down — this copy is NOT true size`,
      });
    } else if (sourceDpi < 0.9 * dpi) {
      warnings.push({
        item: b.item,
        code: "upscaled",
        message: `the image has only ${Math.round(sourceDpi)} dpi at true size (page ${dpi} dpi): the copy is enlarged and may look soft — capture closer or at a higher resolution`,
      });
    }
    placements.push({
      item: b.item,
      page: pl.page,
      rect,
      labelRect,
      rotated: b.rotated,
      widthMm: b.wMm,
      heightMm: b.hMm,
      sourceDpi: Math.round(sourceDpi * 10) / 10,
    });
  }
  if (wmMask && opts.watermarkScope === "page") {
    for (const page of pages) tileWatermark(page, { x: 0, y: 0, width: page.width, height: page.height }, wmMask, wmOpts);
  }
  placements.sort((a, b) => a.item - b.item);
  return { dpi, page: { width: layout.pageW, height: layout.pageH }, pages, placements, warnings };
}

// ---------------------------------------------------------------------------------------------
// Card side
// ---------------------------------------------------------------------------------------------

export interface CardSideResult {
  side: "front" | "back" | "unknown";
  /** 0..1. */
  confidence: number;
  /** Signed evidence (> 0 → front). */
  score: number;
  features: {
    /** Skin fraction of the best portrait-shaped window (a face photo). */
    photo: number;
    /** Fraction of small dark text strokes. */
    text: number;
    /** Fraction of flat (no detail) cells. */
    blank: number;
    /** Strongly coloured (red / gold) compact region — an emblem or seal. */
    emblem: number;
    /**
     * Thick, sharp-edged dark print (hair, clothes) in the best portrait-sized window: the photo
     * when colour filters, glare or a drawn portrait defeat the skin test.
     */
    portrait: number;
    /**
     * Widest empty band across the card between printed rows (fraction of the card's short side;
     * 0 when there are fewer than two rows). The 国徽面 leaves ≈ 0.2–0.3 between the title block and
     * the 签发机关 / 有效期限 lines; the 人像面's rows (and photo) leave ≲ 0.12.
     */
    gap: number;
    /** Printed rows (text lines; a visible photo or emblem joins the rows beside it into one). */
    rows: number;
  };
}

/**
 * Front or back of an ID-style card (人像面 / 国徽面), from a perspective-corrected card image
 * (the plain warp or a filtered one; upside down is fine). Front: a portrait photo — skin-tone
 * window, or thick sharp-edged dark print (hair, clothes) in a head-and-shoulders window — and
 * evenly spaced rows; back: an emblem (red / gold) and a wide empty band between the title block
 * and the bottom lines. A portrait washed out completely (glare, harsh filter) leaves only the
 * layout, which gives "unknown" rather than a guess. Pass `faces` from an injected face detector
 * for a near-certain answer. Cards without a photo (bank cards) usually come back "unknown".
 */
export function classifyCardSide(img: RgbaImage, opts: { faces?: FaceBox[] } = {}): CardSideResult {
  assertImage(img, "classifyCardSide");
  const small = fastDownscale(img, 360).image;
  const W = small.width;
  const H = small.height;
  const n = W * H;
  const S = Math.min(W, H);
  const L = Math.max(W, H);
  const landscape = W >= H;
  // White-balance / flat-field by the card's own background, so warm or dim light doesn't turn
  // the whole card "skin" or "dark".
  const bg = estimatePaperBackground(small);
  const d = new Uint8ClampedArray(n * 4);
  forEachBackgroundRow(bg, (y, R, G, B) => {
    for (let x = 0, p = y * W * 4; x < W; x++, p += 4) {
      d[p] = (small.data[p] * 255) / Math.max(1, R[x]);
      d[p + 1] = (small.data[p + 1] * 255) / Math.max(1, G[x]);
      d[p + 2] = (small.data[p + 2] * 255) / Math.max(1, B[x]);
    }
  });
  // Skin and strong red / gold.
  const skin = new Uint8Array(n);
  const vivid = new Uint8Array(n);
  const luma = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
    const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
    if (cr > 45 && r > 120) vivid[i] = 1; // red
    else if (cb < -45 && r > 150 && g > 110) vivid[i] = 1; // gold / yellow
    // Skin, but not the pale pink of a "SPECIMEN" overprint or a light tint (cb ≤ −10, not near-white).
    else if (isSkin(r, g, b) && cb <= -10 && luma[i] < 236) skin[i] = 1;
  }
  // Portrait-photo window: ~ 0.5 of the short side tall, 0.75 aspect (turned with the card);
  // max skin fraction over positions.
  const pa = Math.max(4, Math.round(0.5 * S));
  const pb = Math.max(3, Math.round(0.75 * pa));
  const wh = landscape ? pa : pb;
  const ww = landscape ? pb : pa;
  const integ = (m: Uint8Array) => {
    const s = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let row = 0;
      for (let x = 0; x < W; x++) {
        row += m[y * W + x];
        s[(y + 1) * (W + 1) + x + 1] = s[y * (W + 1) + x + 1] + row;
      }
    }
    return (x0: number, y0: number, x1: number, y1: number) =>
      s[y1 * (W + 1) + x1] - s[y0 * (W + 1) + x1] - s[y1 * (W + 1) + x0] + s[y0 * (W + 1) + x0];
  };
  const skinSum = integ(skin);
  const vividSum = integ(vivid);
  // Thick dark print with sharp edges: dark (not red / gold) areas that survive an opening wider
  // than any text stroke, bounded by real edges in the unnormalised image (glare fall-off and a
  // background estimate that lags behind it make smooth "dark" regions), not touching the card's
  // border (rounded corners, desk) and not spanning the card (a magnetic stripe).
  const dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) dark[i] = luma[i] < 160 && !vivid[i] ? 1 : 0;
  const thick = openMask(dark, W, H, Math.max(2, Math.round(0.02 * S)));
  const comps = labelComponents(thick, W, H, false);
  const edgeSum = new Float64Array(comps.count + 1);
  const edgeCnt = new Int32Array(comps.count + 1);
  const rawY = (p: number) => 0.299 * small.data[p] + 0.587 * small.data[p + 1] + 0.114 * small.data[p + 2];
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      const i = y * W + x;
      const l = comps.labels[i];
      if (!l || (thick[i - 1] && thick[i + 1] && thick[i - W] && thick[i + W])) continue;
      const p = i * 4;
      const gx = Math.abs(rawY(p + 8) - rawY(p - 8));
      const gy = Math.abs(rawY(p + 8 * W) - rawY(p - 8 * W));
      edgeSum[l] += gx > gy ? gx : gy;
      edgeCnt[l]++;
    }
  }
  const keep = new Uint8Array(comps.count + 1);
  for (let l = 1; l <= comps.count; l++) {
    const bw = comps.maxX[l] - comps.minX[l] + 1;
    const bh = comps.maxY[l] - comps.minY[l] + 1;
    const border = comps.minX[l] === 0 || comps.minY[l] === 0 || comps.maxX[l] === W - 1 || comps.maxY[l] === H - 1;
    keep[l] = !border && (landscape ? bw : bh) <= 0.5 * L && edgeCnt[l] > 0 && edgeSum[l] / edgeCnt[l] >= 18 ? 1 : 0;
  }
  const mass = new Uint8Array(n);
  for (let i = 0; i < n; i++) mass[i] = keep[comps.labels[i]];
  const massSum = integ(mass);
  let photo = 0;
  let portrait = 0;
  let emblem = 0;
  const step = Math.max(1, Math.round(pa / 8));
  for (let y = 0; y + wh <= H; y += step) {
    for (let x = 0; x + ww <= W; x += step) {
      photo = Math.max(photo, skinSum(x, y, x + ww, y + wh) / (ww * wh));
      portrait = Math.max(portrait, massSum(x, y, x + ww, y + wh) / (ww * wh));
    }
  }
  const es = Math.max(3, Math.round(0.35 * S));
  for (let y = 0; y + es <= H; y += step) {
    for (let x = 0; x + es <= W; x += step) emblem = Math.max(emblem, vividSum(x, y, x + es, y + es) / (es * es));
  }
  // Text strokes: darker than the 9×9 local mean by > 40, in a light neighbourhood.
  let textPx = 0;
  const r = 4;
  const lsum = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += luma[y * W + x];
      lsum[(y + 1) * (W + 1) + x + 1] = lsum[y * (W + 1) + x + 1] + row;
    }
  }
  const mean = (x: number, y: number) => {
    const x0 = Math.max(0, x - r);
    const y0 = Math.max(0, y - r);
    const x1 = Math.min(W, x + r + 1);
    const y1 = Math.min(H, y + r + 1);
    return (
      (lsum[y1 * (W + 1) + x1] - lsum[y0 * (W + 1) + x1] - lsum[y1 * (W + 1) + x0] + lsum[y0 * (W + 1) + x0]) /
      ((x1 - x0) * (y1 - y0))
    );
  };
  // Printed content per row across the card (rows run along the long side): text strokes,
  // thick print and red / gold.
  const prof = new Float64Array(S);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const m = mean(x, y);
      const t = m > 110 && m - luma[i] > 40 && !skin[i];
      if (t) textPx++;
      if ((t && !thick[i]) || mass[i] || vivid[i]) prof[landscape ? y : x]++;
    }
  }
  const text = textPx / n;
  const { gap, rows } = rowLayout(prof, L);
  // Flat cells: 8 × 5 grid, luma std < 7.
  let flat = 0;
  const gx = 8;
  const gy = 5;
  for (let cy = 0; cy < gy; cy++) {
    for (let cx = 0; cx < gx; cx++) {
      const x0 = Math.floor((cx * W) / gx);
      const x1 = Math.floor(((cx + 1) * W) / gx);
      const y0 = Math.floor((cy * H) / gy);
      const y1 = Math.floor(((cy + 1) * H) / gy);
      let s = 0;
      let s2 = 0;
      let c = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const v = luma[y * W + x];
          s += v;
          s2 += v * v;
          c++;
        }
      }
      if (c && Math.sqrt(Math.max(0, s2 / c - (s / c) ** 2)) < 7) flat++;
    }
  }
  const blank = flat / (gx * gy);
  const features = { photo, text, blank, emblem, portrait, gap, rows };
  const faces = (opts.faces ?? []).filter((f) => f.confidence >= 0.5);
  if (faces.length) return { side: "front", confidence: 0.97, score: 5, features };
  // Text density and flat cells are reported but not scored: glare and filters flatten whole
  // regions and wash out print, which made a front with a washed-out photo look like a back.
  let score = 0;
  score += photo >= 0.3 ? 2.5 : photo >= 0.15 ? 1.2 : 0;
  score += portrait >= 0.12 ? 1.5 : portrait >= 0.06 ? 0.8 : 0;
  if (photo < 0.04 && portrait < 0.03) score -= 0.5;
  // Layout: five or more printed rows are the 人像面's field list (姓名 … 公民身份号码), which also
  // explains a wide gap left by a washed-out photo; otherwise a wide gap is the 国徽面's split
  // between the title block and the 签发机关 / 有效期限 lines.
  if (rows >= 5) score += 1.5;
  else if (gap > 0) score += clamp((0.15 - gap) * 15, -1.5, 1);
  score -= emblem >= 0.12 ? 2 : emblem >= 0.05 ? 0.8 : 0;
  // No positive evidence for either side (no photo, no emblem, hardly any print): a blank card,
  // a plain surface or a failed crop — don't guess.
  const evidence = photo >= 0.04 || portrait >= 0.06 || emblem >= 0.05 || text >= 0.01 || gap > 0;
  const confidence = clamp(Math.abs(score) / 3, 0, 0.9);
  const side = !evidence || Math.abs(score) < 0.75 ? "unknown" : score > 0 ? "front" : "back";
  return { side, confidence: side === "unknown" ? Math.min(confidence, 0.25) : confidence, score, features };
}

/** How far a card's outline may be off its shape (width : height). */
const CARD_SHAPE_TOLERANCE = 0.035;
/** Print on a card runs along its long side (`printAlong`: 98 of 100 real cards 0.46 and more, half of them over 0.8; till slips mostly under 0.35). */
const CARD_PRINT = 0.45;
/** Where only a spot speaks for a card that other papers have as well: warm light makes skin of any paper, and a red stamp is a small emblem (real cards 0.77 and more). */
const CARD_PRINT_UNSURE = 0.75;
/** A card is printed all over (a sixth of its parts and more, unless they are blurred away). A stamp on a faded slip is a few parts, slanted any way. */
const CARD_PRINTED = 0.12;

/**
 * An identity card, a driving licence and the like: in the shape of a bank card, with a portrait or an
 * emblem on it. To looks and fixes it is a photograph (`AutoFilterOptions.photo`): taken for a page, its
 * tinted pattern would be paper to be whitened, and the portrait on it a drawing in hard black. A receipt
 * of that shape in coloured light has "skin", too, but its lines run across.
 */
export function isIdCard(img: RgbaImage): boolean {
  assertImage(img, "isIdCard");
  const { widthMm, heightMm } = DOCUMENT_SIZES_MM.id1;
  const shape = Math.max(img.width, img.height) / Math.min(img.width, img.height);
  if (Math.abs((shape * heightMm) / widthMm - 1) > CARD_SHAPE_TOLERANCE) return false;
  const { photo, portrait, emblem } = classifyCardSide(img).features;
  const sure = portrait >= 0.1 || emblem >= 0.2;
  if (!sure && photo < 0.15 && emblem < 0.12) return false;
  const { along, printed } = printAlong(img);
  return along >= (sure ? CARD_PRINT : CARD_PRINT_UNSURE) && (portrait >= 0.1 || printed >= CARD_PRINTED);
}

/** Size (px at 400) of the parts of a card the direction of the print is asked in: two or three lines. */
const PRINT_BLOCK = 28;

/**
 * `along`: the share of the print, 0..1, whose lines run along the long side; `printed`: the share of the paper that has
 * lines at all. Lines of print are dark rows between light ones. It is asked in one small part after the other: the name
 * of the shop down the side of a till slip is large and black, but only a few parts of many.
 */
function printAlong(img: RgbaImage): { along: number; printed: number } {
  const { image } = fastDownscale(img, 400);
  const { width: w, height: h } = image;
  const Y = luma8(image.data, w * h);
  const light = dilate8(dilate8(Y, w, h, 4), w, h, 4, true);
  const ink = Float32Array.from(Y, (v, i) => Math.max(0, 0.92 - v / Math.max(1, light[i])));
  const [rows, columns] = [new Float64Array(PRINT_BLOCK), new Float64Array(PRINT_BLOCK)];
  const uneven = (sums: Float64Array, mean: number): number => sums.reduce((n, v) => n + (v - mean) ** 2, 0);
  let [flat, upright, parts] = [0, 0, 0];
  for (let top = 0; top + PRINT_BLOCK <= h; top += PRINT_BLOCK / 2) {
    for (let left = 0; left + PRINT_BLOCK <= w; left += PRINT_BLOCK / 2) {
      parts++;
      rows.fill(0);
      columns.fill(0);
      let sum = 0;
      for (let y = 0; y < PRINT_BLOCK; y++) {
        for (let x = 0, i = (top + y) * w + left; x < PRINT_BLOCK; x++, i++) {
          rows[y] += ink[i];
          columns[x] += ink[i];
        }
        sum += rows[y];
      }
      if (sum < 0.02 * PRINT_BLOCK * PRINT_BLOCK) continue;
      const [r, c] = [uneven(rows, sum / PRINT_BLOCK), uneven(columns, sum / PRINT_BLOCK)];
      if (r > 1.4 * c) flat++;
      else if (c > 1.4 * r) upright++;
    }
  }
  const lines = flat + upright;
  return { along: (w >= h ? flat : upright) / Math.max(1, lines), printed: lines / Math.max(1, parts) };
}

/**
 * Widest run of empty rows between printed rows, as a fraction of the profile length (the card's
 * short side; 0 with fewer than two printed rows), and the number of printed rows. A row is
 * printed when its (3-row smoothed) content reaches 1.5 % of the row length; the outer 4 % (card
 * edge, rounded corners) is ignored.
 */
function rowLayout(prof: Float64Array, rowLen: number): { gap: number; rows: number } {
  const S = prof.length;
  const thr = Math.max(3, 0.015 * rowLen);
  const lo = Math.ceil(0.04 * S);
  const hi = Math.floor(0.96 * S);
  const join = Math.max(1, Math.round(0.02 * S));
  const minRow = Math.max(2, Math.round(0.025 * S));
  let last = -1;
  let best = 0;
  let rows = 0;
  let start = -1;
  for (let y = lo; y < hi; y++) {
    const v = (prof[y - 1] + prof[y] + prof[y + 1]) / 3;
    if (v < thr) continue;
    if (last >= 0 && y - last - 1 > best) best = y - last - 1;
    // Rows: printed runs (gaps under 2 % joined) at least 2.5 % of the short side tall.
    if (start < 0 || y - last > join) {
      if (start >= 0 && last - start + 1 >= minRow) rows++;
      start = y;
    }
    last = y;
  }
  if (start >= 0 && last - start + 1 >= minRow) rows++;
  return { gap: best / S, rows };
}

/** Order two card images as [front, back] (`swapped` when the inputs were back, front). */
export function orderCardSides(
  a: RgbaImage,
  b: RgbaImage,
  opts: { facesA?: FaceBox[]; facesB?: FaceBox[] } = {},
): { front: RgbaImage; back: RgbaImage; swapped: boolean; confidence: number } {
  const ra = classifyCardSide(a, { faces: opts.facesA });
  const rb = classifyCardSide(b, { faces: opts.facesB });
  const swapped = rb.score > ra.score;
  const confidence = clamp(Math.abs(ra.score - rb.score) / 4, 0, 0.97);
  return swapped ? { front: b, back: a, swapped, confidence } : { front: a, back: b, swapped, confidence };
}
