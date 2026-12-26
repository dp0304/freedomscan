/**
 * Public types of @freedomscan/ocr. CONTRACT: the app's screens, the exports in
 * `@freedomscan/pdf/office` and the native runtime are written against these names; change them
 * only by adding optional fields. Everything in an `OcrDocument` is plain JSON (it crosses the
 * engine bridge and is stored next to the PDF).
 */
import type { RgbaImage } from "@freedomscan/imaging";
import type { ScriptId } from "./scripts/models.ts";

export type { RgbaImage };

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** Pixel coordinates on the upright page (after `DocPage.rotation`). */
export interface Pt {
  x: number;
  y: number;
}

/**
 * Corners in reading order: top-left, top-right, bottom-right, bottom-left of the text. A line that is read from
 * right to left starts at its right end: top-right, top-left, bottom-left, bottom-right.
 */
export type TextQuad = [Pt, Pt, Pt, Pt];

/** Axis-aligned box: [x0, y0, x1, y1] px. */
export type Bounds = [number, number, number, number];

export type Rgb = [number, number, number];

export type Rotation = 0 | 90 | 180 | 270;

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

/** Everything read from one or more pages. Pages, blocks and lines are in reading order. */
export interface OcrDocument {
  version: 1;
  pages: DocPage[];
  /** BCP-47, most used first, e.g. ["zh-Hant", "en"]. */
  languages: string[];
  /** Mean text confidence, 0..1 (0 when there is no text). */
  confidence: number;
}

export interface DocPage {
  /** 1-based. */
  page: number;
  /** Size of the upright page in px; all coordinates below refer to it. */
  width: number;
  height: number;
  /** Clockwise turn that makes the source picture upright (sideways photos). Turn the picture to match. */
  rotation: Rotation;
  /** Pixels per inch, when the source knows it (PDF pages do). Exports otherwise fit the page to a paper size. */
  dpi?: number;
  /** Set in vertical writing: columns run from right to left. */
  vertical: boolean;
  /**
   * Read from right to left (Arabic). Blocks, columns of text and cells are in that order: column 0 of a table is the
   * rightmost one. Boxes and `align` are those of the page; `TableBlock.columnEdges` and `TextBlock.tabs` count from the right.
   */
  rtl?: true;
  blocks: DocBlock[];
  /** Every text line. Blocks and cells point here by index. */
  lines: TextLine[];
  /** Separating lines printed across the page. Lines of tables are in the tables. */
  rules?: PageRule[];
  languages: string[];
  confidence: number;
  /**
   * The page is written in a script that no reader here knows: this one from `SCRIPT_READERS` would read it.
   * Offer it for download; afterwards the page has to be read again.
   */
  wants?: ScriptId;
  timings?: OcrTimings;
}

/** A straight printed line, px. */
export interface PageRule {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
  dashed?: boolean;
  /** Missing: black. */
  color?: Rgb;
}

export interface TextLine {
  text: string;
  quad: TextQuad;
  /** Axis-aligned bounds of `quad`. */
  bounds: Bounds;
  /** Mean character confidence, 0..1. */
  confidence: number;
  /** Written top to bottom (vertical CJK, or text turned by 90°). */
  vertical: boolean;
  /**
   * Where each character of `Array.from(text)` starts and ends along the line, as fractions of its
   * length: [start0, end0, start1, end1, …]. `lineChars` / `lineWords` turn them into boxes.
   */
  spans: number[];
  /** Confidence of each character, 0..1. */
  scores: number[];
  style?: TextStyle;
  /** Read by the reader for this script. Missing: by the base reader. */
  script?: ScriptId;
}

/** One character with its place on the page (see `lineChars`). */
export interface TextChar {
  text: string;
  quad: TextQuad;
  confidence: number;
}

/** A word (Latin) or a single character (CJK) with its box (see `lineWords`). */
export interface TextWord {
  text: string;
  bounds: Bounds;
  confidence: number;
  /** The score of its worst character. */
  low: number;
}

export interface TextStyle {
  /** Font size (em) in page px. `size / page.height * paper height` gives points. */
  size: number;
  bold: boolean;
  italic?: boolean;
  family: "serif" | "sans" | "mono";
  /** Font name, when the source knows it (PDF). */
  font?: string;
  /** Ink colour; left out for black. */
  color?: Rgb;
  underline?: boolean;
}

export type DocBlock = TextBlock | TableBlock | FigureBlock | StampBlock;

export type TextRole =
  | "title"
  | "heading"
  | "paragraph"
  | "list"
  | "caption"
  | "header"
  | "footer"
  | "pageNumber"
  | "footnote";

interface BlockBase {
  /** Unique in the document and stable for the same reading: "p1b3" = page 1, fourth block. */
  id: string;
  box: Bounds;
  confidence: number;
  /** Text columns: which band of the page (top to bottom), which column of it, and how many it has. */
  place: { band: number; column: number; columns: number };
}

export interface TextBlock extends BlockBase {
  type: "text";
  role: TextRole;
  /** Wrapped lines are joined. "\n" = a line break that is meant, "\t" = pieces set apart on one line. */
  text: string;
  /** Indices into `DocPage.lines`. */
  lines: number[];
  /** Headings only: 1 (largest) to 3. */
  level?: 1 | 2 | 3;
  /** Lists only: the mark as printed ("1.", "•", "(三)"), which is also at the start of `text`. */
  marker?: string;
  align: "left" | "center" | "right" | "justify";
  style: TextStyle;
  /** px, relative to the text column. `first` is the extra indent of the first line (may be negative). */
  indent: { left: number; right: number; first: number };
  /** Baseline to baseline, px (0 for a single line). */
  lineHeight: number;
  /** Left edge of each piece after a "\t", px from the left edge of the text column. */
  tabs?: number[];
  vertical?: boolean;
  /** Parts that look different from `style` (a red number behind a black label); `start` and `end` count UTF-16 units of `text`. */
  runs?: { start: number; end: number; style: TextStyle }[];
  /** Background colour of light print on a dark band and of coloured title bars. */
  fill?: Rgb;
}

export interface TableBlock extends BlockBase {
  type: "table";
  rows: number;
  columns: number;
  /** Row-major; a merged cell is listed once, at its top-left position. Every position is covered. */
  cells: TableCell[];
  /** Edges of the grid, px: rows + 1 values and columns + 1 values. */
  rowEdges: number[];
  columnEdges: number[];
  /** Rows at the top that hold column titles. */
  headerRows: number;
  /** Printed lines: a full grid, only some lines, or none. */
  ruling: "full" | "partial" | "none";
  /** Colour of the printed lines. Missing: black. */
  lineColor?: Rgb;
  /** Lines of dashes or dots, as on receipts. */
  lineDashed?: boolean;
  /** Id of the table on the page before that this one carries on. `documentTables` joins them. */
  continues?: string;
}

export interface TableCell {
  row: number;
  column: number;
  rowSpan: number;
  columnSpan: number;
  /** "\n" between lines that are not one wrapped sentence. */
  text: string;
  /** Indices into `DocPage.lines`. */
  lines: number[];
  box: Bounds;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  style: TextStyle;
  /** Printed lines around the cell. */
  borders: { top: boolean; right: boolean; bottom: boolean; left: boolean };
  /** Background colour, when it is not the paper's. */
  fill?: Rgb;
  /** Written from top to bottom in a page that is read across ("购买方信息" beside an address). */
  vertical?: boolean;
  confidence: number;
}

/** A picture, chart, QR code, logo or handwriting that is not text. */
export interface FigureBlock extends BlockBase {
  type: "figure";
  kind: "picture" | "code" | "signature";
  /** Text inside the picture (axis labels …), "" when none. */
  text: string;
  lines: number[];
}

/** A coloured seal or stamp. Printed text under it stays in its own line or cell. */
export interface StampBlock extends BlockBase {
  type: "stamp";
  color: Rgb;
  shape: "round" | "oval" | "rect";
  text: string;
  lines: number[];
}

export interface OcrTimings {
  detect: number;
  recognize: number;
  layout: number;
  total: number;
}

// ---------------------------------------------------------------------------
// Runtime (what a platform provides)
// ---------------------------------------------------------------------------

/**
 * A page picture. `pixels` may be smaller than the picture the runtime reads (`width` × `height`):
 * phones hand over a copy of about 2000 px for the layout while the native module samples the full file.
 */
export interface PageSource {
  /** Size of the full picture; all quads given to the runtime refer to it. Default: size of `pixels`. */
  width?: number;
  height?: number;
  pixels: RgbaImage;
  /** Passed through to the runtime, e.g. the file:// URI the native module reads by itself. */
  ref?: unknown;
}

export type PageInput = RgbaImage | PageSource;

/** Where text is: the detector's probability per map pixel. */
export interface TextMap {
  /** 0..255 (`Uint8Array`) or 0..1 (`Float32Array`), row-major. */
  data: Uint8Array | Float32Array;
  width: number;
  height: number;
  /** Picture px per map px. */
  scaleX: number;
  scaleY: number;
}

/** The recognizer's arg-max for one line, blanks (id 0) left out or not. */
export interface LineTokens {
  ids: ArrayLike<number>;
  /** Time step of each id. Left out when `ids` holds every step. Repeats may be collapsed or not. */
  at?: ArrayLike<number>;
  /** Probability of each id, 0..1. */
  probs: ArrayLike<number>;
  /** Time steps that cover the line, without padding (one step = 8 px at 48 px line height). */
  steps: number;
}

/**
 * The two calls that touch big tensors. The Android app implements them with its native module,
 * everything else with `sessionRuntime`. Box finding, order, characters and layout are TypeScript.
 */
export interface OcrRuntime {
  /** Text map of the page, its longest side scaled to about `maxSide` (multiples of 32). */
  detectText(req: { page: PageSource; maxSide: number; signal?: AbortSignal }): Promise<TextMap>;
  /**
   * Read lines; results in the order of `quads`. Sample each quad exactly as given: the first edge
   * is the reading direction (vertical text and turned pages come with their corners rotated).
   * `script`: with the reader for it (`SCRIPT_READERS`), one of those that `ReadOptions.scripts` named.
   */
  recognizeText(req: { page: PageSource; quads: TextQuad[]; script?: ScriptId; signal?: AbortSignal; onProgress?: (done: number) => void }): Promise<LineTokens[]>;
  dispose?(): void | Promise<void>;
}

export interface Tensor {
  data: Float32Array;
  dims: number[];
}

/** Arg-max index and value over the last axis, computed next to the model (see `ModelSession`). */
export interface ArgmaxOutput {
  ids: Int32Array;
  probs: Float32Array;
  /** Dims without the last axis, e.g. [batch, steps]. */
  dims: number[];
}

/**
 * One loaded network with a single input and output, for runtimes that hand tensors to JavaScript
 * (onnxruntime-web in browsers, onnxruntime-node in tests). `sessionRuntime` builds on it.
 */
export interface ModelSession {
  run(input: Tensor): Promise<Tensor>;
  /**
   * Same, but only the arg-max over the last axis. The recognizer scores ~18 700 characters per
   * step, so a runtime that can reduce natively avoids copying megabytes per line into JS.
   * Optional: without it the reduction runs in JS on `run`'s output.
   */
  runArgmax?(input: Tensor): Promise<ArgmaxOutput>;
  dispose?(): void | Promise<void>;
}
