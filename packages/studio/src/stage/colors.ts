/** Colours of the app's theme, made fit for the stage. */

/** Red, green and blue (0..255) of a CSS colour: #rgb, #rrggbb or rgb(). White when it is something else. */
export function rgbOf(color: string): [number, number, number] {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color.trim())?.[1];
  let c: number[];
  if (hex) c = hex.length < 6 ? [0, 1, 2].map((i) => Number.parseInt(hex.charAt(i).repeat(2), 16)) : [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  else c = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const [r = 255, g = 255, b = 255] = c;
  return [r, g, b];
}

export function isDark(color: string): boolean {
  const [r, g, b] = rgbOf(color);
  return r * 0.3 + g * 0.59 + b * 0.11 < 110;
}

/** Relative luminance, 0..1 (WCAG). */
export function luminance(c: readonly [number, number, number]): number {
  const [r, g, b] = c.map((v) => (v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast of 4.2 to white; on the dark theme's background it is about the same. */
const DEEP = 1.05 / 4.2 - 0.05;
let last = { from: "", to: "" };

/**
 * The accent for lines and knobs. They lie on paper, which is white in both themes, while the accent of
 * a dark theme is a pale one for dark ground: take it down to where it shows on both.
 */
export function onPaper(accent: string): string {
  if (last.from === accent) return last.to;
  let c = rgbOf(accent);
  const top = Math.max(...c);
  const low = Math.min(...c);
  // Darker with the same hue: spread the channels first (more colour), then lower all of them.
  for (let t = 0.02; luminance(c) > DEEP && t <= 1; t += 0.02) {
    const [r, g, b] = rgbOf(accent);
    c = [r, g, b].map((v) => Math.round(Math.max(0, top - (top - v) * (1 + (t * low) / Math.max(1, top - low))) * (t > 0.6 ? 1.6 - t : 1))) as [number, number, number];
  }
  last = { from: accent, to: luminance(rgbOf(accent)) > DEEP ? `rgb(${c.join(",")})` : accent };
  return last.to;
}
