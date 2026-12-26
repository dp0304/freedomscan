/**
 * Everyday paperwork (請假單, 借據, 委託書…): typeset pages, and the same content as blocks for Word.
 * Wording and drawing are separate: `compose.ts` says what is in a document, `layout.ts` how it looks.
 */
import { fillBox, rule, strokeBox } from "../kit/draw.ts";
import { type Item, paintColumn, settle } from "../kit/flow.ts";
import { mmPage, paperSize, sheetOf } from "../kit/sheet.ts";
import { put, type } from "../kit/type.ts";
import type { Ctx, DocBlock, DocumentContent, DocumentId, DocumentOptions, Lang, Millimetres, Sheet } from "../types.ts";
import { composeDocument, type Era, reader, receiptText } from "./compose.ts";
import { itemsOf, type Look } from "./layout.ts";
import { modelOf } from "./model.ts";
import { paintReceipt } from "./receipt.ts";

export { amountInFigures, amountInWords } from "./words.ts";

interface Style {
  look: Look;
  /** Top, right, bottom, left. */
  margin: readonly [number, number, number, number];
  /** Behind the text of every page. */
  ground?: (ctx: Ctx, page: Millimetres) => void;
  /** Most air a short text gets, see `settle`. */
  spread?: number;
}

const FORM: Look = { face: "sans", size: 3.75, lineHeight: 1.62, ink: "#182230", accent: "#2A5BD7", tint: "#EFF3FA", line: "#A9B4C6", title: { size: 9, tracking: 0.42, align: "center" }, gap: 1.55 };
const LETTER: Look = { face: "serif", size: 4.5, lineHeight: 2, ink: "#15181F", accent: "#8A2B22", tint: "#F6F2EC", line: "#B9B2A6", title: { size: 11.4, tracking: 0.6, align: "center" }, gap: 1.5 };

function styleOf(id: DocumentId, lang: Lang): Style {
  const en = lang === "en";
  // Iowan / Palatino carry English letters better than Times; they are larger on the body too.
  const letter: Look = en ? { ...LETTER, face: "book", size: 4.05, lineHeight: 1.68, title: { ...LETTER.title, size: 10, tracking: 0.02 } } : LETTER;
  const form: Look = en ? { ...FORM, size: 3.6, lineHeight: 1.55, title: { ...FORM.title, tracking: 0 } } : FORM;
  switch (id) {
    case "doc-leave-request":
      return { look: form, margin: [26, 21, 22, 21], spread: 1.35 };
    case "doc-handover":
      return { look: { ...form, accent: "#0F766E", tint: "#EDF6F4", line: "#A5B8B4" }, margin: [24, 20, 20, 20], spread: 1.5 };
    case "doc-minutes":
      return { look: { ...form, accent: "#3B4BC8", tint: "#F0F2FB", title: { size: en ? 8.2 : 7.9, tracking: 0.04, align: "left" } }, margin: [22, 21, 20, 21], ground: minutesGround, spread: 1.4 };
    case "doc-employment":
      return { look: { ...letter, accent: "#1F3D73", tint: "#F2F5FA" }, margin: [46, 34, 54, 34], ground: certificateGround, spread: 1.75 };
    default:
      return { look: letter, margin: [33, 28, 26, 28], spread: 1.45 };
  }
}

/** Coloured edge: minutes are read on a screen as often as on paper. */
function minutesGround(ctx: Ctx, page: Millimetres): void {
  fillBox(ctx, { x: 0, y: 0, w: page.widthMm, h: 3.6 }, "#3B4BC8");
}

/** Certificate frame: a strong line, a fine one, and stepped corners. */
function certificateGround(ctx: Ctx, page: Millimetres): void {
  const c = "#1F3D73";
  const [w, h] = [page.widthMm, page.heightMm];
  const m = 13;
  strokeBox(ctx, { x: m, y: m, w: w - m * 2, h: h - m * 2 }, c, 0.7);
  const i = m + 2.6;
  const n = 7;
  ctx.strokeStyle = c;
  ctx.lineWidth = 0.22;
  ctx.beginPath();
  ctx.moveTo(i + n, i);
  ctx.lineTo(w - i - n, i);
  ctx.lineTo(w - i - n, i + n);
  ctx.lineTo(w - i, i + n);
  ctx.lineTo(w - i, h - i - n);
  ctx.lineTo(w - i - n, h - i - n);
  ctx.lineTo(w - i - n, h - i);
  ctx.lineTo(i + n, h - i);
  ctx.lineTo(i + n, h - i - n);
  ctx.lineTo(i, h - i - n);
  ctx.lineTo(i, i + n);
  ctx.lineTo(i + n, i + n);
  ctx.closePath();
  ctx.stroke();
  for (const [x, y] of [[i, i], [w - i - n, i], [i, h - i - n], [w - i - n, h - i - n]] as const) {
    strokeBox(ctx, { x: x + 1.2, y: y + 1.2, w: n - 2.4, h: n - 2.4 }, c, 0.22);
    ctx.save();
    ctx.translate(x + n / 2, y + n / 2);
    ctx.rotate(Math.PI / 4);
    fillBox(ctx, { x: -1, y: -1, w: 2, h: 2 }, c);
    ctx.restore();
  }
}

/** Address block at the bottom of a certificate. */
function paintFoot(ctx: Ctx, page: Millimetres, lines: readonly string[], lang: Lang): void {
  const blocks = lines.map((l) => type(l, { face: lang === "en" ? "book" : "serif", size: 3.3, lang, maxWidth: page.widthMm - 70, maxLines: 1, breaks: "fill", align: "center", tracking: lang === "en" ? 0 : 0.03 }));
  const h = blocks.reduce((a, b) => a + b.h, 0) + 2.1 * (blocks.length - 1);
  let y = page.heightMm - 27 - h;
  rule(ctx, page.widthMm / 2 - 32, y - 5, page.widthMm / 2 + 32, y - 5, "#1F3D73", 0.2);
  for (const b of blocks) y = put(ctx, b, page.widthMm / 2, y, "#475467", { anchor: "center" }) + 2.1;
}

export function documentPages(template: DocumentId, content: DocumentContent, options: DocumentOptions = {}): Sheet[] {
  const lang = options.lang ?? "zh-Hant";
  const size = paperSize(options.paper ?? "a4", "portrait");
  const dpi = options.dpi ?? 200;
  const read = reader(content, lang, (options.era ?? "ad") as Era);
  if (template === "doc-receipt") {
    const { canvas, ctx } = mmPage(size, dpi);
    paintReceipt(ctx, size, receiptText(read), lang, options.signature ?? null);
    return [sheetOf(canvas, size, 0, 1)];
  }
  const parts = composeDocument(template, read);
  const { look, margin, ground, spread } = styleOf(template, lang);
  const [top, right, bottom, left] = margin;
  const width = size.widthMm - left - right;
  const make = (k: number): Item[] => itemsOf(parts, { lang, width, look: { ...look, size: look.size * k, title: { ...look.title, size: look.title.size * k } }, signature: options.signature ?? null, seal: options.seal ?? null });
  const { columns } = settle(make, () => size.heightMm - top - bottom, { spread: spread ?? 1.5 });
  return columns.map((column, i) => {
    const { canvas, ctx } = mmPage(size, dpi);
    ground?.(ctx, size);
    paintColumn(ctx, column, left, top);
    const foot = parts.find((q) => q.kind === "foot");
    if (foot && i === columns.length - 1) paintFoot(ctx, size, foot.lines, lang);
    if (columns.length > 1) {
      const n = type(`${i + 1} / ${columns.length}`, { face: "sans", size: 2.9, lang, tracking: 0.04 });
      put(ctx, n, size.widthMm / 2, size.heightMm - Math.min(bottom * 0.55, 13), "#667085", { anchor: "center" });
      if (template !== "doc-employment") rule(ctx, size.widthMm / 2 - 14, size.heightMm - Math.min(bottom * 0.55, 13) - 2.6, size.widthMm / 2 + 14, size.heightMm - Math.min(bottom * 0.55, 13) - 2.6, "#D0D5DD", 0.2);
    }
    return sheetOf(canvas, size, i, columns.length);
  });
}

export function documentModel(template: DocumentId, content: DocumentContent, options: { lang?: Lang; era?: Era } = {}): DocBlock[] {
  const lang = options.lang ?? "zh-Hant";
  return modelOf(composeDocument(template, reader(content, lang, options.era ?? "ad")), lang);
}
