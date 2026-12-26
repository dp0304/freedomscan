/**
 * Pages that are read from right to left. The layout knows one direction only: such a page is laid out in the
 * mirror, where its lines, columns and tables run from left to right, and then turned back. Boxes are those of the
 * page again; the order of blocks, columns and cells stays the one they are read in.
 */
import { boundsOf, dist, sliceQuad } from "../geometry.ts";
import { letterCount } from "../scripts/arabic.ts";
import type { Bounds, DocBlock, DocPage, PageRule, Pt, RgbaImage, TextLine, TextQuad } from "../types.ts";
import type { LayoutInput } from "./index.ts";

/** The first edge of a line follows its reading direction. */
export const isLeftward = (l: TextLine): boolean => !l.vertical && l.quad[1].x < l.quad[0].x;

/** Most of what is written on the page runs from right to left. */
export function readsLeftward(lines: readonly TextLine[]): boolean {
  if (!lines.some(isLeftward)) return false;
  const { arabic, all } = letterCount(lines.map((l) => l.text).join(""));
  return arabic > 0.5 * all;
}

const WAS = Symbol("line of the page");
type Mirrored = TextLine & { [WAS]?: TextLine };

/** Numbers of two cells read as one line are two lines: in the mirror they change places. */
function apart(l: TextLine): TextLine[] {
  const chars = Array.from(l.text);
  const long = dist(l.quad[0], l.quad[1]) / Math.max(1, dist(l.quad[0], l.quad[3]));
  const parts: [number, number][] = [];
  let last = -1;
  chars.forEach((c, i) => {
    if (c === " ") return;
    if (last < 0 || (l.spans[2 * i]! - l.spans[2 * last + 1]!) * long > 1) parts.push([i, i + 1]);
    else parts[parts.length - 1]![1] = i + 1;
    last = i;
  });
  if (parts.length < 2) return [l];
  return parts.map(([a, b], k) => {
    const from = k ? l.spans[2 * a]! : 0;
    const to = k === parts.length - 1 ? 1 : l.spans[2 * b - 1]!;
    const quad = sliceQuad(l.quad, from, to);
    return { ...l, text: chars.slice(a, b).join(""), quad, bounds: boundsOf(quad), spans: l.spans.slice(2 * a, 2 * b).map((v) => (v - from) / (to - from)), scores: l.scores.slice(a, b) };
  });
}

/** The same places, one after the other. */
const inTurn = (spans: readonly number[]): number[] =>
  spans.flatMap((v, i) => (i % 2 ? [] : [[v, spans[i + 1]!] as const])).sort((a, b) => a[0] - b[0]).flat();

function mirrorImage({ width, height, data }: RgbaImage): RgbaImage {
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [from, to] = [(y * width + x) * 4, (y * width + width - 1 - x) * 4];
      for (let k = 0; k < 4; k++) out[to + k] = data[from + k]!;
    }
  }
  return { width, height, data: out };
}

export function mirrored(input: LayoutInput): { input: LayoutInput; back: (page: DocPage) => DocPage } {
  const { width } = input;
  const point = (p: Pt): Pt => ({ x: width - p.x, y: p.y });
  const box = (b: Bounds): Bounds => [width - b[2], b[1], width - b[0], b[3]];
  const turned = (q: TextQuad): TextQuad => [point(q[1]), point(q[0]), point(q[3]), point(q[2])];
  const lines = input.lines.flatMap((l): Mirrored[] => {
    // Numbers and Latin words run the other way in the mirror; there each of their characters gets the place of the one it changes with.
    if (isLeftward(l)) return [{ ...l, quad: l.quad.map(point) as TextQuad, bounds: box(l.bounds), spans: inTurn(l.spans), [WAS]: l }];
    return (l.vertical ? [l] : apart(l)).map((p): Mirrored => ({ ...p, quad: turned(p.quad), bounds: box(p.bounds), ...(p.vertical ? {} : { spans: p.spans.map((v) => 1 - v).reverse() }), [WAS]: p }));
  });

  const lineBack = (l: Mirrored): TextLine => {
    const { [WAS]: was, ...line } = l;
    if (was && was.text === line.text) return { ...was, ...(line.style ? { style: line.style } : {}) };
    return { ...line, quad: line.quad.map(point) as TextQuad, bounds: box(line.bounds) };
  };
  const other = { left: "right", right: "left", center: "center", justify: "justify" } as const;
  const blockBack = (b: DocBlock): DocBlock => {
    if (b.type === "text") return { ...b, box: box(b.box), align: other[b.align], indent: { left: b.indent.right, right: b.indent.left, first: b.indent.first } };
    if (b.type !== "table") return { ...b, box: box(b.box) };
    return {
      ...b,
      box: box(b.box),
      cells: b.cells.map((c) => ({ ...c, box: box(c.box), align: other[c.align], borders: { ...c.borders, left: c.borders.right, right: c.borders.left } })),
    };
  };
  const rule = (r: PageRule): PageRule => ({ ...r, x0: width - r.x1, x1: width - r.x0 });
  const boxed = <T extends { box: Bounds }>(things: readonly T[]): T[] => things.map((t) => ({ ...t, box: box(t.box) }));
  const { pixels, rules, fills, figures, stamps, unread } = input;
  return {
    input: { ...input, lines, ...(pixels ? { pixels: mirrorImage(pixels) } : {}), ...(rules ? { rules: rules.map(rule) } : {}), ...(fills ? { fills: boxed(fills) } : {}), ...(figures ? { figures: boxed(figures) } : {}), ...(stamps ? { stamps: boxed(stamps) } : {}), ...(unread ? { unread: unread.map(box) } : {}) },
    back: (page) => ({ ...page, rtl: true, lines: page.lines.map(lineBack), blocks: page.blocks.map(blockBack), ...(page.rules ? { rules: page.rules.map(rule) } : {}) }),
  };
}
