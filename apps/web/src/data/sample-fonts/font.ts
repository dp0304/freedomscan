import type { MiniFont } from "../../lib/miniPdf.ts";

/** `data`: the font file, packed with zlib, as Base64. */
export function font(data: string, size: number, chars: string[], widths: number[]): MiniFont {
  return { data: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), size, chars, widths };
}
