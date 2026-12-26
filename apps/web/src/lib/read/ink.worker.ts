/// <reference lib="webworker" />
/** The ink of a picture, off the page's thread: frames snap to it. */
import { type Box, INK_SIDE, inkPieces, oneFormula, writing } from "@freedomscan/ocr/formula";
import { serve } from "../serve.ts";

export interface Ink {
  /** Fractions of the picture. */
  marks: Box[];
  /** Where the formula is, when the picture shows one and nothing else. */
  one: Box | null;
}

serve<Blob, Ink>(async (picture) => {
  const bitmap = await createImageBitmap(picture);
  const k = Math.min(1, INK_SIDE / Math.max(bitmap.width, bitmap.height));
  const [w, h] = [Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k))];
  const g = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const image = g.getImageData(0, 0, w, h);
  const { data } = image;
  // A screenshot of a dark window: light writing. Ink is what is darker than the paper.
  let light = 0;
  for (let i = 1; i < data.length; i += 4) light += data[i]!;
  if (light / (w * h) < 110) for (let i = 0; i < data.length; i++) if (i % 4 !== 3) data[i] = 255 - data[i]!;
  const pieces = inkPieces(image);
  const one = oneFormula(pieces, w, h);
  return { marks: one ? pieces : writing(pieces), one };
});
