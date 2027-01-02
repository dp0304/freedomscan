/**
 * The scan engine: every heavy @freedomscan/imaging call the web app makes, as named operations
 * over plain data. It runs inside a Web Worker (./scan.worker.ts) so the page stays responsive,
 * or in the page itself where workers / OffscreenCanvas are missing (./client.ts decides).
 *
 * Photos are decoded at SCAN_MAX_SIDE (3200 px: ≈ 220 dpi on a full-frame A4 page). The editor
 * works on a ≈ 1400 px copy of the flattened page (live filters and sliders); the full page is
 * processed once, on save, replaying exactly the choices made on the copy (same fixes, same
 * resolved filter), so what you saw is what you get.
 *
 * Every image an operation returns is freshly allocated: the worker transfers result buffers to
 * the page, so nothing that is cached here may be returned as is.
 */
import type {
  AutoFixId,
  BrushStroke,
  CardSideResult,
  CopyItem,
  CopyPlacement,
  CopyWarning,
  DetectDocumentOptions,
  DocumentKind,
  DocumentSizeId,
  ExamCleanStats,
  FilterMode,
  HandwritingSegmentation,
  InkPlane,
  MrzFormat,
  Quad,
  QuadDetection,
  ResolvedFilter,
  Rgb,
  RgbaImage,
  TextRenderer,
} from "@freedomscan/imaging";
import {
  dataPageSize,
  denormQuad,
  guessSizeId,
  isCardShaped,
  isFullFrame,
  isNeutral,
  isUsableQuad,
  looksLikeSpread,
  NEUTRAL_ADJUST,
  normQuad,
  PREVIEW_SIDE,
  quadKey,
  SCAN_FILTERS,
  SCAN_MAX_SIDE,
  toDetection,
  type Adjustments,
  type Detection,
  type FlatWish,
  type NormQuad,
  type Rotation,
  type ScanSettings,
  type SheetFound,
} from "./helpers.ts";
import { EngineError } from "./error.ts";
import { pictureOps, type PictureOps } from "./pictures.ts";

export { EngineError };

type Imaging = typeof import("./imaging.ts");

export type Source = Blob | RgbaImage;
export type Timings = Record<string, number>;

export interface EngineHost {
  imaging: Imaging;
  decode(blob: Blob, maxSide: number): Promise<RgbaImage>;
  encodeJpeg(img: RgbaImage, quality: number): Promise<Uint8Array>;
  /** Text for watermarks (canvas, system fonts); without it copies get no watermark. */
  renderText?: TextRenderer;
  /** Asks the network what is written and what is printed (null: it is not there). Without it, ink is judged by its colour and shape. */
  findWriting?(ink: InkPlane): Promise<HandwritingSegmentation | null>;
}

// ------------------------------------------------------------------------------------ operations

export interface PrepareResult {
  /** The page was found and flattened (false = the whole photo is used). */
  found: boolean;
  confidence: number;
  /** The detector's outline (null = nothing found); `reliable: false` → ask with the corner editor. */
  detection: Detection | null;
  /** The photo is out of focus or shaken (`assessQuality`). */
  blurry: boolean;
  /** Size of the flattened page at full resolution. */
  width: number;
  height: number;
  /** The look to start with: "auto", or a calmer one for a photo of a screen. */
  defaultFilter: FilterMode;
  /** Wide enough to be an open book. */
  spread: boolean;
  timings: Timings;
}

export interface PreviewResult {
  /** One image, or two for a book spread. */
  images: RgbaImage[];
  /** What was put right on the paper itself (null: a book spread, or the page as it was photographed). */
  sheet: SheetFound | null;
  /** Fixes the one-tap fix applied, per image. */
  applied: AutoFixId[][];
  /** What "auto" resolves to, per image (only when the filter is auto). */
  resolved: ResolvedFilter[] | null;
  /** Whether it is a photograph (true) or a page (false), per image; null: neither, there is no paper on it. */
  photo: (boolean | null)[];
  thumbs?: { mode: FilterMode; image: RgbaImage }[];
  timings: Timings;
}

export interface RenderedPage {
  bytes: Uint8Array;
  width: number;
  height: number;
  /** The same page for the text reader, in the photo's own colours: every look costs letters. */
  reading?: RgbaImage;
}

export interface DocLoadResult {
  /** The flattened document, ≤ DOC_PREVIEW_SIDE (the full one stays in the engine under `key`). */
  preview: RgbaImage;
  width: number;
  height: number;
  found: boolean;
  mrz: { format: MrzFormat | null; rotation: Rotation; confidence: number } | null;
  /** Cut out of a photo of the open booklet. */
  dataPage: boolean;
  side: CardSideResult["side"] | null;
  sideScore: number;
  /** What was put right on the card or the sheet of paper. */
  sheet: SheetFound;
  /** Paper tint (0 = white … ≈ 0.3 pink / yellow carbon paper). */
  paperTint: number;
  /** No outline, or an unsure one, and no data page from the MRZ: ask with the corner editor. */
  needsCorners: boolean;
  blurry: boolean;
  timings: Timings;
}

/** A page of an exam: a photo of it, or (`flat`) the page itself, a PDF's as a picture. */
export interface ExamJob {
  key: string;
  source: Source;
  flat?: boolean;
  /** Corners from the corner editor. */
  quad?: NormQuad | null;
  /** false: bends and fingers stay as they were photographed. */
  repair?: boolean;
}

/** What stays on it. */
export interface ExamChoice {
  keepRed: boolean;
  keepPencil: boolean;
  /** Where the network can't tell: take black pen off by its looks (experimental). */
  blackInk: boolean;
}

export interface ExamLoadResult {
  /** The page as photographed (JPEG, small), to look at until it is cleaned. */
  view: Uint8Array;
  width: number;
  height: number;
  found: boolean;
  /** Photos only (a PDF page is flat). */
  needsCorners: boolean;
  blurry: boolean;
  /** What was put right on the paper itself. */
  sheet: SheetFound;
  timings: Timings;
}

/** Finished JPEGs of the whole page, so what is shown is what is saved. */
export interface ExamCleaned {
  /** In the same look, with everything on it. */
  before: Uint8Array;
  after: Uint8Array;
  width: number;
  height: number;
  /** Paper colour, for the brush. */
  paper: Rgb;
  stats: ExamCleanStats;
  timings: Timings;
}

export interface OpMap extends PictureOps {
  prepare: [{ key: string; source: Source; maxSide?: number }, PrepareResult];
  /** The photo as taken (≤ maxSide) and the detected outline, for the corner editor. */
  photo: [{ key: string; maxSide?: number }, { image: RgbaImage; detection: Detection | null }];
  preview: [{ key: string; source: Source; settings: ScanSettings; thumbs?: boolean; original?: boolean }, PreviewResult];
  render: [
    {
      key: string;
      source: Source;
      settings: ScanSettings;
      /** From the editor's preview; null = measure on the full page. */
      applied: AutoFixId[][] | null;
      resolved: ResolvedFilter[] | null;
      photo?: (boolean | null)[] | null;
      sheet?: SheetFound | null;
      maxSide?: number;
      quality?: number;
      /** With a copy for the text reader. */
      reading?: boolean;
    },
    { pages: RenderedPage[]; timings: Timings },
  ];
  release: [{ keys: string[] }, null];
  /** An exam page, flattened but in its own colours: they tell answers from print. */
  examLoad: [ExamJob, ExamLoadResult];
  examClean: [ExamJob & ExamChoice, ExamCleaned];
  /**
   * Black-ink answers that stayed without the network: the experimental classifier run on a small
   * copy (share of the print's pixel count). Only a hint for the UI.
   */
  examProbe: [ExamJob & ExamChoice, { blackInk: number; timings: Timings }];
  /** Brush strokes in page pixels on the two pictures of `examClean`, all of them every time. */
  examBrush: [{ before: Blob; after: Blob; paper: Rgb; strokes: BrushStroke[] }, RenderedPage & { timings: Timings }];
  docLoad: [
    {
      key: string;
      source: Source;
      maxSide?: number;
      mrz?: boolean;
      side?: boolean;
      /** Shape prior for the detector. */
      expect?: DocumentKind;
      /** Corners from the corner editor (replace detection and the data-page cut). */
      quad?: NormQuad | null;
      /** false: corners, bends and fingers stay as they were photographed. */
      repair?: boolean;
    },
    DocLoadResult,
  ];
  /** A document's look (filter, B&W + seals, carbon-form cleaning) on a small copy. */
  docLook: [{ key: string; mode: DocLook; fix?: boolean; rotation?: Rotation; maxSide?: number }, { image: RgbaImage; timings: Timings }];
  /** The same at full resolution, as JPEG. */
  docRender: [{ key: string; mode: DocLook; fix?: boolean; rotation?: Rotation; quality?: number }, RenderedPage & { timings: Timings }];
  /** True-size copies of loaded documents on A4 / Letter (`encode` = JPEG pages, else images). */
  copies: [
    {
      items: { key: string; sizeId?: DocumentSizeId; rotation?: Rotation; label?: string }[];
      paper: "a4" | "letter";
      dpi: number;
      look: FilterMode;
      fix: boolean;
      watermark?: string;
      encode?: boolean;
    },
    CopiesResult,
  ];
  book: [
    {
      source: Source;
      maxSide?: number;
      split: boolean;
      filter: FilterMode;
      fix: boolean;
      fingers: boolean;
      /** Keep the photo for the corner editor under this key (release it after). */
      key?: string;
      /** Corners from the corner editor. */
      quad?: NormQuad | null;
    },
    { pages: (RenderedPage & { preview: RgbaImage })[]; flattened: boolean; blurry: boolean; needsCorners: boolean; timings: Timings },
  ];
  bench: [{ source: Source; maxSide?: number }, { width: number; height: number; timings: Timings }];
}

export type DocLook = FilterMode | "carbon";

export interface CopiesResult {
  dpi: number;
  page: { width: number; height: number };
  /** Page images (preview) or JPEG pages (`encode`). */
  images: RgbaImage[] | null;
  pages: RenderedPage[] | null;
  placements: CopyPlacement[];
  warnings: CopyWarning[];
  timings: Timings;
}

export type OpName = keyof OpMap;
export type OpArg<K extends OpName> = OpMap[K][0];
export type OpResult<K extends OpName> = OpMap[K][1];

// ------------------------------------------------------------------------------------ caches

/** Small LRU with a byte budget for the editor's intermediate images. */
class Memo {
  private map = new Map<string, { value: unknown; bytes: number }>();
  private total = 0;
  private readonly budget: number;
  constructor(budget: number) {
    this.budget = budget;
  }
  get<T>(key: string, make: () => T): T {
    const hit = this.map.get(key);
    if (hit) {
      this.map.delete(key);
      this.map.set(key, hit);
      return hit.value as T;
    }
    const value = make();
    const bytes = sizeOf(value);
    this.map.set(key, { value, bytes });
    this.total += bytes;
    for (const [k, v] of this.map) {
      if (this.total <= this.budget || k === key) break;
      this.map.delete(k);
      this.total -= v.bytes;
    }
    return value;
  }
  peek<T>(key: string): T | undefined {
    return this.map.get(key)?.value as T | undefined;
  }
  drop(prefix: string) {
    for (const [k, v] of this.map) {
      if (k.startsWith(prefix)) {
        this.map.delete(k);
        this.total -= v.bytes;
      }
    }
  }
}

function sizeOf(v: unknown): number {
  if (!v || typeof v !== "object") return 0;
  if (ArrayBuffer.isView(v)) return v.byteLength;
  if (Array.isArray(v)) return v.reduce((s: number, x) => s + sizeOf(x), 0);
  let s = 0;
  for (const x of Object.values(v)) s += sizeOf(x);
  return s;
}

interface ScanSession {
  quad: Quad | null;
  found: boolean;
  /** An open book, as far as one can see. */
  spread: boolean;
  confidence: number;
  /** Decoded photo size the quad refers to. */
  srcWidth: number;
  srcHeight: number;
  /** Working copies (≤ PREVIEW_SIDE). */
  photo: RgbaImage;
  page: RgbaImage;
  fullWidth: number;
  fullHeight: number;
}

interface ExamSession extends Omit<ExamLoadResult, "view" | "timings"> {
  page: RgbaImage;
  /** The corners it was cut out with. */
  cut: string;
  writing?: HandwritingSegmentation;
}

/** The photo as taken, kept small for the corner editor. */
interface PhotoEntry {
  photo: RgbaImage;
  detection: Detection | null;
}

const MIN_CONFIDENCE = 0.35;
/** An outline the detector is unsure of and that takes up less of the photo than this is something printed on the page, not the page. */
const MIN_UNSURE_SHARE = 0.2;
const DOC_PREVIEW_SIDE = 720;
/** Exam pages kept at full size (30 MB each); the others are made again from their photo. */
const EXAMS_KEPT = 3;
/** Card-side evidence is measured on a copy this size (plenty for a portrait photo / emblem). */
const SIDE_WORK_SIDE = 1000;
const THUMB_WORK_SIDE = 480;
const THUMB_SIDE = 200;
/** The black-ink probe runs on a copy this size (≈ 100 dpi on A4: enough for its layout cues). */
const PROBE_SIDE = 1200;

/** What the base image of a scan page depends on. */
type Stage = Pick<ScanSettings, "crop" | "book" | "quad" | "fix" | "flat">;
const AUTO_STAGE: Stage = { crop: "page", book: false, quad: null, fix: true, flat: "auto" };

const cutKey = (st: Stage): string => (st.crop === "photo" || (st.quad && isFullFrame(st.quad)) ? "photo" : st.quad ? quadKey(st.quad) : "page");
const stageKey = (st: Stage): string => `${cutKey(st)}|${st.book ? "book" : `${st.fix ? "fix" : "asis"}-${st.flat}`}`;

/** Bends below this share of the longer side stay unless somebody asks: nobody sees them, and drawing the page anew softens it. */
const VISIBLE_BOW = 0.004;

/** What is to be put right on the paper itself. */
interface SheetWish {
  /** Take off fingers, and the table that shows at the edges. */
  clean: boolean;
  corners: boolean;
  flat: FlatWish;
}
const AS_IT_IS: SheetWish = { clean: false, corners: false, flat: "never" };
/** Paper bends and is held with fingers; a card does not, but it has round corners. */
const PAPER: SheetWish = { clean: true, corners: false, flat: "auto" };
const CARD: SheetWish = { clean: false, corners: true, flat: "never" };

/** The photo a page was cut out of, and along which outline; null: the page is the whole photo. */
type CutFrom = { photo: RgbaImage; quad: Quad } | null;

/** What is known about a page when it gets its look (`photo`: see `PreviewResult`; null also when nobody has looked yet). */
interface Known {
  moire: number;
  photo: boolean | null;
}
const knownPhoto = (photo: boolean | null): { photo?: boolean } => (photo === null ? {} : { photo });

// ------------------------------------------------------------------------------------ engine

export function createEngine(host: EngineHost) {
  const im = host.imaging;
  const memo = new Memo(220 * 1024 * 1024);
  const scans = new Map<string, ScanSession>();
  const exams = new Map<string, ExamSession>();
  const docs = new Map<string, RgbaImage>();
  const photos = new Map<string, PhotoEntry>();
  const pictures = pictureOps(im);

  const now = () => performance.now();
  const timed = <T>(timings: Timings, name: string, fn: () => T): T => {
    const t0 = now();
    const out = fn();
    timings[name] = Math.round((timings[name] ?? 0) + now() - t0);
    return out;
  };
  const timedAsync = async <T>(timings: Timings, name: string, fn: () => Promise<T>): Promise<T> => {
    const t0 = now();
    const out = await fn();
    timings[name] = Math.round((timings[name] ?? 0) + now() - t0);
    return out;
  };

  async function load(source: Source, maxSide: number, timings: Timings): Promise<RgbaImage> {
    if (!(source instanceof Blob)) {
      const m = Math.max(source.width, source.height);
      return m > maxSide ? timed(timings, "resize", () => im.resizeToFit(source, maxSide)) : source;
    }
    try {
      return await timedAsync(timings, "decode", () => host.decode(source, maxSide));
    } catch (e) {
      throw new EngineError("decode", (e as Error)?.message);
    }
  }

  /** What the network says about a page. `id`: kept under this name, so that a page loses the same strokes on its working copy and at full size. */
  async function writingOn(id: string | null, page: RgbaImage, timings: Timings): Promise<HandwritingSegmentation | null> {
    const known = id ? memo.peek<HandwritingSegmentation>(id) : undefined;
    if (known || !host.findWriting) return known ?? null;
    const ink = timed(timings, "inkPlane", () => im.withReadableLetters(im.inkPlane(page, im.HANDWRITING_SIDE)));
    const found = await timedAsync(timings, "findWriting", () => host.findWriting!(ink));
    if (found && id) memo.get(id, () => found);
    return found;
  }

  /** A look, with the network's help where that makes a difference. */
  async function applyFilter(img: RgbaImage, mode: FilterMode, { moire, photo }: Known, id: string | null, timings: Timings): Promise<RgbaImage> {
    const segmentation = mode === "no_handwriting" ? await writingOn(id, img, timings) : null;
    return timed(timings, `filter:${mode}`, () => im.applyFilter(img, mode, { moire, ...knownPhoto(photo), ...(segmentation ? { segmentation } : {}) }));
  }
  const writingId = (key: string, st: Stage, page: number): string => `${key}|writing|${stageKey(st)}|${page}`;

  /** Adjustments + rotation; always returns a new image. */
  function finish(img: RgbaImage, adjust: Adjustments, rotation: Rotation, timings: Timings): RgbaImage {
    let out = img;
    let copied = false;
    if (!isNeutral(adjust)) {
      out = timed(timings, "adjust", () => im.adjustImage(out, adjust));
      copied = true;
    }
    if (rotation) {
      out = timed(timings, "rotate", () => im.rotate(out, rotation));
      copied = true;
    }
    return copied ? out : im.cloneImage(out);
  }

  /** The page in a photo, and where to cut: nowhere when nothing is sure, or when the picture is the page already. */
  function findPage(img: RgbaImage, timings: Timings, opts: DetectDocumentOptions = {}): { det: QuadDetection | null; quad: Quad | null } {
    const seen = timed(timings, "detect", () => im.detectDocument(img, { ...opts, whole: true }));
    const det = seen?.reliable === false && !isUsableQuad(normQuad(seen.quad, img.width, img.height), MIN_UNSURE_SHARE) ? null : seen;
    return { det, quad: det && !det.whole && det.confidence >= MIN_CONFIDENCE ? det.quad : null };
  }

  async function prepare(arg: OpArg<"prepare">): Promise<PrepareResult> {
    const timings: Timings = {};
    const maxSide = arg.maxSide ?? SCAN_MAX_SIDE;
    const img = await load(arg.source, maxSide, timings);
    const { det, quad } = findPage(img, timings, { expect: "page" });
    const full = quad ? timed(timings, "warp", () => im.warpPerspective(img, quad, { trim: true })) : img;
    const page = timed(timings, "proxy", () => im.resizeToFit(full, PREVIEW_SIDE));
    const photo = quad ? timed(timings, "proxy", () => im.resizeToFit(img, PREVIEW_SIDE)) : page;
    const quality = timed(timings, "quality", () => im.assessQuality(img, det ? det.quad : undefined));
    const detection = toDetection(det, img.width, img.height);
    memo.drop(`${arg.key}|`);
    photos.set(arg.key, { photo, detection });
    const session: ScanSession = {
      quad,
      found: !!quad,
      spread: isSpread(page),
      confidence: det?.confidence ?? 0,
      srcWidth: img.width,
      srcHeight: img.height,
      photo,
      page,
      fullWidth: full.width,
      fullHeight: full.height,
    };
    scans.set(arg.key, session);
    const fixed = fixedStage(arg.key, session, AUTO_STAGE, true, timings);
    // A photo of a screen starts with the look "auto" finds for it, by name.
    const isPhoto = fixed.photo[0] ?? null;
    const auto = timed(timings, "auto", () => im.analyzeFilter(fixed.images[0]!, { moire: fixed.moire[0] ?? 0, ...knownPhoto(isPhoto) }));
    return {
      found: session.found,
      confidence: session.confidence,
      detection,
      // (soft parts of a photograph say nothing about the shot; its edges do. A card is small print.)
      blurry: quality.hints.includes("blurry") && !(isPhoto && quality.outlineSigma === undefined && !im.isIdCard(page)),
      width: full.width,
      height: full.height,
      defaultFilter: auto.reason === "moire" ? auto.mode : "auto",
      spread: session.spread,
      timings,
    };
  }

  /** An open book and not just any wide page: something runs down its middle, a shadow or a gap. */
  function isSpread(page: RgbaImage): boolean {
    if (!looksLikeSpread(page.width, page.height) || page.width / page.height >= 1.65) return false;
    const gutter = im.findBookGutter(page);
    return gutter.confidence >= 0.55 && Math.abs(gutter.x / page.width - 0.5) <= 0.08;
  }

  /** A repair that fails leaves the page as it was: no scan is lost over it. */
  function attempt<T>(timings: Timings, name: string, fn: () => T): T | null {
    try {
      return timed(timings, name, fn);
    } catch {
      return null;
    }
  }

  /**
   * The paper itself, before anything is done about its light and colours, as in the phone app: fingers at
   * its edge and the table beside it are painted over while they still have their colour, then it is laid
   * flat. On a card, the table that shows outside its round corners goes. `replay`: what was found on the
   * small copy, so that the full page is treated exactly like its preview; without it, `from` tells what the
   * table looks like.
   */
  function sheetStage(sheet: RgbaImage, wish: SheetWish, replay: SheetFound | null | undefined, from: CutFrom, timings: Timings): { image: RgbaImage; found: SheetFound } {
    const found: SheetFound = {};
    let image = sheet;
    if (wish.corners && (!replay || replay.corners)) {
      const r = attempt(timings, "corners", () => im.cardCorners(sheet));
      if (r?.corners) {
        found.corners = true;
        image = r.image;
      }
    }
    if (wish.clean && (replay ? replay.fingers : attempt(timings, "fingers", () => im.detectFingers(image).boxes.length > 0))) {
      const without = attempt(timings, "fingers", () => im.removeFingers(image));
      if (without) {
        found.fingers = true;
        image = without;
      }
    }
    // (what is bent shows against the table: it is covered on what gets drawn, not on what is looked at)
    let pixels = image;
    const edges = !wish.clean ? null : replay ? replay.edges : from && attempt(timings, "edges", () => im.pageEdges(image, from.photo, from.quad));
    if (edges) {
      const covered = attempt(timings, "edges", () => im.coverEdges(image, edges));
      if (covered) {
        found.edges = edges;
        pixels = covered;
      }
    }
    if (wish.flat !== "never" && (!replay || replay.bow)) {
      const long = Math.max(image.width, image.height);
      const minBow = replay?.bow ? (replay.bow * long) / 2 : wish.flat === "auto" ? VISIBLE_BOW * long : undefined;
      const r = attempt(timings, "flatten", () => im.flattenPage(image, { pixels, ...(replay?.bend ? { bend: replay.bend } : minBow === undefined ? {} : { minBow }) }));
      if (r && !r.flat) {
        found.bow = Math.max(r.bow, r.sideBow) / long;
        if (r.bend) found.bend = r.bend;
        pixels = r.image;
      }
    }
    return { image: pixels, found };
  }

  /** The repairs somebody wants on a page. An open book is bent in its own way: that is what "two pages" is for. */
  function sheetWish(st: Pick<ScanSettings, "fix" | "flat">, page: RgbaImage, spread: boolean): SheetWish {
    if (isCardShaped(page.width, page.height)) return { ...(st.fix ? CARD : AS_IT_IS), flat: st.flat === "always" ? "always" : "never" };
    return { clean: st.fix, corners: false, flat: st.flat === "auto" && (!st.fix || spread) ? "never" : st.flat };
  }

  async function session(key: string, source: Source, timings: Timings): Promise<ScanSession> {
    let s = scans.get(key);
    if (!s) {
      const r = await prepare({ key, source });
      Object.assign(timings, r.timings);
      s = scans.get(key)!;
    }
    return s;
  }

  /** The page: the detected one, the corners set by hand, or the whole photo. */
  function pageStage(key: string, s: ScanSession, st: Stage, timings: Timings): RgbaImage {
    if (st.crop === "photo") return s.photo;
    const quad = st.quad;
    if (!quad) return s.page;
    if (isFullFrame(quad)) return s.photo;
    return memo.get(`${key}|page|${quadKey(quad)}`, () => timed(timings, "warp", () => im.warpPerspective(s.photo, denormQuad(quad, s.photo.width, s.photo.height), { trim: true })));
  }

  /** Where `pageStage` cut. */
  function cutFrom(s: ScanSession, st: Stage): CutFrom {
    const quad = st.crop === "photo" ? null : (st.quad ?? (s.quad && normQuad(s.quad, s.srcWidth, s.srcHeight)));
    return quad && !isFullFrame(quad) ? { photo: s.photo, quad: denormQuad(quad, s.photo.width, s.photo.height) } : null;
  }

  /**
   * The page before fixes / filter, put right as a sheet of paper; or both pages of a book spread:
   * flattened from the cropped spread (the library then trims each page to its own edges and paints out
   * fingers; on the raw photo its crop keeps cover bands and page stacks — bench book-easy / medium).
   */
  function pagesOf(page: RgbaImage, st: Stage, spread: boolean, replay: SheetFound | null | undefined, from: CutFrom, timings: Timings): { images: RgbaImage[]; sheet: SheetFound | null } {
    if (st.book) return { images: timed(timings, "book", () => im.flattenBookSpread(page, { fingers: "remove" })), sheet: null };
    const { image, found } = sheetStage(page, sheetWish(st, page, spread), replay, from, timings);
    return { images: [image], sheet: found };
  }

  function baseStage(key: string, s: ScanSession, st: Stage, timings: Timings): { images: RgbaImage[]; sheet: SheetFound | null } {
    const page = pageStage(key, s, st, timings);
    return memo.get(`${key}|base|${stageKey(st)}`, () => pagesOf(page, st, s.spread, null, cutFrom(s, st), timings));
  }

  /**
   * The one-tap fix (what the preview found, when `replay` is given) and the moiré score of the page
   * before it. Once the fix has removed a screen's pattern, "auto" can no longer see it and reads the
   * faint leftover as text (B&W: dashes), so every "auto" gets the score as a hint (≥ 0.5 → color).
   * Without "moire" in `replay` it is not measured: the preview found it below 0.5, where it changes
   * nothing. `look`: a look follows, which evens out the light itself (and needs to see it as photographed).
   */
  function fixPage(img: RgbaImage, look: boolean, timings: Timings, replay?: readonly AutoFixId[], photo: boolean | null = null) {
    const r = timed(timings, "autoFix", () => im.autoFix(img, { ...(replay ? { replay } : {}), beforeLook: look, ...knownPhoto(photo) }));
    return { image: r.image, applied: r.applied, moire: r.analysis.moire?.score ?? 0 };
  }

  /**
   * What the reader gets: the photo's own colours, for every look costs letters. Only what isn't on
   * the page goes, if the fix found it: print from the back of thin paper, the pattern of a screen.
   * (Grain may stay: through it the reader makes no more mistakes than without it.)
   */
  function forReading(page: RgbaImage, applied: readonly AutoFixId[], timings: Timings): RgbaImage {
    const repairs = applied.filter((id) => id === "show_through" || id === "moire");
    return repairs.length ? timed(timings, "autoFix", () => im.autoFix(page, { replay: repairs, skip: ["grain"], beforeLook: true }).image) : im.cloneImage(page);
  }

  /** Per page: image fixed for a look, fixes applied, moiré hint (0 unfixed: "auto" still sees the pattern), photograph or page. */
  function fixedStage(key: string, s: ScanSession, st: Stage, fix: boolean, timings: Timings) {
    const base = baseStage(key, s, st, timings).images;
    const photo = memo.get(`${key}|photo|${stageKey(st)}`, () => base.map((img) => im.isIdCard(img) || (im.isPhotograph(img) ?? null)));
    if (!fix) return { images: base, applied: base.map(() => [] as AutoFixId[]), moire: base.map(() => 0), photo };
    return memo.get(`${key}|fix|${stageKey(st)}`, () => {
      const results = base.map((img) => fixPage(img, true, timings));
      return { images: results.map((r) => r.image), applied: results.map((r) => r.applied), moire: results.map((r) => r.moire), photo };
    });
  }

  /** The one-tap fix changes light and colours: the original look, the photo's own, goes without it. */
  const isFixed = (st: Pick<ScanSettings, "fix" | "filter">): boolean => st.fix && st.filter !== "original";

  async function filteredStage(key: string, s: ScanSession, st: ScanSettings, timings: Timings): Promise<RgbaImage[]> {
    const fixed = fixedStage(key, s, st, isFixed(st), timings);
    if (st.filter === "original") return fixed.images;
    const at = `${key}|filter|${stageKey(st)}|${st.fix}|${st.filter}`;
    const known = memo.peek<RgbaImage[]>(at);
    if (known) return known;
    const images: RgbaImage[] = [];
    for (const [i, img] of fixed.images.entries()) images.push(await applyFilter(img, st.filter, { moire: fixed.moire[i] ?? 0, photo: fixed.photo[i] ?? null }, writingId(key, st, i), timings));
    // Made without the network, which may be here the next time: not kept.
    if (st.filter === "no_handwriting" && !memo.peek(writingId(key, st, 0))) return images;
    return memo.get(at, () => images);
  }

  function thumbs(key: string, s: ScanSession, st: ScanSettings, timings: Timings) {
    const fixed = fixedStage(key, s, st, st.fix, timings);
    const list = memo.get(`${key}|thumbs|${stageKey(st)}|${st.fix}`, () => {
      const work = im.resizeToFit(fixed.images[0]!, THUMB_WORK_SIDE);
      const hint = { moire: fixed.moire[0] ?? 0, ...knownPhoto(fixed.photo[0] ?? null) };
      return SCAN_FILTERS.map((mode) => {
        const out = mode === "original" ? baseStage(key, s, st, timings).images[0]! : timed(timings, "thumbs", () => im.applyFilter(work, mode, hint));
        return { mode: mode as FilterMode, image: im.resizeToFit(out, THUMB_SIDE) };
      });
    });
    return list.map((t) => ({ mode: t.mode, image: st.rotation ? im.rotate(t.image, st.rotation) : im.cloneImage(t.image) }));
  }

  function photo(arg: OpArg<"photo">): OpResult<"photo"> {
    const entry = photos.get(arg.key);
    if (!entry) throw new EngineError("session");
    return { image: im.resizeToFit(entry.photo, arg.maxSide ?? PREVIEW_SIDE), detection: entry.detection };
  }

  async function preview(arg: OpArg<"preview">): Promise<PreviewResult> {
    const timings: Timings = {};
    const s = await session(arg.key, arg.source, timings);
    const st = arg.settings;
    if (arg.original) {
      // With its bends and fingers: that is what the page is compared with.
      const base = st.book ? baseStage(arg.key, s, st, timings).images : [pageStage(arg.key, s, st, timings)];
      return { images: base.map((img) => (st.rotation ? im.rotate(img, st.rotation) : im.cloneImage(img))), sheet: null, applied: base.map(() => []), resolved: null, photo: base.map(() => null), timings };
    }
    const fixed = fixedStage(arg.key, s, st, isFixed(st), timings);
    const filtered = await filteredStage(arg.key, s, st, timings);
    const images = filtered.map((img) => finish(img, st.adjust, st.rotation, timings));
    const resolved =
      st.filter === "auto"
        ? fixed.images.map((img, i) => memo.get(`${arg.key}|resolved|${stageKey(st)}|${st.fix}|${i}`, () => timed(timings, "auto", () => im.chooseAutoFilter(img, { moire: fixed.moire[i] ?? 0, ...knownPhoto(fixed.photo[i] ?? null) }))))
        : null;
    return { images, sheet: baseStage(arg.key, s, st, timings).sheet, applied: fixed.applied, resolved, photo: fixed.photo, ...(arg.thumbs ? { thumbs: thumbs(arg.key, s, st, timings) } : {}), timings };
  }

  /**
   * The full-resolution page. With `sheet` / `applied` / `resolved` from the editor's preview, the same
   * repairs and fixes and the same concrete filter are used; without them (no editor), everything is
   * measured on the full page.
   */
  async function render(arg: OpArg<"render">): Promise<OpResult<"render">> {
    const timings: Timings = {};
    const st = arg.settings;
    const img = await load(arg.source, arg.maxSide ?? SCAN_MAX_SIDE, timings);
    const s = scans.get(arg.key);
    let quad: Quad | null = null;
    if (st.crop === "photo") quad = null;
    else if (st.quad) quad = isFullFrame(st.quad) ? null : denormQuad(st.quad, img.width, img.height);
    else if (s && s.srcWidth === img.width && s.srcHeight === img.height) quad = s.quad;
    else quad = findPage(img, timings, { expect: "page" }).quad;
    const page = quad ? timed(timings, "warp", () => im.warpPerspective(img, quad, { trim: true })) : img;
    const pages = pagesOf(page, st, s?.spread ?? isSpread(page), arg.sheet, quad && { photo: img, quad }, timings).images;
    const out: RenderedPage[] = [];
    for (const [i, p] of pages.entries()) {
      let x = p;
      let moire = 0;
      let applied: readonly AutoFixId[] = [];
      const photo = arg.photo?.[i] ?? null;
      if (isFixed(st)) {
        const ids = arg.applied?.[i];
        if (!ids || ids.length) ({ image: x, moire, applied } = fixPage(x, true, timings, ids, photo));
      }
      let mode: FilterMode = st.filter;
      if (mode === "auto") {
        mode = arg.resolved?.[i] ?? timed(timings, "auto", () => im.chooseAutoFilter(x, { moire, ...knownPhoto(photo) }));
      }
      if (mode !== "original") x = await applyFilter(x, mode, { moire: 0, photo }, writingId(arg.key, st, i), timings);
      x = finish(x, st.adjust, st.rotation, timings);
      const bytes = await timedAsync(timings, "encode", () => host.encodeJpeg(x, arg.quality ?? 0.88));
      const reading = arg.reading ? finish(forReading(p, applied, timings), NEUTRAL_ADJUST, st.rotation, timings) : undefined;
      out.push({ bytes, width: x.width, height: x.height, ...(reading ? { reading } : {}) });
    }
    return { pages: out, timings };
  }

  function release(arg: OpArg<"release">): null {
    for (const key of arg.keys) {
      scans.delete(key);
      exams.delete(key);
      docs.delete(key);
      photos.delete(key);
      pictures.release(key);
      memo.drop(`${key}|`);
    }
    return null;
  }

  // ---------------------------------------------------------------------------------- exam

  /** The page, cut out and laid flat but NOT filtered: the ink colours are what tells answers from print (bench problem 3). */
  async function examPage(job: ExamJob, timings: Timings): Promise<ExamSession> {
    const wish = job.flat || job.repair === false ? AS_IT_IS : PAPER;
    const cut = `${job.quad ? quadKey(job.quad) : ""}|${wish.flat}`;
    const known = exams.get(job.key);
    if (known?.cut === cut) {
      exams.delete(job.key);
      exams.set(job.key, known);
      return known;
    }
    const img = await load(job.source, SCAN_MAX_SIDE, timings);
    const manual = job.quad ? (isFullFrame(job.quad) ? null : denormQuad(job.quad, img.width, img.height)) : undefined;
    const looking = !job.flat && manual === undefined;
    const { det, quad: seen } = looking ? findPage(img, timings, { expect: "page" }) : { det: null, quad: null };
    const quad = manual ?? seen;
    const cutOut = quad ? timed(timings, "warp", () => im.warpPerspective(img, quad, { trim: true })) : img;
    const { image: page, found: sheet } = sheetStage(cutOut, wish, null, quad && { photo: img, quad }, timings);
    const blurry = looking && timed(timings, "quality", () => im.assessQuality(img, det ? det.quad : undefined)).hints.includes("blurry");
    if (looking) photos.set(job.key, { photo: im.resizeToFit(img, PREVIEW_SIDE), detection: toDetection(det, img.width, img.height) });
    const session: ExamSession = { page, cut, width: page.width, height: page.height, found: !!quad, needsCorners: looking && (!det || det.reliable === false), blurry, sheet };
    exams.set(job.key, session);
    for (const key of exams.keys()) {
      if (exams.size <= EXAMS_KEPT) break;
      exams.delete(key);
    }
    return session;
  }

  async function examLoad(arg: OpArg<"examLoad">): Promise<OpResult<"examLoad">> {
    const timings: Timings = {};
    const { page, width, height, found, needsCorners, blurry, sheet } = await examPage(arg, timings);
    const view = await timedAsync(timings, "encode", () => host.encodeJpeg(im.resizeToFit(page, PREVIEW_SIDE), 0.8));
    return { view, width, height, found, needsCorners, blurry, sheet, timings };
  }

  async function examClean(arg: OpArg<"examClean">): Promise<OpResult<"examClean">> {
    const timings: Timings = {};
    const ex = await examPage(arg, timings);
    const { keepRed, keepPencil, blackInk } = arg;
    const segmentation = (ex.writing ??= (await writingOn(null, ex.page, timings)) ?? undefined);
    const r = timed(timings, "cleanExamPaper", () =>
      im.cleanExamPaper(ex.page, { keepRed, pencil: keepPencil ? "keep" : "remove", ...(segmentation ? { segmentation } : { blackInk: blackInk ? "remove" : "keep" }) }),
    );
    const jpeg = (img: RgbaImage) => timedAsync(timings, "encode", () => host.encodeJpeg(img, 0.9));
    const after = await jpeg(r.image);
    return { before: await jpeg(r.base ?? ex.page), after, width: ex.width, height: ex.height, paper: r.paperColor, stats: r.stats, timings };
  }

  async function examProbe(arg: OpArg<"examProbe">): Promise<OpResult<"examProbe">> {
    const timings: Timings = {};
    const small = im.resizeToFit((await examPage(arg, timings)).page, PROBE_SIDE);
    const { print, handwriting } = timed(timings, "probe", () =>
      im.cleanExamPaper(small, { keepRed: arg.keepRed, pencil: arg.keepPencil ? "keep" : "remove", blackInk: "remove", whiten: false, base: false }),
    ).stats.pixels;
    return { blackInk: handwriting / Math.max(1, print), timings };
  }

  async function examBrush(arg: OpArg<"examBrush">): Promise<OpResult<"examBrush">> {
    const timings: Timings = {};
    const before = await load(arg.before, SCAN_MAX_SIDE, timings);
    const after = await load(arg.after, SCAN_MAX_SIDE, timings);
    const img = timed(timings, "applyBrush", () => im.applyBrush(before, after, arg.strokes, { paperColor: arg.paper }));
    return { bytes: await timedAsync(timings, "encode", () => host.encodeJpeg(img, 0.9)), width: img.width, height: img.height, timings };
  }

  // ---------------------------------------------------------------------------------- copies & customs

  /**
   * A document photo, flattened. A passport's data page comes from its MRZ, found on the photo as
   * taken (`passportDataPageQuad`: 0.5–1.2 % corner error, upright, whatever the outline detector
   * makes of the booklet); everything else follows the detected outline, turned upright by its
   * MRZ when it has one. Corners set by hand win over both.
   */
  async function docLoad(arg: OpArg<"docLoad">): Promise<DocLoadResult> {
    const timings: Timings = {};
    const img = await load(arg.source, arg.maxSide ?? SCAN_MAX_SIDE, timings);
    const manual = arg.quad ? (isFullFrame(arg.quad) ? null : denormQuad(arg.quad, img.width, img.height)) : undefined;
    let mrzInfo: DocLoadResult["mrz"] = null;
    let page: RgbaImage | null = null;
    let from: CutFrom = null;
    let outline: QuadDetection | null = null;
    let mrz = manual === undefined && arg.mrz !== false ? timed(timings, "findMrz", () => im.findMrz(img)) : null;
    if (mrz?.format === "TD3") {
      const found = mrz;
      const quad = timed(timings, "dataPage", () => im.passportDataPageQuad(img, found, { refine: true }));
      if (quad) {
        page = timed(timings, "warp", () => im.warpPerspective(img, quad, { ...dataPageSize(quad), trim: true }));
        outline = { quad, confidence: found.confidence, reliable: true };
        mrzInfo = { format: found.format, rotation: found.rotation as Rotation, confidence: found.confidence };
      }
    }
    const dataPage = !!page;
    let det: QuadDetection | null = null;
    if (!page) {
      const found = manual === undefined ? findPage(img, timings, { minConfidence: 0.3, ...(arg.expect ? { expect: arg.expect } : {}) }) : null;
      outline = det = found?.det ?? null;
      const quad = manual !== undefined ? manual : det && !det.whole ? det.quad : null;
      page = quad ? timed(timings, "warp", () => im.warpPerspective(img, quad, { trim: true })) : img;
      from = quad && { photo: img, quad };
      // Upright by the MRZ (an ID card's back, a visa): measured on the photo, or here when the
      // corners were set by hand.
      if (arg.mrz !== false && manual !== undefined) mrz = timed(timings, "findMrz", () => im.findMrz(page!));
      if (mrz) {
        const rotation = mrz.rotation as Rotation;
        if (rotation) page = timed(timings, "rotate", () => im.rotate(page!, rotation as 90 | 180 | 270));
        mrzInfo = { format: mrz.format, rotation, confidence: mrz.confidence };
      }
    }
    // A card's round corners, or a sheet that was bent or held; a data page is neither.
    const kind = dataPage ? null : mrzInfo ? (isCardShaped(page.width, page.height) ? CARD : null) : arg.expect === "card" || guessSizeId(page.width, page.height, null) === "id1" ? CARD : PAPER;
    const { image: flat, found: sheet } = sheetStage(page, kind && arg.repair !== false ? kind : AS_IT_IS, null, from, timings);
    const side = arg.side !== false && !mrzInfo ? timed(timings, "classifyCardSide", () => im.classifyCardSide(im.resizeToFit(flat, SIDE_WORK_SIDE))) : null;
    const small = im.resizeToFit(flat, 400);
    const tint = timed(timings, "tint", () => im.autoFix(small, { dryRun: true, skip: ["show_through", "moire", "sharpen", "specks"] }).analysis.colorCast);
    let blurry = false;
    if (manual === undefined) {
      blurry = timed(timings, "quality", () => im.assessQuality(img, outline ? outline.quad : undefined)).hints.includes("blurry");
      photos.set(arg.key, { photo: im.resizeToFit(img, PREVIEW_SIDE), detection: toDetection(outline, img.width, img.height) });
    }
    docs.set(arg.key, flat);
    memo.drop(`${arg.key}|`);
    return {
      preview: im.resizeToFit(flat, DOC_PREVIEW_SIDE),
      width: flat.width,
      height: flat.height,
      found: dataPage || (manual !== undefined ? !!manual : !!det),
      mrz: mrzInfo,
      dataPage,
      side: side?.side ?? null,
      sideScore: side?.score ?? 0,
      sheet,
      paperTint: tint,
      needsCorners: manual === undefined && !dataPage && (!det || det.reliable === false),
      blurry,
      timings,
    };
  }

  /** Filter / carbon cleaning; returns a new image. Carbon forms skip the fixes (they would
   *  neutralise the paper tint the cleaner keys on). */
  function applyLook(img: RgbaImage, mode: DocLook, fix: boolean, timings: Timings): RgbaImage {
    let x = img;
    let moire = 0;
    if (fix && mode !== "carbon") ({ image: x, moire } = fixPage(x, mode !== "original", timings));
    if (mode === "carbon") x = timed(timings, "cleanCarbonForm", () => im.cleanCarbonForm(x));
    else if (mode !== "original") x = timed(timings, `filter:${mode}`, () => im.applyFilter(x, mode, { moire }));
    return x === img ? im.cloneImage(x) : x;
  }

  function docPage(key: string): RgbaImage {
    const page = docs.get(key);
    if (!page) throw new EngineError("session");
    return page;
  }

  function docLook(arg: OpArg<"docLook">): OpResult<"docLook"> {
    const timings: Timings = {};
    const side = arg.maxSide ?? DOC_PREVIEW_SIDE;
    const page = docPage(arg.key);
    let x = memo.get(`${arg.key}|small|${side}`, () => im.resizeToFit(page, side));
    if (arg.rotation) x = im.rotate(x, arg.rotation);
    return { image: applyLook(x, arg.mode, arg.fix ?? false, timings), timings };
  }

  async function docRender(arg: OpArg<"docRender">): Promise<OpResult<"docRender">> {
    const timings: Timings = {};
    let x = docPage(arg.key);
    const rotation = arg.rotation;
    if (rotation) x = timed(timings, "rotate", () => im.rotate(x, rotation));
    x = applyLook(x, arg.mode, arg.fix ?? false, timings);
    const bytes = await timedAsync(timings, "encode", () => host.encodeJpeg(x, arg.quality ?? 0.88));
    return { bytes, width: x.width, height: x.height, timings };
  }

  async function copies(arg: OpArg<"copies">): Promise<CopiesResult> {
    const timings: Timings = {};
    const items: CopyItem[] = arg.items.map((it) => {
      const page = docPage(it.key);
      // Only as many pixels as the page needs at this dpi (never fewer), so the look is cheap.
      const size = it.sizeId ? im.DOCUMENT_SIZES_MM[it.sizeId] : null;
      const longMm = size ? Math.max(size.widthMm, size.heightMm) : 125;
      const need = Math.ceil((longMm / 25.4) * arg.dpi * 1.1);
      const image = memo.get(`${it.key}|copy|${need}|${it.rotation ?? 0}|${arg.look}|${arg.fix}`, () => {
        let x = Math.max(page.width, page.height) > need ? timed(timings, "resize", () => im.resizeToFit(page, need)) : page;
        if (it.rotation) x = im.rotate(x, it.rotation);
        return applyLook(x, arg.look, arg.fix, timings);
      });
      return { image, ...(it.sizeId ? { sizeId: it.sizeId } : {}), ...(it.label ? { label: it.label } : {}) };
    });
    const watermark = arg.watermark?.trim();
    const layout = timed(timings, "layoutCopies", () =>
      im.layoutCopies(items, {
        paper: arg.paper,
        dpi: arg.dpi,
        ...(watermark && host.renderText ? { watermark, renderText: host.renderText } : {}),
      }),
    );
    let pages: RenderedPage[] | null = null;
    if (arg.encode) {
      pages = [];
      for (const p of layout.pages) pages.push({ bytes: await timedAsync(timings, "encode", () => host.encodeJpeg(p, 0.9)), width: p.width, height: p.height });
    }
    return {
      dpi: layout.dpi,
      page: layout.page,
      images: arg.encode ? null : layout.pages,
      pages,
      placements: layout.placements,
      warnings: layout.warnings,
      timings,
    };
  }

  // ---------------------------------------------------------------------------------- book

  async function book(arg: OpArg<"book">): Promise<OpResult<"book">> {
    const timings: Timings = {};
    const img = await load(arg.source, arg.maxSide ?? SCAN_MAX_SIDE, timings);
    // A sure outline: flatten the spread itself (the library then trims each page to its edges
    // and paints out fingers). Otherwise the library crops on the photo as taken — on bench
    // book-easy / medium that keeps cover bands, page stacks and a finger, so only as a fallback.
    const manual = arg.quad ? (isFullFrame(arg.quad) ? null : denormQuad(arg.quad, img.width, img.height)) : undefined;
    const det = manual === undefined ? findPage(img, timings, { expect: "spread" }).det : null;
    const quad = manual !== undefined ? manual : det && det.reliable !== false && !det.whole ? det.quad : null;
    const spread = quad ? timed(timings, "warp", () => im.warpPerspective(img, quad, { trim: true })) : img;
    const flattened = arg.split && looksLikeSpread(spread.width, spread.height);
    const pages = flattened
      ? timed(timings, "flattenBookSpread", () => im.flattenBookSpread(spread, { fingers: arg.fingers ? "remove" : "keep" }))
      : [timed(timings, "dewarpPage", () => im.dewarpPage(arg.fingers ? sheetStage(spread, { ...AS_IT_IS, clean: true }, null, null, timings).image : spread, { cropToEdges: true }))];
    const blurry = manual === undefined && timed(timings, "quality", () => im.assessQuality(img, det ? det.quad : undefined)).hints.includes("blurry");
    if (arg.key && manual === undefined) photos.set(arg.key, { photo: im.resizeToFit(img, PREVIEW_SIDE), detection: toDetection(det, img.width, img.height) });
    const out: (RenderedPage & { preview: RgbaImage })[] = [];
    for (const p of pages) {
      let x = p;
      let moire = 0;
      if (arg.fix) ({ image: x, moire } = fixPage(x, arg.filter !== "original", timings));
      if (arg.filter !== "original") x = await applyFilter(x, arg.filter, { moire, photo: null }, null, timings);
      const bytes = await timedAsync(timings, "encode", () => host.encodeJpeg(x, 0.88));
      out.push({ bytes, width: x.width, height: x.height, preview: im.resizeToFit(x, 480) });
    }
    return { pages: out, flattened, blurry, needsCorners: manual === undefined && (!det || det.reliable === false), timings };
  }

  // ---------------------------------------------------------------------------------- timings

  async function bench(arg: OpArg<"bench">): Promise<OpResult<"bench">> {
    const t: Timings = {};
    const img = await load(arg.source, arg.maxSide ?? SCAN_MAX_SIDE, t);
    const det = timed(t, "detectDocument", () => im.detectDocument(img));
    timed(t, "assessQuality", () => im.assessQuality(img, det ? det.quad : undefined));
    const page = det ? timed(t, "warpPerspective", () => im.warpPerspective(img, det.quad, { trim: true })) : img;
    timed(t, "removeFingers", () => im.removeFingers(page));
    timed(t, "flattenPage", () => im.flattenPage(page));
    timed(t, "autoFix", () => im.autoFix(page));
    for (const mode of SCAN_FILTERS) timed(t, `applyFilter:${mode}`, () => im.applyFilter(page, mode));
    timed(t, "adjustImage (b+c+sharpness)", () => im.adjustImage(page, { brightness: 0.2, contrast: 0.2, sharpness: 0.5 }));
    const proxy = im.resizeToFit(page, PREVIEW_SIDE);
    timed(t, `adjustImage @${PREVIEW_SIDE}`, () => im.adjustImage(proxy, { brightness: 0.2, contrast: 0.2, sharpness: 0.5 }));
    timed(t, `autoFix @${PREVIEW_SIDE}`, () => im.autoFix(proxy));
    timed(t, "sharpen", () => im.sharpen(page));
    timed(t, "cleanExamPaper", () => im.cleanExamPaper(page));
    const mrz = timed(t, "findMrz", () => im.findMrz(img));
    if (mrz) timed(t, "passportDataPageQuad", () => im.passportDataPageQuad(img, mrz, { refine: true }));
    timed(t, "cleanExamPaper (black-ink probe @1200)", () =>
      im.cleanExamPaper(im.resizeToFit(page, PROBE_SIDE), { blackInk: "remove", whiten: false, base: false }),
    );
    timed(t, "cleanCarbonForm", () => im.cleanCarbonForm(page));
    timed(t, "flattenBookSpread", () => im.flattenBookSpread(page));
    timed(t, "layoutCopies (passport, 300 dpi)", () => im.layoutCopies([{ image: page, sizeId: "passport" }], { paper: "a4", dpi: 300 }));
    await timedAsync(t, "encodeJpeg", () => host.encodeJpeg(page, 0.88));
    return { width: page.width, height: page.height, timings: t };
  }

  const handlers: { [K in OpName]: (arg: OpArg<K>) => Promise<OpResult<K>> | OpResult<K> } = {
    prepare,
    photo,
    preview,
    render,
    release,
    examLoad,
    examClean,
    examProbe,
    examBrush,
    docLoad,
    docLook,
    docRender,
    copies,
    book,
    bench,
    ...pictures.handlers,
  };

  return {
    run<K extends OpName>(op: K, arg: OpArg<K>): Promise<OpResult<K>> {
      const fn = handlers[op] as (a: OpArg<K>) => Promise<OpResult<K>> | OpResult<K>;
      return Promise.resolve().then(() => fn(arg));
    },
  };
}

export type ScanEngine = ReturnType<typeof createEngine>;

/** ArrayBuffers in a result, for postMessage transfer lists. */
export function transferables(value: unknown, out = new Set<ArrayBuffer>()): ArrayBuffer[] {
  if (value && typeof value === "object") {
    if (ArrayBuffer.isView(value)) {
      if (value.buffer instanceof ArrayBuffer && value.byteLength >= 4096) out.add(value.buffer);
    } else if (Array.isArray(value)) {
      for (const v of value) transferables(v, out);
    } else if (!(value instanceof Blob)) {
      for (const v of Object.values(value)) transferables(v, out);
    }
  }
  return [...out];
}
