/** Reads and decodes pictures: the page, the page before a change, signatures and stamps. */
import { type Source } from "../paint/canvas.ts";

/** Bytes of a uri. `fetch` refuses files, XMLHttpRequest reads them where the page may. */
function read(uri: string): Promise<Blob> {
  return new Promise((done, fail) => {
    const x = new XMLHttpRequest();
    x.open("GET", uri);
    x.responseType = "blob";
    x.onload = () => {
      const b = x.response as Blob | null;
      if (b && b.size > 0 && (x.status === 0 || (x.status >= 200 && x.status < 300))) done(b);
      else fail(new Error(`Could not read the picture (${x.status})`));
    };
    x.onerror = () => fail(new Error("Could not read the picture"));
    x.send();
  });
}

function element(uri: string): Promise<HTMLImageElement> {
  return new Promise((done, fail) => {
    const i = new Image();
    i.decoding = "async";
    i.onload = () => done(i);
    i.onerror = () => fail(new Error("Could not decode the picture"));
    i.src = uri;
  });
}

export interface LoadOptions {
  /** Size of the picture when known: a picture over the limit is then scaled while decoding. */
  size?: { width: number; height: number };
  maxPixels: number;
}

/** Pixels worth holding for one page: phones with little memory get less than they could zoom into. */
export function pagePixelLimit(): number {
  const gb = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  return gb <= 3 ? 8e6 : 16e6;
}

export async function loadPicture(uri: string, o: LoadOptions): Promise<Source> {
  const scaled = (w: number, h: number): ImageBitmapOptions | undefined => {
    const k = Math.sqrt(o.maxPixels / Math.max(1, w * h));
    return k < 1 ? { resizeWidth: Math.max(1, Math.round(w * k)), resizeHeight: Math.max(1, Math.round(h * k)), resizeQuality: "high" } : undefined;
  };
  let blob: Blob;
  try {
    blob = await read(uri);
  } catch (e) {
    // Another origin without CORS: an <img> may still show it.
    return element(uri).catch(() => Promise.reject(e));
  }
  try {
    const known = o.size ? scaled(o.size.width, o.size.height) : undefined;
    const bmp = await (known ? createImageBitmap(blob, known) : createImageBitmap(blob));
    const late = known ? undefined : scaled(bmp.width, bmp.height);
    if (!late) return bmp;
    const small = await createImageBitmap(bmp, late);
    bmp.close();
    return small;
  } catch {
    // SVG, or a type the file name hides: the <img> decoder is more generous.
    const url = URL.createObjectURL(blob);
    try {
      return await element(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export function closePicture(s: Source | null | undefined): void {
  if (s && "close" in s && typeof s.close === "function") s.close();
}
