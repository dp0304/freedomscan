/** Print sheet of ID photos: exact sizes, cut marks, a scale to check the print with. */
import { planPrintSheet, type PrintSheet } from "@freedomscan/imaging";
import { coverRect, drawPicture } from "../kit/canvas.ts";
import { alpha } from "../kit/color.ts";
import { mmPage, paperSize, sheetOf } from "../kit/sheet.ts";
import { put, type } from "../kit/type.ts";
import { pick } from "../registry/slots.ts";
import type { Box, Ctx, IdPhotoSize, IdSheetOptions, Lang, Millimetres, Picture, Sheet } from "../types.ts";

/** Photos of one size in rows and columns. */
interface Block {
  size: number;
  cols: number;
  rows: number;
  /** Left top photo, mm. */
  x: number;
  y: number;
  w: number;
  h: number;
  gap: number;
}

export interface IdSheetPlan extends Millimetres {
  blocks: Block[];
  /** Free space below the photos. */
  bottom: number;
}

/** Sheets `planPrintSheet` of the imaging package knows; other papers are laid out by the same rule here. */
const KNOWN: Partial<Record<string, PrintSheet>> = { "4x6": "4x6", "5x7": "5x7", "3.5x5": "5in" };
const GAPS = [3, 2, 1, 0] as const;

export function planIdSheet(sizes: readonly IdPhotoSize[], options: Pick<IdSheetOptions, "paper" | "gapMm"> = {}): IdSheetPlan {
  const paper = options.paper ?? "4x6";
  const known = typeof paper === "string" ? KNOWN[paper] : undefined;
  if (sizes.length === 1 && known) {
    const s = sizes[0] as IdPhotoSize;
    // One pixel is 0.01 mm then: exact enough.
    const dpi = 2540;
    const mm = (px: number) => (px / dpi) * 25.4;
    const plan = planPrintSheet({ widthMm: s.widthMm, heightMm: s.heightMm } as Parameters<typeof planPrintSheet>[0], { sheet: known, dpi, ...(options.gapMm !== undefined ? { gapMm: options.gapMm } : {}) });
    const p = paperSize(paper, plan.rotated ? "landscape" : "portrait");
    // Faces stay upright: where the plan turns the photos, turn the sheet.
    const w = mm(plan.photo.width);
    const h = mm(plan.photo.height);
    const gap = mm(plan.gapPx);
    const xs = new Set(plan.cells.map((c) => c.x)).size;
    const ys = new Set(plan.cells.map((c) => c.y)).size;
    const [cols, rows] = plan.rotated ? [ys, xs] : [xs, ys];
    return settle([{ size: 0, cols, rows, x: 0, y: 0, w, h, gap }], p);
  }
  const turned = typeof paper === "object" ? [paperSize(paper)] : [paperSize(paper, "portrait"), paperSize(paper, "landscape")];
  let best: { plan: IdSheetPlan; score: number } | null = null;
  for (const p of turned) {
    for (const gap of options.gapMm !== undefined ? [Math.max(0, options.gapMm)] : GAPS) {
      const blocks = shelves(sizes, p, gap);
      if (!blocks) continue;
      const area = blocks.reduce((s, b) => s + b.cols * b.rows * b.w * b.h, 0);
      const score = area + gap * 6 + (p.widthMm < p.heightMm ? 1 : 0);
      if (!best || score > best.score) best = { plan: settle(blocks, p), score };
    }
  }
  if (best) return best.plan;
  // Larger than the paper: one copy, as large as fits.
  const p = turned[0] as Millimetres;
  const s = sizes[0] ?? { widthMm: 35, heightMm: 45 };
  const k = Math.min(1, p.widthMm / s.widthMm, p.heightMm / s.heightMm);
  return settle([{ size: 0, cols: 1, rows: 1, x: 0, y: 0, w: s.widthMm * k, h: s.heightMm * k, gap: 0 }], p);
}

/** Full rows of every size, one below the other; null when a size doesn't fit at all. */
function shelves(sizes: readonly IdPhotoSize[], p: Millimetres, gap: number): Block[] | null {
  const margin = Math.max(gap, p.widthMm > 180 ? 6 : 0);
  const fit = (room: number, size: number) => Math.floor((room - margin * 2 + gap) / (size + gap) + 1e-6);
  const blocks = sizes.map((s, size): Block => ({ size, cols: fit(p.widthMm, s.widthMm), rows: 1, x: 0, y: 0, w: s.widthMm, h: s.heightMm, gap }));
  if (blocks.some((b) => b.cols < 1)) return null;
  // Different sizes are cut apart first: a little more air between them.
  const between = blocks.length > 1 ? Math.max(gap, 2) : 0;
  const used = () => blocks.reduce((s, b) => s + b.rows * b.h + (b.rows - 1) * gap, 0) + between * (blocks.length - 1);
  if (used() > p.heightMm - margin * 2 + 1e-6) return null;
  for (let grown = true; grown; ) {
    grown = false;
    for (const b of blocks) {
      b.rows++;
      if (used() <= p.heightMm - margin * 2 + 1e-6) grown = true;
      else b.rows--;
    }
  }
  return blocks;
}

/** Centre the blocks on the paper. */
function settle(blocks: Block[], p: Millimetres): IdSheetPlan {
  const between = blocks.length > 1 ? Math.max((blocks[0] as Block).gap, 2) : 0;
  const height = (b: Block) => b.rows * b.h + (b.rows - 1) * b.gap;
  const total = blocks.reduce((s, b) => s + height(b), 0) + between * (blocks.length - 1);
  let y = (p.heightMm - total) / 2;
  for (const b of blocks) {
    b.x = (p.widthMm - (b.cols * b.w + (b.cols - 1) * b.gap)) / 2;
    b.y = y;
    y += height(b) + between;
  }
  return { ...p, blocks, bottom: y - between };
}

export const cellsOf = (b: Block): Box[] => Array.from({ length: b.cols * b.rows }, (_, i) => ({ x: b.x + (i % b.cols) * (b.w + b.gap), y: b.y + Math.floor(i / b.cols) * (b.h + b.gap), w: b.w, h: b.h }));

export function idSheet(photos: Picture | readonly Picture[], size: IdPhotoSize | readonly IdPhotoSize[], options: IdSheetOptions = {}): Sheet {
  const pictures = Array.isArray(photos) ? (photos as readonly Picture[]) : [photos as Picture];
  const sizes = Array.isArray(size) ? (size as readonly IdPhotoSize[]) : [size as IdPhotoSize];
  if (pictures.length === 0 || sizes.length === 0) throw new RangeError("@freedomscan/studio: idSheet needs a photo and a size");
  const plan = planIdSheet(sizes, options);
  const { canvas, ctx } = mmPage(plan, options.dpi ?? 300);
  const marks = options.cutMarks ?? "corners";
  for (const b of plan.blocks) {
    const cells = cellsOf(b);
    cells.forEach((c, i) => {
      // One size, several people: whole rows for each as far as possible. Several sizes: one picture each.
      const p = sizes.length > 1 ? pictures[b.size % pictures.length] : pictures[Math.floor((i * pictures.length) / cells.length)];
      ctx.save();
      ctx.beginPath();
      ctx.rect(c.x, c.y, c.w, c.h);
      ctx.clip();
      drawPicture(ctx, p as Picture, coverRect(p as Picture, c));
      ctx.restore();
      // White backgrounds need an edge to cut along.
      if (marks !== "none") {
        ctx.strokeStyle = "rgba(120,128,145,0.55)";
        ctx.lineWidth = 0.08;
        ctx.strokeRect(c.x, c.y, c.w, c.h);
      }
    });
    if (marks === "corners") cornerMarks(ctx, b);
    else if (marks === "lines") cutLines(ctx, b, plan);
  }
  if (options.caption !== false) caption(ctx, plan, sizes, options.lang ?? "zh-Hant");
  return sheetOf(canvas, plan, 0, 1);
}

const MARK = "#6B7384";

function edges(b: Block): { xs: number[]; ys: number[]; right: number; bottom: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let c = 0; c < b.cols; c++) xs.push(b.x + c * (b.w + b.gap), b.x + c * (b.w + b.gap) + b.w);
  for (let r = 0; r < b.rows; r++) ys.push(b.y + r * (b.h + b.gap), b.y + r * (b.h + b.gap) + b.h);
  return { xs, ys, right: xs[xs.length - 1] as number, bottom: ys[ys.length - 1] as number };
}

/** Ticks around the block and inside the gaps, never on a photo. */
function cornerMarks(ctx: Ctx, b: Block): void {
  const { xs, ys, right, bottom } = edges(b);
  const off = 0.5;
  const len = 1.9;
  ctx.save();
  ctx.strokeStyle = MARK;
  ctx.lineWidth = 0.12;
  ctx.beginPath();
  for (const x of xs) {
    ctx.moveTo(x, b.y - off);
    ctx.lineTo(x, b.y - off - len);
    ctx.moveTo(x, bottom + off);
    ctx.lineTo(x, bottom + off + len);
  }
  for (const y of ys) {
    ctx.moveTo(b.x - off, y);
    ctx.lineTo(b.x - off - len, y);
    ctx.moveTo(right + off, y);
    ctx.lineTo(right + off + len, y);
  }
  if (b.gap >= 1) {
    const g = b.gap * 0.18;
    for (let r = 0; r < b.rows - 1; r++) {
      const y = ys[r * 2 + 1] as number;
      for (const x of xs) {
        ctx.moveTo(x, y + g);
        ctx.lineTo(x, y + b.gap - g);
      }
    }
    for (let c = 0; c < b.cols - 1; c++) {
      const x = xs[c * 2 + 1] as number;
      for (const y of ys) {
        ctx.moveTo(x + g, y);
        ctx.lineTo(x + b.gap - g, y);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

/** Dashed lines from edge to edge of the paper. */
function cutLines(ctx: Ctx, b: Block, p: Millimetres): void {
  const { xs, ys } = edges(b);
  ctx.save();
  // Not over the faces.
  ctx.beginPath();
  ctx.rect(0, 0, p.widthMm, p.heightMm);
  if (b.gap > 0) for (const c of cellsOf(b)) ctx.rect(c.x + 0.05, c.y + 0.05, c.w - 0.1, c.h - 0.1);
  ctx.clip("evenodd");
  ctx.strokeStyle = MARK;
  ctx.lineWidth = 0.1;
  ctx.setLineDash([1.2, 0.8]);
  ctx.beginPath();
  const bottom = b.y + b.rows * b.h + (b.rows - 1) * b.gap;
  for (const x of xs) {
    ctx.moveTo(x, b.y - 3);
    ctx.lineTo(x, bottom + 3);
  }
  for (const y of ys) {
    ctx.moveTo(0, y);
    ctx.lineTo(p.widthMm, y);
  }
  ctx.stroke();
  ctx.restore();
}

/** Size, number, "print at 100 %" and a ruler; left out when the margin is too narrow. */
function caption(ctx: Ctx, plan: IdSheetPlan, sizes: readonly IdPhotoSize[], lang: Lang): void {
  const room = plan.heightMm - plan.bottom;
  const size = Math.min(2.5, (room - 2.6) * 0.62);
  if (size < 1.25) return;
  const n = (v: number) => String(Math.round(v * 10) / 10);
  const what = plan.blocks
    .map((b) => {
      const s = sizes[b.size] as IdPhotoSize;
      return `${n(s.widthMm)} × ${n(s.heightMm)} mm × ${b.cols * b.rows}`;
    })
    .join("　");
  const how = pick(lang, "請以實際大小（100%）列印", "请以实际大小（100%）打印", "Print at actual size (100%)");
  const first = plan.blocks[plan.blocks.length - 1] as Block;
  const y = plan.bottom + 2.6 + (room - 2.6 - size) * 0.42;
  const color = "#5A6376";
  const left = first.x;
  const right = first.x + first.cols * first.w + (first.cols - 1) * first.gap;
  const ruler = right - left > 92 ? 20 : 10;
  const t = type(`${what}　${how}`, { face: "sans", size, lang, maxLines: 1, maxWidth: right - left - ruler - 12, breaks: "fill" });
  put(ctx, t, left, y, color);
  // Ruler
  const label = type(`${ruler} mm`, { face: "sans", size: size * 0.9, lang: "en" });
  const x1 = right;
  const x0 = x1 - ruler;
  const base = y + size * 0.8;
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.12;
  ctx.beginPath();
  ctx.moveTo(x0, base);
  ctx.lineTo(x1, base);
  for (let i = 0; i <= ruler; i++) {
    const long = i % 10 === 0 ? 1 : i % 5 === 0 ? 0.7 : 0.4;
    ctx.moveTo(x0 + i, base);
    ctx.lineTo(x0 + i, base - size * 0.8 * long);
  }
  ctx.stroke();
  put(ctx, label, x0 - 1.2, y + size * 0.05, alpha(color, 0.9), { anchor: "right" });
}
