/** The looks by name and what each is good for. No code that touches pixels: screens can import `@freedomscan/imaging/modes`. */

/**
 * Filter modes. `auto` resolves to one of the others (see `analyzeFilter`).
 *  - `original`  原圖: no tonal change (identity after the warp)
 *  - `clear`     智能高清: white paper, faint and soft text brought to full contrast, pictures natural
 *  - `brighten`  增亮: light evened out and lifted; paper keeps its tint, photos their look
 *  - `sharpen_strong` 增強銳化: strong contrast, crisp edges, vivid colours
 *  - `no_shadow` 去陰影: shading, shadows and lamp tint gone, everything else as photographed
 *  - `color`     magic colour: white paper, deep ink, vivid colours
 *  - `enhance`   shading removed, local contrast, light sharpening, colours kept
 *  - `lighten`   shading removed, white paper, soft natural colours
 *  - `grayscale` 灰度: shading removed, black point stretched
 *  - `bw`        黑白: black & white (adaptive threshold, thin strokes kept)
 *  - `bw_stamp`  黑白·保留印章: B&W text, coloured stamps / seals / signatures stay in colour
 *  - `eco`       省墨: white paper, black text, solid dark areas and photos lightened
 *  - `photocopy` 複印件: office-copy look, white paper, deep blacks, photos still recognisable
 *  - `whiteboard` 白板: board pure white, reflections gone, marker strokes deep and vivid
 *  - `no_handwriting` 去除手寫: pen, pencil and grading marks removed (`removeHandwriting`), then `clear`
 *  - `no_watermark` 去浮水印: pale letters or logos across the page removed (`removeWatermark`)
 *  - `invert`    反色: white on black, colours keep their hue; blackboards become black on white
 */
export type FilterMode =
  | "auto"
  | "original"
  | "clear"
  | "brighten"
  | "sharpen_strong"
  | "no_shadow"
  | "color"
  | "enhance"
  | "lighten"
  | "grayscale"
  | "bw"
  | "bw_stamp"
  | "eco"
  | "photocopy"
  | "whiteboard"
  | "no_handwriting"
  | "no_watermark"
  | "invert";
export type ResolvedFilter = Exclude<FilterMode, "auto">;

/** All modes in UI order (apps localise the labels). */
export const FILTER_MODES: readonly FilterMode[] = [
  "auto",
  "original",
  "clear",
  "brighten",
  "sharpen_strong",
  "no_shadow",
  "color",
  "enhance",
  "lighten",
  "grayscale",
  "bw",
  "bw_stamp",
  "eco",
  "photocopy",
  "whiteboard",
  "no_handwriting",
  "no_watermark",
  "invert",
];

/** Output kind of a mode: what the pixels look like. */
export type FilterKind = "adaptive" | "identity" | "color" | "grayscale" | "binary" | "binary_color";
/** Machine-readable content tags (apps localise / pick icons). */
export type FilterUse =
  | "any"
  | "photos"
  | "magazines"
  | "books"
  | "documents"
  | "color_documents"
  | "notes"
  | "handwriting"
  | "forms"
  | "receipts"
  | "contracts"
  | "invoices"
  | "certificates"
  | "id_cards"
  | "whiteboards"
  | "faded"
  | "ocr"
  | "fax"
  | "printing";

export interface FilterInfo {
  kind: FilterKind;
  /** Output can contain colour (false = gray or pure black & white). */
  keepsColor: boolean;
  /** What the mode is good for, most typical first. */
  suitableFor: readonly FilterUse[];
  /**
   * The mode removes something it must be able to make out: below this many pixels on the longer
   * side it only applies its tones. Make its thumbnail by filtering a larger copy and shrinking it.
   */
  minSide?: number;
}

export const FILTER_INFO: Readonly<Record<FilterMode, FilterInfo>> = {
  auto: { kind: "adaptive", keepsColor: true, suitableFor: ["any"] },
  original: { kind: "identity", keepsColor: true, suitableFor: ["photos", "certificates"] },
  clear: { kind: "color", keepsColor: true, suitableFor: ["documents", "faded", "magazines", "books", "color_documents", "ocr"] },
  brighten: { kind: "color", keepsColor: true, suitableFor: ["photos", "color_documents", "certificates"] },
  sharpen_strong: { kind: "color", keepsColor: true, suitableFor: ["documents", "faded", "receipts", "ocr"] },
  no_shadow: { kind: "color", keepsColor: true, suitableFor: ["documents", "books", "certificates", "color_documents"] },
  lighten: { kind: "color", keepsColor: true, suitableFor: ["photos", "magazines", "books", "color_documents"] },
  enhance: { kind: "color", keepsColor: true, suitableFor: ["color_documents", "documents", "magazines", "notes", "ocr"] },
  color: { kind: "color", keepsColor: true, suitableFor: ["color_documents", "documents", "notes", "forms", "whiteboards"] },
  grayscale: { kind: "grayscale", keepsColor: false, suitableFor: ["documents", "books", "faded", "handwriting"] },
  bw: { kind: "binary", keepsColor: false, suitableFor: ["documents", "receipts", "forms", "books", "ocr", "fax"] },
  bw_stamp: { kind: "binary_color", keepsColor: true, suitableFor: ["contracts", "invoices", "forms", "certificates"] },
  eco: { kind: "grayscale", keepsColor: false, suitableFor: ["printing", "documents", "forms"] },
  photocopy: { kind: "grayscale", keepsColor: false, suitableFor: ["id_cards", "certificates", "printing"] },
  whiteboard: { kind: "color", keepsColor: true, suitableFor: ["whiteboards", "notes"] },
  no_handwriting: { kind: "color", keepsColor: true, suitableFor: ["forms", "books"], minSide: 1000 },
  no_watermark: { kind: "color", keepsColor: true, suitableFor: ["documents", "certificates", "forms"], minSide: 1000 },
  invert: { kind: "color", keepsColor: true, suitableFor: ["any"] },
};
