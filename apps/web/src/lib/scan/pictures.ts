/**
 * What the picture tools ask of the library: things off a page (消除), signs that a picture was changed
 * (P 圖檢測), and how many of something there are (拍照計數). They work on a page as it is and never cut it
 * out, flatten or filter it, which is why they are not part of the scan engine's stages.
 */
import type { Point, Rect, RgbaImage, TamperReport } from "@freedomscan/imaging";
import { findAlike, type Example, type Finds } from "./count.ts";
import { EngineError } from "./error.ts";

/** What is to go, in pixels of the page. A tap takes the whole word, stamp or line under it; `radius` is that of the brush. */
export type EraseMark = { kind: "tap"; at: Point; radius: number } | { kind: "brush"; points: Point[]; radius: number } | { kind: "box"; box: Rect };

/** The part of a page that a mark changed, as it was and as it is. */
export interface Erased {
  x: number;
  y: number;
  before: RgbaImage;
  after: RgbaImage;
}

export interface PictureOps {
  /** The page stays here, at full size, until it is released. */
  eraseOpen: [{ key: string; image: RgbaImage }, null];
  /** null: there was nothing to take off. */
  erase: [{ key: string; mark: EraseMark }, Erased | null];
  /** Undo and redo: a part of the page as it was, or as it became. */
  erasePut: [{ key: string; x: number; y: number; image: RgbaImage }, null];
  /** Every pixel as it was saved, and the file for what it says about itself. Nothing of it is kept. */
  tamper: [{ image: RgbaImage; file: Uint8Array }, TamperReport];
  /** The photo that is counted in stays until it is released, or another one comes under its key. */
  countOpen: [{ key: string; image: RgbaImage }, null];
  /** What looks like the thing that was picked. */
  count: [{ key: string; example: Example }, Finds];
}

type Handlers = { [K in keyof PictureOps]: (arg: PictureOps[K][0]) => PictureOps[K][1] | Promise<PictureOps[K][1]> };

export function pictureOps(im: typeof import("./imaging.ts")): { handlers: Handlers; release(key: string): void } {
  const pages = new Map<string, RgbaImage>();
  const pageOf = (key: string): RgbaImage => {
    const page = pages.get(key);
    if (!page) throw new EngineError("session");
    return page;
  };
  const handlers: Handlers = {
    eraseOpen({ key, image }) {
      pages.set(key, image);
      return null;
    },
    erase({ key, mark }) {
      const page = pageOf(key);
      let r = im.erase(page, mark.kind === "box" ? { boxes: [mark.box] } : mark.kind === "brush" ? { strokes: [mark] } : { tap: mark.at });
      // A tap on nothing the eraser knows, a grey spot, is a dab of the brush.
      if (!r.bounds && mark.kind === "tap") r = im.erase(page, { strokes: [{ points: [mark.at], radius: mark.radius }] });
      if (!r.bounds) return null;
      pages.set(key, r.image);
      return { x: r.bounds.x, y: r.bounds.y, before: im.crop(page, r.bounds), after: im.crop(r.image, r.bounds) };
    },
    erasePut({ key, x, y, image }) {
      const page = pageOf(key);
      const [to, from] = [page.width * 4, image.width * 4];
      for (let row = 0; row < image.height; row++) page.data.set(image.data.subarray(row * from, (row + 1) * from), (y + row) * to + x * 4);
      return null;
    },
    tamper: ({ image, file }) => im.inspectTampering(image, { fileBytes: file }),
    countOpen({ key, image }) {
      pages.set(key, image);
      return null;
    },
    count: ({ key, example }) => findAlike(im.countObjects, pageOf(key), example),
  };
  return { handlers, release: (key) => void pages.delete(key) };
}
