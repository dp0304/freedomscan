/** Pictures, charts, codes and stamps of a PDF page: what is drawn there and is neither text nor a table. */
import type { Bounds, FigureBlock, Rgb, StampBlock } from "@freedomscan/ocr";
import { isStamped } from "../../stamped.ts";
import type { PageContent, PdfPicture, PdfRule } from "./content.ts";

export interface Drawings {
  figures: { box: Bounds; kind: FigureBlock["kind"] }[];
  stamps: { box: Bounds; color: Rgb; shape: StampBlock["shape"] }[];
}

const width = (b: Bounds) => b[2] - b[0];
const height = (b: Bounds) => b[3] - b[1];
const area = (b: Bounds) => Math.max(0, width(b)) * Math.max(0, height(b));
const near = (a: Bounds, b: Bounds, d: number) => a[0] - d < b[2] && b[0] - d < a[2] && a[1] - d < b[3] && b[1] - d < a[3];
const join = (a: Bounds, b: Bounds): Bounds => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const holds = (a: Bounds, b: Bounds, d = 1) => b[0] >= a[0] - d && b[1] >= a[1] - d && b[2] <= a[2] + d && b[3] <= a[3] + d;
const boxOf = (r: PdfRule): Bounds => [r.x0 - r.width / 2, r.y0 - r.width / 2, r.x1 + r.width / 2, r.y1 + r.width / 2];

interface Part {
  box: Bounds;
  kind: "shape" | "area" | "stroke";
}

interface Cluster<T> {
  box: Bounds;
  parts: T[];
}

/** Joins things that touch or stand less than `gap` apart. A grid of cells keeps thousands of code modules quick. */
function clusters<T extends { box: Bounds }>(list: readonly T[], gap: number): Cluster<T>[] {
  const parent = list.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  const order = list.map((_, i) => i).sort((a, b) => list[a]!.box[0] - list[b]!.box[0]);
  // Swept from left to right; only things that reach the current one stay in view.
  let open: number[] = [];
  for (const i of order) {
    const b = list[i]!.box;
    open = open.filter((k) => list[k]!.box[2] + gap > b[0]);
    for (const k of open) if (near(list[k]!.box, b, gap)) parent[find(k)] = find(i);
    open.push(i);
  }
  const out = new Map<number, Cluster<T>>();
  list.forEach((t, i) => {
    const root = find(i);
    const c = out.get(root);
    if (c) {
      c.box = join(c.box, t.box);
      c.parts.push(t);
    } else out.set(root, { box: [...t.box] as Bounds, parts: [t] });
  });
  return [...out.values()];
}

/** `text`: boxes of the text lines. `inch`: px per inch. */
export function drawingsOf(c: PageContent, text: readonly Bounds[], inch: number): Drawings {
  const page = c.width * c.height;
  const stamps = stampsOf(c, inch);
  const inStamp = (b: Bounds) => stamps.some((s) => holds(s.box, b, 2));
  const figures: Drawings["figures"] = [];

  // The scan behind a text layer and slide backgrounds are the page itself, not a figure on it.
  const behind = text.length > 0 && !isStamped(c, text);
  for (const { box } of clusters(c.pictures.map((p: PdfPicture) => ({ box: p.box })), 1.5)) {
    if (behind && area(box) > 0.7 * page) continue;
    if (Math.min(width(box), height(box)) < inch / 6) continue;
    figures.push({ box, kind: "picture" });
  }

  const lines = text.map((b) => ({ x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 }));
  const written = (b: Bounds) => lines.filter((l) => l.x > b[0] && l.x < b[2] && l.y > b[1] && l.y < b[3]).length;
  // Backgrounds of cells and boxes have text on them; bars, code modules and map areas do not.
  const areas = c.fills.filter((f) => area(f.box) < 0.5 * page && Math.min(...f.color) < 253);
  const bare = areas.filter((f) => !written(f.box));
  const parts: Part[] = [
    ...c.shapes.filter((s) => area(s.box) < 0.7 * page && !inStamp(s.box)).map((s): Part => ({ box: s.box, kind: "shape" })),
    ...bare.map((f): Part => ({ box: f.box, kind: "area" })),
    ...c.rules.filter((r) => Math.max(r.x1 - r.x0, r.y1 - r.y0) < 0.35 * inch).map((r): Part => ({ box: boxOf(r), kind: "stroke" })),
    ...barcodes(c.rules, inch).map((r): Part => ({ box: boxOf(r), kind: "stroke" })),
  ];
  for (const g of clusters(parts, inch / 14)) {
    let { box } = g;
    const count = (kind: Part["kind"]) => g.parts.filter((p) => p.kind === kind).length;
    const [shapes, plain, strokes] = [count("shape"), count("area"), count("stroke")];
    if (Math.min(width(box), height(box)) < inch / 4 || Math.max(width(box), height(box)) < inch / 2 || area(box) > 0.7 * page) continue;
    const words = written(box);
    const code = shapes < 3 && plain + strokes >= 24 && !words;
    // Coloured cells without text beside cells with text are a table.
    const beside = areas.filter((f) => !bare.includes(f) && near(f.box, box, 2) && !holds(f.box, box, 2)).length;
    if (!code && (shapes + plain < 3 || (!shapes && (plain < 4 || beside > 0 || words > plain)) || words > 3 * (shapes + plain))) continue;
    if (!code) {
      // The panel behind a chart, and its axes.
      for (const f of areas) if (holds(f.box, box, 2) && area(f.box) < 6 * area(box)) box = join(box, f.box);
      for (const r of c.rules) if (near(boxOf(r), box, 2) && Math.max(r.x1 - r.x0, r.y1 - r.y0) < 1.3 * Math.max(width(box), height(box))) box = join(box, boxOf(r));
    }
    figures.push({ box, kind: code ? "code" : "picture" });
  }
  // Parts of one drawing found twice.
  return { stamps, figures: clusters(figures, 0).map((s) => ({ box: s.box, kind: s.parts.every((p) => p.kind === "code") ? ("code" as const) : ("picture" as const) })) };
}

/** Many upright lines of the same height side by side. */
function barcodes(rules: readonly PdfRule[], inch: number): PdfRule[] {
  const upright = rules.filter((r) => r.y1 - r.y0 >= 0.2 * inch && r.y1 - r.y0 < 1.5 * inch && r.x1 - r.x0 < 1).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const out: PdfRule[] = [];
  let run: PdfRule[] = [];
  const flush = () => {
    if (run.length >= 12) out.push(...run);
    run = [];
  };
  for (const r of upright) {
    const last = run[run.length - 1];
    if (last && (Math.abs(last.y0 - r.y0) > 1.5 || Math.abs(last.y1 - r.y1) > 1.5 || r.x0 - last.x0 > 0.15 * inch)) flush();
    run.push(r);
  }
  flush();
  return out;
}

/** Rings and frames in red or blue, half an inch to three inches wide: official stamps. */
function stampsOf(c: PageContent, inch: number): Drawings["stamps"] {
  const strong = (color?: Rgb): color is Rgb => !!color && Math.max(...color) - Math.min(...color) > 90 && color[1] < 0.75 * Math.max(...color);
  const rings = c.shapes.filter((s) => {
    const [w, h] = [width(s.box), height(s.box)];
    return s.ring && strong(s.color) && Math.min(w, h) > 0.45 * inch && Math.max(w, h) < 3 * inch && Math.max(w, h) < 2.2 * Math.min(w, h);
  });
  const out: Drawings["stamps"] = [];
  for (const r of rings.sort((a, b) => area(b.box) - area(a.box))) {
    if (out.some((s) => holds(s.box, r.box, 2))) continue;
    const ratio = width(r.box) / height(r.box);
    out.push({ box: r.box, color: r.color!, shape: ratio > 1.18 || ratio < 0.85 ? "oval" : "round" });
  }
  return out;
}
