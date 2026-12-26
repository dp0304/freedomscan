/**
 * Brand mark — a scan frame whose top-right corner opens into an outward line
 * (design doc §12: "掃描框四角，右上角開口，延伸成向外的線"). Files are free to leave.
 *
 * Geometry on a 24×24 grid, stroked (round caps/joins), so it matches the icon set.
 * SVG sources: ./brand/mark.svg (currentColor), ./brand/logo-tile.svg, ./brand/app-icon.svg.
 */
export const brandMark = {
  viewBox: "0 0 24 24",
  /** Stroke-only path; stroke width 2 standalone, 2.3 when drawn inside the tile. */
  path: "M3.75 9.5V7a2 2 0 0 1 2-2h2.5M3.75 14.5V17a2 2 0 0 0 2 2h2.5M13.25 19h2.5a2 2 0 0 0 2-2v-2.5M13.25 5h7.5",
  strokeWidth: 2,
  /** Placement of the mark inside the gradient tile (tile = 24×24, rx 5.4 ≈ 22.5%). */
  tile: { radiusRatio: 0.225, markTransform: "translate(4.2 4.2) scale(.65)", markStrokeWidth: 2.3 },
} as const;
