/** The soft shadow under the page, prepared once and stretched to any page size. */
import { context, dropCanvas, makeCanvas, type Canvas } from "../paint/canvas.ts";
import type { Ctx } from "../types.ts";

interface Shadow {
  y: number;
  blur: number;
  spread: number;
  color: string;
}
/** `shadow.paper` of the design tokens, with a deeper last layer: the page here is larger than a thumbnail. */
const LIGHT: Shadow[] = [
  { y: 14, blur: 34, spread: -14, color: "rgba(16,24,40,0.20)" },
  { y: 2, blur: 5, spread: 0, color: "rgba(16,24,40,0.07)" },
  { y: 0, blur: 0, spread: 1, color: "rgba(16,24,40,0.06)" },
];
const DARK: Shadow[] = [
  { y: 12, blur: 32, spread: -6, color: "rgba(0,0,0,0.55)" },
  { y: 0, blur: 0, spread: 1, color: "rgba(255,255,255,0.08)" },
];
/** How far the shadow reaches (CSS px), and how much of the page's inside belongs to a corner. */
const OUT = 40;
const IN = 40;

export class Paper {
  private tile: Canvas | null = null;
  private key = "";

  private make(dpr: number, dark: boolean): Canvas {
    const key = `${dpr} ${dark}`;
    if (this.tile && this.key === key) return this.tile;
    dropCanvas(this.tile);
    const side = OUT * 2 + IN * 2 + 2;
    const c = makeCanvas(side * dpr, side * dpr);
    const g = context(c);
    g.scale(dpr, dpr);
    for (const s of dark ? DARK : LIGHT) {
      g.save();
      const at = OUT - s.spread;
      const len = side - OUT * 2 + s.spread * 2;
      if (s.blur === 0) {
        g.fillStyle = s.color;
        g.fillRect(at, at + s.y, len, len);
      } else {
        // Only the shadow: its caster is drawn far outside the canvas. Offsets ignore the transform.
        g.shadowColor = s.color;
        g.shadowBlur = s.blur * dpr;
        g.shadowOffsetX = side * 2 * dpr;
        g.shadowOffsetY = s.y * dpr;
        g.fillStyle = "#000";
        g.fillRect(at - side * 2, at, len, len);
      }
      g.restore();
    }
    this.tile = c;
    this.key = key;
    return c;
  }

  /** Shadow around a page from (x0, y0) to (x1, y1), in device px. */
  draw(g: Ctx, x0: number, y0: number, x1: number, y1: number, dpr: number, dark: boolean): void {
    const c = this.make(dpr, dark) as CanvasImageSource;
    const size = (c as Canvas).width;
    const o = Math.round(OUT * dpr);
    const e = Math.floor((size - 1) / 2);
    const mid = size - e * 2;
    const xs: [number, number, number, number][] = this.slices(Math.round(x0), Math.round(x1), o, e, mid, size);
    const ys = this.slices(Math.round(y0), Math.round(y1), o, e, mid, size);
    for (let j = 0; j < 3; j++) {
      const [sy, sh, dy, dh] = ys[j] as [number, number, number, number];
      for (let i = 0; i < 3; i++) {
        if (i === 1 && j === 1) continue;
        const [sx, sw, dx, dw] = xs[i] as [number, number, number, number];
        if (dw > 0 && dh > 0 && dx < g.canvas.width && dy < g.canvas.height && dx + dw > 0 && dy + dh > 0) g.drawImage(c, sx, sy, sw, sh, dx, dy, dw, dh);
      }
    }
  }

  /** [source start, source length, target start, target length] of the two ends and the middle. */
  private slices(a: number, b: number, o: number, e: number, mid: number, size: number): [number, number, number, number][] {
    return [
      [0, e, a - o, e],
      [e, mid, a - o + e, b + o - e - (a - o + e)],
      [size - e, e, b + o - e, e],
    ];
  }

  drop(): void {
    dropCanvas(this.tile);
    this.tile = null;
    this.key = "";
  }
}
