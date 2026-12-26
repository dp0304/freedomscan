/** The painter: draws layers on a page at any resolution. Canvas 2D only, works in a page and in a worker. */
export * from "./text.ts";
export { alphaOf, boxOf, hitTest, layerBounds, paintLayers, type HitOptions, type PaintOptions } from "./layers.ts";
export { MARKER_ALPHA, penWidth, strokeBounds } from "./ink.ts";
export { fillMask, isEmptyMask, maskBounds, type MaskOptions } from "./mask.ts";
export { fillTokens } from "./marks.ts";
export { boundsOf, boxBounds, cornersOf, fromBox, pageUnitsHigh, toBox, type Pt, type Rect } from "./geometry.ts";
