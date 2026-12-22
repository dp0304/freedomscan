import type { CaptureHint, FilterMode, Quad, QualityReport, QuadDetection, RgbaImage } from "@freedomscan/imaging";

/** The @freedomscan/imaging functions the camera needs (the module namespace satisfies it). */
export interface ImagingLike {
  detectDocument(img: RgbaImage, opts?: { maxSide?: number }): QuadDetection | null;
  isStable(prev: Quad | null, next: Quad | null, tolerance?: number): boolean;
  warpPerspective(img: RgbaImage, quad: Quad, out?: { width?: number; height?: number }): RgbaImage;
  applyFilter(img: RgbaImage, mode: FilterMode): RgbaImage;
  assessQuality(img: RgbaImage, quad?: Quad | null): QualityReport;
}

export type EngineRequest =
  | { id: number; type: "detect"; image: RgbaImage }
  | { id: number; type: "process"; image: RgbaImage; quad: Quad | null; filter: FilterMode };

export type DetectResponse = {
  id: number;
  type: "detect";
  detection: QuadDetection | null;
  stable: boolean;
  /** False once the library says "not implemented" (or keeps failing): UI switches to manual mode. */
  available: boolean;
  hints: CaptureHint[];
};
export type ProcessResponse = { id: number; type: "process"; image: RgbaImage; warped: boolean; filtered: boolean };
export type EngineResponse = DetectResponse | ProcessResponse | { id: number; type: "error"; message: string };

export function isNotImplemented(e: unknown): boolean {
  return e instanceof Error && /not implemented/i.test(e.message);
}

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

const QUALITY_EVERY = 5;
const MAX_FAILURES = 3;
const SHOWN_HINTS: readonly CaptureHint[] = ["too_dark", "glare", "blurry"];

/**
 * Pure, synchronous capture engine — runs inside the Web Worker (or inline as a fallback).
 * Every library call is guarded: "not implemented" or repeated failures disable that step,
 * so the camera degrades to manual capture and uploads the raw frame instead of crashing.
 */
export function createEngine(lib: ImagingLike) {
  let prev: Quad | null = null;
  let frames = 0;
  const failures = { detect: 0, stable: 0, warp: 0, filter: 0, quality: 0 };
  const off = { detect: false, stable: false, warp: false, filter: false, quality: false };

  function fail(step: keyof typeof off, e: unknown) {
    failures[step] += 1;
    if (isNotImplemented(e) || failures[step] >= MAX_FAILURES) off[step] = true;
  }

  function detect(id: number, image: RgbaImage): DetectResponse {
    if (off.detect) return { id, type: "detect", detection: null, stable: false, available: false, hints: [] };
    let detection: QuadDetection | null = null;
    try {
      const d = lib.detectDocument(image, { maxSide: 640 });
      detection = validDetection(d) ? d : null;
      failures.detect = 0;
    } catch (e) {
      fail("detect", e);
      if (off.detect) return { id, type: "detect", detection: null, stable: false, available: false, hints: [] };
    }
    const quad = detection?.quad ?? null;
    let stable = false;
    if (!off.stable) {
      try {
        stable = Boolean(lib.isStable(prev, quad));
      } catch (e) {
        fail("stable", e);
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
      } catch (e) {
        fail("quality", e);
      }
    }
    return { id, type: "detect", detection, stable, available: true, hints };
  }

  function process(id: number, image: RgbaImage, quad: Quad | null, filter: FilterMode): ProcessResponse {
    let out = image;
    let warped = false;
    let filtered = false;
    if (quad && !off.warp) {
      try {
        const w = lib.warpPerspective(out, quad);
        if (validImage(w)) {
          out = w;
          warped = true;
        }
      } catch (e) {
        fail("warp", e);
      }
    }
    if (!off.filter) {
      try {
        const f = lib.applyFilter(out, filter);
        if (validImage(f)) {
          out = f;
          filtered = true;
        }
      } catch (e) {
        fail("filter", e);
      }
    }
    return { id, type: "process", image: out, warped, filtered };
  }

  return {
    handle(req: EngineRequest): EngineResponse {
      try {
        return req.type === "detect" ? detect(req.id, req.image) : process(req.id, req.image, req.quad, req.filter);
      } catch (e) {
        return { id: req.id, type: "error", message: e instanceof Error ? e.message : String(e) };
      }
    },
    /** For tests and diagnostics. */
    state: () => ({ ...off }),
  };
}

export type Engine = ReturnType<typeof createEngine>;
