/** One thing the sender added to an item: a cleaned-up camera page, an uploaded photo, or a whole PDF. */
export interface CapturedPage {
  id: string;
  kind: "image" | "pdf";
  blob: Blob;
  mimeType: "image/jpeg" | "image/png" | "application/pdf";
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
}

let counter = 0;
export function newPageId(): string {
  counter += 1;
  return `p${Date.now().toString(36)}${counter.toString(36)}`;
}

export function revokePage(p: CapturedPage | undefined): void {
  if (p?.url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(p.url);
}

export function objectUrl(blob: Blob): string | undefined {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : undefined;
}
