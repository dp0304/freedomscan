/**
 * Small, grainy and squeezed photos made clean and twice as large. NERVE (Apache-2.0) was trained on
 * photos that were spoiled the way real ones are; it draws what is there more clearly and does not
 * make up faces. It works through the photo in overlapping pieces that leave no seams.
 */
import type { PictureFile, PictureSource, VisionRuntime } from "./types.ts";

export interface UpscaleOptions {
  image: PictureSource;
  /** Size of the upright picture. */
  width: number;
  height: number;
  /** Most pixels of the photo that are worked on; a larger photo is made smaller first. Default 2 000 000. */
  pixels?: number;
  /** Seconds that are fine. When the first pieces show that it will take longer, it starts again with a smaller photo. Default 45. */
  seconds?: number;
  signal?: AbortSignal;
  onProgress?: (share: number) => void;
}

const PIECE = 256;
/** Pieces fade into each other over this many pixels. Twice as many look the same and take 15 % longer. */
const OVERLAP = 16;
export const UPSCALE_PIXELS = 2_000_000;

/** By how much the photo is made smaller first; never so much that the result would be smaller than the photo. */
export const upscaleZoom = (width: number, height: number, pixels = UPSCALE_PIXELS): number => Math.max(0.5, Math.min(1, Math.sqrt(pixels / (width * height))));

export async function upscale(runtime: VisionRuntime, o: UpscaleOptions): Promise<PictureFile> {
  const { image, width, height, seconds = 45 } = o;
  const run = async (zoom: number, judge: ((seconds: number, share: number) => void) | null, signal?: AbortSignal): Promise<PictureFile> => {
    let first: { share: number; at: number } | null = null;
    const { outputs } = await runtime.run({
      net: "clear",
      inputs: { photo: { image, width: PIECE, height: PIECE } },
      outputs: { picture: { as: "image", quality: 96 } },
      tiles: { overlap: OVERLAP, zoom },
      signal,
      onProgress: (share) => {
        o.onProgress?.(share);
        // Opening the network and the photo is over when the first piece is done; the next two tell the speed.
        if (!first) first = { share, at: performance.now() };
        else if (share > first.share * 2.5) judge?.((performance.now() - first.at) / 1000 / (share - first.share), share);
      },
    });
    return outputs.picture;
  };

  const zoom = upscaleZoom(width, height, o.pixels);
  const stop = new AbortController();
  const abort = () => stop.abort(o.signal?.reason);
  o.signal?.throwIfAborted();
  o.signal?.addEventListener("abort", abort);
  let less = 0;
  try {
    return await run(
      zoom,
      (total, share) => {
        const next = Math.max(0.5, zoom * Math.sqrt(seconds / total));
        // Once is enough, and only when starting again is clearly faster than going on.
        if (less > 0 || (next / zoom) ** 2 * 1.2 > 1 - share) return;
        less = next;
        stop.abort();
      },
      stop.signal,
    );
  } catch (e) {
    if (less === 0 || o.signal?.aborted) throw e;
    return await run(less, null, o.signal);
  } finally {
    o.signal?.removeEventListener("abort", abort);
  }
}
