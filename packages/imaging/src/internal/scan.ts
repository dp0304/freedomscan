/** Building blocks of the scan-look filters: tone curves and picture areas. */
import { maxRect, opening } from "./morph.ts";
import { gaussFromBoxes, type PaperModel, upsample8 } from "./paper.ts";
import { clamp } from "./util.ts";

/**
 * Levels + gamma with a soft shoulder: y ≤ black → 0, y ≥ white → 255, gamma in between; the last
 * `knee` levels below white blend smoothly into 255 (no visible clipping edge in gradients).
 */
export function levelsLut(black: number, white: number, gamma: number, knee = 0): Uint8Array {
  const lut = new Uint8Array(256);
  const b = clamp(black, 0, 250);
  const wv = clamp(white, b + 4, 255);
  for (let v = 0; v < 256; v++) {
    const t = clamp((v - b) / (wv - b), 0, 1);
    let o = 255 * Math.pow(t, gamma);
    if (knee > 0 && v > wv - knee && v < wv) {
      // blend towards white with a smooth ease-in over the knee
      const s = (v - (wv - knee)) / knee;
      o = o + (255 - o) * s * s;
    }
    lut[v] = o + 0.5;
  }
  return lut;
}

/** Smooth S-curve LUT (contrast around `pivot`) applied after levels. */
export function sCurveLut(black: number, white: number, contrast: number, pivot = 0.5, gamma = 1): Uint8Array {
  const lut = new Uint8Array(256);
  const b = clamp(black, 0, 250);
  const wv = clamp(white, b + 4, 255);
  const k = Math.max(0.01, contrast);
  const sig = (t: number) => 1 / (1 + Math.exp(-k * (t - pivot)));
  const s0 = sig(0);
  const s1 = sig(1);
  for (let v = 0; v < 256; v++) {
    const t = Math.pow(clamp((v - b) / (wv - b), 0, 1), gamma);
    lut[v] = (255 * (sig(t) - s0)) / (s1 - s0) + 0.5;
  }
  return lut;
}

/**
 * Areas the paper model did not classify as paper — photos, colour fills, dark blocks — as weights
 * 0 … 255 on the model grid (soft edges).
 */
export function pictureGrid(model: PaperModel): Uint8Array {
  const { gw, gh } = model;
  const out = new Uint8Array(gw * gh);
  const np = new Uint8Array(gw * gh);
  for (let i = 0; i < np.length; i++) np[i] = model.paper[i] ? 0 : 255;
  // Drop isolated non-paper cells, then grow by the closing radius: thin parts of a picture
  // (tapering edges, which the closing treated like ink) belong to it too. Soft edges.
  const solid = opening(np, gw, gh, 1);
  if (!solid.includes(255)) return out;
  const r = Math.max(2, Math.round(Math.max(gw, gh) / 100));
  const g = gaussFromBoxes(maxRect(solid, gw, gh, r, r), gw, gh, r / 2);
  for (let i = 0; i < out.length; i++) out[i] = g[i] + 0.5;
  return out;
}

/** `pictureGrid` at w × h pixels (bilinear). */
export function pictureWeights(model: PaperModel, w: number, h: number): Uint8Array {
  return upsample8(pictureGrid(model), model.gw, model.gh, w, h);
}
