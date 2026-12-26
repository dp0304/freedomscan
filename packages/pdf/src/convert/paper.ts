/** Physical page size of a scan. Photos carry no scale, so the shape decides which paper it was. */
import type { DocPage } from "@freedomscan/ocr";

export interface PageFrame {
  /** Points. */
  width: number;
  height: number;
  /** Points per page px. */
  k: number;
}

/** Word's largest page side is 22 in. */
const MAX_PT = 1584;
const MM = 72 / 25.4;
const PAPERS: [name: string, w: number, h: number][] = [
  ["a4", 210 * MM, 297 * MM],
  ["letter", 612, 792],
  ["legal", 612, 1008],
];

export type Paper = "auto" | "a4" | "letter";

export function pageFrame(p: Pick<DocPage, "width" | "height" | "dpi">, paper: Paper = "auto"): PageFrame {
  const clamp = (w: number, h: number): PageFrame => {
    const s = Math.min(1, MAX_PT / Math.max(w, h));
    return { width: w * s, height: h * s, k: (w * s) / p.width };
  };
  if (p.dpi) return clamp((p.width / p.dpi) * 72, (p.height / p.dpi) * 72);
  const r = p.height / p.width;
  const landscape = r < 1;
  const long = landscape ? 1 / r : r;
  const list = paper === "auto" ? PAPERS : PAPERS.filter(([n]) => n === paper);
  let best: [string, number, number] | undefined;
  let off = 0.045; // a crop is a few percent off the sheet at most
  for (const c of list) {
    const d = Math.abs(Math.log(long / (c[2] / c[1])));
    if (d < off) {
      best = c;
      off = d;
    }
  }
  if (best) {
    const [, w, h] = best;
    // Fit inside the sheet; the last percent goes to the margins.
    const [pw, ph] = landscape ? [h, w] : [w, h];
    return { width: pw, height: ph, k: Math.min(pw / p.width, ph / p.height) };
  }
  // Till rolls are 80 mm wide; anything else gets A4 width and its own height.
  if (r > 1.9) return clamp(80 * MM, 80 * MM * r);
  const w = landscape ? 297 * MM : 210 * MM;
  return clamp(w, w * r);
}
