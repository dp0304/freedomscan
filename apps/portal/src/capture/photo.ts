import type { FilterMode, Quad, RgbaImage } from "@freedomscan/imaging";
import type { Find, ProcessResponse } from "./engine.ts";
import { decodeImageFile, rgbaToJpeg } from "./frames.ts";
import type { PagePicture } from "./types.ts";

/** What is being done to a photo ("item.step.*"). */
export type PhotoStep = "open" | "find" | "clean" | "save";

/** A file, or the pixels of the camera's picture. */
export type PhotoSource = Blob | RgbaImage;

export interface PhotoWish {
  /** The outline the camera saw a moment before, on the photo. */
  quad: Quad | null;
  filter: FilterMode;
  /** Look for the page on the photo itself. */
  find?: Find;
}

/** The photo as it was taken, and the scan made of it. Null: there was nothing to improve. */
export interface MadePhoto {
  plain: PagePicture;
  scan: PagePicture | null;
}

/** What is heard of a photo on its way. */
export interface PhotoNews {
  /** Ends it at once. */
  signal?: AbortSignal | undefined;
  /** The work waits for the answer. */
  step?(step: PhotoStep): unknown;
  /** The photo as it was taken: there before the scan, and whatever becomes of that. */
  plain?(picture: PagePicture): void;
}

/** The work on the pixels: this thread's own, or the worker's where that can't draw. */
export type Process = (image: RgbaImage, wish: PhotoWish, step?: PhotoNews["step"]) => Promise<Pick<ProcessResponse, "image" | "warped" | "filtered">>;

/** A photo → a page: opened, cut out, straightened, cleaned and saved. The photo as it was is kept beside it. */
export async function makePhoto(source: PhotoSource, wish: PhotoWish, process: Process, news: PhotoNews = {}): Promise<MadePhoto> {
  await news.step?.("open");
  const { rgba, ...plain } = source instanceof Blob ? await decodeImageFile(source, { rgba: true }) : { ...(await rgbaToJpeg(source)), rgba: source };
  news.plain?.(plain);
  if (!rgba) return { plain, scan: null };
  const made = await process(rgba, wish, news.step);
  if (!made.warped && !made.filtered) return { plain, scan: null };
  await news.step?.("save");
  return { plain, scan: await rgbaToJpeg(made.image) };
}
