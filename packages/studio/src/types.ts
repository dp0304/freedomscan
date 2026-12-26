/**
 * What can lie on top of a page image: the contract between the app (which stores layers and shows
 * the tool bars), the touch editor (`stage`) and the painter that burns layers into the page.
 *
 * Page units: the page is always 1000 units wide, whatever its pixels; heights use the same unit
 * (an A4 page is 1000 × 1414.2). So a layer looks the same on a preview and on the full page, and
 * survives a re-render at another resolution. Angles are degrees, clockwise.
 */

export const PAGE_UNITS = 1000;

export type LayerId = string;

interface LayerBase {
  id: LayerId;
  /** 0..1, default 1. */
  opacity?: number;
  /** Can't be selected or moved in the editor. */
  locked?: boolean;
  hidden?: boolean;
}

/** A box: centre-based so rotation needs no extra maths. */
export interface LayerBox {
  /** Centre. */
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotation: number;
}

/** A picture: signature, company stamp, photo, QR code. */
export interface ImageLayer extends LayerBase, LayerBox {
  kind: "image";
  role: "signature" | "stamp" | "picture" | "qr";
  /** Key into the painter's assets (the app maps it to a file). */
  asset: string;
  /** Recolour the picture's opaque pixels (ink colour of a signature). */
  tint?: string;
  /** Multiply looks like ink on paper: table lines and print stay visible under a stamp. */
  blend?: "normal" | "multiply";
}

export type FontKey = "sans" | "serif" | "mono" | "kai" | "hand";

export interface TextLayer extends LayerBase, LayerBox {
  kind: "text";
  /** `cell`: one character per box in a form; `title`: page title. */
  role?: "text" | "date" | "title" | "cell";
  text: string;
  font: FontKey;
  /** Letter height (em) in page units. */
  size: number;
  weight: 400 | 500 | 700;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color: string;
  align: "left" | "center" | "right";
  /** Multiple of `size`, default 1.35. */
  lineHeight?: number;
  /** Extra space between characters, in em. */
  letterSpacing?: number;
  /** Text runs top to bottom, columns right to left. With `wrap`, columns are `h` long and `w` follows the text. */
  vertical?: boolean;
  /** Fill behind the text (hides what is below). */
  background?: string | null;
  /** Lay out in a box of width `w` (wraps); false: one line per "\n", `w` and `h` follow the text. */
  wrap?: boolean;
}

export interface InkStroke {
  /** x, y, pressure (0..1) triples in page units. */
  points: number[];
  width: number;
  color: string;
  /** `marker` is translucent and multiplies; `eraser` removes ink of the same layer. */
  tool: "pen" | "marker" | "eraser";
}

/** Free drawing. One layer per page collects all strokes until "done". */
export interface InkLayer extends LayerBase {
  kind: "ink";
  strokes: InkStroke[];
}

export type ShapeName = "rect" | "oval" | "line" | "arrow" | "check" | "cross" | "dot" | "highlight" | "underline" | "strikeout" | "redact" | "mosaic";

/**
 * `redact` is an opaque block, `mosaic` pixelates what is below: both are burned in when saving.
 * The size of a mosaic's tiles is its `strokeWidth`; 0 takes one that suits the box.
 */
export interface ShapeLayer extends LayerBase, LayerBox {
  kind: "shape";
  shape: ShapeName;
  stroke: string | null;
  strokeWidth: number;
  fill: string | null;
}

export interface WatermarkLayer extends LayerBase {
  kind: "watermark";
  text: string;
  font: FontKey;
  weight: 400 | 700;
  color: string;
  /** Letter height in page units. */
  size: number;
  rotation: number;
  /** `tile`: repeated across the page with the gaps below; `single`: once, centred. */
  mode: "tile" | "single";
  gapX: number;
  gapY: number;
}

export type PageCorner = "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right";

/** Page title, page number, date in a margin. Tokens: {title} {page} {pages} {date}. */
export interface MarginLayer extends LayerBase {
  kind: "margin";
  text: string;
  at: PageCorner;
  font: FontKey;
  size: number;
  weight: 400 | 700;
  color: string;
  /** Distance from the page edge in page units, default 28. */
  inset?: number;
}

export type Layer = ImageLayer | TextLayer | InkLayer | ShapeLayer | WatermarkLayer | MarginLayer;
export type LayerKind = Layer["kind"];

/** Values for the tokens in `MarginLayer.text`. */
export interface PageInfo {
  title: string;
  page: number;
  pages: number;
  /** Already formatted for the user's locale. */
  date: string;
}

/** Decoded pictures by asset key. */
export type LayerAssets = Record<string, CanvasImageSource & { width: number; height: number }>;

/** The part of a 2D context the painter uses: works on `OffscreenCanvas` and `<canvas>`. */
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// ---------------------------------------------------------------------------------------------
// The touch editor
// ---------------------------------------------------------------------------------------------

/** What a finger does on the page. Two fingers always zoom and pan. */
export type StageTool =
  /**
   * Tap selects a layer, drag moves it, handles scale and rotate; dragging empty space pans. `place`: every tap on an
   * empty place sends `tap`, also one that ends a selection: for putting one thing after another into a form.
   */
  | { tool: "select"; place?: boolean }
  | { tool: "pan" }
  | { tool: "pen" | "marker"; color: string; width: number }
  | { tool: "eraser"; width: number }
  /** Paint a mask over what should go (AI erase). `width` in page units. */
  | { tool: "mask-brush"; width: number }
  /** Draw a box over what should go or be hidden. */
  | { tool: "mask-box" }
  | { tool: "shape"; shape: ShapeName; stroke: string | null; strokeWidth: number; fill: string | null }
  /** Tap one of `hotspots` (recognised lines of text, found objects). */
  | { tool: "hotspot" };

/** Something on the page image that can be tapped: a line of text, a counted object, a table. */
export interface Hotspot {
  id: string;
  /** Four corners in page units, clockwise from top-left. */
  quad: [number, number, number, number, number, number, number, number];
  /** `line`: soft box; `dot`: numbered marker (counting); `area`: outline with a label. */
  look: "line" | "dot" | "area";
  label?: string;
  selected?: boolean;
  /** Colour of the box; default the accent colour. */
  tone?: "accent" | "good" | "bad" | "warn";
}

/** Part of the page in page units: x, y, w, h, from its top left corner. */
export type PageArea = [number, number, number, number];

/** A mask the user drew (erase, object to count), in page units. `fillMask` turns it into pixels. */
export interface MaskDrawing {
  /** Brush strokes: `points` are x, y pairs, `width` is the diameter of the round brush. */
  strokes: { points: number[]; width: number }[];
  boxes: PageArea[];
}

export interface StageState {
  /**
   * Page image; the stage reads it itself. The old one stays on the screen until the new one is decoded, then
   * it fades over. `layers`, `mask` and `hotspots` that change in the same update wait for it: what was erased
   * goes together with its veil, and what was burned in never shows twice or not at all.
   */
  image: { uri: string; width: number; height: number };
  layers: Layer[];
  selected: LayerId | null;
  tool: StageTool;
  hotspots?: Hotspot[];
  mask?: MaskDrawing;
  /**
   * The page before the change, same shape as `image`. `split`: a divider to drag. `hold`: shown while
   * a finger rests on the page, or while the app says so (`peek`, for a button in its bar). `labels`
   * name the two sides in the user's language; without them no labels are drawn.
   */
  compare?: { uri: string; mode: "hold" | "split"; labels?: { before: string; after: string } } | null;
  /** Uri per asset key used by `layers`. */
  assets: Record<string, string>;
  /**
   * Space covered by the app's bars, in CSS px: the page is centred in what is left. When a keyboard
   * takes a large part of the screen while a layer is selected, the zoom stays and the page moves so
   * that the layer is visible; it moves back when the space is free again.
   */
  insets: { top: number; right: number; bottom: number; left: number };
  /** `background` behind the page, `accent` for selection and marks, `handle` for the knobs' fill. */
  theme: { background: string; accent: string; handle: string };
  page: PageInfo;
}

/** Where to zoom: a layer, an area in page units (x, y, w, h) or a factor (1 = the whole page is visible). */
export type ZoomTarget = { layer: LayerId } | { area: PageArea } | { scale: number };

export type StageEvent =
  /** The page picture is on screen (again after every new `image`). */
  | { type: "ready" }
  /** After a gesture ended (not while it runs): one event is one undo step. */
  | { type: "layers"; layers: Layer[]; reason: "move" | "resize" | "rotate" | "draw" | "delete" | "duplicate" }
  | { type: "select"; id: LayerId | null }
  /** Double tap or tap on the selected text layer: open the keyboard. */
  | { type: "edit-text"; id: LayerId }
  /** After every stroke and every change of a box: the whole mask, not only what is new. One event is one undo step. */
  | { type: "mask"; mask: MaskDrawing }
  | { type: "hotspot"; id: string }
  /** Tap on the page where nothing is, in page units. A tap that ends a selection only sends `select`, unless the tool says `place`. */
  | { type: "tap"; x: number; y: number }
  /**
   * Zoom (1 = the whole page is visible), the frame of the selected layer in CSS px for toolbars that follow it, and
   * the part of the page between the app's bars, for new layers (`placeLayer`). At most every 80 ms while the page moves.
   */
  | { type: "view"; scale: number; selection: { x: number; y: number; w: number; h: number } | null; visible: PageArea }
  /** A moment worth a tick of the phone's motor: snapped to a guide, picked something, hit a limit. */
  | { type: "haptic"; kind: "snap" | "select" | "limit" }
  /** ⌘Z / ⇧⌘Z (Ctrl on Windows): the app owns the history. */
  | { type: "undo" }
  | { type: "redo" }
  | { type: "error"; message: string };
