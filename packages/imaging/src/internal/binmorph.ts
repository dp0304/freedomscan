/**
 * Binary morphology on 0/1 masks with a (2r+1)² square, O(pixels) for any radius. Outside the
 * image counts as "neutral": nothing for dilation, set for erosion, so borders neither grow nor
 * erode.
 */
import { maxRect } from "./morph.ts";

/** Binary dilation (any pixel set within the square). Input must be 0/1. */
export function dilateMask(src: Uint8Array, W: number, H: number, r: number): Uint8Array {
  return maxRect(src, W, H, r, r);
}

/** Binary erosion (all pixels set within the square). Input must be 0/1. */
export function erodeMask(src: Uint8Array, W: number, H: number, r: number): Uint8Array {
  return maxRect(src, W, H, r, r, true);
}

/** Opening (erode, then dilate): removes structures narrower than 2r+1. */
export function openMask(src: Uint8Array, W: number, H: number, r: number): Uint8Array {
  return dilateMask(erodeMask(src, W, H, r), W, H, r);
}

/** Closing (dilate, then erode): fills gaps narrower than 2r+1. */
export function closeMask(src: Uint8Array, W: number, H: number, r: number): Uint8Array {
  return erodeMask(dilateMask(src, W, H, r), W, H, r);
}
