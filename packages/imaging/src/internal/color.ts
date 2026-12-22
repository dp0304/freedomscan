/** Color helpers (BT.601 full-range YCbCr; chroma components centered at 0). */

export const cbOf = (r: number, g: number, b: number): number => -0.168736 * r - 0.331264 * g + 0.5 * b;
export const crOf = (r: number, g: number, b: number): number => 0.5 * r - 0.418688 * g - 0.081312 * b;
export const lumaOf = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * Skin-tone test (daylight RGB rule + YCbCr box, Kovac / Chai–Ngan style). Covers light to dark
 * skin under normal light; known false positives: wood, cardboard, beige surfaces.
 */
export function isSkin(r: number, g: number, b: number): boolean {
  if (r < 60 || g < 30 || b < 15) return false;
  if (r <= g || r <= b) return false;
  const mn = g < b ? g : b;
  if (r - mn < 15 || r - g < 10) return false;
  const cr = 128 + crOf(r, g, b);
  const cb = 128 + cbOf(r, g, b);
  return cr >= 135 && cr <= 180 && cb >= 77 && cb <= 130;
}

/** Hue angle (degrees, −180..180] in the Cb/Cr plane: blue ≈ −10°, purple ≈ 20–50°, red ≈ 105°, green ≈ −125°. */
export const chromaAngle = (cb: number, cr: number): number => (Math.atan2(cr, cb) * 180) / Math.PI;
