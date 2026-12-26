/**
 * Ground truth: renders every document (texture as printed, clean evaluation target, one mask per
 * layer, optional extra renders) in Chrome and caches them under out/gt/<id>/ keyed by a hash of
 * the HTML, so documents are only re-rendered when their source changes.
 */
import fs from "node:fs";
import path from "node:path";
import type { Chrome } from "./browser.ts";
import { type DocSpec, pxSize } from "./docs/common.ts";
import { type Img, loadImgRaw, loadRaw, resizeToMax, saveImgRaw, saveRaw } from "./img.ts";
import { hashString } from "./rng.ts";

/** 8-bit coverage mask (0..255). */
export interface Mask {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface GroundTruth {
  spec: DocSpec;
  /** Physically printed page (incl. show-through, ghosting). Straight alpha (cards: rounded corners). */
  texture: Img;
  /** Ideal clean scan (evaluation reference). */
  target: Img;
  masks: Record<string, Mask>;
  extra: Record<string, Img>;
}

function toMask(img: Img): Mask {
  const n = img.width * img.height;
  const out = new Uint8Array(n);
  const d = img.data;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    // black on white → coverage; alpha (transparent card corners) counts as no coverage
    const l = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
    const a = d[p + 3] / 255;
    out[i] = Math.round(Math.max(0, Math.min(255, (255 - l) * a)));
  }
  return { width: img.width, height: img.height, data: out };
}

export async function renderGroundTruth(chrome: Chrome, spec: DocSpec, outDir: string, log: (s: string) => void): Promise<GroundTruth> {
  const { width, height } = pxSize(spec);
  const key = hashString(spec.html + JSON.stringify(spec.masks) + JSON.stringify(spec.extraRenders ?? {}) + `${width}x${height}` + (spec.transparent ? "t" : ""));
  const dir = path.join(outDir, "gt", spec.id);
  const stamp = path.join(dir, `key-${key}`);
  const extraNames = Object.keys(spec.extraRenders ?? {});
  if (fs.existsSync(stamp)) {
    const masks: Record<string, Mask> = {};
    for (const m of spec.masks) {
      const r = loadRaw(path.join(dir, `mask-${m}.bimg`));
      masks[m] = { width: r.width, height: r.height, data: r.data };
    }
    const extra: Record<string, Img> = {};
    for (const e of extraNames) extra[e] = loadImgRaw(path.join(dir, `extra-${e}.bimg`));
    const texture = loadImgRaw(path.join(dir, "texture.bimg"));
    const target = spec.targetClass ? loadImgRaw(path.join(dir, "target.bimg")) : texture;
    return { spec, texture, target, masks, extra };
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const t0 = performance.now();
  const variants: (string | null)[] = [null];
  if (spec.targetClass) variants.push(spec.targetClass);
  for (const m of spec.masks) variants.push(`mask m-${m}`);
  for (const e of extraNames) variants.push(spec.extraRenders![e]);
  const shots = await chrome.renderHtml(spec.html, width, height, variants, { transparent: !!spec.transparent });
  let k = 0;
  const texture = shots[k++];
  const target = spec.targetClass ? shots[k++] : texture;
  const masks: Record<string, Mask> = {};
  for (const m of spec.masks) masks[m] = toMask(shots[k++]);
  const extra: Record<string, Img> = {};
  for (const e of extraNames) extra[e] = shots[k++];
  saveImgRaw(path.join(dir, "texture.bimg"), texture);
  if (spec.targetClass) saveImgRaw(path.join(dir, "target.bimg"), target);
  for (const m of spec.masks) saveRaw(path.join(dir, `mask-${m}.bimg`), width, height, 1, masks[m].data);
  for (const e of extraNames) saveImgRaw(path.join(dir, `extra-${e}.bimg`), extra[e]);
  // previews for humans
  const prev = resizeToMax(flattenOnWhite(texture), 1400);
  fs.writeFileSync(path.join(dir, "preview.jpg"), await chrome.encode(prev, "image/jpeg", 0.85));
  for (const m of spec.masks) {
    const mm = masks[m];
    const img: Img = { width: mm.width, height: mm.height, data: new Uint8ClampedArray(mm.width * mm.height * 4) };
    for (let i = 0, p = 0; i < mm.data.length; i++, p += 4) {
      const v = 255 - mm.data[i];
      img.data[p] = v;
      img.data[p + 1] = v;
      img.data[p + 2] = v;
      img.data[p + 3] = 255;
    }
    fs.writeFileSync(path.join(dir, `mask-${m}.jpg`), await chrome.encode(resizeToMax(img, 1400), "image/jpeg", 0.85));
  }
  fs.writeFileSync(stamp, new Date().toISOString());
  log(`  rendered GT ${spec.id} ${width}×${height} (${variants.length} renders) in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  return { spec, texture, target, masks, extra };
}

export function flattenOnWhite(img: Img): Img {
  const out: Img = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  const d = out.data;
  for (let p = 0; p < d.length; p += 4) {
    const a = d[p + 3] / 255;
    if (a < 1) {
      d[p] = d[p] * a + 255 * (1 - a);
      d[p + 1] = d[p + 1] * a + 255 * (1 - a);
      d[p + 2] = d[p + 2] * a + 255 * (1 - a);
      d[p + 3] = 255;
    }
  }
  return out;
}
