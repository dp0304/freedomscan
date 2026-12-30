/**
 * Inpainting: fills a hole with what the surroundings suggest. On paper: the paper's local colour
 * and grain, with rules, table borders and form lines running on (internal/sheet.ts). In pictures:
 * by example, patch by patch and from coarse to fine (internal/patchfill.ts).
 */
import { native } from "./internal/native.ts";
import { patchFill } from "./internal/patchfill.ts";
import { packedPixels } from "./internal/resample.ts";
import { findRules, type Rule, ruleAt, ruleStrip } from "./internal/rules.ts";
import { type Box, fillWithPaper, type Sheet, sheetOf } from "./internal/sheet.ts";
import { assertImage, clamp, fail } from "./internal/util.ts";
import type { RgbaImage } from "./types.ts";

export interface InpaintOptions {
  /** "document": paper and lines; "photo": by example; "auto" (default) decides from the page. */
  mode?: "auto" | "document" | "photo";
}

/** Fill the masked pixels (≥ 128) of an image; the rest stays as it is. */
export function inpaint(img: RgbaImage, mask: Uint8Array | Uint8ClampedArray, opts: InpaintOptions = {}): RgbaImage {
  assertImage(img, "inpaint");
  const { width: W, height: H } = img;
  if (mask.length !== W * H) fail("inpaint", "the mask must have one byte per pixel of the image");
  const done = native()?.inpainted(img, mask, opts.mode ?? "auto");
  if (done) return done;
  let x0 = W;
  let y0 = H;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0, i = 0; y < H; y++) {
    for (let x = 0; x < W; x++, i++) {
      if (mask[i] < 128) continue;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      y1 = y + 1;
    }
  }
  const out = new Int32Array(packedPixels(img.data));
  if (x1 > x0) {
    const side = Math.max(W, H);
    const strip = ruleStrip(side);
    const m = Math.max(64, 9 * strip);
    const box: Box = { x0: Math.max(0, x0 - m), y0: Math.max(0, y0 - m), x1: Math.min(W, x1 + m), y1: Math.min(H, y1 + m) };
    const w = box.x1 - box.x0;
    const hole = new Uint8Array(w * (box.y1 - box.y0));
    for (let y = box.y0, i = 0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++, i++) if (mask[y * W + x] >= 128) hole[i] = 255;
    const s = sheetOf(img, box, hole);
    const mode = opts.mode ?? "auto";
    const photo = mode === "document" ? null : pictureOf(s, mode === "photo");
    // what is under the hole says nothing: lines are bridged from side to side
    for (let i = 0; i < hole.length; i++) if (hole[i]) s.dark[i] = 0;
    const rules = mode === "photo" ? [] : findRules(s.dark, s.w, s.h, { level: Math.max(s.base + 5, 0.75 * s.level), strip, maxThick: clamp(side / 260, 3, 14), veil: hole, blind: true });
    joinCorners(rules, hole, s.w, s.h);
    fillHole(s, hole, rules, photo, out);
  }
  return { width: W, height: H, data: new Uint8ClampedArray(out.buffer) };
}

/** 1 where the page has a picture (everything when `all`), null when nowhere. */
function pictureOf(s: Sheet, all: boolean): Uint8Array | null {
  const out = new Uint8Array(s.w * s.h);
  if (all) return out.fill(1);
  const { fills, model } = s;
  if (!fills.includes(255) && model.paperFraction >= 0.35) return null;
  const { gw, gh } = model;
  for (let y = 0, i = 0; y < s.h; y++) {
    const row = Math.min(gh - 1, Math.floor(((y + s.box.y0 + 0.5) * gh) / s.img.height)) * gw;
    for (let x = 0; x < s.w; x++, i++) {
      const c = row + Math.min(gw - 1, Math.floor(((x + s.box.x0 + 0.5) * gw) / s.img.width));
      out[i] = fills[c] || model.paperFraction < 0.35 ? 1 : 0;
    }
  }
  return out;
}

/** Lines that end at the hole run on to the line they meet in it (corners and T-junctions). */
function joinCorners(rules: readonly Rule[], hole: Uint8Array, w: number, h: number): void {
  const inHole = (r: Rule, t: number): boolean => {
    const c = Math.round(ruleAt(r, t));
    const x = r.horizontal ? t : c;
    const y = r.horizontal ? c : t;
    return x >= 0 && y >= 0 && x < w && y < h && hole[y * w + x] > 0;
  };
  const gapToHole = (r: Rule, t: number, d: 1 | -1): number => {
    for (let k = 1; k <= 6; k++) if (inHole(r, t + d * k)) return k;
    return -1;
  };
  const ends: { rule: Rule; d: 1 | -1; at: number }[] = [];
  for (const rule of rules) for (const d of [1, -1] as const) if (gapToHole(rule, d > 0 ? rule.to : rule.from, d) > 0) ends.push({ rule, d, at: d > 0 ? rule.to : rule.from });
  const reach = new Map<{ rule: Rule; d: 1 | -1; at: number }, number>();
  for (const e of ends) {
    let best = Infinity;
    for (const o of rules) {
      if (o.horizontal === e.rule.horizontal) continue;
      // where the two meet
      const mid = ruleAt(o, ruleAt(e.rule, e.at));
      const cross = ruleAt(e.rule, mid);
      const dist = (mid - e.at) * e.d;
      if (dist <= 0 || dist >= best) continue;
      const covers = (cross >= o.from - 2 && cross <= o.to + 2) || ends.some((x) => x.rule === o && (x.d > 0 ? cross >= o.to : cross <= o.from));
      if (covers && inHole(e.rule, Math.round(e.at + e.d * (dist / 2)))) best = dist;
    }
    if (best < Infinity) reach.set(e, best);
  }
  for (const [e, dist] of reach) {
    if (e.d > 0) e.rule.to = Math.round(e.at + dist);
    else e.rule.from = Math.round(e.at - dist);
  }
}

/** Fills a hole of a sheet: `photo` marks where to continue a picture rather than paper. */
export function fillHole(s: Sheet, hole: Uint8Array, rules: readonly Rule[], photo: Uint8Array | null, out: Int32Array): void {
  if (!photo) {
    if (!fillWithPaper(s, hole, rules, out)) patchFill(s, hole, out);
    return;
  }
  const paper = new Uint8Array(hole.length);
  const picture = new Uint8Array(hole.length);
  for (let i = 0; i < hole.length; i++) if (hole[i]) (photo[i] ? picture : paper)[i] = 255;
  if (paper.includes(255) && !fillWithPaper(s, paper, rules, out)) picture.set(hole);
  if (picture.includes(255)) patchFill(s, picture, out, photo);
}
