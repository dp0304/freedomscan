/** Pictures for the exports: crops of figures and stamps, and pages with their text wiped out. */
import { cropBlock, type DocBlock, type DocPage, type RgbaImage } from "@freedomscan/ocr";
import type { ImageCodec, RasterImage } from "../types.ts";

/** The picture of a page as it was read (not turned), called page by page. */
export type PageImages = (page: number) => RasterImage | null | undefined | Promise<RasterImage | null | undefined>;

export interface PictureSource {
  images?: PageImages;
  /** Default: the pure-TypeScript codec (slower than a canvas). */
  codec?: ImageCodec;
  /** JPEG quality of the pictures, 0..1. Default 0.86. */
  quality?: number;
}

export interface Media {
  bytes: Uint8Array;
  ext: "jpeg" | "png";
  width: number;
  height: number;
}

/** Loads page pictures one at a time (keeps the last one) and cuts blocks out of them. */
export class Pictures {
  private last: { page: number; image: RasterImage | null } | null = null;
  private codec: ImageCodec | null;
  private readonly src: PictureSource;

  constructor(src: PictureSource) {
    this.src = src;
    this.codec = src.codec ?? null;
  }

  get available(): boolean {
    return !!this.src.images;
  }

  async page(p: DocPage): Promise<RasterImage | null> {
    if (!this.src.images) return null;
    if (this.last?.page !== p.page) this.last = { page: p.page, image: (await this.src.images(p.page)) ?? null };
    return this.last.image;
  }

  async block(p: DocPage, b: DocBlock): Promise<Media | null> {
    const img = await this.page(p);
    if (!img) return null;
    const cut = cropBlock(img as RgbaImage, p, b);
    if (cut.width < 2 || cut.height < 2) return null;
    return b.type === "stamp" ? this.png(cut) : this.jpeg(cut);
  }

  private async use(): Promise<ImageCodec> {
    return (this.codec ??= (await import("../adapters/js-codec.ts")).createJsCodec());
  }
  async jpeg(img: RasterImage, quality = this.src.quality ?? 0.86): Promise<Media> {
    return { bytes: await (await this.use()).encodeJpeg(img, quality), ext: "jpeg", width: img.width, height: img.height };
  }
  async png(img: RasterImage): Promise<Media> {
    return { bytes: await (await this.use()).encodePng(img), ext: "png", width: img.width, height: img.height };
  }
}
