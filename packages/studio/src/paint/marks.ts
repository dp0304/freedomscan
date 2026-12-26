/** Watermarks and page titles: text that belongs to the whole page. */
import type { Ctx, MarginLayer, PageInfo, WatermarkLayer } from "../types.ts";
import { intersect, rad, type Rect } from "./geometry.ts";
import { drawText, layoutText, type TextLayout } from "./text.ts";

// ---------------------------------------------------------------------------------------------
// Watermark
// ---------------------------------------------------------------------------------------------

const texts = new WeakMap<object, TextLayout>();
function layoutMark(l: WatermarkLayer): TextLayout {
  let t = texts.get(l);
  if (!t) texts.set(l, (t = layoutText(l.text, { font: l.font, size: l.size, weight: l.weight, lineHeight: 1.25, align: "center" })));
  return t;
}

/** A single watermark is never cut: it shrinks until its corners are this far from the edge. */
const SINGLE_MARGIN = 36;

function singleScale(l: WatermarkLayer, t: TextLayout, high: number): number {
  const c = Math.abs(Math.cos(rad(l.rotation)));
  const s = Math.abs(Math.sin(rad(l.rotation)));
  const w = t.width * c + t.height * s;
  const h = t.width * s + t.height * c;
  return Math.min(1, (1000 - SINGLE_MARGIN * 2) / Math.max(1, w), (high - SINGLE_MARGIN * 2) / Math.max(1, h));
}

/**
 * Tile centres in the watermark's own axes (origin: page centre). A tile sits exactly in the middle
 * of the page and every other row is shifted by half a step, so what the edges cut off is the same
 * on the left and right, and above and below.
 */
export function watermarkTiles(l: WatermarkLayer, t: { width: number; height: number }, high: number): { x: number; y: number }[] {
  const stepX = t.width + Math.max(8, l.gapX);
  const stepY = t.height + Math.max(4, l.gapY);
  const c = Math.cos(rad(l.rotation));
  const s = Math.sin(rad(l.rotation));
  const reach = Math.hypot(1000, high) / 2;
  const rows = Math.ceil((reach + t.height / 2) / stepY);
  const cols = Math.ceil((reach + t.width / 2) / stepX) + 1;
  // Half extents of a turned tile, to leave out the ones that don't touch the page.
  const ex = (t.width * Math.abs(c) + t.height * Math.abs(s)) / 2;
  const ey = (t.width * Math.abs(s) + t.height * Math.abs(c)) / 2;
  const out: { x: number; y: number }[] = [];
  for (let r = -rows; r <= rows; r++) {
    const shift = r % 2 === 0 ? 0 : stepX / 2;
    for (let k = -cols; k <= cols; k++) {
      const x = k * stepX + shift;
      const y = r * stepY;
      const px = 500 + x * c - y * s;
      const py = high / 2 + x * s + y * c;
      if (px + ex > 0 && px - ex < 1000 && py + ey > 0 && py - ey < high) out.push({ x, y });
    }
  }
  return out;
}

/** `visible`: the part of the page that is on the canvas; tiles outside are left out. */
export function paintWatermark(ctx: Ctx, l: WatermarkLayer, high: number, visible: Rect = { x: 0, y: 0, w: 1000, h: high }): void {
  if (!l.text.trim()) return;
  const t = layoutMark(l);
  const paint = { color: l.color };
  ctx.save();
  ctx.translate(500, high / 2);
  ctx.rotate(rad(l.rotation));
  if (l.mode === "single") {
    const k = singleScale(l, t, high);
    ctx.scale(k, k);
    drawText(ctx, t, -t.width / 2, -t.height / 2, paint);
  } else {
    const c = Math.cos(rad(l.rotation));
    const s = Math.sin(rad(l.rotation));
    // A circle around the tile is enough to tell.
    const reach = Math.hypot(t.width, t.height) / 2 + l.size;
    for (const p of watermarkTiles(l, t, high)) {
      const x = 500 + p.x * c - p.y * s;
      const y = high / 2 + p.x * s + p.y * c;
      if (intersect({ x: x - reach, y: y - reach, w: reach * 2, h: reach * 2 }, visible)) drawText(ctx, t, p.x - t.width / 2, p.y - t.height / 2, paint);
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Page title, page number, date
// ---------------------------------------------------------------------------------------------

export const DEFAULT_INSET = 28;

/** Put the values in; separators next to an empty value go away: "{title} · {page}" → "3". */
export function fillTokens(text: string, page: PageInfo): string {
  const values: Record<string, string> = { title: page.title, page: String(page.page), pages: String(page.pages), date: page.date };
  const empty = Object.keys(values).filter((k) => values[k] === "");
  let s = text;
  for (const k of empty) s = s.replaceAll(new RegExp(`\\{${k}\\}\\s*[·•|｜/–—-]*\\s*`, "g"), "");
  return s
    .replace(/\{(title|pages|page|date)\}/g, (_, k: string) => values[k] ?? "")
    .replace(/^[\s·•|｜–—-]+(?=\S)|\s*[·•|｜–—-]+\s*$/g, "")
    .trim();
}

/** Text and box of a margin layer; `neighbours` = visible margin layers on the same edge, itself included. */
export function layoutMargin(l: MarginLayer, page: PageInfo, high: number, neighbours: number): { text: TextLayout; box: Rect } {
  const inset = l.inset ?? DEFAULT_INSET;
  const free = 1000 - inset * 2;
  const n = Math.max(1, neighbours);
  const text = layoutText(fillTokens(l.text, page), {
    font: l.font,
    size: l.size,
    weight: l.weight,
    lineHeight: 1.2,
    maxWidth: Math.max(l.size * 2, (free - (n - 1) * l.size) / n),
    maxLines: 1,
  });
  const [edge, side] = l.at.split("-") as ["top" | "bottom", "left" | "center" | "right"];
  const w = text.natural;
  const x = side === "left" ? inset : side === "right" ? 1000 - inset - w : 500 - w / 2;
  const y = edge === "top" ? inset : high - inset - text.height;
  return { text, box: { x, y, w, h: text.height } };
}

export function paintMargin(ctx: Ctx, l: MarginLayer, page: PageInfo, high: number, neighbours: number): void {
  const { text, box } = layoutMargin(l, page, high, neighbours);
  if (text.natural > 0) drawText(ctx, text, box.x, box.y, { color: l.color });
}
