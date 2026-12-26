/** Jobs of the copy tool: a card, a passport page or a licence on a photo → its place on a sheet of paper, in its true size. */
import type { CardSideResult, CopyWarningCode, DocumentSizeId, Quad, RgbaImage } from "@freedomscan/imaging";
import type { Picture } from "../browser/picture.ts";
import { type CopyLook, type DetectKind, type Rotation, dataPageSize, docToImageOrder, imageToDocOrder } from "../scan.ts";
import type { Serving } from "../jobs/wire.ts";
import type { Host, Keep, Photo } from "./engine.ts";
import { type CornerCheck, type CornerSource, inspectPhoto, straighten } from "./sheet.ts";

export const DPI = 300;
const THUMB_SIDE = 240;
const PREVIEW_SIDE = 1100;
const MRZ_MIN_CONFIDENCE = 0.5;

/** The document on a photo. `id`: new when the corners change. */
export interface Card {
  id: string;
  photo: Photo;
  /** Corners in use (screen order); null = the whole photo. */
  quad: Quad | null;
  /** "mrz": the page of a passport, whose shape is known. */
  how: CornerSource;
  /** Clockwise turn that makes the document upright, from its MRZ (0 without one). */
  upright: Rotation;
}
export interface CardFacts {
  side: CardSideResult["side"];
  /** Taller than wide, once upright. */
  tall: boolean;
  thumb: Picture;
}
export interface CardRead extends CardFacts, Pick<Card, "quad" | "how" | "upright"> {
  /** Size of the decoded photo: the corners' coordinate space. */
  width: number;
  height: number;
  outline: Quad | null;
  check: CornerCheck | null;
  blurry: boolean;
}

/** A card on its way to the paper. */
export interface CopyItem {
  card: Card;
  /** By hand, clockwise. */
  rotation: Rotation;
  mm: { width: number; height: number };
  /** Its kind; without one it has the size in `mm`. */
  sizeId?: DocumentSizeId;
}
export interface CopyWish {
  items: CopyItem[];
  look: CopyLook;
  paper: "a4" | "letter";
  watermark: string;
}
export interface CopySheets {
  previews: Picture[];
  /** One for each item, as it is on the sheet. */
  thumbs: Picture[];
  warnings: { item: number; code: CopyWarningCode }[];
}

export function cardJobs(host: Host, keep: Keep, forgetPhoto: (p: Photo) => void, raw: (p: Photo) => Promise<RgbaImage>) {
  const im = host.imaging;
  const { encodeRgba, renderTextRgba, scaleRgba, toPicture } = host.canvas;

  /** Flattened and upright. */
  const upright = (c: Card) =>
    keep(`card|${c.id}`, async () => {
      const photo = await raw(c.photo);
      if (c.how === "mrz" && c.quad) {
        // Corners in the order of the upright document: the warp gives the upright page at 125 : 88.
        const page = imageToDocOrder(c.quad, c.upright);
        return im.warpPerspective(photo, page, { ...dataPageSize(page), trim: true });
      }
      const flat = straighten(im, photo, c.quad);
      return c.upright ? im.rotate(flat, c.upright) : flat;
    });
  async function facts(c: Card): Promise<CardFacts> {
    const img = await upright(c);
    return { side: im.classifyCardSide(img).side, tall: img.height > img.width, thumb: await toPicture(scaleRgba(img, THUMB_SIDE)) };
  }

  /** Turned, sized for 300 dpi and given its look. */
  const prepared = ({ card, rotation, mm }: CopyItem, look: CopyLook) =>
    keep(`copy|${card.id}|${rotation}|${mm.width}x${mm.height}|${look}`, async () => {
      let img = await upright(card);
      if (rotation) img = im.rotate(img, rotation);
      // No more pixels than a 300 dpi copy uses: keeps the look and the layout quick.
      const need = Math.ceil((Math.max(mm.width, mm.height) / 25.4) * DPI) + 2;
      if (Math.max(img.width, img.height) > need) img = im.resizeToFit(img, need);
      // A card is small print, a photo and a tinted background: "enhance" keeps all three.
      return look === "original" ? img : im.applyFilter(img, look === "auto" ? "enhance" : look);
    });

  const sheets = (w: CopyWish) => {
    const key = w.items.map(({ card, rotation, mm, sizeId }) => `${card.id}/${rotation}/${sizeId ?? `${mm.width}x${mm.height}`}`).join("|");
    return keep(`copies|${w.look}|${w.paper}|${w.watermark}|${key}`, async () => {
      const items = [];
      for (const it of w.items) items.push({ image: await prepared(it, w.look), ...(it.sizeId ? { sizeId: it.sizeId } : { sizeMm: it.mm }) });
      return im.layoutCopies(items, { paper: w.paper, dpi: DPI, watermark: w.watermark || undefined, renderText: renderTextRgba, border: true });
    });
  };

  return {
    /**
     * A photo → the document on it. A passport page comes straight from its MRZ when it has a TD3 one; any other photo
     * is flattened along its detected outline, with the shape of its kind in mind.
     */
    async readCard({ id, photo, expect, passport }: { id: string; photo: Photo; expect: DetectKind; passport: boolean }, { at }: Serving): Promise<CardRead> {
      await at("open", 0, 0.25);
      const img = await raw(photo);
      await at("edges", 0.25, 0.5);
      const zone = im.findMrz(img);
      const mrz = zone && zone.format && zone.confidence >= MRZ_MIN_CONFIDENCE ? zone : null;
      const card: Card = { id, photo, quad: null, how: "whole", upright: mrz ? mrz.rotation : 0 };
      let found: Pick<CardRead, "outline" | "check" | "blurry"> | null = null;
      if (mrz?.format === "TD3" && passport) {
        await at("edges", 0.5, 0.8);
        const page = im.passportDataPageQuad(img, mrz, { refine: true });
        if (page) {
          Object.assign(card, { quad: docToImageOrder(page, card.upright), how: "mrz" } satisfies Partial<Card>);
          found = { outline: null, check: null, blurry: im.assessQuality(img, page).hints.includes("blurry") };
        }
      }
      if (!found) {
        await at("edges", 0.5, 0.8);
        const seen = inspectPhoto(im, img, expect);
        Object.assign(card, { quad: seen.outline, how: seen.outline ? "detected" : "whole" } satisfies Partial<Card>);
        found = { outline: seen.outline, check: seen.check, blurry: seen.blurry };
      }
      await at("cut", 0.8, 1);
      const about = await facts(card);
      if (!found.check) forgetPhoto(photo);
      return { width: img.width, height: img.height, quad: card.quad, how: card.how, upright: card.upright, ...found, ...about };
    },

    /** A document whose corners were set by hand. */
    async cutCard({ card }: { card: Card }, { at }: Serving): Promise<CardFacts> {
      await at("cut", 0, 1);
      const about = await facts(card);
      forgetPhoto(card.photo);
      return about;
    },

    /** Which of two cards is the front. */
    async orderCards({ cards: [a, b] }: { cards: [Card, Card] }): Promise<{ swapped: boolean; confidence: number }> {
      const { swapped, confidence } = im.orderCardSides(await upright(a), await upright(b));
      return { swapped, confidence };
    },

    /** The sheets at print resolution, shown as copies: what is seen is what downloads. */
    async copies(w: CopyWish, { at }: Serving): Promise<CopySheets> {
      const thumbs: Picture[] = [];
      for (const [i, it] of w.items.entries()) {
        await at("look", (0.7 * i) / w.items.length, (0.7 * (i + 1)) / w.items.length);
        thumbs.push(await toPicture(scaleRgba(await prepared(it, w.look), THUMB_SIDE)));
      }
      await at("look", 0.7, 1);
      const out = await sheets(w);
      const previews: Picture[] = [];
      for (const page of out.pages) previews.push(await toPicture(scaleRgba(page, PREVIEW_SIDE)));
      return { previews, thumbs, warnings: out.warnings.map(({ item, code }) => ({ item, code })) };
    },

    /** One of the sheets, as JPEG. */
    async copySheet({ page, ...w }: CopyWish & { page: number }, { at }: Serving): Promise<Uint8Array | null> {
      await at("look", 0, 0.5);
      const sheet = (await sheets(w)).pages[page];
      await at("save", 0.5, 1);
      return sheet ? encodeRgba(sheet, "image/jpeg", 0.92) : null;
    },
  };
}
