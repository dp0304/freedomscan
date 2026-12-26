/** Colours as "#rrggbb" in, CSS strings out. */
import { clamp } from "./math.ts";

export type Rgb3 = [number, number, number];

export function parseColor(c: string): Rgb3 {
  const s = c.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return [0, 1, 2].map((i) => parseInt((m as RegExpExecArray)[1]![i]!.repeat(2), 16)) as Rgb3;
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (m) return [0, 2, 4].map((i) => parseInt((m as RegExpExecArray)[1]!.slice(i, i + 2), 16)) as Rgb3;
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return [0, 0, 0];
}

const hex2 = (v: number): string => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");
export const toHex = (c: Rgb3): string => `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}`;

/** The colour with an alpha, for `fillStyle`. */
export function alpha(c: string, a: number): string {
  const [r, g, b] = parseColor(c);
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${Math.round(clamp(a, 0, 1) * 1000) / 1000})`;
}

/** `t` = 0: `a`, 1: `b`. */
export function mix(a: string, b: string, t: number): string {
  const x = parseColor(a);
  const y = parseColor(b);
  return toHex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as Rgb3);
}
export const lighten = (c: string, t: number): string => mix(c, "#ffffff", t);
export const darken = (c: string, t: number): string => mix(c, "#000000", t);

/** WCAG relative luminance. */
export function luminance(c: string): number {
  const [r, g, b] = parseColor(c).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb3;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** `color`, darkened (or lightened on dark paper) until it reads on `background`. */
export function readable(color: string, background: string, ratio = 4.5): string {
  const target = luminance(background) > 0.4 ? "#000000" : "#ffffff";
  let c = color;
  for (let i = 0; i < 20 && contrast(c, background) < ratio; i++) c = mix(c, target, 0.08);
  return c;
}
