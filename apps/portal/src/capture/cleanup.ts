import type { DocumentKind, FilterMode, Quad } from "@freedomscan/imaging";
import { createDetector, type Detector } from "./detector.ts";
import type { MadePhoto, PhotoNews, PhotoSource, PhotoWish } from "./photo.ts";
import { DecodeError, stoppedError } from "./photoErrors.ts";
import type { PagePicture } from "./types.ts";

/** The camera's picture for the live outline. */
export const DETECT_SIDE = 480;

/** Cards and passports keep their colours and fine patterns; everything else becomes clean paper. */
export function lookFor(expect?: DocumentKind): FilterMode {
  return expect ? "enhance" : "auto";
}

export function scaleQuad(quad: Quad, factor: number): Quad {
  return quad.map((p) => ({ x: p.x * factor, y: p.y * factor })) as Quad;
}

/** One worker of a kind per page lifetime, started when it is needed first. */
function keeper(): { get(): Promise<Detector>; drop(): void } {
  let kept: Promise<Detector> | null = null;
  return {
    get() {
      const mine = (kept ??= createDetector());
      mine.catch(() => kept === mine && (kept = null));
      return mine;
    },
    drop() {
      kept?.then((d) => d.dispose()).catch(() => undefined);
      kept = null;
    },
  };
}
const live = keeper();
const photos = keeper();

/** For the camera's outline: it goes on while the page before is cleaned. */
export const liveDetector = live.get;

/** Starts the worker for the photos, before the first one is there: the sender is choosing it. */
export function warmUp(): void {
  photos.get().catch(() => undefined);
}

/** The page opens a picture itself: seldom needed, so it isn't part of the first download. */
const openHere = async (file: Blob, opts?: { rgba: true }) => (await import("./frames.ts")).decodeImageFile(file, opts);

const line: { camera: boolean; go(): void }[] = [];
let busy = false;

/** One photo at a time: a phone has the memory for one. What the camera took goes before what was picked. */
async function turn(camera: boolean): Promise<void> {
  if (busy) await new Promise<void>((go) => line.push({ camera, go }));
  busy = true;
}
function next(): void {
  const [after] = line.splice(Math.max(0, line.findIndex((x) => x.camera)), 1);
  if (after) after.go();
  else busy = false;
}

export interface PhotoOptions extends PhotoNews {
  /** Taken with the camera here, a moment ago. */
  camera?: boolean;
}

/**
 * A photo from the camera, the phone's own camera or its library → the page as it was taken, and as a scan.
 * It never fails for want of a scan: the photo as it is will do. Throws `DecodeError` for what this browser can't open.
 */
export async function photoToPage(source: PhotoSource, wish: PhotoWish, { camera = false, signal, step, plain }: PhotoOptions = {}): Promise<MadePhoto> {
  const stopped = new Promise<never>((_, fail) => signal?.addEventListener("abort", () => fail(stoppedError()), { once: true }));
  stopped.catch(() => undefined);
  let taken: PagePicture | undefined;
  const news: PhotoNews = {
    signal,
    step: (s) => (signal?.aborted ? Promise.reject(stoppedError()) : step?.(s)),
    plain(picture) {
      taken = picture;
      if (!signal?.aborted) plain?.(picture);
    },
  };
  await turn(camera);
  try {
    if (signal?.aborted) throw stoppedError();
    let from = source;
    for (let again = true; ; again = false) {
      try {
        return await Promise.race([photos.get().then((d) => d.photo(from, wish, news)), stopped]);
      } catch (err) {
        const unopened = err instanceof DecodeError;
        // The worker goes with all it holds, also when somebody only wants no more: nothing else stops it.
        if (!unopened) photos.drop();
        if (signal?.aborted) throw err;
        // A picture that the worker can't open the page may, with an <img>; after a crash it gets a second worker.
        if (again && from instanceof Blob) {
          if (unopened) from = (await openHere(from, { rgba: true })).rgba!;
        } else if (taken) return { plain: taken, scan: null };
        else if (from instanceof Blob) return { plain: await openHere(from), scan: null };
        else throw err;
      }
    }
  } finally {
    next();
  }
}
