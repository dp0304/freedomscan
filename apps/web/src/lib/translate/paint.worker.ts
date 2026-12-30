/// <reference lib="webworker" />
/** Takes the words off a picture of a page and sets others in their place (@freedomscan/studio/words), off the page's thread. */
import { setWords } from "@freedomscan/studio/words";
import { loadNative } from "../scan/native.ts";
import { serve } from "../serve.ts";
import type { PaintJob, Painted } from "./paint.ts";

serve<PaintJob, Painted>(async ({ picture, jobs, language }, { signal, onProgress, pause }) => {
  const page = await createImageBitmap(picture);
  const { width, height } = page;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas is not available");
  ctx.drawImage(page, 0, 0);
  page.close();
  signal.throwIfAborted();
  const { places } = await setWords(ctx, jobs, language, { onProgress, pause });
  return { picture: await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 }), places };
}, loadNative);
