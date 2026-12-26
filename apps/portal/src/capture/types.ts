import type { MadePhoto } from "./photo.ts";

/** One thing the sender added to an item: a cleaned-up camera page, an uploaded photo, or a whole PDF. */
export interface CapturedPage {
  id: string;
  kind: "image" | "pdf";
  blob: Blob;
  mimeType: "image/jpeg" | "application/pdf";
  /** Images: 1. PDFs: their page count (1 when it can't be determined). */
  pageCount: number;
  width?: number;
  height?: number;
  /** Object URL for thumbnails (images). Revoked when the page is removed. */
  url?: string;
  /** Original file name (uploads). */
  name?: string;
  source: "camera" | "upload";
  /** Edge detection + perspective + filter were applied (§8.12 "auto edge & cleanup"). */
  cleaned?: boolean;
  /** The other version of a cleaned-up page, the photo as it was taken: `swapPicture` changes places. */
  other?: PagePicture;
}

export interface PagePicture {
  blob: Blob;
  width: number;
  height: number;
  url?: string;
}

/** Scan ↔ photo: the sender decides, when the crop is wrong or a photo should stay a photo. */
export function swapPicture(p: CapturedPage): CapturedPage {
  if (!p.other) return p;
  const { blob, width = 1, height = 1, url } = p;
  return { ...p, ...p.other, url: p.other.url, cleaned: !p.cleaned, other: { blob, width, height, url } };
}

let counter = 0;
export function newPageId(): string {
  counter += 1;
  return `p${Date.now().toString(36)}${counter.toString(36)}`;
}

/** A photo and the scan made of it → a page: the scan, with the photo to change back to. */
export function pageOf({ plain, scan }: MadePhoto, from: Pick<CapturedPage, "source" | "name">): CapturedPage {
  const { blob, width, height } = scan ?? plain;
  return {
    id: newPageId(),
    kind: "image",
    blob,
    mimeType: "image/jpeg",
    pageCount: 1,
    width,
    height,
    url: objectUrl(blob),
    cleaned: scan !== null,
    ...(scan ? { other: { ...plain, url: objectUrl(plain.blob) } } : {}),
    ...from,
  };
}

export function revokePage(p: CapturedPage | undefined): void {
  if (typeof URL.revokeObjectURL !== "function") return;
  for (const url of [p?.url, p?.other?.url]) if (url) URL.revokeObjectURL(url);
}

export function objectUrl(blob: Blob): string | undefined {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : undefined;
}
