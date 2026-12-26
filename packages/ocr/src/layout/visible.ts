import type { Rgb, TextStyle } from "../types.ts";

const luma = ([r, g, b]: Rgb): number => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * Text has to stand out from its ground: white print is only white on something dark, and what
 * measured dark on a dark band was white. A wrong colour would hide the text in the exported file.
 */
export function visible(style: TextStyle, fill: Rgb | undefined): TextStyle {
  const ground = fill ? luma(fill) : 255;
  const ink = style.color ? luma(style.color) : 0;
  if (Math.abs(ground - ink) >= 55) return style;
  const { color: _, ...rest } = style;
  return ground < 128 ? { ...rest, color: [255, 255, 255] } : rest;
}
