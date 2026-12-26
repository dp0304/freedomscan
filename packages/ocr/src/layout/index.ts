/** Lines (and the page picture) → blocks in reading order. */
import { findLast } from "../compat.ts";
import { detectLanguages } from "../lang.ts";
import { textWidth } from "../metrics.ts";
import { oneScript } from "../script.ts";
import type { Bounds, DocBlock, DocPage, FigureBlock, PageRule, Rgb, RgbaImage, Rotation, StampBlock, TextBlock, TextLine } from "../types.ts";
import { type AlignedTable, alignRows, buildAligned } from "./align.ts";
import { paragraphs, single, type TextDraft } from "./blocks.ts";
import { type Band, splitBands } from "./columns.ts";
import { frameOf, isVerticalPage, skewOf } from "./frame.ts";
import { cutAt, type Grid } from "./grid.ts";
import { frameBox, type Item, joinSpaced, makeItems, snapSizes, typicalSize } from "./items.ts";
import { groundAround, groundOf, stretchToFill } from "./ground.ts";
import { type Figure, findFigures, takeStamps } from "./pictures.ts";
import { analyse, type Analysis, type OnWhite, paperAt, rowShade } from "./pixels.ts";
import { assignRoles, marginRows } from "./roles.ts";
import { isAcross, type Row, visualRows } from "./rows.ts";
import { levelled } from "./level.ts";
import { mirrored, readsLeftward } from "./mirror.ts";
import { ruledTables } from "./ruled.ts";
import { findRules, joinCollinear, lookOf, type Rules } from "./rules.ts";
import { measureStyles } from "./style.ts";
import { tableBlock } from "./table.ts";
import { CJK_CHAR, isNumeric, median } from "./text.ts";
import { visible } from "./visible.ts";

/** A filled area behind text: a coloured title row, a box. */
export interface AreaFill {
  box: Bounds;
  color: Rgb;
}

export interface LayoutInput {
  page: number;
  width: number;
  height: number;
  rotation?: Rotation;
  dpi?: number;
  lines: TextLine[];
  /** The lines are what a file says, not what a reader made of a picture: no character of them is put right. */
  exact?: boolean;
  /** The upright picture; without it tables are found from the text alone. */
  pixels?: RgbaImage;
  /** Known without looking at pixels (PDF pages): printed lines, filled areas, pictures. */
  rules?: readonly PageRule[];
  fills?: readonly AreaFill[];
  figures?: readonly { box: Bounds; kind?: FigureBlock["kind"] }[];
  stamps?: readonly { box: Bounds; color: Rgb; shape: StampBlock["shape"] }[];
  /** Where text stands that nobody here reads: it stays a picture, and its strokes are no printed lines. */
  unread?: readonly Bounds[];
}

type Thing = { box: Bounds } & ({ grid: Grid } | { figure: Omit<FigureBlock, "id" | "place" | "lines">; items: Item[] });
type Entry = { text: TextDraft } | { thing: Thing };

export function layoutPage(input: LayoutInput): DocPage {
  const level = levelled(input);
  return level ? level.back(layoutLevel(level.input)) : layoutLevel(input);
}

function layoutLevel(input: LayoutInput): DocPage {
  if (!readsLeftward(input.lines)) return layOut(input);
  const mirror = mirrored(input);
  return mirror.back(layOut(mirror.input));
}

/** The name around a seal, read in one go: its line is far higher than letters of its length are. */
const arched = ({ line: { quad, text, vertical }, style }: Item): boolean => {
  const [a, b, , d] = quad;
  return !vertical && text.trim().length > 3 && Math.hypot(d.x - a.x, d.y - a.y) > (2 * Math.hypot(b.x - a.x, b.y - a.y)) / Math.max(1, textWidth(text, style));
};

function layOut(input: LayoutInput): DocPage {
  const { width, height, pixels } = input;
  const printed = input.lines.filter((l) => l.text.trim());
  const lines = input.exact ? printed : oneScript(printed, detectLanguages(printed.map((l) => l.text).join("\n")));
  const vertical = isVerticalPage(lines);
  let frame = frameOf(width, height, vertical, skewOf(lines, vertical));
  let analysis: Analysis | null = null;
  if (pixels) ({ frame, analysis } = analyse(pixels, { width, height }, vertical, frame.angle));
  const unread = (input.unread ?? []).map((b) => toFrame(b, frame.to));
  const boxes = [...lines.map((l) => frameBox(l, frame)), ...unread];
  // Heights of the boxes give the type size well enough to tell a stamp from a coloured letter.
  const stamps = input.stamps ? input.stamps.map((s) => ({ ...s, box: toFrame(s.box, frame.to) })) : analysis ? takeStamps(analysis, median(boxes.map((b) => Math.min(b[2] - b[0], b[3] - b[1]) / 1.3)) || 20) : [];
  const rules: Rules = input.rules ? rulesOf(input.rules, frame.to) : analysis ? findRules(analysis, 40, boxes) : { h: [], v: [] };
  let items = makeItems(lines, frame, analysis, rules, stamps.map((s) => s.box));
  if (pixels) measureStyles(items, pixels, pixels.width / width, stamps.map((s) => frame.bounds(s.box)), analysis?.onWhite);
  else snapSizes(items);
  items = joinSpaced(items, rules);
  const em = typicalSize(items);

  // Text of a stamp has its colour and does not reach out of it; print under it stays where it is.
  const stamped = stamps.map((s) => ({ ...s, items: items.filter((i) => inside(i, s.box, 0.75) && (!i.style.color || sameInk(i.style.color, s.color)) && (i.style.color !== undefined || i.line.confidence < 0.8 || (s.shape === "round" && arched(i)))) }));
  const inStamp = new Set(stamped.flatMap((s) => s.items));
  items = items.filter((i) => !inStamp.has(i));

  const ruled = ruledTables(items, rules, em, analysis ? (x0, x1, y) => rowShade(analysis, x0, x1, y) : undefined);
  items = ruled.rest;
  const asPictures = analysis ? togetherUnread(unread.filter((b) => !ruled.tables.some((g) => inside({ x0: b[0], y0: b[1], x1: b[2], y1: b[3] }, gridBox(g), 0.5))), items) : [];
  const pictures: (Figure & { items: Item[] })[] = [
    ...(input.figures ?? []).map((f) => ({ box: toFrame(f.box, frame.to), kind: f.kind ?? ("picture" as const), items: [] })),
    ...(analysis && !input.figures ? findFigures(analysis, [...items, ...inStamp, ...ruled.tables.flatMap((g) => g.cells.flatMap((c) => c.items))], { h: rules.h.filter((l) => ruled.used.has(l)), v: rules.v.filter((l) => ruled.used.has(l)) }, em, unread) : []).map((f) => ({ ...f, items: [] })),
    ...asPictures.map((box) => ({ box, kind: "picture" as const, items: [] })),
  ];
  // A coloured bar or frame inside a picture is part of it, no stamp.
  const seals = stamped.filter((s) => {
    const part = !input.stamps && pictures.some((p) => inside({ x0: s.box[0], y0: s.box[1], x1: s.box[2], y1: s.box[3] }, p.box, 0.9));
    if (part) items = [...items, ...s.items];
    return !part;
  });
  // Labels of a chart belong to it.
  for (const p of pictures) {
    p.items = items.filter((i) => inside(i, p.box, 0.7));
    const own = new Set(p.items);
    items = items.filter((i) => !own.has(i));
  }
  const things: Thing[] = [
    ...ruled.tables.map((grid): Thing => ({ box: gridBox(grid), grid })),
    ...pictures.map((p): Thing => ({ box: p.box, items: p.items, figure: { type: "figure", kind: p.kind, box: frame.bounds(p.box), confidence: 1, text: visualRows(p.items).map((r) => r.items.map((i) => i.text).join(" ")).join("\n") } })),
  ];
  const free = { h: rules.h.filter((l) => !ruled.used.has(l)), v: rules.v.filter((l) => !ruled.used.has(l)) };

  // Headers, footers and page numbers stand outside the columns.
  const across = items.filter(isAcross);
  const all = visualRows(across);
  const edge = marginRows(all.map((r) => ({ y0: r.y0, y1: r.y1, size: r.size, text: r.items.map((i) => i.text).join(" ") })), frame.height, things.map((t) => t.box));
  const margin = all.filter((_, i) => edge.has(i));
  const inMargin = new Set(margin.flatMap((r) => r.items));
  const main = items.filter((i) => !inMargin.has(i));
  const [left, right] = textEdges(main, things, em, frame.width);
  const bands = splitBands(main, things, em, left, right);

  const pageBands: { entries: Entry[]; column: number; columns: number }[][] = [];
  const marginDrafts = (top: boolean) => {
    const rows = margin.filter((r) => r.cy < frame.height / 2 === top);
    if (!rows.length) return;
    // Left, middle and right parts are separate texts.
    const drafts = rows.flatMap((r) => r.items.map((i) => ({ i, d: paragraphs([{ ...r, items: [i], y0: i.y0, y1: i.y1 }], left, right)[0]! })));
    pageBands.push([{ entries: drafts.map(({ d }) => ({ text: d })), column: 0, columns: 1 }]);
    return drafts.map(({ d }) => d);
  };
  const furniture = new Set<TextDraft>(marginDrafts(true) ?? []);
  // The paper is as wide at the right of its text as at the left, unless the text says otherwise.
  for (const b of bands) pageBands.push(...bandEntries(b, em, free, Math.max(right, frame.width - Math.max(left, 0.04 * frame.width))));
  for (const d of marginDrafts(false) ?? []) furniture.add(d);

  const drafts = pageBands.flatMap((b) => b.flatMap((c) => c.entries.flatMap((e) => ("text" in e ? [e.text] : []))));
  const thingBoxes = pageBands.flatMap((b) => b.flatMap((c) => c.entries.flatMap((e) => ("thing" in e ? [e.thing.box] : []))));
  const cells = ruled.tables.flatMap((g) => g.cells.flatMap((c) => c.items));
  assignRoles(drafts, furniture, { width: frame.width, height: frame.height, things: thingBoxes, rules: free.h, text: [...main, ...cells] });

  const outLines: TextLine[] = [];
  // Sizes guessed from boxes alone stay out of the lines: with the picture at hand they are measured.
  const take = (list: readonly Item[]) => list.map((i) => outLines.push(i.line.style || !pixels ? i.line : { ...i.line, style: i.style }) - 1);
  const fillOf = input.fills ? fillsOf(input.fills, frame.bounds) : pixels && analysis ? fillsIn(pixels, width, analysis, frame.bounds) : undefined;
  const blocks: DocBlock[] = [];
  const id = () => `p${input.page}b${blocks.length}`;
  pageBands.forEach((b, band) => {
    for (const c of b) {
      const place = { band, column: c.column, columns: c.columns };
      for (const e of c.entries) {
        if ("text" in e) blocks.push(textBlock(e.text, id(), place, frame.bounds, vertical, take, fillOf));
        else if ("grid" in e.thing) {
          if (analysis && e.thing.grid.aligned) stretchToFill(e.thing.grid, analysis, (x, y) => paperAt(analysis, x, y));
          const table = tableBlock(e.thing.grid, frame, take, em, fillOf);
          const look = pixels ? looksOfLines(e.thing.grid, frame.bounds, pixels, width, analysis?.onWhite) : knownLook(e.thing.grid, rules);
          blocks.push({ ...table, ...(look.color ? { lineColor: look.color } : {}), ...(look.dashed ? { lineDashed: true } : {}), id: id(), place });
        }
        else blocks.push({ ...e.thing.figure, id: id(), place, lines: take(e.thing.items) });
      }
    }
  });
  // Stamps lie over the page: they come last, with the place they cover.
  for (const s of seals) {
    const at = findLast(blocks, (b) => b.box[1] < frame.bounds(s.box)[3])?.place ?? { band: 0, column: 0, columns: 1 };
    const list = visualRows(s.items).flatMap((r) => r.items);
    blocks.push({ type: "stamp", id: id(), box: frame.bounds(s.box), confidence: 1, place: at, color: s.color, shape: s.shape, text: list.map((i) => i.text).join("\n"), lines: take(list) });
  }
  // (A line beside a picture belongs to it, one beside a text does not, whether that was read or not.)
  const text = new Set(asPictures.map((b) => frame.bounds(b).join()));
  const separators = vertical ? [] : separatorsOf(free.h, blocks.filter((b) => !text.has(b.box.join())), em, boxes, frame.bounds, pixels, width, analysis?.onWhite);
  const chars = outLines.reduce((n, l) => n + l.text.length, 0);
  return {
    page: input.page,
    width,
    height,
    rotation: input.rotation ?? 0,
    ...(input.dpi ? { dpi: input.dpi } : {}),
    vertical,
    blocks,
    lines: outLines,
    ...(separators.length ? { rules: separators } : {}),
    languages: detectLanguages(outLines.map((l) => l.text).join("\n")),
    confidence: chars ? outLines.reduce((s, l) => s + l.confidence * l.text.length, 0) / chars : 0,
  };
}

/** Colour of the lines of a table when it is known; black and grey are left out. */
function knownLook(g: Grid, rules: Rules): { color?: Rgb; dashed?: boolean } {
  const [x0, y0, x1, y1] = [g.xs[0]! - 2, g.ys[0]! - 2, g.xs[g.xs.length - 1]! + 2, g.ys[g.ys.length - 1]! + 2];
  const own = [
    ...rules.h.filter((l) => l.at > y0 && l.at < y1 && l.from > x0 && l.to < x1),
    ...rules.v.filter((l) => l.at > x0 && l.at < x1 && l.from > y0 && l.to < y1),
  ];
  const share = new Map<string, { color: Rgb; length: number }>();
  for (const l of own) {
    if (!l.color) continue;
    const e = share.get(l.color.join()) ?? { color: l.color, length: 0 };
    e.length += l.to - l.from;
    share.set(l.color.join(), e);
  }
  const most = [...share.values()].sort((a, b) => b.length - a.length)[0];
  return most && Math.max(...most.color) - Math.min(...most.color) > 40 && most.length > 0.5 * own.reduce((s, l) => s + l.to - l.from, 0) ? { color: most.color } : {};
}

/** Lines across the page that no table or picture uses. */
function separatorsOf(lines: Rules["h"], blocks: readonly DocBlock[], em: number, text: readonly Bounds[], bounds: (b: Bounds) => Bounds, pixels: RgbaImage | undefined, width: number, onWhite?: OnWhite | null): PageRule[] {
  const own = blocks.filter((b) => b.type !== "text").map((b) => b.box);
  return lines.flatMap((l): PageRule[] => {
    if (l.to - l.from < 6 * em) return [];
    const [x0, y0, x1, y1] = bounds([l.from, l.at, l.to, l.at]);
    const y = (y0 + y1) / 2;
    if (own.some((b) => y > b[1] - 0.8 * em && y < b[3] + 0.8 * em && Math.min(x1, b[2]) - Math.max(x0, b[0]) > 0.3 * (x1 - x0))) return [];
    const rule: PageRule = { x0, y0: y, x1, y1: y, width: l.width, ...(l.color && Math.max(...l.color) - Math.min(...l.color) > 40 ? { color: l.color } : {}) };
    const look: Partial<ReturnType<typeof lookOf>> = pixels ? lookOf(pixels, pixels.width / width, [rule], onWhite) : {};
    // Dots no longer than the text they run through are heads or feet of its letters: a dotted line goes on, or lies below it.
    if (look.dashed && text.some((b) => Math.abs(l.at - (b[1] + b[3]) / 2) < 0.56 * (b[3] - b[1]) && l.from > b[0] - 0.3 * em && l.to < b[2] + 0.3 * em)) return [];
    return [{ ...rule, ...(look.width ? { width: look.width } : {}), ...(look.dashed ? { dashed: true } : {}), ...(look.color ? { color: look.color } : {}) }];
  }).sort((a, b) => a.y0 - b.y0);
}

/** Colour of a table's lines, and whether they are dashed. */
function looksOfLines(g: Grid, bounds: (b: Bounds) => Bounds, pixels: RgbaImage, width: number, onWhite?: OnWhite | null): { color?: Rgb; dashed?: boolean } {
  const pieces: PageRule[] = [];
  const add = (b: Bounds) => {
    const [x0, y0, x1, y1] = bounds(b);
    pieces.push({ x0, y0, x1, y1, width: 3 });
  };
  g.h.forEach((row, r) => row.forEach((on, c) => on && add([g.xs[c]!, g.ys[r]!, g.xs[c + 1]!, g.ys[r]!])));
  g.v.forEach((row, r) => row.forEach((on, c) => on && add([g.xs[c]!, g.ys[r]!, g.xs[c]!, g.ys[r + 1]!])));
  if (!pieces.length) return {};
  const step = Math.ceil(pieces.length / 40);
  return lookOf(pixels, pixels.width / width, pieces.filter((_, i) => i % step === 0), onWhite);
}

/** Share of the line that lies in the box. */
const inside = (i: Pick<Item, "x0" | "y0" | "x1" | "y1">, b: Bounds, share: number): boolean =>
  Math.max(0, Math.min(b[2], i.x1) - Math.max(b[0], i.x0)) * Math.max(0, Math.min(b[3], i.y1) - Math.max(b[1], i.y0)) >= share * (i.x1 - i.x0) * (i.y1 - i.y0);

/** Same hue and about as bright: a form printed in dark red is not the red of the seal. */
const sameInk = (a: Rgb, b: Rgb): boolean => a.indexOf(Math.max(...a)) === b.indexOf(Math.max(...b)) && Math.abs(Math.max(...a) - Math.max(...b)) < 60;

/** Unread lines that stand together make one picture, as long as no text that was read comes into it. */
function togetherUnread(boxes: readonly Bounds[], items: readonly Item[]): Bounds[] {
  const out: Bounds[] = [];
  const free = (b: Bounds): boolean => !items.some((i) => Math.min(i.x1, b[2]) > Math.max(i.x0, b[0]) && Math.min(i.y1, b[3]) > Math.max(i.y0, b[1]));
  const both = (p: Bounds, q: Bounds): Bounds => [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[2], q[2]), Math.max(p[3], q[3])];
  for (const b of boxes.slice().sort((p, q) => p[1] - q[1])) {
    const tall = b[3] - b[1];
    const k = out.findIndex((o) => b[1] - o[3] < tall && b[0] < o[2] + tall && b[2] > o[0] - tall && free(both(o, b)));
    if (k < 0) out.push(b);
    else out[k] = both(out[k]!, b);
  }
  return out;
}

const gridBox = (g: Grid): Bounds => [g.xs[0]!, g.ys[0]!, g.xs[g.xs.length - 1]!, g.ys[g.ys.length - 1]!];

function toFrame(b: Bounds, to: (p: { x: number; y: number }) => { x: number; y: number }): Bounds {
  const p = to({ x: b[0], y: b[1] });
  const q = to({ x: b[2], y: b[3] });
  return [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)];
}

function rulesOf(rules: readonly PageRule[], to: (p: { x: number; y: number }) => { x: number; y: number }): Rules {
  const out: Rules = { h: [], v: [] };
  for (const r of rules) {
    const [x0, y0, x1, y1] = toFrame([r.x0, r.y0, r.x1, r.y1], to);
    if (x1 - x0 >= y1 - y0) out.h.push({ at: (y0 + y1) / 2, from: x0, to: x1, width: r.width, ...(r.color ? { color: r.color } : {}) });
    else out.v.push({ at: (x0 + x1) / 2, from: y0, to: y1, width: r.width, ...(r.color ? { color: r.color } : {}) });
  }
  // Programs draw the border of every cell for itself.
  return { h: joinCollinear(out.h, 1.2, 2.5), v: joinCollinear(out.v, 1.2, 2.5) };
}

/** Colour behind an area; `text`: the area is the box of a text, which the colour has to surround. */
type FillOf = (box: Bounds, text?: boolean) => Rgb | undefined;

const fillsOf = (fills: readonly AreaFill[], bounds: (b: Bounds) => Bounds): FillOf => (box) => {
  const b = bounds(box);
  const x = (b[0] + b[2]) / 2;
  const y = (b[1] + b[3]) / 2;
  const top = findLast(fills, (f) => f.box[0] < x && f.box[2] > x && f.box[1] < y && f.box[3] > y)?.color;
  return top && Math.min(...top) < 250 ? top : undefined;
};

/** `box` is in the frame, where the analysis lies; the colours come from the picture. */
const fillsIn = (pixels: RgbaImage, width: number, a: Analysis, bounds: (b: Bounds) => Bounds): FillOf => (box, text) =>
  (text ? groundAround : groundOf)(pixels, pixels.width / width, bounds(box), paperAt(a, ((box[0] + box[2]) / 2) * a.k, ((box[1] + box[3]) / 2) * a.k), a.onWhite);

/** Left and right edge of the text on the page. */
function textEdges(items: readonly Item[], things: readonly Thing[], em: number, width: number): [number, number] {
  const wide = items.filter((i) => isAcross(i) && i.x1 - i.x0 > 5 * em);
  const list = wide.length > 2 ? wide : items;
  if (!list.length && !things.length) return [0, width];
  const shared = (v: number[], sign: 1 | -1): number => {
    const s = v.sort((a, b) => sign * (a - b));
    // The outermost position that at least two lines share.
    for (let i = 0; i + 1 < s.length; i++) if (Math.abs(s[i + 1]! - s[i]!) < 0.5 * em) return s[i]!;
    return s[0]!;
  };
  const l = shared([...list.map((i) => i.x0), ...things.map((t) => t.box[0])], 1);
  const r = shared([...list.map((i) => i.x1), ...things.map((t) => t.box[2])], -1);
  const boxes = [...items.map((i): [number, number] => [i.x0, i.x1]), ...things.map((t): [number, number] => [t.box[0], t.box[2]])];
  return [Math.min(l, ...boxes.map((b) => b[0] + 0.5 * em)), Math.max(r, ...boxes.map((b) => b[1] - 0.5 * em))];
}

type BandColumns = { entries: Entry[]; column: number; columns: number }[];

/** One band of the page; blocks that stand side by side inside a single column become bands of their own. */
function bandEntries(b: Band<Thing>, em: number, rules: Rules, limit: number): BandColumns[] {
  if (b.columns.length > 1) return [b.columns.map((c, i) => ({ entries: columnEntries(c.items, c.things, c.x0, c.x1, em, rules, c.x1).flatMap((p) => ("entries" in p ? p.entries : p.sides.flat())), column: i, columns: b.columns.length }))];
  const c = b.columns[0]!;
  return columnEntries(c.items, c.things, c.x0, c.x1, em, rules, limit).map((p) => ("entries" in p ? [{ entries: p.entries, column: 0, columns: 1 }] : p.sides.map((entries, i) => ({ entries, column: i, columns: p.sides.length }))));
}

type Part = { entries: Entry[] } | { sides: Entry[][] };

/** Everything in one column, from top to bottom. */
function columnEntries(items: readonly Item[], things: readonly Thing[], left: number, right: number, em: number, rules: Rules, limit: number, divide = true): Part[] {
  const out: Part[] = [];
  const push = (e: Entry[]) => {
    const last = out[out.length - 1];
    if (!e.length) return;
    if (last && "entries" in last) last.entries.push(...e);
    else out.push({ entries: e });
  };
  const text = (list: readonly Row[]) => {
    let at = 0;
    // A name at the left and a large title at the right share a line, but not a paragraph.
    list.forEach((r, i) => {
      const k = divide ? r.items.findIndex((x, n) => n > 0 && x.x0 - r.items[n - 1]!.x1 > 3 * em && Math.max(x.size / r.items[n - 1]!.size, r.items[n - 1]!.size / x.size) > 1.2) : -1;
      if (k < 1) return;
      push(paragraphs(list.slice(at, i), left, right, limit).map((t) => ({ text: t })));
      at = i + 1;
      const [a, b] = [r.items.slice(0, k), r.items.slice(k)];
      const middle = (a[k - 1]!.x1 + b[0]!.x0) / 2;
      out.push({ sides: [paragraphs(visualRows(a), left, middle), paragraphs(visualRows(b), middle, right)].map((s) => s.map((t) => ({ text: t }))) });
    });
    push(paragraphs(list.slice(at), left, right, limit).map((t) => ({ text: t })));
  };
  const stretch = (list: readonly Item[]) => {
    const rows = visualRows(list.filter(isAcross));
    let at = 0;
    for (const t of alignRows(rows, em, rules.h, left, right)) {
      const own = rows.slice(t.from, t.to + 1);
      let kind = kindOf(own, t, em);
      if (typeof kind !== "string" && !divide) kind = t.gutters.length > 1 ? "table" : "text";
      if (kind === "text") continue;
      text(rows.slice(at, t.from));
      at = t.to + 1;
      if (kind === "table") push([{ thing: tableThing(rows, t, em, rules) }]);
      else {
        const cuts = kind.map((k) => t.gutters[k]!);
        const mids = cuts.map(([a, b]) => (a + b) / 2);
        const items = own.flatMap((r) => r.items.flatMap((i) => cutAt(i, mids)));
        const sides = [left, ...cuts.map(([, b]) => b)].map((x0, k) => {
          const mine = items.filter((i) => mids.filter((m) => m < (i.x0 + i.x1) / 2).length === k);
          const x1 = cuts[k]?.[0] ?? right;
          // A side can hold a small table itself: labels and values.
          return columnEntries(mine, [], x0, x1, em, rules, x1, false).flatMap((p) => ("entries" in p ? p.entries : p.sides.flat()));
        });
        out.push({ sides: sides.filter((s) => s.length) });
      }
    }
    text(rows.slice(at));
    push(list.filter((i) => !isAcross(i)).map((i) => ({ text: single(i, left, right) })));
  };
  let y = -Infinity;
  for (const t of things.slice().sort((a, b) => a.box[1] - b.box[1])) {
    stretch(items.filter((i) => i.cy >= y && i.cy < t.box[1] + 0.2 * em));
    y = t.box[1] + 0.2 * em;
    push([{ thing: t }]);
  }
  stretch(items.filter((i) => i.cy >= y));
  return out;
}

function tableThing(rows: readonly Row[], t: AlignedTable, em: number, rules: Rules): Thing {
  const grid = buildAligned(rows, t, em, rules.h);
  return { box: gridBox(grid), grid };
}

/**
 * Aligned rows can be a table, blocks side by side (sender and date, seller and buyer: the gutters
 * that part them are returned), or lines of labels with their values.
 */
function kindOf(rows: readonly Row[], t: AlignedTable, em: number): "table" | "text" | number[] {
  const mids = t.gutters.map(([a, b]) => (a + b) / 2);
  const columnOf = (i: Item) => mids.filter((m) => m < (i.x0 + i.x1) / 2).length;
  const pieces = rows.flatMap((r, row) => r.items.flatMap((i) => cutAt(i, mids)).map((item) => ({ item, row, c: columnOf(item) })));
  const strips = [...mids, 0].map((_, c) => pieces.filter((p) => p.c === c));
  const wide = (k: number): number => (k < t.gutters.length ? t.gutters[k]![0] : Math.max(...strips[k]!.map((s) => s.item.x1))) - (k ? t.gutters[k - 1]![1] : Math.min(...strips[0]!.map((s) => s.item.x0)));
  const running = strips.filter((s, k) => {
    if (s.length < 4 || wide(k) < 9 * em) return false;
    const chars = median(s.map((x) => x.item.text.length));
    const cjk = s.filter((x) => CJK_CHAR.test(x.item.text)).length > s.length / 2;
    return median(s.map((x) => x.item.x1 - x.item.x0)) > 0.72 * wide(k) && chars >= (cjk ? 9 : 22);
  }).length;
  if (running >= 2) return mids.map((_, k) => k);
  const texts = strips.map((s) => s.map((x) => x.item.text));
  const flat = texts.flat();
  // "Name: value" on both sides: lines of labels, not a table.
  if (flat.filter((s) => /[^\d\s][：:]\s*\S/.test(s)).length >= 0.6 * flat.length) return "text";
  const full = rows.filter((_, r) => new Set(pieces.filter((p) => p.row === r).map((p) => p.c)).size > 1).length;
  const labels = texts.map((s) => s.filter((x) => /[：:]$/.test(x.trim())).length >= 0.6 * s.length && s.length > 1);
  // Labels behind a block of other text start a block of their own.
  const start = labels.findIndex((l, c) => l && c > 0 && !labels[0]);
  if (start > 0) return [start - 1];
  // A bold line over plain ones in the first column only: "Bill to" with an address, next to other data.
  const heads = strips.map((s) => s[0]?.item.style.bold && s.length > 1 && !s.slice(1).some((x) => x.item.style.bold));
  if (heads[0] && !heads.slice(1).some(Boolean) && strips[0]!.length >= 3) return [0];
  if (strips.length === 2) {
    const [a, b] = texts as [string[], string[]];
    if (b.filter(isNumeric).length >= 0.5 * b.length && full >= 3) return "table";
    const names = a.filter((s) => /[：:]$/.test(s) || (s.length <= (CJK_CHAR.test(s) ? 8 : 18) && !/\d/.test(s))).length;
    if (full >= 0.75 * rows.length && full >= 3 && names >= 0.7 * a.length) return "table";
    return t.gutters[0]![1] - t.gutters[0]![0] > 2.2 * em ? [0] : "text";
  }
  if (rows.length <= 2) return flat.some(isNumeric) && !rows[0]!.items.every((i) => isNumeric(i.text)) ? "table" : "text";
  return "table";
}

function textBlock(d: TextDraft, id: string, place: TextBlock["place"], bounds: (b: Bounds) => Bounds, vertical: boolean, take: (items: readonly Item[]) => number[], fillOf?: FillOf): TextBlock {
  // Only light print is worth a look: a coloured band behind dark text is decoration.
  const light = d.style.color && Math.min(...d.style.color) > 200;
  const fill = light || (d.role === "title" || d.role === "heading") ? fillOf?.(d.box, true) : undefined;
  return {
    id,
    type: "text",
    role: d.role,
    box: bounds(d.box),
    confidence: d.items.reduce((s, i) => s + i.line.confidence, 0) / d.items.length,
    place,
    text: d.text,
    lines: take(d.items),
    ...(d.level ? { level: d.level } : {}),
    ...(d.role === "list" && d.mark ? { marker: d.mark.text } : {}),
    align: d.align,
    style: visible(d.style, fill),
    ...(d.runs?.length ? { runs: d.runs.map((r) => ({ ...r, style: visible(r.style, fill) })) } : {}),
    ...(fill ? { fill } : {}),
    indent: d.indent,
    lineHeight: d.lineHeight,
    ...(d.tabs ? { tabs: d.tabs } : {}),
    ...(vertical || d.vertical ? { vertical: true } : {}),
  };
}
