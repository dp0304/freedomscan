/** Jobs of the tools for one picture: a signature without its paper, a passport photo, a photo made ready for a PDF. */
import type { BackgroundColor, FaceBox, IdPhotoCheck, Rgb, RgbaImage } from "@freedomscan/imaging";
import type { IdPhotoSpec } from "@freedomscan/schema";
import type { Picture } from "../browser/picture.ts";
import { encodeWithinBytes } from "../files.ts";
import { type Guides, faceInCrop, guidesToFace, trimTransparent } from "../pure.ts";
import type { Rotation } from "../scan.ts";
import type { Serving } from "../jobs/wire.ts";
import type { Host, Keep, Photo } from "./engine.ts";

/** A signature or a face needs no more. */
const SIDE = 2000;

export interface SignatureWish {
  photo: Photo;
  /** Paper is what is lighter than this (undefined: found by itself). */
  threshold: number | undefined;
  /** undefined: the ink's own. */
  ink: Rgb | undefined;
  trim: boolean;
}
export interface IdPhotoWish {
  photo: Photo;
  /** Where the lines are that were put on the face. */
  guides: Guides;
  background: BackgroundColor;
  spec: IdPhotoSpec;
  dpi: number;
}

export function cutoutJobs(host: Host, keep: Keep) {
  const im = host.imaging;
  const { encodeRgba, rotateRgba, scaleRgba, toPicture } = host.canvas;
  const image = (p: Photo) => keep(`picture|${p.id}`, () => host.decode(p.file, SIDE));

  const signature = ({ photo, threshold, ink, trim }: SignatureWish): Promise<RgbaImage> =>
    keep(`signature|${photo.id}|${threshold ?? ""}|${ink ?? ""}|${trim}`, async () => {
      const cut = im.removeSignatureBackground(await image(photo), { threshold, inkColor: ink });
      return trim ? trimTransparent(cut, 12) : cut;
    });

  const portrait = (w: IdPhotoWish) =>
    keep(`idPhoto|${w.photo.id}|${JSON.stringify([w.guides, w.background, w.spec.id, w.dpi])}`, async () => {
      const img = await image(w.photo);
      const face: FaceBox = guidesToFace(w.guides, img.width, img.height);
      const mask = im.estimateForegroundMask(img, face);
      const replaced = im.replaceBackground(img, mask, w.background);
      const plan = im.planIdPhotoCrop(img.width, img.height, face, w.spec, { dpi: w.dpi, mask });
      const photo = im.cropIdPhoto(replaced, face, w.spec, { dpi: w.dpi, mask });
      return { photo, checks: im.checkIdPhoto(photo, faceInCrop(face, plan), null, w.spec, { sourceScale: plan.scale, dpi: w.dpi }) };
    });

  return {
    /** The photo as it is. `side`: no larger than this. */
    async picture({ photo, side = SIDE }: { photo: Photo; side?: number }, { at }: Serving): Promise<Picture> {
      await at("open", 0, 1);
      return toPicture(scaleRgba(await image(photo), side));
    },

    async signature(w: SignatureWish, { at }: Serving): Promise<Picture> {
      await at("open", 0, 0.5);
      await image(w.photo);
      await at("cutout", 0.5, 1);
      return toPicture(await signature(w));
    },
    /** The same as PNG, with every pixel it has. */
    async signatureFile(w: SignatureWish, { at }: Serving): Promise<Uint8Array> {
      await at("save", 0, 1);
      return encodeRgba(await signature(w), "image/png");
    },

    /** The photo for one country's rules, as small a file as they ask for. */
    async idPhoto(w: IdPhotoWish, { at }: Serving): Promise<{ picture: Picture; width: number; height: number; jpeg: Uint8Array; fits: boolean; checks: IdPhotoCheck[] }> {
      await at("open", 0, 0.2);
      await image(w.photo);
      await at("cutout", 0.2, 0.7);
      const { photo, checks } = await portrait(w);
      await at("save", 0.7, 1);
      const { bytes, fits } = await encodeWithinBytes((q) => encodeRgba(photo, "image/jpeg", q), { minBytes: w.spec.minFileBytes, maxBytes: w.spec.maxFileBytes });
      return { picture: await toPicture(photo), width: photo.width, height: photo.height, jpeg: bytes, fits, checks };
    },
    /** As many of them as fit on a 4 × 6 inch print. */
    async idPhotoSheet(w: IdPhotoWish, { at }: Serving): Promise<Uint8Array> {
      await at("cutout", 0, 0.5);
      const { photo } = await portrait(w);
      const sheet = im.layoutPrintSheet(photo, w.spec, { sheet: "4x6", dpi: 300, cutLines: true });
      await at("save", 0.5, 1);
      return encodeRgba(sheet, "image/jpeg", 0.95);
    },

    /** How large a picture is, if this browser can open it. */
    async size({ file }: { file: Blob }): Promise<{ width: number; height: number }> {
      return host.canvas.pictureSize(file);
    },
    /** Any picture the browser opens → an upright JPEG no larger than `maxSide`. */
    async jpeg({ file, rotation, maxSide, quality }: { file: Blob; rotation: Rotation; maxSide: number; quality: number }, { at }: Serving): Promise<{ bytes: Uint8Array; width: number; height: number }> {
      await at("open", 0, 0.5);
      const img = rotateRgba(await host.decode(file, maxSide), rotation);
      await at("save", 0.5, 1);
      return { bytes: await encodeRgba(img, "image/jpeg", quality), width: img.width, height: img.height };
    },
  };
}
