/**
 * Pure helpers for the scan pipeline (no imaging import, so UI code can use them cheaply).
 * The heavy work lives in ./engine.ts and runs in a Web Worker (./scan.worker.ts).
 */
import type { AutoFixId, DocumentSizeId, FilterMode, MrzFormat, PageBend, PageEdges, Quad, QuadDetection } from "@freedomscan/imaging";

export type Rotation = 0 | 90 | 180 | 270;

export interface Adjustments {
  /** −1 … 1 */
  brightness: number;
  /** −1 … 1 */
  contrast: number;
  /** 0 … 1 */
  sharpness: number;
}

/** Bent paper: laid flat when it shows (part of the one-tap fix), because somebody asked, or never. */
export type FlatWish = "auto" | "always" | "never";

/** How one photo becomes a scan (the "scan look" editor's state for a page). */
export interface ScanSettings {
  filter: FilterMode;
  /** One-tap fix on / off: light and colours (autoFix), fingers and table at the edges, the corners of a card, and bends that show. */
  fix: boolean;
  /** Bent paper (a book spread has its own step). */
  flat: FlatWish;
  adjust: Adjustments;
  rotation: Rotation;
  /** "page" = the detected page, flattened; "photo" = the whole photo as taken. */
  crop: "page" | "photo";
  /** Book spread: split at the gutter and flatten both pages (the library crops each page). */
  book: boolean;
  /** Corners set by hand in the corner editor (null = the detected page). */
  quad: NormQuad | null;
}

/** Long side photos are decoded at: ≈ 220 dpi on an A4 page filling the frame (1600 px blurs small print). */
export const SCAN_MAX_SIDE = 3200;
/** Long side of the editor's working copy (live previews). */
export const PREVIEW_SIDE = 1400;

/**
 * The looks offered, in the phone app's order. The library knows a few more, from earlier versions
 * (`lighten`, `enhance`); a test checks that it still knows each of these.
 */
export const SCAN_FILTERS = [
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
] as const satisfies readonly FilterMode[];

/** Same order as the library's AUTO_FIXES. */
export const SCAN_FIXES = ["shadows", "lighting", "color_cast", "show_through", "moire", "grain", "sharpen", "specks"] as const satisfies readonly AutoFixId[];

/** What was put right on the paper itself, before its light and colours. */
export interface SheetFound {
  /** Fingers at the edge were painted over. */
  fingers?: boolean;
  /** The table outside the round corners of a card was painted over. */
  corners?: boolean;
  /** Table that showed at the edges of a sheet, beside paper that curls or is torn: where, so that it can be covered at any size. */
  edges?: PageEdges;
  /** Bent paper that was laid flat: how far its lines bowed, as a share of the longer side. Absent: it was flat. */
  bow?: number;
  /** … and how it was bent: the full page is laid flat in the same way. */
  bend?: PageBend;
}

/** The same, to be told: in the order it is done. */
export const SHEET_FIXES = ["fingers", "corners", "edges", "flat"] as const;
export type SheetFix = (typeof SHEET_FIXES)[number];

export function sheetFixes(found: SheetFound | null | undefined): SheetFix[] {
  return SHEET_FIXES.filter((id) => (id === "flat" ? !!found?.bow : !!found?.[id]));
}

export const NEUTRAL_ADJUST: Adjustments = { brightness: 0, contrast: 0, sharpness: 0 };

export function defaultScanSettings(filter: FilterMode = "auto"): ScanSettings {
  return { filter, fix: true, flat: "auto", adjust: { ...NEUTRAL_ADJUST }, rotation: 0, crop: "page", book: false, quad: null };
}

export function isNeutral(a: Adjustments): boolean {
  return Math.abs(a.brightness) < 1e-3 && Math.abs(a.contrast) < 1e-3 && a.sharpness < 1e-3;
}

export function rotateBy(r: Rotation, delta: 90 | -90): Rotation {
  return ((((r + delta) % 360) + 360) % 360) as Rotation;
}

/**
 * Resolution written into the PDF for a scanned page. The physical size is unknown, so assume the
 * page's long side is an A4 long side (most photos are of letter-size paper); clamped so receipts
 * and cards don't come out absurdly large or tiny.
 */
export function pageDpi(width: number, height: number): number {
  const long = Math.max(width, height);
  return Math.round(Math.min(400, Math.max(150, long / 11.69)));
}

/**
 * The shape of a bank or identity card (ISO/IEC 7810 ID-1: 85.6 × 53.98 mm), give or take how exactly it
 * was outlined. Legal paper (1.647 : 1) is not.
 */
export function isCardShaped(width: number, height: number): boolean {
  const long = Math.max(width, height) / Math.max(1, Math.min(width, height));
  return Math.abs(long / (85.6 / 53.98) - 1) <= 0.035;
}

/** A two-page spread is clearly wider than tall (open book ≈ 1.3–1.6 : 1). */
export function looksLikeSpread(width: number, height: number): boolean {
  return width / Math.max(1, height) >= 1.2;
}

/**
 * Output size for the passport data page from `passportDataPageQuad`: exactly 125 : 88, at the
 * resolution of its longest side in the photo (never downsampled).
 */
export function dataPageSize(quad: readonly NormPoint[]): { width: number; height: number } {
  const d = (a: NormPoint, b: NormPoint) => Math.hypot(a.x - b.x, a.y - b.y);
  const across = Math.max(d(quad[0]!, quad[1]!), d(quad[3]!, quad[2]!));
  const down = Math.max(d(quad[0]!, quad[3]!), d(quad[1]!, quad[2]!));
  const width = Math.max(1, Math.round(Math.max(across, (down * 125) / 88)));
  return { width, height: Math.max(1, Math.round((width * 88) / 125)) };
}

// ------------------------------------------------------------------------------------ corners

export interface NormPoint {
  x: number;
  y: number;
}

/** Page corners top-left, top-right, bottom-right, bottom-left, as fractions (0..1) of the photo. */
export type NormQuad = readonly [NormPoint, NormPoint, NormPoint, NormPoint];

/** What the detector found, for the UI (corner editor, notes). */
export interface Detection {
  quad: NormQuad;
  confidence: number;
  /** false = faint or missing edges, page cut off, or several outlines: ask, don't trust. */
  reliable: boolean;
  /** Share of each side (top, right, bottom, left) backed by an image edge. */
  edgeSupport: readonly number[] | null;
  /** The picture is the page already: nothing to cut, nothing to ask. */
  whole: boolean;
}

export const FULL_FRAME: NormQuad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export function insetQuad(margin: number): NormQuad {
  const a = margin;
  const b = 1 - margin;
  return [
    { x: a, y: a },
    { x: b, y: a },
    { x: b, y: b },
    { x: a, y: b },
  ];
}

export function normQuad(quad: readonly NormPoint[], width: number, height: number): NormQuad {
  const n = (p: NormPoint) => ({ x: Math.min(1, Math.max(0, p.x / width)), y: Math.min(1, Math.max(0, p.y / height)) });
  return [n(quad[0]!), n(quad[1]!), n(quad[2]!), n(quad[3]!)];
}

export function denormQuad(quad: NormQuad, width: number, height: number): Quad {
  const d = (p: NormPoint) => ({ x: p.x * width, y: p.y * height });
  return [d(quad[0]), d(quad[1]), d(quad[2]), d(quad[3])];
}

/** Stable cache key (≈ 0.1 px on a 3200 px photo). */
export function quadKey(quad: NormQuad): string {
  return quad.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(";");
}

export function isFullFrame(quad: NormQuad, tolerance = 0.002): boolean {
  return quad.every((p, i) => Math.abs(p.x - FULL_FRAME[i]!.x) <= tolerance && Math.abs(p.y - FULL_FRAME[i]!.y) <= tolerance);
}

/** Corners in order, turning the same way at every corner, enclosing at least `share` of the photo. */
export function isUsableQuad(quad: NormQuad, share = 0.02): boolean {
  let sign = 0;
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i]!;
    const b = quad[(i + 1) % 4]!;
    const c = quad[(i + 2) % 4]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
    area += a.x * b.y - b.x * a.y;
  }
  return sign > 0 && Math.abs(area) / 2 >= share;
}

/** The detector's answer for the UI; `reliable` missing (older results) counts as reliable. */
export function toDetection(det: QuadDetection | null, width: number, height: number): Detection | null {
  if (!det) return null;
  return { quad: normQuad(det.quad, width, height), confidence: det.confidence, reliable: det.reliable !== false, edgeSupport: det.edgeSupport ?? null, whole: det.whole === true };
}

/** A first guess at what a flattened photo is, from its shape and machine-readable zone. */
export function guessSizeId(width: number, height: number, mrz: MrzFormat | null): DocumentSizeId {
  if (mrz === "TD3") return "passport";
  if (mrz === "TD2") return "id2";
  if (mrz === "TD1") return "id1";
  const r = Math.max(width, height) / Math.max(1, Math.min(width, height));
  if (r >= 1.5 && r <= 1.7) return "id1"; // 85.6 × 53.98 → 1.586
  if (r >= 1.38 && r < 1.5) return width > height ? "passport" : "a4"; // 125 × 88 → 1.42; A4 1.414
  return "a4";
}

/** The visa / bank / ID wording used most on copies; users edit it freely. */
export function watermarkSuggestions(locale: string): string[] {
  if (locale === "zh-Hans") return ["仅供办理银行业务使用", "仅供办理签证使用", "仅供身份核验使用", "再次复印无效"];
  if (locale === "zh-Hant") return ["僅供辦理銀行業務使用", "僅供辦理簽證使用", "僅供身分核對使用", "再次影印無效"];
  return ["For bank account opening only", "For visa application only", "For identity check only", "Copy — not valid for other use"];
}

/** Card-shaped (ID-1) document types: their two sides are worth ordering front-first. */
export const CARD_SIZE_IDS: readonly DocumentSizeId[] = [
  "id1",
  "cn_id_card",
  "hk_id_card",
  "tw_id_card",
  "bank_card",
  "eu_driving_licence",
  "residence_permit_card",
  "cn_residence_permit_hmt",
  "cn_hk_macau_permit",
  "cn_taiwan_permit",
];

/** Document types in picker order: cards, travel documents, local papers, paper sizes. */
export const COPY_SIZE_ORDER: readonly DocumentSizeId[] = [
  ...CARD_SIZE_IDS,
  "passport",
  "visa_a",
  "visa_b",
  "id2",
  "id3",
  "cn_driving_licence",
  "cn_vehicle_licence",
  "cn_hukou_page",
  "a4",
  "a5",
  "a6",
  "letter",
];

/** Travel documents first, for the customs tool's picker. */
export const TRAVEL_SIZE_ORDER: readonly DocumentSizeId[] = [
  "passport",
  "visa_a",
  "visa_b",
  "cn_hk_macau_permit",
  "cn_taiwan_permit",
  "residence_permit_card",
  "id1",
  "id2",
  "id3",
  ...COPY_SIZE_ORDER.filter((id) => !["passport", "visa_a", "visa_b", "cn_hk_macau_permit", "cn_taiwan_permit", "residence_permit_card", "id1", "id2", "id3"].includes(id)),
];

/**
 * Resolution a flattened photo has once printed at the document's true size (the document's
 * orientation follows the photo's). Below ≈ 0.9 × the page dpi the copy is enlarged and soft.
 */
export function sourceDpiAt(width: number, height: number, size: { widthMm: number; heightMm: number }): number {
  let w = size.widthMm;
  let h = size.heightMm;
  if (height > width !== h > w) [w, h] = [h, w];
  return Math.min(width / (w / 25.4), height / (h / 25.4));
}

/** Copy looks offered by the copies tools → the filter used (all with the one-tap fix). */
export const COPY_LOOKS = { color: "original", photocopy: "photocopy", bw: "bw" } as const satisfies Record<string, FilterMode>;
export type CopyLook = keyof typeof COPY_LOOKS;
