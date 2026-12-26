import type { CaptureHint, DocumentKind, FilterMode, PageEdges, Quad, QualityReport, QuadDetection, RgbaImage } from "@freedomscan/imaging";
import type { PictureKind } from "@freedomscan/imaging/picture-file";
import type { MadePhoto, PhotoSource, PhotoStep, PhotoWish } from "./photo.ts";
import type { PagePicture } from "./types.ts";

/** The @freedomscan/imaging functions the camera needs (imaging.ts). */
export interface ImagingLike {
  detectDocument(img: RgbaImage, opts?: { maxSide?: number; expect?: DocumentKind; whole?: boolean }): QuadDetection | null;
  isStable(prev: Quad | null, next: Quad | null, tolerance?: number): boolean;
  warpPerspective(img: RgbaImage, quad: Quad, out?: { width?: number; height?: number; trim?: boolean }): RgbaImage;
  /** The table that shows beside curled or torn paper, and the paper carried on over it. */
  pageEdges(page: RgbaImage, photo: RgbaImage, quad: Quad): PageEdges | null;
  coverEdges(page: RgbaImage, edges: PageEdges): RgbaImage;
  applyFilter(img: RgbaImage, mode: FilterMode): RgbaImage;
  assessQuality(img: RgbaImage, quad?: Quad | null): QualityReport;
  isIdCard(img: RgbaImage): boolean;
}

/** Look for the page on the photo itself: that takes longer than on the camera's picture, and is right far more often. */
export interface Find {
  /** The shape of what is photographed. */
  expect?: DocumentKind;
  /** From the photo library: it can be a picture of anything, so only a page seen on a background becomes a scan. */
  picked?: boolean;
}

export type EngineRequest =
  | { id: number; type: "detect"; image: RgbaImage; expect?: DocumentKind }
  /** `quad`: the outline the camera saw a moment before. */
  | { id: number; type: "process"; image: RgbaImage; quad: Quad | null; filter: FilterMode; find?: Find };

export type DetectResponse = {
  id: number;
  type: "detect";
  detection: QuadDetection | null;
  stable: boolean;
  /** False once detection keeps failing: the camera switches to manual mode. */
  available: boolean;
  hints: CaptureHint[];
};
export type ProcessResponse = { id: number; type: "process"; image: RgbaImage; warped: boolean; filtered: boolean };
export type EngineResponse = DetectResponse | ProcessResponse | { id: number; type: "error"; message: string };

/** What the worker is asked beyond that: whether it can draw, and to make a page of a photo all by itself. */
export type WorkerRequest = EngineRequest | { id: number; type: "hello" } | { id: number; type: "photo"; source: PhotoSource; wish: PhotoWish };
export type WorkerResponse =
  | EngineResponse
  | { id: number; type: "hello"; draws: boolean }
  | { id: number; type: "photo"; made: MadePhoto }
  /** (an error class doesn't get out of a worker) */
  | { id: number; type: "unopened"; kind: PictureKind | null };
/** Told while a photo is worked on. */
export type WorkerNews = { id: number; type: "step"; step: PhotoStep } | { id: number; type: "plain"; picture: PagePicture };

function validImage(img: unknown): img is RgbaImage {
  if (!img || typeof img !== "object") return false;
  const { width, height, data } = img as RgbaImage;
  return width > 0 && height > 0 && data instanceof Uint8ClampedArray && data.length === width * height * 4;
}

function validDetection(d: unknown): d is QuadDetection {
  if (!d || typeof d !== "object") return false;
  const { quad, confidence } = d as QuadDetection;
  return Array.isArray(quad) && quad.length === 4 && quad.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)) && Number.isFinite(confidence);
}

/** Same rule as the library's default: every corner moved less than 2% of the frame's long side. */
export function localIsStable(prev: Quad | null, next: Quad | null, size: number): boolean {
  if (!prev || !next) return false;
  const tol = size * 0.02;
  return prev.every((p, i) => Math.hypot(p.x - next[i]!.x, p.y - next[i]!.y) < tol);
}

/** Above this share of the picture the page fills it: nothing to cut away, probably a scan already. */
const FILLS_PICTURE = 0.97;
/** Weaker outlines in a picked picture are more likely something else. */
const MIN_PICKED_CONFIDENCE = 0.6;
/** An outline somebody can rely on counts from here … */
const MIN_SURE = 0.35;
/** … a doubtful one from here, and only if the camera has seen no other: below it one in six is wrong. */
const MIN_DOUBTFUL = 0.5;

function areaShare(quad: Quad, width: number, height: number): number {
  let sum = 0;
  quad.forEach((p, i) => {
    const q = quad[(i + 1) % 4]!;
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2 / (width * height);
}

/** Is this clearly a page lying on something, seen in a picture of `width` × `height`? */
export function isPageInPicture(found: QuadDetection | null, width: number, height: number): boolean {
  return found !== null && found.reliable !== false && found.confidence >= MIN_PICKED_CONFIDENCE && areaShare(found.quad, width, height) < FILLS_PICTURE;
}

/** Where to cut: along the outline on the photo, or the one the camera saw where that is in doubt. Null: nowhere. */
export function chooseCut(found: QuadDetection | null, seen: Quad | null): Quad | null {
  if (!found) return seen;
  if (found.whole) return null;
  if (found.reliable !== false && found.confidence >= MIN_SURE) return found.quad;
  return seen ?? (found.confidence >= MIN_DOUBTFUL ? found.quad : null);
}

const QUALITY_EVERY = 5;
const MAX_FAILURES = 3;
const SHOWN_HINTS: readonly CaptureHint[] = ["too_dark", "glare", "blurry"];

/**
 * Pure, synchronous capture engine — runs inside the Web Worker (or inline as a fallback).
 * Every library call is guarded: a step that keeps failing (memory of an old phone, a browser bug) is
 * switched off, so the camera falls back to manual capture and the plain photo instead of crashing.
 */
export function createEngine(lib: ImagingLike) {
  let prev: Quad | null = null;
  let frames = 0;
  const failures = { detect: 0, stable: 0, find: 0, warp: 0, edges: 0, filter: 0, quality: 0 };
  const off = { detect: false, stable: false, find: false, warp: false, edges: false, filter: false, quality: false };

  function fail(step: keyof typeof off) {
    failures[step] += 1;
    if (failures[step] >= MAX_FAILURES) off[step] = true;
  }

  function detect(id: number, image: RgbaImage, expect?: DocumentKind): DetectResponse {
    if (off.detect) return { id, type: "detect", detection: null, stable: false, available: false, hints: [] };
    let detection: QuadDetection | null = null;
    try {
      const d = lib.detectDocument(image, { maxSide: 640, ...(expect ? { expect } : {}) });
      detection = validDetection(d) ? d : null;
      failures.detect = 0;
    } catch {
      fail("detect");
      if (off.detect) return { id, type: "detect", detection: null, stable: false, available: false, hints: [] };
    }
    const quad = detection?.quad ?? null;
    let stable = false;
    if (!off.stable) {
      try {
        stable = Boolean(lib.isStable(prev, quad));
      } catch {
        fail("stable");
        stable = localIsStable(prev, quad, Math.max(image.width, image.height));
      }
    } else {
      stable = localIsStable(prev, quad, Math.max(image.width, image.height));
    }
    prev = quad;
    let hints: CaptureHint[] = [];
    frames += 1;
    if (!off.quality && frames % QUALITY_EVERY === 0) {
      try {
        hints = (lib.assessQuality(image, quad).hints ?? []).filter((h) => SHOWN_HINTS.includes(h));
      } catch {
        fail("quality");
      }
    }
    return { id, type: "detect", detection, stable, available: true, hints };
  }

  function lookFor(image: RgbaImage, { expect }: Find): QuadDetection | null {
    if (off.find) return null;
    try {
      const d = lib.detectDocument(image, { whole: true, ...(expect ? { expect } : {}) });
      return validDetection(d) ? d : null;
    } catch {
      fail("find");
      return null;
    }
  }

  /** Says before every step what it is. */
  function* process(id: number, image: RgbaImage, seen: Quad | null, filter: FilterMode, find?: Find): Generator<PhotoStep, ProcessResponse> {
    let out = image;
    let warped = false;
    let filtered = false;
    if (find) yield "find";
    const found = find ? lookFor(image, find) : null;
    if (find?.picked && !isPageInPicture(found, image.width, image.height)) return { id, type: "process", image, warped, filtered };
    const quad = find ? chooseCut(found, seen) : seen;
    yield "clean";
    if (quad && !off.warp) {
      try {
        const w = lib.warpPerspective(out, quad, { trim: true });
        if (validImage(w)) {
          out = w;
          warped = true;
        }
      } catch {
        fail("warp");
      }
    }
    if (warped && quad && !off.edges) {
      try {
        const edges = lib.pageEdges(out, image, quad);
        const covered = edges ? lib.coverEdges(out, edges) : out;
        if (validImage(covered)) out = covered;
      } catch {
        fail("edges");
      }
    }
    if (!off.filter) {
      try {
        // An identity card among other papers keeps its portrait and its pattern.
        const f = lib.applyFilter(out, filter === "auto" && lib.isIdCard(out) ? "enhance" : filter);
        if (validImage(f)) {
          out = f;
          filtered = true;
        }
      } catch {
        fail("filter");
      }
    }
    return { id, type: "process", image: out, warped, filtered };
  }

  return {
    /** `step` hears what comes next, and the work waits for its answer: a page that does it itself draws in between. */
    async process(image: RgbaImage, quad: Quad | null, filter: FilterMode, find?: Find, step?: (s: PhotoStep) => unknown): Promise<ProcessResponse> {
      const work = process(0, image, quad, filter, find);
      let next = work.next();
      for (; !next.done; next = work.next()) await step?.(next.value);
      return next.value;
    },
    handle(req: EngineRequest): EngineResponse {
      try {
        if (req.type === "detect") return detect(req.id, req.image, req.expect);
        const work = process(req.id, req.image, req.quad, req.filter, req.find);
        let next = work.next();
        while (!next.done) next = work.next();
        return next.value;
      } catch (e) {
        return { id: req.id, type: "error", message: e instanceof Error ? e.message : String(e) };
      }
    },
    /** For tests and diagnostics. */
    state: () => ({ ...off }),
  };
}

export type Engine = ReturnType<typeof createEngine>;
