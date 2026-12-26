/** Printed words on a picture: places along their line, and how much of a pixel is their ink. */
import type { TextStyle } from "@freedomscan/imaging";

/** Position along the line and across it (0 = baseline, negative = above), in pixels of the picture. */
export interface Frame {
  x: number;
  y: number;
  cos: number;
  sin: number;
}
export const at = (f: Frame, u: number, v: number) => ({ x: f.x + u * f.cos - v * f.sin, y: f.y + u * f.sin + v * f.cos });
export const along = (f: Frame, x: number, y: number): number => (x - f.x) * f.cos + (y - f.y) * f.sin;
export const across = (f: Frame, x: number, y: number): number => (y - f.y) * f.cos - (x - f.x) * f.sin;

const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60\u{20000}-\u{3ffff}]/u;
/** Full-width characters: they stand a little apart from Latin letters and digits. */
export const isWide = (ch: string): boolean => WIDE.test(ch);

/** How much of a pixel is ink of the text, 0 to 1.1. Another colour (a stamp, a pen) does not count: `near` is how different it may be. */
export function inkOf(style: Pick<TextStyle, "paper" | "color">, near = 0.5): (data: ArrayLike<number>, q: number) => number {
  const { paper, color } = style;
  const full = [paper[0] - color[0], paper[1] - color[1], paper[2] - color[2]];
  const most = Math.max(24, ...full.map(Math.abs));
  const own = Math.max(1, ...full.map(Math.abs));
  return (data, q) => {
    const a = paper[0] - data[q]!, b = paper[1] - data[q + 1]!, c = paper[2] - data[q + 2]!;
    const m = Math.max(Math.abs(a), Math.abs(b), Math.abs(c));
    if (m < 0.22 * most) return 0;
    if (Math.abs(a / m - full[0]! / own) > near || Math.abs(b / m - full[1]! / own) > near || Math.abs(c / m - full[2]! / own) > near) return 0;
    return Math.min(1.1, m / most);
  };
}
