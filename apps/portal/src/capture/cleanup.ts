import type { Quad } from "@freedomscan/imaging";
import { createDetector, type Detector } from "./detector.ts";
import { decodeImageFile, downsample, rgbaToJpeg } from "./frames.ts";

let shared: Promise<Detector> | null = null;

/** One detector (worker) per page lifetime, shared by the live camera and photo cleanup. */
export function sharedDetector(): Promise<Detector> {
  shared ??= createDetector().catch((e) => {
    shared = null;
    throw e;
  });
  return shared;
}

export const DETECT_SIDE = 480;
const MIN_CONFIDENCE = 0.5;

export function scaleQuad(quad: Quad, factor: number): Quad {
  return quad.map((p) => ({ x: p.x * factor, y: p.y * factor })) as Quad;
}

/**
 * Photo from the phone's own camera app (fallback when getUserMedia is unavailable) →
 * detect edges, straighten, auto filter. Returns null when nothing could be improved, so the
 * caller keeps the plain photo.
 */
export async function cleanPhoto(file: Blob): Promise<{ blob: Blob; width: number; height: number; cleaned: boolean } | null> {
  try {
    const decoded = await decodeImageFile(file, { rgba: true });
    const full = decoded.rgba;
    if (!full) return null;
    const detector = await sharedDetector();
    const small = downsample(full, DETECT_SIDE);
    const det = await detector.detect(small);
    const quad = det.detection && det.detection.confidence >= MIN_CONFIDENCE ? scaleQuad(det.detection.quad, full.width / small.width) : null;
    const res = await detector.process(full, quad, "auto");
    if (!res.warped && !res.filtered) return { blob: decoded.blob, width: decoded.width, height: decoded.height, cleaned: false };
    const blob = await rgbaToJpeg(res.image);
    return { blob, width: res.image.width, height: res.image.height, cleaned: true };
  } catch {
    return null;
  }
}
