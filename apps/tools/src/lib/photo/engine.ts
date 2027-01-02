/**
 * Everything the tools do with pixels, as named jobs over plain data. They run in a worker (./photo.worker.ts), or on
 * the page where a browser has none that can (../jobs/client.ts decides); the islands keep file, corners and choices of a
 * page and get back pictures to show and files to save.
 *
 * Photos are decoded at up to 3200 px (≈ 220 dpi on A4: small print stays legible) and flattened at that size. What
 * is worked with is a copy of ≤ 1600 px, tiles and thumbnails come from one of ≤ 400 px. The page itself is made
 * once, for the file, with exactly the choices made on the copies.
 *
 * Between two jobs only `Memo` holds pictures. All of them can go at any time: a job names the photo it is about, and
 * what is missing is made again from it. That is what lets twenty photos fit on a phone, and "stop" end the worker.
 */
import type { BrushStroke, ExamCleanOptions, ExamCleanResult, HandwritingSegmentation, InkPlane, Quad, RgbaImage } from "@freedomscan/imaging";
import type * as Imaging from "../browser/imaging.ts";
import type * as Canvas from "../browser/canvas.ts";
import type { Picture } from "../browser/picture.ts";
import type { Serving } from "../jobs/wire.ts";
import { type Adjustments, type FilterId, type FixId, type LookId, type Rotation, isNeutral, replayFixes, scaleStrokes, toAdjustOptions } from "../scan.ts";
import { cardJobs } from "./cards.ts";
import { cutoutJobs } from "./cutouts.ts";
import { SMALL_BYTES, SMALL_MEMORY, Memo } from "./memo.ts";
import { type CornerCheck, DECODE_SIDE, EDITOR_SIDE, cutSheet, inspectPhoto } from "./sheet.ts";

export interface Host {
  imaging: typeof Imaging;
  canvas: Pick<typeof Canvas, "encodeRgba" | "pictureSize" | "renderTextRgba" | "rotateRgba" | "scaleRgba" | "toPicture">;
  /** Upright, the longer side ≤ `maxSide`. Throws `DecodeError`. */
  decode(file: Blob, maxSide: number): Promise<RgbaImage>;
  /** What the handwriting network says; null: it isn't there. */
  findWriting(ink: InkPlane): Promise<HandwritingSegmentation | null>;
  /** Longest side of `ink`. */
  writingSide: number;
  /** Bytes for large pictures. */
  memory: number;
}

/** A photo as the island knows it. `id`: new for every file that is picked. */
export interface Photo {
  id: string;
  file: Blob;
}
/** The sheet of paper on it. `id`: new when the corners change; `quad` null: the whole photo. */
export interface Sheet {
  id: string;
  photo: Photo;
  quad: Quad | null;
}

export interface SheetRead {
  /** Size of the decoded photo: the corners' coordinate space. */
  width: number;
  height: number;
  /** The detected outline, reliable or not. */
  outline: Quad | null;
  check: CornerCheck | null;
  blurry: boolean;
  /** Size of the flattened page. */
  flatWidth: number;
  flatHeight: number;
}
/** What a page needs to know about itself before a look is put on it; measured on the full page, used for copies and export alike. */
export interface Judged {
  /** What "auto" resolves to. */
  auto: FilterId;
  /** Whether it is a photograph, whose light parts are no paper (`isPhotograph`); an identity card is one, too. undefined: can't tell. */
  photo: boolean | undefined;
  /** The fixes it needs, when asked for. */
  measured: FixId[] | null;
}

export interface LookWish extends Pick<Judged, "auto" | "photo"> {
  sheet: Sheet;
  look: LookId;
  fixes: FixId[];
  /** Ask the network what is written (for the look that takes it off). */
  net: boolean;
  rotation: Rotation;
}

export interface ExamWish {
  sheet: Sheet;
  keepRed: boolean;
  keepPencil: boolean;
  /** Take black pen off by its looks, where there is no network. */
  blackInk: boolean;
  net: boolean;
  /** Touch-ups in pixels of the flattened page, before it is turned. */
  strokes: BrushStroke[];
  rotation: Rotation;
}
export type InkPixels = ExamCleanResult["stats"]["pixels"];

export const PROXY_SIDE = 1600;
const SMALL_SIDE = 400;
const TILE_SIDE = 200;
const THUMB_SIDE = 160;

/** Bytes of all pixels in there. */
function weigh(value: unknown): number {
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (typeof value !== "object" || value === null) return 0;
  return Object.values(value).reduce((n: number, v) => n + weigh(v), 0);
}

const knownPhoto = ({ photo }: Pick<Judged, "photo">): { photo?: boolean } => (photo === undefined ? {} : { photo });

export type Keep = <T>(key: string, make: () => T | Promise<T>) => Promise<T>;

export function createEngine(host: Host) {
  const im = host.imaging;
  const { encodeRgba, scaleRgba, toPicture } = host.canvas;
  const large = new Memo(host.memory);
  const small = new Memo(SMALL_MEMORY);

  const keep: Keep = async (key, make) => {
    const hit = small.peek<Awaited<ReturnType<typeof make>>>(key) ?? large.peek<Awaited<ReturnType<typeof make>>>(key);
    if (hit !== undefined) return hit;
    const value = await make();
    const bytes = weigh(value);
    return (bytes <= SMALL_BYTES ? small : large).keep(key, value, bytes);
  };

  const photoKey = (p: Photo) => `photo|${p.id}`;
  const raw = (p: Photo) => keep(photoKey(p), () => host.decode(p.file, DECODE_SIDE));
  const flat = (s: Sheet) => keep(`flat|${s.id}`, async () => cutSheet(im, await raw(s.photo), s.quad));
  const proxy = (s: Sheet) => keep(`proxy|${s.id}`, async () => im.resizeToFit(await flat(s), PROXY_SIDE));
  const tiny = (s: Sheet) => keep(`small|${s.id}`, async () => im.resizeToFit(await proxy(s), SMALL_SIDE));

  /** Writing on `page`, which has to be flat and in its own colours. Asked once; not kept when the network was not there. */
  async function written(key: string, page: () => Promise<RgbaImage>): Promise<HandwritingSegmentation | null> {
    const found = await keep<{ seg: HandwritingSegmentation | null }>(`written|${key}`, async () => ({ seg: await host.findWriting(im.withReadableLetters(im.inkPlane(await page(), host.writingSide))) }));
    if (!found.seg) small.forget(`written|${key}`);
    return found.seg;
  }

  // --------------------------------------------------------------------------------- photo → scan

  const fixed = (img: RgbaImage, w: LookWish): RgbaImage => (w.fixes.length ? im.autoFix(img, { ...replayFixes(w.fixes, w.look), ...knownPhoto(w) }).image : img);
  const fixKey = (w: LookWish) => `${w.sheet.id}|${w.fixes.join("+")}|${w.look === "original" ? "alone" : "look"}`;
  const fixedProxy = (w: LookWish) => (w.fixes.length ? keep(`fixed|${fixKey(w)}`, async () => fixed(await proxy(w.sheet), w)) : proxy(w.sheet));
  const fixedSmall = (w: LookWish) => (w.fixes.length ? keep(`fixedSmall|${fixKey(w)}`, async () => fixed(await tiny(w.sheet), w)) : tiny(w.sheet));
  /** Told from the copy, for copies and export alike. */
  const writtenFor = (w: LookWish) => (w.net ? written(fixKey(w), () => fixedProxy(w)) : Promise.resolve(null));

  function withLook(img: RgbaImage, w: LookWish, segmentation: HandwritingSegmentation | null): RgbaImage {
    if (w.look === "carbon") return im.cleanCarbonForm(img);
    return im.applyFilter(img, w.look === "auto" ? w.auto : w.look, { ...knownPhoto(w), ...(segmentation ? { segmentation } : {}) });
  }
  const adjusted = (img: RgbaImage, a: Adjustments): RgbaImage => (isNeutral(a) ? img : im.adjustImage(img, toAdjustOptions(a)));
  const turned = (img: RgbaImage, r: Rotation): RgbaImage => (r ? im.rotate(img, r) : img);

  const measure = (page: RgbaImage, about: Pick<Judged, "photo">): FixId[] => im.autoFix(page, { dryRun: true, ...knownPhoto(about) }).applied.filter((id): id is FixId => id !== "grain");
  function judge(page: RgbaImage, withFixes: boolean): Judged {
    const photo = im.isIdCard(page) || im.isPhotograph(page);
    const auto = im.analyzeFilter(page, knownPhoto({ photo })).mode as FilterId;
    return { auto, photo, measured: withFixes ? measure(page, { photo }) : null };
  }

  // --------------------------------------------------------------------------------- blank exam paper

  const examKey = (w: ExamWish) => `${w.sheet.id}|${w.keepRed ? 1 : 0}${w.keepPencil ? 1 : 0}${w.blackInk ? 1 : 0}${w.net ? "+" : ""}`;
  const examOptions = (w: ExamWish, segmentation: HandwritingSegmentation | null): ExamCleanOptions => ({
    keepRed: w.keepRed,
    pencil: w.keepPencil ? "keep" : "remove",
    ...(segmentation ? { segmentation } : { blackInk: w.blackInk ? "remove" : "keep" }),
  });
  const writtenOn = (w: ExamWish) => (w.net ? written(w.sheet.id, () => flat(w.sheet)) : Promise.resolve(null));
  const cleaned = (w: ExamWish) => keep(`clean|${examKey(w)}`, async () => im.cleanExamPaper(await flat(w.sheet), examOptions(w, await writtenOn(w))));
  const touched = (r: Pick<ExamCleanResult, "image" | "base" | "paperColor">, strokes: BrushStroke[], scale: number): RgbaImage =>
    strokes.length && r.base ? im.applyBrush(r.base, r.image, scale === 1 ? strokes : scaleStrokes(strokes, scale), { paperColor: r.paperColor }) : r.image;

  return {
    /** A photo → a page: opened, its edges found, flattened; with `judge` also what a look has to know. */
    async read({ id, photo, judge: asked, measure: fixes }: { id: string; photo: Photo; judge: boolean; measure: boolean }, { at }: Serving): Promise<SheetRead & Partial<Judged>> {
      await at("open", 0, 0.3);
      const img = await raw(photo);
      await at("edges", 0.3, 0.6);
      const seen = inspectPhoto(im, img, "page");
      const sheet: Sheet = { id, photo, quad: seen.outline };
      await at("cut", 0.6, asked ? 0.8 : 0.95);
      const page = await flat(sheet);
      await tiny(sheet);
      if (asked) await at("look", 0.8, 1);
      const judged = asked ? judge(page, fixes) : {};
      // Its corners are good: nobody is going to look at the photo itself next.
      if (!seen.check) large.forget(photoKey(photo));
      return {
        width: img.width,
        height: img.height,
        outline: seen.outline,
        check: seen.check,
        // (a photograph has soft parts of its own)
        blurry: seen.blurry && (seen.byEdges || !(judged as Partial<Judged>).photo),
        flatWidth: page.width,
        flatHeight: page.height,
        ...judged,
      };
    },

    /** A page whose corners were set by hand. */
    async cut({ sheet, judge: asked, measure: fixes }: { sheet: Sheet; judge: boolean; measure: boolean }, { at }: Serving): Promise<Pick<SheetRead, "flatWidth" | "flatHeight"> & Partial<Judged>> {
      await at("cut", 0, 0.7);
      const page = await flat(sheet);
      await tiny(sheet);
      if (asked) await at("look", 0.7, 1);
      large.forget(photoKey(sheet.photo));
      return { flatWidth: page.width, flatHeight: page.height, ...(asked ? judge(page, fixes) : {}) };
    },

    /** The photo itself, for the corner editor. */
    async photo({ photo }: { photo: Photo }): Promise<Picture> {
      return toPicture(im.resizeToFit(await raw(photo), EDITOR_SIDE));
    },

    /** The fixes a page needs. */
    async measure({ sheet, photo }: { sheet: Sheet; photo: boolean | undefined }): Promise<FixId[]> {
      return measure(await flat(sheet), { photo });
    },

    /** The large preview: fixes, look, adjustments, turn. */
    async look({ adjust, ...w }: LookWish & { adjust: Adjustments }, { at }: Serving): Promise<Picture> {
      const page = await fixedProxy(w);
      await at("look", 0.3, 1);
      const found = await writtenFor(w);
      const shown = await keep(`shown|${fixKey(w)}|${w.look}|${found ? "+" : ""}`, () => withLook(page, w, found));
      await at("look", 0.9, 1);
      return toPicture(turned(adjusted(shown, adjust), w.rotation));
    },

    /** The page in a look, as large as a tile. */
    async tile(w: LookWish): Promise<Picture> {
      return toPicture(scaleRgba(withLook(await fixedSmall(w), w, null), TILE_SIDE));
    },

    async thumb(w: LookWish, { at }: Serving): Promise<Picture> {
      const found = await writtenFor(w);
      await at("look", 0.5, 1);
      return toPicture(turned(scaleRgba(withLook(await fixedSmall(w), w, found), THUMB_SIDE), w.rotation));
    },

    /** The page at its full size, exactly as previewed, as JPEG. */
    async page({ adjust, quality, ...w }: LookWish & { adjust: Adjustments; quality: number }, { at }: Serving): Promise<{ bytes: Uint8Array; width: number; height: number }> {
      await at("open", 0, 0.15);
      let img = await flat(w.sheet);
      await at("look", 0.15, 0.75);
      const found = await writtenFor(w);
      img = fixed(img, w);
      await at("look", 0.4, 0.75);
      img = withLook(img, w, found);
      await at("look", 0.65, 0.75);
      img = turned(adjusted(img, adjust), w.rotation);
      await at("save", 0.75, 1);
      return { bytes: await encodeRgba(img, "image/jpeg", quality), width: img.width, height: img.height };
    },

    /** The page without what is written on it; cleaned at its full size, shown as a copy, so that what is seen is what is saved. */
    async clean(w: ExamWish, { at }: Serving): Promise<{ picture: Picture; pixels: InkPixels }> {
      await at("open", 0, 0.1);
      await flat(w.sheet);
      if (w.net) {
        await at("writing", 0.1, 0.35);
        await writtenOn(w);
      }
      await at("clean", w.net ? 0.35 : 0.1, 1);
      const full = await cleaned(w);
      const shown = await keep(`cleanProxy|${examKey(w)}`, async () => ({
        image: im.resizeToFit(full.image, PROXY_SIDE),
        base: full.base ? im.resizeToFit(full.base, PROXY_SIDE) : await proxy(w.sheet),
        paperColor: full.paperColor,
      }));
      return { picture: await toPicture(turned(touched(shown, w.strokes, shown.image.width / full.image.width), w.rotation)), pixels: full.stats.pixels };
    },

    /** The page as it was photographed. */
    async uncleaned({ sheet, rotation }: Pick<ExamWish, "sheet" | "rotation">): Promise<Picture> {
      return toPicture(turned(await proxy(sheet), rotation));
    },

    /** What taking black ink off would take, on a small copy: tells whether there are answers in black pen. */
    async probe({ side, ...w }: ExamWish & { side: number }): Promise<InkPixels> {
      return im.cleanExamPaper(im.resizeToFit(await proxy(w.sheet), side), { ...examOptions(w, null), blackInk: "remove", whiten: false, base: false }).stats.pixels;
    },

    async cleanThumb(w: ExamWish, { at }: Serving): Promise<Picture> {
      const found = await writtenOn(w);
      await at("clean", 0.5, 1);
      const page = await tiny(w.sheet);
      const res = im.cleanExamPaper(page, examOptions(w, found));
      const scale = w.strokes.length ? page.width / (await flat(w.sheet)).width : 1;
      return toPicture(turned(scaleRgba(touched(res, w.strokes, scale), THUMB_SIDE), w.rotation));
    },

    /** The cleaned page at its full size, as JPEG. */
    async cleanPage({ quality, ...w }: ExamWish & { quality: number }, { at }: Serving): Promise<{ bytes: Uint8Array; width: number; height: number }> {
      await at("open", 0, 0.15);
      await flat(w.sheet);
      if (w.net) {
        await at("writing", 0.15, 0.35);
        await writtenOn(w);
      }
      await at("clean", w.net ? 0.35 : 0.15, 0.85);
      const img = turned(touched(await cleaned(w), w.strokes, 1), w.rotation);
      await at("save", 0.85, 1);
      return { bytes: await encodeRgba(img, "image/jpeg", quality), width: img.width, height: img.height };
    },

    ...cardJobs(host, keep, (p) => large.forget(photoKey(p)), raw),
    ...cutoutJobs(host, keep),
  };
}

export type Engine = ReturnType<typeof createEngine>;
export type Op = keyof Engine;
export type Arg<K extends Op> = Parameters<Engine[K]>[0];
export type Result<K extends Op> = Awaited<ReturnType<Engine[K]>>;
