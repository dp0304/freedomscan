/** Runs the jobs of ./engine.ts off the page's thread. */
import type { HandwritingSegmentation, RgbaImage } from "@freedomscan/imaging";
import { HANDWRITING_SIDE } from "@freedomscan/ocr-web/writing";
import * as canvas from "../browser/canvas.ts";
import * as imaging from "../browser/imaging.ts";
import { serve } from "../jobs/serve.ts";
import type { PhotoHello, PhotoQuestion } from "./client.ts";
import { createEngine } from "./engine.ts";

serve<PhotoHello, PhotoQuestion>(({ memory }, ask) =>
  createEngine({
    imaging,
    canvas,
    async decode(file, maxSide) {
      try {
        return (await canvas.decodeImage(file, { maxSide })).image;
      } catch (e) {
        const image = await ask<RgbaImage>({ file, maxSide });
        if (image) return image;
        throw e;
      }
    },
    findWriting: (ink) => ask<HandwritingSegmentation>({ ink }, [ink.data.buffer as ArrayBuffer]),
    writingSide: HANDWRITING_SIDE,
    memory,
  }),
);
