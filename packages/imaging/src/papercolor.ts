/**
 * The colour of the blank paper across the picture of a page: the light on it, shadows, and the tint
 * of the paper itself. Printed areas, pale boxes too, do not count: under them the paper around goes
 * on. Whoever reads colours from a photo asks here first, or a form on pink paper and a letter under
 * a warm lamp are full of coloured cells.
 */
import { estimatePaper, normalizeToPaper, PAGE_PAPER } from "./internal/paper.ts";
import { photoModel } from "./internal/photograph.ts";
import type { Rgb, RgbaImage } from "./types.ts";

export interface PaperColor {
  /** Colour of the paper at a point, 0..1 across and down the picture. */
  at(u: number, v: number): Rgb;
  /** The picture on white paper: what is printed and written, without the light and the tint. */
  onWhite(): RgbaImage;
}

/** null: the picture is no page, or hardly any of its paper shows. `maxSide`: longest side of the copy that is looked at. */
export function paperColor(img: RgbaImage, maxSide = 640): PaperColor | null {
  const page = estimatePaper(img, { maxSide });
  // (the border of a poster shows its paper, however small)
  const poster = !!page.photo?.light;
  if (!poster && page.paperFraction < PAGE_PAPER) return null;
  const model = poster ? photoModel(page) : page;
  const { gw, gh, r, g, b } = model;
  return {
    at(u, v) {
      const x = Math.min(gw - 1, Math.max(0, u * gw - 0.5));
      const y = Math.min(gh - 1, Math.max(0, v * gh - 0.5));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const i = y0 * gw + x0;
      const right = x0 + 1 < gw ? 1 : 0;
      const below = y0 + 1 < gh ? gw : 0;
      const fx = x - x0;
      const fy = y - y0;
      const mix = (p: Float32Array): number => (p[i] * (1 - fx) + p[i + right] * fx) * (1 - fy) + (p[i + below] * (1 - fx) + p[i + below + right] * fx) * fy;
      return [mix(r), mix(g), mix(b)];
    },
    onWhite: () => normalizeToPaper(img, model),
  };
}
