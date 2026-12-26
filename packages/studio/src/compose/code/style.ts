/** Draws QR codes: module and eye shapes, colours, a picture in the middle that never costs readability. */
import { contextOf, coverRect, drawPicture, makeCanvas } from "../kit/canvas.ts";
import { contrast, luminance, readable } from "../kit/color.ts";
import { fillBox, linear, type Paint, roundRect } from "../kit/draw.ts";
import { TAU } from "../kit/math.ts";
import type { Box, Canvas, Ctx, QrData, QrStyle } from "../types.ts";
import { alignmentPositions, encodeQr, type QrMatrix } from "./encode.ts";
import { qrText } from "./payload.ts";

/** Codewords under the picture may use at most this share of what error correction repairs; the rest is left for dirt and bad light. */
const LOGO_DAMAGE = 0.5;

export function matrixFor(data: QrData | string, style: Pick<QrStyle, "level" | "logo"> = {}): QrMatrix {
  const text = typeof data === "string" ? data : qrText(data);
  // A picture needs a code with some room: at least version 3.
  return encodeQr(text, style.logo ? { level: "H", minVersion: 3 } : { level: style.level ?? "M" });
}

export function qrCode(data: QrData | string, style: QrStyle = {}): Canvas {
  const m = matrixFor(data, style);
  const size = Math.round(style.size ?? 1024);
  const canvas = makeCanvas(size, size);
  const ctx = contextOf(canvas);
  const background = style.background === undefined ? "#ffffff" : style.background;
  if (background) fillBox(ctx, { x: 0, y: 0, w: size, h: size }, background);
  drawQr(ctx, m, { x: 0, y: 0, w: size, h: size }, style);
  return canvas;
}

/**
 * Draw the code into a square, quiet zone included. Modules sit on whole pixels when the transform
 * is the identity; under a scale they are as sharp as the scale allows.
 */
export function drawQr(ctx: Ctx, m: QrMatrix, box: Box, style: QrStyle = {}): void {
  const margin = style.margin ?? 4;
  const n = m.size;
  const exact = box.w / (n + margin * 2);
  const u = exact >= 3 ? Math.floor(exact) : exact;
  const ox = box.x + (box.w - u * n) / 2;
  const oy = box.y + (box.h - u * n) / 2;
  const paper = style.background ?? "#ffffff";
  // Scanners need contrast: a colour that is too pale for the paper is deepened.
  const strong = (c: string): string => (luminance(paper) > 0.4 && contrast(c, paper) < 4 ? readable(c, paper, 4) : c);
  const color = strong(style.color ?? "#111827");
  const color2 = style.color2 ? strong(style.color2) : null;
  const ink: Paint = color2 ? linear(ctx, ox, oy, ox + u * n, oy + u * n, [[0, color], [1, color2]]) : color;
  const eyeInk: Paint = style.eyeColor ? strong(style.eyeColor) : ink;

  const logo = style.logo ? logoArea(m) : null;
  const hidden = (x: number, y: number): boolean => logo !== null && Math.abs(x + 0.5 - n / 2) < logo && Math.abs(y + 0.5 - n / 2) < logo;

  const dots = style.dots ?? "square";
  const eyes = style.eyes ?? "square";
  const align = alignmentPositions(m.version);
  const isEye = (x: number, y: number): boolean => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
  const alignAt = align.flatMap((y, i) => align.map((x, j) => ({ x, y, skip: (i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0) }))).filter((a) => !a.skip);
  // Alignment patterns are small eyes: draw them as one shape, unless the picture covers them.
  const whole = alignAt.filter((a) => ![-2, 2].some((d) => hidden(a.x + d, a.y) || hidden(a.x, a.y + d)));
  const isAlign = (x: number, y: number): boolean => dots !== "square" && whole.some((a) => Math.abs(a.x - x) <= 2 && Math.abs(a.y - y) <= 2);
  const dark = (x: number, y: number): boolean => m.isDark(x, y) && !isEye(x, y) && !hidden(x, y) && !isAlign(x, y);

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(u, u);
  // The gradient was made in the outer space; make it again in module units.
  ctx.fillStyle = color2 ? linear(ctx, 0, 0, n, n, [[0, color], [1, color2]]) : ink;
  ctx.beginPath();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!dark(x, y)) {
        if (dots === "fluid" && !isEye(x, y) && !hidden(x, y) && !isAlign(x, y)) fillets(ctx, x, y, dark);
        continue;
      }
      if (dots === "square") {
        // Runs in one piece: no hairlines between modules.
        let w = 1;
        while (dark(x + w, y)) w++;
        ctx.rect(x, y, w, 1);
        x += w - 1;
      } else if (dots === "dots") {
        ctx.moveTo(x + 0.94, y + 0.5);
        ctx.arc(x + 0.5, y + 0.5, 0.44, 0, TAU);
      } else if (dots === "rounded") {
        roundRect(ctx, { x: x + 0.04, y: y + 0.04, w: 0.92, h: 0.92 }, 0.3);
      } else {
        const [l, r, t, b] = [dark(x - 1, y), dark(x + 1, y), dark(x, y - 1), dark(x, y + 1)];
        const R = 0.5;
        // Overlap neighbours by a hair, so antialiasing shows no seams.
        const e = 0.02;
        roundRect(ctx, { x: x - (l ? e : 0), y: y - (t ? e : 0), w: 1 + (l ? e : 0) + (r ? e : 0), h: 1 + (t ? e : 0) + (b ? e : 0) }, [l || t ? 0 : R, r || t ? 0 : R, r || b ? 0 : R, l || b ? 0 : R]);
      }
    }
  }
  ctx.fill();

  const body = ctx.fillStyle;
  if (style.eyeColor) ctx.fillStyle = eyeInk;
  for (const [ex, ey, flipX, flipY] of [
    [0, 0, false, false],
    [n - 7, 0, true, false],
    [0, n - 7, false, true],
  ] as const) {
    eye(ctx, ex, ey, 7, 3, eyes, flipX, flipY);
  }
  ctx.fillStyle = body;
  if (dots !== "square") for (const a of whole) eye(ctx, a.x - 2, a.y - 2, 5, 1, eyes === "square" ? "square" : eyes === "leaf" ? "rounded" : eyes, false, false);
  ctx.restore();

  if (logo !== null && style.logo) {
    // One module of air around the picture.
    const side = (logo * 2 - 1.2) * u;
    const b: Box = { x: ox + (n * u - side) / 2, y: oy + (n * u - side) / 2, w: side, h: side };
    ctx.save();
    ctx.beginPath();
    if (eyes === "circle") ctx.arc(b.x + side / 2, b.y + side / 2, side / 2, 0, TAU);
    else roundRect(ctx, b, eyes === "square" ? side * 0.06 : side * 0.24);
    ctx.clip();
    if (style.background !== null) fillBox(ctx, b, "#ffffff");
    drawPicture(ctx, style.logo, coverRect(style.logo, b));
    ctx.restore();
  }
}

/** Half side of the square left free in the middle, in modules (n/2 ± value), or null when none is safe. */
export function logoArea(m: QrMatrix): number | null {
  const n = m.size;
  for (let half = Math.floor(n * 0.15) + 0.5; half >= 2.5; half -= 1) {
    if (m.damage((x, y) => Math.abs(x + 0.5 - n / 2) < half && Math.abs(y + 0.5 - n / 2) < half) <= LOGO_DAMAGE) return half;
  }
  return null;
}

/** Fill the notch between two diagonal arms, for liquid shapes. */
function fillets(ctx: Ctx, x: number, y: number, dark: (x: number, y: number) => boolean): void {
  const r = 0.35;
  const [l, t, rr, b] = [dark(x - 1, y), dark(x, y - 1), dark(x + 1, y), dark(x, y + 1)];
  const notch = (cx: number, cy: number, sx: number, sy: number) => {
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + sx * r, cy);
    ctx.arcTo(cx, cy, cx, cy + sy * r, r);
    ctx.closePath();
  };
  if (l && t && dark(x - 1, y - 1)) notch(x, y, 1, 1);
  if (rr && t && dark(x + 1, y - 1)) notch(x + 1, y, -1, 1);
  if (rr && b && dark(x + 1, y + 1)) notch(x + 1, y + 1, -1, -1);
  if (l && b && dark(x - 1, y + 1)) notch(x, y + 1, 1, -1);
}

/** A finder (or alignment) pattern as a ring and a core. */
function eye(ctx: Ctx, x: number, y: number, outer: number, core: number, look: NonNullable<QrStyle["eyes"]>, flipX: boolean, flipY: boolean): void {
  const c = x + outer / 2;
  const d = y + outer / 2;
  ctx.beginPath();
  const inner = outer - 2;
  if (look === "circle") {
    ctx.arc(c, d, outer / 2, 0, TAU);
    ctx.moveTo(c + inner / 2, d);
    ctx.arc(c, d, inner / 2, 0, TAU, true);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c, d, core / 2 + (core === 1 ? 0.1 : 0), 0, TAU);
    ctx.fill();
    return;
  }
  const k = outer / 7;
  const corners = (big: number, small: number): [number, number, number, number] => {
    // Leaf: the corner towards the middle of the code and the outer one are sharp.
    const tl = [small, big, small, big] as [number, number, number, number];
    const [a, b, e, f] = tl;
    if (flipX !== flipY) return [b, a, f, e];
    return [a, b, e, f];
  };
  const radii = (r: number, small: number): number | [number, number, number, number] => (look === "square" ? 0 : look === "rounded" ? r : corners(r * 1.5, small));
  roundRect(ctx, { x, y, w: outer, h: outer }, radii(2.1 * k, 0.35 * k));
  roundRect(ctx, { x: x + 1, y: y + 1, w: inner, h: inner }, radii(1.35 * k, 0.12 * k));
  ctx.fill("evenodd");
  ctx.beginPath();
  roundRect(ctx, { x: c - core / 2, y: d - core / 2, w: core, h: core }, radii(core === 1 ? 0.3 : 0.9, 0.15));
  ctx.fill();
}
