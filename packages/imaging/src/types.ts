/**
 * Shared geometry/image types. `RgbaImage` is structurally identical to DOM `ImageData`
 * (an `ImageData` instance can be passed directly; see README for RN / worker bridges).
 */
export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA row-major, length = width * height * 4 (compatible with ImageData). */
  data: Uint8ClampedArray;
}
/**
 * Continuous pixel coordinates (canvas convention): pixel (i, j) covers [i, i+1) × [j, j+1),
 * so its center is (i + 0.5, j + 0.5) and the image spans [0, width] × [0, height].
 */
export interface Point {
  x: number;
  y: number;
}
/** Corners in pixel coordinates: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type Rgb = [number, number, number];
