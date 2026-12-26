/**
 * All pages in one tall picture, as people send it in a chat.
 *
 * Canvases have limits (16 384 px a side, 16 777 216 px in all on iOS), so a long one comes in
 * parts. They are cut between two pages whenever that is possible, and joined end to end they
 * give the whole picture.
 */
import { contextOf, drawPicture, makeCanvas, withPicture } from "./kit/canvas.ts";
import { alpha, luminance } from "./kit/color.ts";
import { fillBox, noShadow, rule, shadow } from "./kit/draw.ts";
import { collect, MAX_PIXELS } from "./kit/sheet.ts";
import { put, type TypeBlock, typeFit } from "./kit/type.ts";
import type { Box, Lang, LongImageLook, LongImageOptions, LongImagePart, PictureSource, Size } from "./types.ts";

export interface LongImagePlan extends Size {
  /** Where each page lies in the whole picture, px. */
  pages: Box[];
  /** Pieces that fit on a canvas. */
  parts: { y: number; height: number }[];
  /** Height of the title block, 0 without one. */
  header: number;
  /** Top edge of the footer; `height` without one. */
  footerY: number;
}

const GAP: Record<LongImageLook, number> = { plain: 0, gap: 0.03, paper: 0.045 };
const PAPER = "#E9ECF2";

function usualWidth(sizes: readonly Size[]): number {
  const count = new Map<number, number>();
  for (const s of sizes) count.set(s.width, (count.get(s.width) ?? 0) + 1);
  let best = 1080;
  let n = 0;
  for (const [w, c] of count) if (c > n || (c === n && w > best)) [best, n] = [w, c];
  return Math.min(1440, Math.max(320, Math.round(best)));
}

export function planLongImage(sizes: readonly Size[], options: LongImageOptions = {}): LongImagePlan {
  return measure(sizes, options).plan;
}

interface Heading {
  title: TypeBlock | null;
  subtitle: TypeBlock | null;
}

function measure(sizes: readonly Size[], o: LongImageOptions): { plan: LongImagePlan; heading: Heading; look: LongImageLook } {
  const look = o.look ?? "plain";
  const width = Math.min(8192, Math.max(64, Math.round(o.width ?? usualWidth(sizes))));
  const side = look === "paper" ? width * 0.045 : 0;
  const numbered = o.pageNumbers === true && look !== "plain";
  const gap = Math.round(width * (o.gap ?? GAP[look])) + (numbered ? Math.round(width * 0.034) : 0);
  const lang = o.lang ?? "zh-Hant";
  const room = width * 0.86;
  const title = o.title?.trim() ? typeFit(o.title, { face: "sans", size: width * 0.047, weight: 700, lang, maxWidth: room, maxLines: 3, lineHeight: 1.36, min: width * 0.036 }) : null;
  const subtitle = o.subtitle?.trim() ? typeFit(o.subtitle, { face: "sans", size: width * 0.026, lang, maxWidth: room, maxLines: 2, lineHeight: 1.5, min: width * 0.022 }) : null;
  const header = title || subtitle ? Math.round(width * 0.062 + (title?.h ?? 0) + (title && subtitle ? width * 0.022 : 0) + (subtitle?.h ?? 0) + width * (look === "paper" ? 0.052 : 0.058)) : 0;
  let y = header || (look === "paper" ? Math.round(side) : 0);
  const pages: Box[] = [];
  sizes.forEach((s, i) => {
    const w = width - side * 2;
    const h = Math.max(1, Math.round((w * s.height) / Math.max(1, s.width)));
    if (i > 0) y += gap;
    pages.push({ x: side, y, w, h });
    y += h;
  });
  if (numbered && sizes.length > 0) y += Math.round(width * 0.052);
  const footerY = y;
  if (o.footer?.trim()) y += Math.round(width * 0.092);
  else if (look === "paper") y += Math.round(numbered ? width * 0.012 : side);
  const height = Math.max(1, Math.round(y));
  const limit = Math.max(256, Math.floor(Math.min(o.maxHeight ?? 16384, 16384, (o.maxPixels ?? MAX_PIXELS) / width)));
  return { plan: { width, height, pages, parts: cut(height, limit, pages), header, footerY }, heading: { title, subtitle }, look };
}

/** As few pieces as possible, cut between pages where one ends in the last third of the canvas. */
function cut(height: number, limit: number, pages: readonly Box[]): { y: number; height: number }[] {
  const parts: { y: number; height: number }[] = [];
  let y = 0;
  while (height - y > limit) {
    let end = y + limit;
    for (let i = 0; i < pages.length - 1; i++) {
      const a = pages[i] as Box;
      const b = pages[i + 1] as Box;
      const between = Math.round((a.y + a.h + b.y) / 2);
      if (between > y + limit * 0.34 && between <= y + limit) end = between;
    }
    parts.push({ y, height: end - y });
    y = end;
  }
  parts.push({ y, height: height - y });
  return parts;
}

export async function* longImageParts(pages: readonly PictureSource[], options: LongImageOptions = {}): AsyncGenerator<LongImagePart> {
  const { plan, heading, look } = measure(pages, options);
  const lang: Lang = options.lang ?? "zh-Hant";
  const background = options.background ?? (look === "paper" ? PAPER : "#ffffff");
  const dark = luminance(background) < 0.3;
  const strong = dark ? "#F5F6F9" : "#141C2E";
  const soft = dark ? "#AEB6C6" : "#5D677C";
  const w = plan.width;
  for (const [index, part] of plan.parts.entries()) {
    const canvas = makeCanvas(w, part.height);
    const ctx = contextOf(canvas);
    fillBox(ctx, { x: 0, y: 0, w, h: part.height }, background);
    ctx.translate(0, -part.y);
    const seen = (y: number, h: number) => y < part.y + part.height && y + h > part.y;

    if (plan.header && seen(0, plan.header)) {
      let y = w * 0.062;
      const x = look === "paper" ? w * 0.045 : w * 0.07;
      if (heading.title) y = put(ctx, heading.title, x, y, strong) + w * 0.022;
      if (heading.subtitle) put(ctx, heading.subtitle, x, y, soft);
    }
    for (const [i, box] of plan.pages.entries()) {
      const source = pages[i];
      if (!source || !seen(box.y - w * 0.05, box.h + w * 0.12)) continue;
      if (look === "paper") {
        ctx.save();
        shadow(ctx, "rgba(30,40,66,0.2)", w * 0.026, 0, w * 0.007);
        fillBox(ctx, box, "#ffffff");
        noShadow(ctx);
        ctx.restore();
      } else if (look === "gap" && i > 0 && !options.pageNumbers) {
        // A hairline tells white pages apart on white ground.
        const y = (box.y + ((plan.pages[i - 1] as Box).y + (plan.pages[i - 1] as Box).h)) / 2;
        rule(ctx, w * 0.07, y, w * 0.93, y, alpha(soft, 0.28), Math.max(1, w * 0.0011));
      }
      if (seen(box.y, box.h)) await withPicture(source, (p) => drawPicture(ctx, p, box));
      if (options.pageNumbers) number(ctx, `${i + 1} / ${plan.pages.length}`, look, box, w, soft, background);
    }
    if (options.footer?.trim() && seen(plan.footerY, plan.height - plan.footerY)) {
      const t = typeFit(options.footer, { face: "sans", size: w * 0.0215, lang, maxWidth: w * 0.7, maxLines: 1, tracking: 0.02 });
      const y = plan.footerY + w * 0.03;
      const mid = w / 2;
      put(ctx, t, mid, y, soft, { anchor: "center" });
      for (const s of [-1, 1]) rule(ctx, mid + s * (t.w / 2 + w * 0.024), y + t.h / 2, mid + s * (t.w / 2 + w * 0.074), y + t.h / 2, alpha(soft, 0.45), Math.max(1, w * 0.0012));
    }
    yield { canvas, y: part.y, index, count: plan.parts.length };
  }
}

function number(ctx: OffscreenCanvasRenderingContext2D, text: string, look: LongImageLook, page: Box, w: number, color: string, background: string): void {
  const t = typeFit(text, { face: "geo", size: w * 0.0205, weight: 500, lang: "en", maxWidth: w * 0.3, maxLines: 1, tracking: 0.04 });
  if (look !== "plain") {
    put(ctx, t, w / 2, page.y + page.h + w * 0.0215, color, { anchor: "center" });
    return;
  }
  // Pages touch each other: the number sits on the page.
  const pad = w * 0.012;
  const b = { x: w - t.w - pad * 2 - w * 0.024, y: page.y + page.h - t.h - pad * 1.5 - w * 0.022, w: t.w + pad * 2, h: t.h + pad * 1.5 };
  fillBox(ctx, b, alpha(background, 0.86), b.h / 2);
  put(ctx, t, b.x + pad, b.y + pad * 0.75, color);
}

export const longImage = (pages: readonly PictureSource[], options: LongImageOptions = {}): Promise<LongImagePart[]> => collect(longImageParts(pages, options));
