/**
 * Pure helpers for the scan islands (photo → scan, carbon copies, exams, true-size copies).
 * No DOM and no runtime import of @freedomscan/imaging: islands load the engine on first use, so
 * the ids below name what the library knows (`FILTER_MODES`, `AUTO_FIXES`, `DOCUMENT_SIZES_MM`) and
 * test/scan.test.ts checks that it still does.
 */
import type { BrushStroke, Point, Quad } from "@freedomscan/imaging";

// ---------------------------------------------------------------------------------------------
// Looks (filters) and one-tap fixes
// ---------------------------------------------------------------------------------------------

/**
 * The looks offered, in the order of the web and phone apps (`SCAN_FILTERS`). The library also knows
 * two from earlier versions (`lighten`, `enhance`), which nothing shows any more.
 */
export const FILTER_IDS = [
  "auto",
  "original",
  "clear",
  "brighten",
  "sharpen_strong",
  "color",
  "no_shadow",
  "no_watermark",
  "no_handwriting",
  "bw",
  "bw_stamp",
  "eco",
  "grayscale",
  "photocopy",
  "whiteboard",
  "invert",
] as const;
export type FilterId = (typeof FILTER_IDS)[number];

/** A look in the filter strip: a library filter, or the carbon-form cleanup (`cleanCarbonForm`). */
export type LookId = FilterId | "carbon";

/** `AUTO_FIXES` of @freedomscan/imaging, in the order they are applied, but for `grain`: that every look takes off by itself. */
export const FIX_IDS = ["shadows", "lighting", "color_cast", "show_through", "moire", "sharpen", "specks"] as const;
export type FixId = (typeof FIX_IDS)[number];

/**
 * Options that replay a one-tap-fix decision exactly: the fixes chosen once (on the full page,
 * `dryRun`) are forced, every other fix is skipped. Used for the preview proxy and for the full
 * page on export, so both get the same fixes. Looks even out the light themselves and need to see it
 * as photographed; only without one (`original`) the fix does it.
 */
export function replayFixes(applied: readonly FixId[], look: LookId): { force: FixId[]; skip: FixId[]; specks: boolean; beforeLook: boolean } {
  const on = new Set(applied);
  return { force: FIX_IDS.filter((f) => on.has(f)), skip: FIX_IDS.filter((f) => !on.has(f)), specks: on.has("specks"), beforeLook: look !== "original" };
}

/**
 * The fixes for a page from the measured decision and the user's choices: fixes the user turned
 * off go, specks join when the user asked for them (the library keeps that pass opt-in).
 */
export function chosenFixes(detected: readonly FixId[], userOff: ReadonlySet<FixId>, specks: boolean): FixId[] {
  return FIX_IDS.filter((f) => (f === "specks" ? specks : detected.includes(f) && !userOff.has(f)));
}

// ---------------------------------------------------------------------------------------------
// Manual adjustments: sliders are integers −100…100 (sharpness 0…100), the library takes −1…1.
// ---------------------------------------------------------------------------------------------

export interface Adjustments {
  brightness: number;
  contrast: number;
  sharpness: number;
}

export const NO_ADJUSTMENTS: Adjustments = { brightness: 0, contrast: 0, sharpness: 0 };

export function isNeutral(a: Adjustments): boolean {
  return a.brightness === 0 && a.contrast === 0 && a.sharpness === 0;
}

/** Slider values → `adjustImage` options (clamped). */
export function toAdjustOptions(a: Adjustments): { brightness: number; contrast: number; sharpness: number } {
  const c = (v: number, lo: number) => Math.min(1, Math.max(lo, (Number.isFinite(v) ? v : 0) / 100));
  return { brightness: c(a.brightness, -1), contrast: c(a.contrast, -1), sharpness: c(a.sharpness, 0) };
}

/** "+20", "−15", "0" (true minus sign) for slider read-outs. */
export function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return "0";
}

// ---------------------------------------------------------------------------------------------
// Quarter turns
// ---------------------------------------------------------------------------------------------

export type Rotation = 0 | 90 | 180 | 270;

export function turn(r: Rotation, by: 90 | -90 = 90): Rotation {
  return ((((r + by) % 360) + 360) % 360) as Rotation;
}

/** Size after turning a `w × h` image clockwise by `r`. */
export function rotatedSize(w: number, h: number, r: Rotation): { width: number; height: number } {
  return r === 90 || r === 270 ? { width: h, height: w } : { width: w, height: h };
}

/**
 * A point on the image turned clockwise by `r` (what the user sees) → the same point on the
 * unturned `w × h` image (what the engine works on). Continuous pixel coordinates.
 */
export function unrotatePoint(p: { x: number; y: number }, r: Rotation, w: number, h: number): { x: number; y: number } {
  switch (r) {
    case 0:
      return { x: p.x, y: p.y };
    case 90:
      return { x: p.y, y: h - p.x };
    case 180:
      return { x: w - p.x, y: h - p.y };
    case 270:
      return { x: w - p.y, y: p.x };
  }
}

/** Brush strokes kept at full resolution → the same strokes on a copy scaled by `s`. */
export function scaleStrokes(strokes: readonly BrushStroke[], s: number): BrushStroke[] {
  return strokes.map((st) => ({ action: st.action, radius: Math.max(0.5, st.radius * s), points: st.points.map((p) => ({ x: p.x * s, y: p.y * s })) }));
}

// ---------------------------------------------------------------------------------------------
// True-size copies: document types
// ---------------------------------------------------------------------------------------------

/**
 * Document types offered by the copy tool (ids of `DOCUMENT_SIZES_MM`; full-page A4/Letter are left
 * out: they don't fit inside a printable area) plus "custom" (the user's own measurement).
 */
export const COPY_DOC_IDS = [
  "id1",
  "cn_id_card",
  "eu_driving_licence",
  "residence_permit_card",
  "bank_card",
  "passport",
  "visa_a",
  "visa_b",
  "id2",
  "id3",
  "cn_driving_licence",
  "cn_vehicle_licence",
  "cn_hukou_page",
  "cn_hk_macau_permit",
  "cn_taiwan_permit",
  "cn_residence_permit_hmt",
  "hk_id_card",
  "tw_id_card",
  "a5",
  "a6",
] as const;
export type CopyDocId = (typeof COPY_DOC_IDS)[number];
export type CopyDocChoice = CopyDocId | "custom";

export type CopyDocGroup = "cards" | "travel" | "region" | "paper";

export const COPY_DOC_GROUP: Record<CopyDocId, CopyDocGroup> = {
  id1: "cards",
  cn_id_card: "region",
  eu_driving_licence: "cards",
  residence_permit_card: "cards",
  bank_card: "cards",
  passport: "travel",
  visa_a: "travel",
  visa_b: "travel",
  id2: "travel",
  id3: "travel",
  cn_driving_licence: "region",
  cn_vehicle_licence: "region",
  cn_hukou_page: "region",
  cn_hk_macau_permit: "region",
  cn_taiwan_permit: "region",
  cn_residence_permit_hmt: "region",
  hk_id_card: "region",
  tw_id_card: "region",
  a5: "paper",
  a6: "paper",
};

/** Group order in the picker: Chinese-language pages list the regional documents first. */
export function copyGroupOrder(locale: string): CopyDocGroup[] {
  return locale.startsWith("zh") ? ["region", "cards", "travel", "paper"] : ["cards", "travel", "region", "paper"];
}

/** Region-group order: mainland documents first on zh-Hans, Taiwan / Hong Kong first on zh-Hant. */
export function regionDocOrder(locale: string): CopyDocId[] {
  const mainland: CopyDocId[] = [
    "cn_id_card",
    "cn_driving_licence",
    "cn_vehicle_licence",
    "cn_hukou_page",
    "cn_hk_macau_permit",
    "cn_taiwan_permit",
    "cn_residence_permit_hmt",
  ];
  const hkTw: CopyDocId[] = ["tw_id_card", "hk_id_card"];
  return locale === "zh-Hant" ? [...hkTw, ...mainland] : [...mainland, ...hkTw];
}

/** Consecutive runs of the same group, in list order (the picker's `<optgroup>`s). */
export function groupRuns<T extends { group: string }>(list: readonly T[]): { label: string; items: T[] }[] {
  const out: { label: string; items: T[] }[] = [];
  for (const item of list) {
    const last = out[out.length - 1];
    if (last && last.label === item.group) last.items.push(item);
    else out.push({ label: item.group, items: [item] });
  }
  return out;
}

/** Card-sized (ID-1) types: front/back ordering applies to these. */
export function isCardSize(size: { widthMm: number; heightMm: number }): boolean {
  const w = Math.max(size.widthMm, size.heightMm);
  const h = Math.min(size.widthMm, size.heightMm);
  return Math.abs(w - 85.6) < 0.5 && Math.abs(h - 53.98) < 0.5;
}

/** "85.6 × 54 mm" in the page language (decimals trimmed). */
export function formatMm(widthMm: number, heightMm: number, lang: string): string {
  const nf = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
  return `${nf.format(widthMm)} × ${nf.format(heightMm)} mm`;
}

/** Custom sizes the copy tool accepts, mm (a document that fits on paper and isn't a speck). */
export const CUSTOM_MM = { min: 20, max: 280 } as const;

export function validCustomSize(widthMm: number, heightMm: number): boolean {
  return [widthMm, heightMm].every((v) => Number.isFinite(v) && v >= CUSTOM_MM.min && v <= CUSTOM_MM.max);
}

/** One custom-size field → mm (a decimal comma is fine), or null when it isn't a usable length. */
export function parseMm(text: string): number | null {
  if (!/^\s*\d+([.,]\d+)?\s*$/.test(text)) return null;
  const v = Number(text.trim().replace(",", "."));
  return Number.isFinite(v) && v >= CUSTOM_MM.min && v <= CUSTOM_MM.max ? v : null;
}

/** The two custom-size fields → mm, or null while they aren't a usable size. */
export function parseCustomSize(width: string, height: string): { width: number; height: number } | null {
  const w = parseMm(width);
  const h = parseMm(height);
  return w !== null && h !== null ? { width: w, height: h } : null;
}

/** A size for the custom fields: one decimal at most, no trailing zeros ("85.6", "54"). */
export function mmField(v: number): string {
  return String(Math.round(v * 10) / 10);
}

/** Looks offered for copies: natural colour, photocopy gray, as photographed. */
export const COPY_LOOKS = ["auto", "photocopy", "original"] as const satisfies readonly FilterId[];
export type CopyLook = (typeof COPY_LOOKS)[number];

/**
 * Does a flattened photo look like the chosen document (either orientation)? Used to tell a found
 * document from a found table edge, and a passport photo page from a whole open booklet.
 */
export function aspectMatches(imgW: number, imgH: number, docW: number, docH: number, tolerance = 0.06): boolean {
  if (!(imgW > 0 && imgH > 0 && docW > 0 && docH > 0)) return false;
  const a = Math.max(imgW, imgH) / Math.min(imgW, imgH);
  const d = Math.max(docW, docH) / Math.min(docW, docH);
  return Math.abs(a / d - 1) <= tolerance;
}

// ---------------------------------------------------------------------------------------------
// Corners: detection results, the corner editor and the passport data page
// ---------------------------------------------------------------------------------------------

/** Where the corner editor starts without a detection: this share of the width / height inside each edge. */
export const CORNER_INSET = 0.05;
/** Arrow-key nudge of a corner, as a share of the photo's width or height (Shift: further). */
export const NUDGE = { step: 0.005, shift: 0.025 } as const;

/** The whole `width × height` photo as corners: top-left, top-right, bottom-right, bottom-left. */
export function fullQuad(width: number, height: number): Quad {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
}

/** Corners `f` of the width and height inside each edge (the editor's start without a detection). */
export function insetQuad(width: number, height: number, f = CORNER_INSET): Quad {
  const dx = width * f;
  const dy = height * f;
  return [
    { x: dx, y: dy },
    { x: width - dx, y: dy },
    { x: width - dx, y: height - dy },
    { x: dx, y: height - dy },
  ];
}

/** Do the corners sit on the photo's own corners (within `tol` px)? Then the photo is used as it is. */
export function isFullFrame(q: Quad, width: number, height: number, tol = 1): boolean {
  return fullQuad(width, height).every((p, i) => Math.abs(p.x - q[i].x) <= tol && Math.abs(p.y - q[i].y) <= tol);
}

/**
 * Corners `warpPerspective` can straighten into an upright, unmirrored page: convex, turning
 * clockwise on screen (top-left → top-right → bottom-right → bottom-left), with no corner on the
 * line through its neighbours. Crossed or swapped corners fail.
 */
export function isConvexQuad(q: Quad): boolean {
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (!(cross > 1e-9)) return false;
  }
  return true;
}

export function clampPoint(p: Point, width: number, height: number): Point {
  return { x: Math.min(width, Math.max(0, p.x)), y: Math.min(height, Math.max(0, p.y)) };
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** A corner moved by an arrow key (0.5% of the photo, 2.5% with Shift), kept on the photo; null for other keys. */
export function nudgeCorner(p: Point, key: string, shift: boolean, width: number, height: number): Point | null {
  const d = ARROWS[key];
  if (!d) return null;
  const f = shift ? NUDGE.shift : NUDGE.step;
  return clampPoint({ x: p.x + d[0] * f * width, y: p.y + d[1] * f * height }, width, height);
}

/** The same corners in a copy scaled by `sx` (and `sy`), e.g. the editor's display copy. */
export function scaleQuad(q: Quad, sx: number, sy = sx): Quad {
  return q.map((p) => ({ x: p.x * sx, y: p.y * sy })) as Quad;
}

/**
 * Corners in document order (top-left of the upright document first, as `passportDataPageQuad`
 * returns them) → image order (top-left on screen first, as the corner editor shows them), for a
 * document that `rotation` (clockwise, `findMrz`) turns upright. Warping the image-order quad and
 * turning the result by `rotation` gives the upright document; `imageToDocOrder` goes back.
 */
export function docToImageOrder(q: Quad, rotation: Rotation): Quad {
  const k = rotation / 90;
  return [0, 1, 2, 3].map((i) => q[(i + k) % 4]) as Quad;
}

export function imageToDocOrder(q: Quad, rotation: Rotation): Quad {
  const k = rotation / 90;
  return [0, 1, 2, 3].map((i) => q[(i - k + 4) % 4]) as Quad;
}

/** TD3 passport data page (ICAO 9303), mm. */
export const DATA_PAGE_MM = { width: 125, height: 88 } as const;

/**
 * Output size for the passport data page warped from its corners (document order): the width is the
 * mean of the top and bottom edges, the height follows at 125 : 88.
 */
export function dataPageSize(q: Quad): { width: number; height: number } {
  const top = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
  const bottom = Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y);
  const width = Math.max(1, Math.round((top + bottom) / 2));
  return { width, height: Math.max(1, Math.round((width * DATA_PAGE_MM.height) / DATA_PAGE_MM.width)) };
}

/** `detectDocument`'s shape prior for a copy: TD3 passport pages, ID-1 cards, anything else is a page. */
export type DetectKind = "page" | "card" | "passport";

export function expectFor(doc: CopyDocChoice, size: { width: number; height: number }): DetectKind {
  if (doc === "passport" || doc === "id3") return "passport";
  return isCardSize({ widthMm: size.width, heightMm: size.height }) ? "card" : "page";
}

// ---------------------------------------------------------------------------------------------
// Exam cleaner: the black-ink hint after cleaning
// ---------------------------------------------------------------------------------------------

/**
 * Black-ink probe (`cleanExamPaper` with `blackInk: "remove"` on a small copy, black-ink removal
 * off): answers in black per print pixel from which the "some answers look like black ink" hint
 * shows. Calibrated on the bench: exams answered in black give 0.016–0.035, pages without black
 * handwriting 0.0000.
 */
export const BLACK_INK_HINT_RATIO = 0.005;
/** Longest side of the copy the black-ink probe runs on. */
export const BLACK_INK_PROBE_SIDE = 1200;

export type InkHint = "likely" | "left" | null;

/**
 * Which hint to show after cleaning. Black-ink removal off: `stats` are the probe's, and enough black
 * handwriting per print pixel means black answers probably stay ("likely"). On: `stats` are the
 * clean's own, and any black handwriting found means some may be left ("left").
 */
export function inkHint(blackInk: boolean, stats: { handwriting: number; print: number } | null, ratio = BLACK_INK_HINT_RATIO): InkHint {
  if (!stats) return null;
  if (blackInk) return stats.handwriting > 0 ? "left" : null;
  if (!(stats.handwriting > 0)) return null;
  return stats.print <= 0 || stats.handwriting / stats.print >= ratio ? "likely" : null;
}
