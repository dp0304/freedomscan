/** Makes a clean page picture look like a scan: slight turn, uneven light, blur, noise. */
import type { RgbaImage } from "@freedomscan/imaging";
import { rng } from "../docs/common.ts";
import type { PageTruth } from "./truth.ts";

export interface ScanOptions {
  /** Degrees, clockwise. */
  turn?: number;
  noise?: number;
  /** Darkening from one corner to the other, 0..1. */
  shade?: number;
  blur?: boolean;
}

const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

export function scan(img: RgbaImage, truth: PageTruth, o: ScanOptions, seed = 1): { image: RgbaImage; truth: PageTruth } {
  const { width: w, height: h } = img;
  const a = ((o.turn ?? 0) * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const [cx, cy] = [w / 2, h / 2];
  const r = rng(seed);
  // A table of normal numbers is as good as fresh ones and much faster.
  const noise = Float32Array.from({ length: 65536 }, () => gauss(r) * (o.noise ?? 0));
  const src = o.blur ? soften(img) : img;
  const out = new Uint8ClampedArray(w * h * 4);
  const paper = [246, 244, 238];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Inverse turn, bilinear.
      const sx = cos * (x - cx) + sin * (y - cy) + cx;
      const sy = -sin * (x - cx) + cos * (y - cy) + cy;
      const light = 1 - (o.shade ?? 0) * (0.65 * (x / w) + 0.35 * (y / h));
      const n = noise[(Math.imul(y * w + x, 2654435761) >>> 16) & 65535]!;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const t = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        let v = 255;
        if (x0 >= 0 && y0 >= 0 && x0 < w - 1 && y0 < h - 1) {
          const p = (y0 * w + x0) * 4 + c;
          const fx = sx - x0;
          const fy = sy - y0;
          v = (src.data[p]! * (1 - fx) + src.data[p + 4]! * fx) * (1 - fy) + (src.data[p + w * 4]! * (1 - fx) + src.data[p + w * 4 + 4]! * fx) * fy;
        }
        out[t + c] = (v / 255) * paper[c]! * light + n;
      }
      out[t + 3] = 255;
    }
  }
  const turn = (b: [number, number, number, number]): [number, number, number, number] => {
    const pts = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => [cos * (x! - cx) - sin * (y! - cy) + cx, sin * (x! - cx) + cos * (y! - cy) + cy]);
    return [Math.min(...pts.map((p) => p[0]!)), Math.min(...pts.map((p) => p[1]!)), Math.max(...pts.map((p) => p[0]!)), Math.max(...pts.map((p) => p[1]!))];
  };
  return {
    image: { width: w, height: h, data: out },
    truth: a ? { ...truth, blocks: truth.blocks.map((b) => ({ ...b, box: turn(b.box), ...(b.table ? { table: { ...b.table, cells: b.table.cells.map((c) => ({ ...c, box: turn(c.box) })) } } : {}) })) } : truth,
  };
}

/** 3×3 binomial blur. */
function soften(img: RgbaImage): RgbaImage {
  const { width: w, height: h, data } = img;
  const tmp = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    const at = (i: number) => data[(y * w + Math.min(w - 1, Math.max(0, i))) * 4 + c]!;
    tmp[(y * w + x) * 3 + c] = (at(x - 1) + 2 * at(x) + at(x + 1)) / 4;
  }
  const out = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    const at = (j: number) => tmp[(Math.min(h - 1, Math.max(0, j)) * w + x) * 3 + c]!;
    out[(y * w + x) * 4 + c] = (at(y - 1) + 2 * at(y) + at(y + 1)) / 4;
  }
  return { width: w, height: h, data: out };
}
