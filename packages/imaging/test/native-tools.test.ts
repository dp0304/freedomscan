/** The Rust version of what is done by hand, and of cards, photos for documents and copies: the same as the TypeScript, to the pixel. */
import type { IdPhotoSpec } from "@freedomscan/schema";
import { describe, it } from "vitest";
import {
  adjustImage,
  applyBrush,
  type BrushStroke,
  blendText,
  cardCorners,
  checkIdPhoto,
  classifyCardSide,
  clearText,
  cropIdPhoto,
  detectWatermark,
  differenceHash,
  erase,
  eraseMask,
  estimateForegroundMask,
  findMrz,
  inpaint,
  isIdCard,
  layoutCopies,
  layoutIdCard,
  layoutPrintSheet,
  removeSignatureBackground,
  removeWatermark,
  replaceBackground,
  resize,
  type RgbaImage,
  rotate,
  type TextRenderer,
  textStyle,
  tileWatermark,
} from "../src/index.ts";
import { all, both, PAGES, same, type Tasks } from "./native-pages.ts";

/** Something like drawn letters: black on transparent ground. */
const letters: TextRenderer = (_, size) => {
  const [width, height] = [4 * size, size];
  const data = new Uint8ClampedArray(4 * width * height);
  for (let i = 0; i < width * height; i++) data[4 * i + 3] = 127.5 * (1 + Math.sin((i % width) / 3) * Math.cos(Math.floor(i / width) / 5));
  return { width, height, data };
};

/** A few bars, where something is to go. */
function spots({ width, height }: RgbaImage, value: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (const [u, v, long, high] of [[0.2, 0.22, 0.2, 0.02], [0.6, 0.4, 0.05, 0.05], [0.4, 0.7, 0.3, 0.012]]) {
    for (let y = Math.floor(v * height); y < (v + high) * height; y++) mask.fill(value, y * width + Math.floor(u * width), y * width + Math.ceil((u + long) * width));
  }
  return mask;
}

const face = (img: RgbaImage) => ({ box: { x: 0.35 * img.width, y: 0.25 * img.height, width: 0.3 * img.width, height: 0.3 * img.height }, confidence: 0.9 });
const spec: IdPhotoSpec = {
  id: "x",
  country: "XX",
  purpose: "visa",
  name: "x",
  widthMm: 35,
  heightMm: 45,
  dpi: 300,
  headHeightMm: { min: 32, max: 36 },
  backgrounds: ["white", "blue"],
  glassesAllowed: false,
  source: { url: null, checkedAt: null },
};

describe("the Rust version", () => {
  describe.each(Object.entries(PAGES))("of %s", (_, page) => {
    const compare = (tasks: (img: RgbaImage) => Tasks): void => {
      const [ts, rust] = both(page(), (img) => all(tasks(img)));
      same(ts, rust, "it");
    };
    const at = (img: RgbaImage, x: number, y: number) => ({ x: x * img.width, y: y * img.height });
    const box = (img: RgbaImage, x: number, y: number, w: number, h: number) => ({ ...at(img, x, y), width: w * img.width, height: h * img.height });

    it("erases and fills in, to the pixel", { timeout: 60_000 }, () => {
      compare((img) => ({
        stroke: () => erase(img, { strokes: [{ points: [at(img, 0.2, 0.3), at(img, 0.5, 0.31), at(img, 0.55, 0.33)], radius: 0.012 * img.width }] }),
        "boxes and a tap": () => erase(img, { boxes: [box(img, 0.3, 0.5, 0.25, 0.06), box(img, 0.1, 0.12, 0.1, 0.03)], tap: at(img, 0.4, 0.41) }, { text: true }),
        "just there": () => erase(img, { strokes: [{ points: [at(img, 0.7, 0.75)], radius: 6 }] }, { snap: false }),
        mask: () => erase(img, { mask: spots(img, 200) }),
        taps: () => [[0.3, 0.3], [0.5, 0.2], [0.62, 0.81]].map(([x, y]) => eraseMask(img, { tap: at(img, x, y) })),
        holes: () => (["auto", "document", "photo"] as const).map((mode) => inpaint(img, spots(img, 255), { mode })),
      }));
    });

    it("changes words and takes marks off, to the pixel", { timeout: 60_000 }, () => {
      compare((img) => ({
        styles: () => Array.from({ length: 6 }, (_, k) => textStyle(img, box(img, 0.1 + 0.03 * k, 0.09 + 0.13 * k, 0.4, 0.03), k & 1 ? { text: "Total 2024" } : {})),
        "a turned line": () => textStyle(img, [at(img, 0.1, 0.2), at(img, 0.6, 0.21), at(img, 0.6, 0.24), at(img, 0.1, 0.23)]),
        "no words": () => clearText(img, [box(img, 0.2, 0.3, 0.4, 0.03), [at(img, 0.3, 0.5), at(img, 0.6, 0.51), at(img, 0.6, 0.54), at(img, 0.3, 0.53)]]),
        "new words": () => blendText(img, letters("", 40), { blur: 0.9, paper: [250, 245.5, 230], bilevel: false }, { x: 0.3 * img.width, y: -8 }),
        "in black and white": () => blendText(img, letters("", 20), { blur: 2, paper: [255, 255, 255], bilevel: true }),
        "a mark": () => detectWatermark(img),
        "no mark": () => {
          tileWatermark(img, { x: 0, y: 0, width: img.width, height: img.height }, letters("", 30), { angle: -30, opacity: 0.3 });
          return [{ ...img }, removeWatermark(img, { minConfidence: 0.2 })];
        },
      }));
    });

    it("treats it as a card, a signature and a portrait, to the pixel", { timeout: 60_000 }, () => {
      compare((img) => ({
        corners: () => cardCorners(img),
        side: () => [classifyCardSide(img), classifyCardSide(img, { faces: [face(img)] }), isIdCard(img)],
        "both sides": () => layoutIdCard(img, img, { paper: "A4", dpi: 100, watermark: "x", renderText: letters, cardBorder: true }),
        copies: () => layoutCopies([{ image: img, label: "one" }, { image: img, sizeMm: { width: 60, height: 80 }, cornerRadiusMm: 9 }], { dpi: 90, renderText: letters, watermark: "x", border: true }),
        signature: () => [removeSignatureBackground(img), removeSignatureBackground(img, { threshold: 140, inkColor: [10, 20, 200], trim: true })],
        zone: () => findMrz(img),
        person: () => {
          const [plain, known] = [estimateForegroundMask(img), estimateForegroundMask(img, face(img), { maxSide: 300 })];
          return [plain, known, replaceBackground(img, plain, "blue"), checkIdPhoto(img, face(img), known, spec), checkIdPhoto(img, null, plain, spec)];
        },
        sheet: () => {
          const photo = cropIdPhoto(img, face(img), spec);
          return [photo, layoutPrintSheet(photo, spec, { sheet: "5in", dpi: 100 })];
        },
      }));
    });

    it("turns it, scales it, touches it up, to the pixel", { timeout: 60_000 }, () => {
      compare((img) => ({
        turned: () => ([90, 180, 270] as const).map((degrees) => rotate(img, degrees)),
        scaled: () => [resize(img, 333, 200), resize(img, img.width + 13, img.height + 7)],
        adjusted: () => [adjustImage(img, { brightness: 0.3, contrast: -0.4, saturation: 0.2 }), adjustImage(img, { sharpness: 1 })],
        hash: () => differenceHash(img),
        brush: () => {
          const way = Array.from({ length: 30 }, (_, k) => at(img, 0.1 + 0.025 * k, 0.3 + 0.05 * Math.sin(k / 3)));
          const strokes: BrushStroke[] = [
            { points: way, radius: 9, action: "restore" },
            { points: way.slice(4, 9), radius: 4.3, action: "erase" },
            { points: [at(img, 1, 0.9)], radius: 12, action: "erase" },
          ];
          const mask = spots(img, 255);
          const cleaned = adjustImage(img, { brightness: 0.6 });
          return [applyBrush(img, cleaned, strokes, { mask, paperColor: [250, 244.5, 230] }), mask, applyBrush(img, cleaned, strokes)];
        },
      }));
    });
  });
});
