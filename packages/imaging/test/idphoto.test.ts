import type { IdPhotoSpec } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import {
  checkIdPhoto,
  cropIdPhoto,
  estimateForegroundMask,
  idPhotoPixelSize,
  layoutPrintSheet,
  planIdPhotoCrop,
  planPrintSheet,
  replaceBackground,
  type FaceBox,
  type RgbaImage,
} from "../src/index.ts";
import { addNoise, fillEllipse, fillRectRgb, pixel, solid, type RGB } from "./helpers.ts";
import { both, same } from "./native-pages.ts";

const W = 600;
const H = 800;

/** Draws the person with `paint` (colors) — reused with white for the ground-truth mask. */
function person(img: RgbaImage, paint: (part: "cloth" | "skin" | "hair" | "eye") => RGB): void {
  fillEllipse(img, 300, 830, 235, 230, paint("cloth"));
  fillRectRgb(img, 262, 470, 76, 170, paint("skin"));
  fillEllipse(img, 300, 345, 104, 115, paint("hair"));
  fillEllipse(img, 300, 398, 92, 112, paint("skin"));
  fillEllipse(img, 265, 380, 12, 6, paint("eye"));
  fillEllipse(img, 335, 380, 12, 6, paint("eye"));
}

function portrait(): { img: RgbaImage; truth: Uint8Array } {
  const img = solid(W, H, [0, 0, 0]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const t = y / H;
      img.data[i] = 198 - 10 * t;
      img.data[i + 1] = 212 - 10 * t;
      img.data[i + 2] = 228 - 8 * t;
    }
  }
  const colors = { cloth: [48, 54, 72], skin: [214, 164, 134], hair: [42, 32, 26], eye: [30, 24, 22] } as const;
  person(img, (p) => [...colors[p]] as RGB);
  addNoise(img, 3, 12);
  const m = solid(W, H, [0, 0, 0]);
  person(m, () => [255, 255, 255]);
  const truth = new Uint8Array(W * H);
  for (let i = 0; i < truth.length; i++) truth[i] = m.data[i * 4]! >= 128 ? 255 : 0;
  return { img, truth };
}

const face: FaceBox = {
  box: { x: 208, y: 300, width: 184, height: 210 },
  leftEye: { x: 265, y: 380 },
  rightEye: { x: 335, y: 380 },
  confidence: 0.95,
};

const base = { purpose: "passport", backgrounds: ["white"] as IdPhotoSpec["backgrounds"], source: { url: null, checkedAt: null } };
const US: IdPhotoSpec = {
  ...base,
  id: "us-passport",
  country: "US",
  name: "US passport 2×2 in",
  widthMm: 51,
  heightMm: 51,
  pixels: { width: 600, height: 600 },
  headHeightMm: { min: 25, max: 35 },
  eyeLineFromBottomMm: { min: 28, max: 35 },
  glassesAllowed: false,
};
const CN: IdPhotoSpec = {
  ...base,
  id: "cn-id-card",
  country: "CN",
  name: "CN resident ID card",
  widthMm: 26,
  heightMm: 32,
  pixels: { width: 358, height: 441 },
  dpi: 350,
  glassesAllowed: true,
};
const MM35: IdPhotoSpec = { ...CN, id: "35x45", widthMm: 35, heightMm: 45, pixels: undefined, dpi: undefined };

function iou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]! >= 128;
    const y = b[i]! >= 128;
    if (x && y) inter++;
    if (x || y) uni++;
  }
  return inter / uni;
}

describe("ID photo", () => {
  const { img, truth } = portrait();
  const mask = estimateForegroundMask(img, face);

  it("estimates the person mask on a plain background", () => {
    expect(mask.length).toBe(W * H);
    expect(iou(mask, truth)).toBeGreaterThan(0.9);
  });

  it("replaces the background and keeps the person", () => {
    const out = replaceBackground(img, mask, "white");
    for (const c of pixel(out, 30, 30).slice(0, 3)) expect(c).toBeGreaterThan(245);
    for (const c of pixel(out, 570, 600).slice(0, 3)) expect(c).toBeGreaterThan(245);
    const before = pixel(img, 300, 430);
    const after = pixel(out, 300, 430);
    for (let c = 0; c < 3; c++) expect(Math.abs(after[c]! - before[c]!)).toBeLessThan(8);
    const blue = replaceBackground(img, mask, [20, 90, 200]);
    expect(pixel(blue, 30, 30).slice(0, 3)).toEqual([20, 90, 200]);
  });

  it("does all of this the same in Rust", { timeout: 30_000 }, () => {
    const [ts, rust] = both(img, (img) => {
      const mask = estimateForegroundMask(img, face);
      const photo = cropIdPhoto(img, face, CN, { mask });
      return [mask, replaceBackground(img, mask, "blue"), checkIdPhoto(img, face, mask, US), photo, layoutPrintSheet(photo, CN), layoutPrintSheet(photo, MM35, { sheet: "5in", dpi: 200 })];
    });
    same(ts, rust, "it");
  });

  it("leaves no background beside the chin", () => {
    const out = replaceBackground(img, mask, "white");
    for (const x of [236, 244, 356, 364]) for (const y of [494, 504]) for (const c of pixel(out, x, y).slice(0, 3)) expect(c).toBeGreaterThan(245);
    // (the chin itself stays)
    for (let c = 0; c < 3; c++) expect(Math.abs(pixel(out, 300, 500)[c]! - pixel(img, 300, 500)[c]!)).toBeLessThan(8);
  });

  it("crops to spec pixel sizes", () => {
    expect([cropIdPhoto(img, face, US, { mask }).width, cropIdPhoto(img, face, US, { mask }).height]).toEqual([600, 600]);
    const cn = cropIdPhoto(img, face, CN, { mask });
    expect([cn.width, cn.height]).toEqual([358, 441]);
    expect(idPhotoPixelSize(MM35)).toEqual({ width: 413, height: 531 });
    const mm = cropIdPhoto(img, face, MM35);
    expect([mm.width, mm.height]).toEqual([413, 531]);
  });

  it("puts head height and eye line inside the spec ranges", () => {
    const plan = planIdPhotoCrop(W, H, face, US, { mask });
    const headMm = (plan.head.chinY - plan.head.crownY) / plan.pxPerMm;
    expect(headMm).toBeGreaterThanOrEqual(25);
    expect(headMm).toBeLessThanOrEqual(35);
    const eyeMm = (plan.height - plan.head.eyeY) / plan.pxPerMm;
    expect(eyeMm).toBeGreaterThanOrEqual(28);
    expect(eyeMm).toBeLessThanOrEqual(35);
    expect(Math.abs(plan.head.centerX - plan.width / 2)).toBeLessThan(3);
  });

  it("checks a compliant photo and flags problems", () => {
    const plan = planIdPhotoCrop(W, H, face, US, { mask });
    const out = cropIdPhoto(replaceBackground(img, mask, "white"), face, US, { mask });
    const s = plan.scale;
    const map = (p: { x: number; y: number }) => ({ x: (p.x - plan.source.x) * s, y: (p.y - plan.source.y) * s });
    const tl = map(face.box);
    const faceOut: FaceBox = {
      box: { x: tl.x, y: tl.y, width: face.box.width * s, height: face.box.height * s },
      leftEye: map(face.leftEye!),
      rightEye: map(face.rightEye!),
      confidence: 0.95,
    };
    const maskOut = estimateForegroundMask(out, faceOut);
    const checks = checkIdPhoto(out, faceOut, maskOut, US, { sourceScale: s });
    const status = Object.fromEntries(checks.map((c) => [c.id, c.status]));
    expect(status).toMatchObject({
      head_height: "pass",
      eye_position: "pass",
      background_uniform: "pass",
      glasses: "unknown",
      centered: "pass",
      resolution: "pass",
    });
    expect(Object.fromEntries(checkIdPhoto(out, faceOut, maskOut, US, { glasses: true }).map((c) => [c.id, c.status])).glasses).toBe("warn");

    const uneven = { ...out, data: new Uint8ClampedArray(out.data) };
    for (let y = 0; y < uneven.height; y++) {
      for (let x = 0; x < 200; x++) {
        const i = y * uneven.width + x;
        if (maskOut[i]! < 128) uneven.data.set([150, 150, 150], i * 4);
      }
    }
    const bg = checkIdPhoto(uneven, faceOut, maskOut, US).find((c) => c.id === "background_uniform");
    expect(bg?.status).toBe("warn");
  });

  it("lays out print sheets", () => {
    const photo = cropIdPhoto(img, face, US, { mask });
    const sheet = layoutPrintSheet(photo, US);
    expect([sheet.width, sheet.height]).toEqual([1200, 1800]);
    const p57 = layoutPrintSheet(photo, US, { sheet: "5x7" });
    expect([p57.width, p57.height]).toEqual([1500, 2100]);
    const p5 = layoutPrintSheet(photo, US, { sheet: "5in" });
    expect([p5.width, p5.height]).toEqual([1050, 1500]);
    const plan = planPrintSheet(US);
    expect(plan.cells.length).toBeGreaterThanOrEqual(4);
    const cn = planPrintSheet(CN);
    expect(cn.cells.length).toBeGreaterThanOrEqual(6);
    for (const c of cn.cells) {
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.x + c.width).toBeLessThanOrEqual(cn.sheet.width);
      expect(c.y + c.height).toBeLessThanOrEqual(cn.sheet.height);
    }
  });
});
