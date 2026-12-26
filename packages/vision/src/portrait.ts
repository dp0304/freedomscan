/**
 * Cutting a person out, down to single hairs. MODNet (Apache-2.0) knows what belongs to the person
 * but draws soft edges; ViTMatte (Apache-2.0) looks closely at the zone along that edge. What is
 * left of the old background in the hair is taken out afterwards.
 */
import type { Face } from "./faces.ts";
import { codeOf, type PictureFile, type PictureSource, type VisionRuntime } from "./types.ts";

export interface CutOutOptions {
  image: PictureSource;
  /** Size of the upright picture. */
  width: number;
  height: number;
  /** The person that is meant: others that stand apart are left out. */
  face?: Face | null;
  /** Longest side of the results. Default 1600: twice what an ID photo at 300 dpi takes from it. */
  side?: number;
  /** Look closely at the hair. Default true; false only takes the first network. */
  fine?: boolean;
  /** Most pixels the hair network may see, for phones with little memory. Default 420 000. */
  pixels?: number;
  signal?: AbortSignal;
  onProgress?: (share: number) => void;
}

export interface CutOutResult {
  /** The person white, everything else black, soft at the hair. PNG, same shape as the picture. */
  mask: PictureFile;
  /**
   * The picture with one even colour behind the person, as large as the mask. Taking the person from
   * here instead of from the photo leaves no trace of the old background at the edges.
   */
  person: PictureFile;
  /** Part of the picture that the person fills, 0…1. */
  share: number;
  /** False when the hair network did not fit into memory. */
  fine: boolean;
}

/**
 * Pixels the hair network sees. In finished photos of 35 × 45 mm the colours at the edge were off by
 * 5.2 of 255 with 350 000, 4.9 with 500 000, 4.5 with 700 000 and 9.1 without this network; its time
 * and memory grow faster than that.
 */
const HAIR_PIXELS = [420_000, 240_000];
/** Short side the outline network was trained with. */
const ROUGH = 512;

const by32 = (v: number): number => Math.max(1, Math.round(v / 32)) * 32;
function sizeFor(width: number, height: number, pixels: number): { width: number; height: number } {
  const k = Math.sqrt(pixels / (width * height));
  return { width: by32(width * k), height: by32(height * k) };
}

/** Null when there is nobody in the picture, or when the network did not see the person whose face it is. */
export async function cutOut(runtime: VisionRuntime, o: CutOutOptions): Promise<CutOutResult | null> {
  const { image, width, height, signal } = o;
  const k = Math.min(ROUGH / Math.min(width, height), (ROUGH * 2) / Math.max(width, height));
  const { outputs } = await runtime.run({
    net: "person",
    inputs: { input: { image, width: by32(width * k), height: by32(height * k), mean: 0.5, std: 0.5 } },
    outputs: { output: { as: "map" } },
    signal,
  });
  const rough = outputs.output;
  const kept = onePerson(rough, o.face ? { x: o.face.box.x / width, y: o.face.box.y / height, width: o.face.box.width / width, height: o.face.box.height / height } : null);
  if (kept.share < 0.01 || kept.face < 0.5) return null;
  o.onProgress?.(0.15);

  const tensor = (data: Uint8Array, w: number, h: number) => ({ data, dims: [1, 1, h, w] });
  const trimap = async (size: { width: number; height: number }) =>
    (
      await runtime.run({
        net: "trimap",
        inputs: { image: { image, ...size, mean: 0.5, std: 0.5 }, rough: tensor(rough.data, rough.width, rough.height), keep: tensor(kept.mask, kept.width, kept.height) },
        outputs: { pixels: { as: "raw", file: true }, zones: { as: "raw", file: true } },
        signal,
      })
    ).outputs;
  let found: { zones: { uri: string; dims: number[] }; outline: { uri: string; dims: number[] } | { data: Float32Array; dims: number[] } } | null = null;
  for (const pixels of o.fine === false ? [] : HAIR_PIXELS.filter((n) => n <= (o.pixels ?? Infinity))) {
    const t = await trimap(sizeFor(width, height, pixels));
    try {
      const r = await runtime.run({ net: "hair", inputs: { pixel_values: t.pixels }, outputs: { alphas: { as: "raw", file: true } }, signal });
      found = { zones: t.zones, outline: r.outputs.alphas };
      break;
    } catch (e) {
      if (codeOf(e) !== "memory") throw e;
    }
  }
  o.onProgress?.(0.85);
  const fine = found !== null;
  if (!found) {
    // The rough outline itself decides the zone.
    const t = await trimap({ width: rough.width, height: rough.height });
    found = { zones: t.zones, outline: { data: Float32Array.from(rough.data, (v) => v / 255), dims: [1, 1, rough.height, rough.width] } };
  }
  const done = await runtime.run({
    net: "clean",
    inputs: { picture: { image, side: o.side ?? 1600, multiple: 8 }, outline: found.outline, zones: found.zones },
    outputs: { mask: { as: "image", format: "png" }, person: { as: "image", quality: 97 } },
    signal,
  });
  o.onProgress?.(1);
  return { mask: done.outputs.mask, person: done.outputs.person, share: kept.share, fine };
}

/** Cells of the coarse picture that says what belongs to the person. */
const CELL = 4;
/** In that picture, as `trimapGraph` reads it. */
const OUT = 0;
const AS_SEEN = 128;
const PERSON = 255;

export interface Kept {
  mask: Uint8Array;
  width: number;
  height: number;
  /** Part of the picture that the person fills. */
  share: number;
  /** Part of the face that was found to be person; 1 without a face. */
  face: number;
}

/**
 * What hangs together with the face: a flag, a second person or a chair that the network took for a
 * part of the person is left out when it stands apart. Without a face the largest piece stays.
 * Holes in the clothes below the chin are closed: that is where white shirts pass for the wall.
 */
export function onePerson(map: { data: Uint8Array; width: number; height: number }, face: { x: number; y: number; width: number; height: number } | null): Kept {
  const w = Math.ceil(map.width / CELL);
  const h = Math.ceil(map.height / CELL);
  const solid = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = Math.min(map.height - 1, y * CELL + (CELL >> 1)) * map.width;
    for (let x = 0; x < w; x++) solid[y * w + x] = (map.data[row + Math.min(map.width - 1, x * CELL + (CELL >> 1))] as number) > 110 ? 1 : 0;
  }
  const { label, sizes } = pieces(solid, w, h, 1, true);
  let keep = 0;
  let seen = 1;
  if (face) {
    // The piece that fills most of the face.
    const votes = new Map<number, number>();
    let cells = 0;
    for (let y = Math.max(0, Math.floor(face.y * h)); y < Math.min(h, (face.y + face.height) * h); y++)
      for (let x = Math.max(0, Math.floor(face.x * w)); x < Math.min(w, (face.x + face.width) * w); x++) {
        const l = label[y * w + x] as number;
        cells++;
        if (l > 0) votes.set(l, (votes.get(l) ?? 0) + 1);
      }
    for (const [l, n] of votes) if (n > (votes.get(keep) ?? 0)) keep = l;
    seen = (votes.get(keep) ?? 0) / Math.max(1, cells);
  } else for (let l = 1; l < sizes.length; l++) if ((sizes[l] as number) > (sizes[keep] as number)) keep = l;
  const mask = new Uint8Array(w * h);
  if (keep === 0) return { mask, width: w, height: h, share: 0, face: 0 };

  // Hair in the air has no solid cell of its own: everything near the person stays, unless it is nearer to another piece.
  const near = Math.max(4, Math.round(Math.min(w, h) / 14));
  const owner = label.slice();
  let edge: number[] = [];
  for (let i = 0; i < owner.length; i++) if (owner[i] !== 0) edge.push(i);
  for (let step = 0; step < near && edge.length > 0; step++) {
    const next: number[] = [];
    for (const i of edge) {
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= owner.length || owner[j] !== 0) continue;
        owner[j] = owner[i] as number;
        next.push(j);
      }
    }
    edge = next;
  }
  for (let i = 0; i < owner.length; i++) mask[i] = owner[i] === keep ? AS_SEEN : OUT;

  if (face) {
    const gaps = pieces(solid, w, h, 0, false);
    const middle = (face.x + face.width / 2) * w;
    const chin = (face.y + face.height) * h;
    const [fw, fh] = [face.width * w, face.height * h];
    for (let l = 1; l < gaps.sizes.length; l++) {
      const b = gaps.boxes[l] as Bounds;
      // Not open to the sides or the top, right below the neck: gaps beside the neck are real.
      if (b.x0 === 0 || b.x1 === w - 1 || b.y0 === 0) continue;
      if (b.y0 < chin + fh * 0.12 || b.y0 > chin + fh * 1.4 || Math.abs((b.x0 + b.x1) / 2 - middle) > fw * 0.6 || b.x1 - b.x0 > fw * 1.1) continue;
      for (let y = Math.max(0, b.y0 - 1); y <= Math.min(h - 1, b.y1 + 1); y++)
        for (let x = b.x0 - 1; x <= b.x1 + 1; x++) {
          // One cell more on every side: the rim of the hole is soft.
          let near = false;
          for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) near = gaps.label[(y + dy) * w + x + dx] === l;
          if (near) mask[y * w + x] = PERSON;
        }
    }
  }
  return { mask, width: w, height: h, share: (sizes[keep] as number) / (w * h), face: seen };
}

interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Cells with one value that touch each other, numbered from 1. `corners`: also over corners. */
function pieces(cells: Uint8Array, w: number, h: number, value: number, corners: boolean): { label: Uint16Array; sizes: number[]; boxes: (Bounds | null)[] } {
  const label = new Uint16Array(w * h);
  const sizes = [0];
  const boxes: (Bounds | null)[] = [null];
  const stack: number[] = [];
  for (let start = 0; start < cells.length; start++) {
    if (cells[start] !== value || label[start] !== 0) continue;
    const n = sizes.length;
    const box: Bounds = { x0: w, y0: h, x1: 0, y1: 0 };
    let size = 0;
    label[start] = n;
    stack.push(start);
    while (stack.length > 0) {
      const i = stack.pop() as number;
      const x = i % w;
      const y = (i - x) / w;
      size++;
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if ((!corners && dx !== 0 && dy !== 0) || x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
          const j = i + dy * w + dx;
          if (cells[j] !== value || label[j] !== 0) continue;
          label[j] = n;
          stack.push(j);
        }
    }
    sizes.push(size);
    boxes.push(box);
  }
  return { label, sizes, boxes };
}
