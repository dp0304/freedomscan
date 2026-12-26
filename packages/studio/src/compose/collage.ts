/**
 * Several pictures on printed sheets.
 *
 * `planCollage` is pure geometry in millimetres and cheap: use it for a live preview while someone
 * drags pictures around. Unless the caller asks for `cover`, no picture is ever cropped and rows and
 * columns are shaped by the pictures, so there is little empty paper.
 */
import { containRect, coverRect, drawPicture, withPicture } from "./kit/canvas.ts";
import { alpha, contrast, luminance } from "./kit/color.ts";
import { noShadow, roundRect, shadow } from "./kit/draw.ts";
import { collect, mmPage, paperSize, sheetOf } from "./kit/sheet.ts";
import { hasHan, put, typeFit } from "./kit/type.ts";
import type { Box, CollageLayout, CollageOptions, Lang, Millimetres, Orientation, PictureSource, Sheet, Size } from "./types.ts";

export interface CollageCell {
  /** Place in the list of pictures. */
  index: number;
  /** Where the picture is seen, mm. */
  box: Box;
  /** The picture fills `box` and is cropped to it. */
  crop: boolean;
}

export interface CollagePlan extends Millimetres {
  layout: CollageLayout;
  orientation: Orientation;
  perSheet: number;
  sheets: CollageCell[][];
  /** Line of the caption and of the page number: top edge, mm. */
  footerY: number;
  radiusMm: number;
}

const ID1 = { w: 85.6, h: 53.98 };
const PASSPORT_PAGE = { w: 125, h: 88 };

const aspectOf = (s: Size): number => (s.width > 0 && s.height > 0 ? s.width / s.height : 1);
const near = (a: number, b: number, by: number): boolean => Math.abs(a / b - 1) <= by;

/** Layout and number per sheet that suit the shapes of the pictures. */
export function suggestLayout(sizes: readonly Size[]): { layout: CollageLayout; perSheet: number } {
  const n = sizes.length;
  const a = sizes.map(aspectOf);
  if (n <= 1) return { layout: "grid", perSheet: 1 };
  // Two (or more pairs of) pictures shaped like a bank card.
  if (n % 2 === 0 && n <= 4 && a.every((v) => near(Math.max(v, 1 / v), ID1.w / ID1.h, 0.045))) return { layout: "id-card", perSheet: 2 };
  const min = Math.min(...a);
  const max = Math.max(...a);
  const alike = max / min < 1.16;
  // Till receipts: most of them narrow, and all of different lengths.
  const middle = [...a].sort((x, y) => x - y)[n >> 1] as number;
  if (!alike && max < 1.1 && middle < 0.62) return { layout: "masonry", perSheet: 9 };
  const steps = [2, 3, 4, 6, 8, 9];
  if (alike) {
    if (n <= 9) return { layout: "grid", perSheet: steps.find((s) => s >= n) ?? 9 };
    return { layout: "grid", perSheet: a[0]! < 0.85 ? 4 : 6 };
  }
  return { layout: "mosaic", perSheet: n <= 9 ? n : 6 };
}

export function planCollage(sizes: readonly Size[], options: CollageOptions = {}): CollagePlan {
  const auto = suggestLayout(sizes);
  const wanted = options.layout && options.layout !== "auto" ? options.layout : auto.layout;
  const layout: CollageLayout = wanted === "hero" && sizes.length < 2 ? "grid" : wanted;
  const perSheet = layout === "id-card" || layout === "passport" ? 2 : (options.perSheet ?? (options.layout && options.layout !== "auto" ? defaultPerSheet(layout, sizes.length) : auto.perSheet));
  const choice = options.orientation && options.orientation !== "auto" ? [options.orientation] : typeof options.paper === "object" || options.paper === "square" ? [undefined] : layout === "id-card" || layout === "passport" ? (["portrait"] as const) : (["portrait", "landscape"] as const);
  let best: { plan: CollagePlan; score: number } | null = null;
  for (const o of choice) {
    const paper = paperSize(options.paper, o);
    const plan = layOut(sizes, options, layout, perSheet, paper);
    const all = plan.sheets.flat().map((c) => c.box.w * c.box.h);
    let area = sum(all) / (paper.widthMm * paper.heightMm) / Math.max(1, plan.sheets.length);
    // One picture may be large, but the others still have to be seen.
    if (layout === "hero" && all.length > 1) area *= 0.5 + 0.5 * Math.min(1, (Math.min(...all) / Math.max(...all)) * 7);
    // Portrait is what people print and file: landscape has to be clearly better.
    const score = area * (o === "portrait" ? 1.12 : 1);
    if (!best || score > best.score) best = { plan, score };
  }
  return (best as { plan: CollagePlan }).plan;
}

const defaultPerSheet = (layout: CollageLayout, n: number): number => (layout === "masonry" ? 9 : layout === "hero" ? Math.min(4, Math.max(2, n)) : layout === "mosaic" ? Math.min(9, n <= 9 ? n : 6) : ([1, 2, 3, 4, 6, 8, 9].find((s) => s >= n) ?? 4));

function layOut(sizes: readonly Size[], o: CollageOptions, layout: CollageLayout, perSheet: number, paper: Millimetres): CollagePlan {
  const small = Math.min(paper.widthMm, paper.heightMm);
  const margin = Math.min(Math.max(o.marginMm ?? Math.min(10, small * 0.06), 0), small * 0.3);
  const gap = Math.min(Math.max(o.gapMm ?? (layout === "id-card" ? 14 : layout === "passport" ? 0 : Math.min(5, small * 0.03)), 0), small * 0.2);
  const hasFooter = Boolean(o.caption?.trim()) || o.pageNumbers === true;
  const footer = hasFooter ? Math.max(7, margin * 0.7) : 0;
  const label = o.numbers ? 5.2 : 0;
  const area: Box = { x: margin, y: margin, w: paper.widthMm - margin * 2, h: paper.heightMm - margin * 2 - footer };
  const cover = o.fit === "cover";
  const groups: number[][] = [];
  const all = sizes.map((_, i) => i);
  let sheets: CollageCell[][] = [];

  if (layout === "masonry") {
    // As many as fit without getting too small to read, at most `perSheet`.
    for (let from = 0; from < all.length; ) {
      let take = Math.min(perSheet, all.length - from);
      let cells = masonry(all.slice(from, from + take), sizes, area, gap, label, o.order);
      while (take > 1 && cells.width < 42 * (small / 210)) {
        take--;
        cells = masonry(all.slice(from, from + take), sizes, area, gap, label, o.order);
      }
      sheets.push(cells.cells);
      from += take;
    }
  } else {
    for (let i = 0; i < all.length; i += perSheet) groups.push(all.slice(i, i + perSheet));
    const place = (g: number[]): CollageCell[] => {
      switch (layout) {
        case "id-card":
          return realSize(g, sizes, area, gap, (a) => (a < 1 ? { w: ID1.h, h: ID1.w } : { w: ID1.w, h: ID1.h }));
        case "passport":
          return g.length === 1
            ? realSize(g, sizes, area, gap, (a) => (a > 1.2 ? { w: PASSPORT_PAGE.h * 2, h: PASSPORT_PAGE.w } : { w: PASSPORT_PAGE.w, h: PASSPORT_PAGE.h * 2 }))
            : realSize(g, sizes, area, gap, (a) => (a < 1 ? { w: PASSPORT_PAGE.h, h: PASSPORT_PAGE.w } : PASSPORT_PAGE));
        case "hero":
          return g.length < 2 ? grid(g, sizes, area, gap, label, 1, cover, o.order) : hero(g, sizes, area, gap, label, cover, o.order);
        case "mosaic":
          return mosaic(g, sizes, area, gap, label, o.order);
        default:
          return grid(g, sizes, area, gap, label, perSheet, cover, o.order);
      }
    };
    sheets = groups.map(place);
  }
  if (sheets.length === 0) sheets = [[]];
  return {
    layout,
    perSheet,
    orientation: paper.widthMm > paper.heightMm ? "landscape" : "portrait",
    widthMm: paper.widthMm,
    heightMm: paper.heightMm,
    sheets,
    footerY: paper.heightMm - margin - footer + footer * 0.45,
    radiusMm: o.radiusMm ?? (layout === "id-card" ? 3.18 : 0),
  };
}

/** Column and row of the n-th picture in the chosen reading order. */
function cellAt(i: number, cols: number, rows: number, order: CollageOptions["order"] = "rows"): [number, number] {
  const byColumn = order === "columns" || order === "columns-rtl";
  let c = byColumn ? Math.floor(i / rows) : i % cols;
  const r = byColumn ? i % rows : Math.floor(i / cols);
  if (order === "rows-rtl" || order === "columns-rtl") c = cols - 1 - c;
  return [c, r];
}

function grid(g: readonly number[], sizes: readonly Size[], area: Box, gap: number, label: number, perSheet: number, cover: boolean, order: CollageOptions["order"]): CollageCell[] {
  // Columns × rows that show the most of the pictures.
  let best: { cols: number; rows: number; score: number } | null = null;
  for (let cols = 1; cols <= perSheet; cols++) {
    const rows = Math.ceil(perSheet / cols);
    if (cols * rows - perSheet >= Math.max(1, Math.min(cols, rows))) continue;
    const w = (area.w - gap * (cols - 1)) / cols;
    const h = (area.h - gap * (rows - 1)) / rows - label;
    if (w <= 1 || h <= 1) continue;
    let score = 0;
    for (const i of g) {
      const a = aspectOf(sizes[i] as Size);
      const shown = containRect({ width: a, height: 1 }, { x: 0, y: 0, w, h });
      // Filling the cell: what counts is how little gets cropped.
      score += cover ? Math.min(a / (w / h), w / h / a) * w * h : shown.w * shown.h;
    }
    // A full grid looks better than one with a hole.
    if (cols * rows !== perSheet) score *= 0.86;
    if (!best || score > best.score * 1.001) best = { cols, rows, score };
  }
  const { cols, rows } = best ?? { cols: 1, rows: perSheet };
  const w = (area.w - gap * (cols - 1)) / cols;
  const h = (area.h - gap * (rows - 1)) / rows;
  const cells = g.map((index, i): CollageCell => {
    const [c, r] = cellAt(i, cols, rows, order);
    const cell = { x: area.x + c * (w + gap), y: area.y + r * (h + gap), w, h: h - label };
    return cover ? { index, box: cell, crop: true } : { index, box: containRect(ratio(sizes[index] as Size), cell), crop: false };
  });
  return tighten(cells, cover ? null : { cols, rows, area, gap, label, order });
}
const ratio = (s: Size): Size => ({ width: aspectOf(s), height: 1 });

/**
 * Pictures of one shape in cells of another leave stripes of paper between them (portrait pages in
 * square cells). Pull rows and columns together and centre the block instead.
 */
function tighten(cells: CollageCell[], o: { cols: number; rows: number; area: Box; gap: number; label: number; order: CollageOptions["order"] } | null): CollageCell[] {
  if (!o || cells.length === 0) return cells;
  const colW = new Array<number>(o.cols).fill(0);
  const rowH = new Array<number>(o.rows).fill(0);
  const spot = cells.map((_, i) => cellAt(i, o.cols, o.rows, o.order));
  cells.forEach((c, i) => {
    const [x, y] = spot[i] as [number, number];
    colW[x] = Math.max(colW[x] as number, c.box.w);
    rowH[y] = Math.max(rowH[y] as number, c.box.h);
  });
  // Empty columns or rows of the last sheet keep the width of the others.
  const cw = colW.map((v) => v || Math.max(...colW));
  const rh = rowH.map((v) => v || Math.max(...rowH));
  const freeX = o.cols > 1 ? (o.area.w - sum(cw)) / (o.cols - 1) : Infinity;
  const freeY = o.rows > 1 ? (o.area.h - sum(rh) - o.label * o.rows) / (o.rows - 1) : Infinity;
  // The same gap both ways, or it looks like a mistake.
  const g = Math.max(o.gap, Math.min(o.gap * 1.8, freeX, freeY));
  const gx = o.cols > 1 ? Math.min(g, freeX) : 0;
  const gy = o.rows > 1 ? Math.min(g, freeY) : 0;
  const W = sum(cw) + gx * (o.cols - 1);
  const H = sum(rh) + (gy + o.label) * (o.rows - 1) + o.label;
  const x0 = o.area.x + (o.area.w - W) / 2;
  const y0 = o.area.y + (o.area.h - H) / 2;
  return cells.map((c, i) => {
    const [x, y] = spot[i] as [number, number];
    const left = x0 + sum(cw.slice(0, x)) + gx * x;
    const top = y0 + sum(rh.slice(0, y)) + (gy + o.label) * y;
    return { ...c, box: { x: left + ((cw[x] as number) - c.box.w) / 2, y: top + ((rh[y] as number) - c.box.h) / 2, w: c.box.w, h: c.box.h } };
  });
}
const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);

/** Rows of equal height over the whole width, each picture in its own proportions. */
function mosaic(g: readonly number[], sizes: readonly Size[], area: Box, gap: number, label: number, order: CollageOptions["order"]): CollageCell[] {
  const a = g.map((i) => Math.min(4, Math.max(0.25, aspectOf(sizes[i] as Size))));
  const byColumn = order === "columns" || order === "columns-rtl";
  const mirror = order === "rows-rtl" || order === "columns-rtl";
  const n = g.length;
  let best: { score: number; cells: CollageCell[] } | null = null;
  // Every way to cut the list into rows (or columns): at most 2^8.
  for (const across of byColumn ? [false] : order ? [true] : [true, false]) {
    for (let mask = 0; mask < 1 << (n - 1); mask++) {
      const lines: number[][] = [[]];
      for (let i = 0; i < n; i++) {
        (lines[lines.length - 1] as number[]).push(i);
        if (i < n - 1 && mask & (1 << i)) lines.push([]);
      }
      const { cells, fill, even } = across ? rowsOf(lines, a, area, gap, label) : columnsOf(lines, a, area, gap, label);
      // Large pictures, of similar size.
      const score = fill * (0.55 + 0.45 * even) * (across ? 1.03 : 1);
      if (!best || score > best.score) best = { score, cells: cells.map((box, i) => ({ index: g[i] as number, box, crop: false })) };
    }
  }
  const cells = (best as { cells: CollageCell[] }).cells;
  if (mirror) for (const c of cells) c.box = { ...c.box, x: area.x * 2 + area.w - c.box.x - c.box.w };
  // Pictures more extreme than 4 : 1 are shown whole inside their place.
  return cells.map((c) => ({ ...c, box: containRect(ratio(sizes[c.index] as Size), c.box) }));
}

function evenness(boxes: readonly Box[]): number {
  const s = boxes.map((b) => b.w * b.h);
  return Math.sqrt(Math.min(...s) / Math.max(...s));
}

function rowsOf(lines: readonly number[][], a: readonly number[], area: Box, gap: number, label: number): { cells: Box[]; fill: number; even: number } {
  const heights = (w: number) => lines.map((l) => (w - gap * (l.length - 1)) / sum(l.map((i) => a[i] as number)));
  const fixed = gap * (lines.length - 1) + label * lines.length;
  let w = area.w;
  let hs = heights(w);
  if (sum(hs) + fixed > area.h) {
    // Too tall: narrower rows. Heights are linear in the width.
    const at0 = sum(heights(0));
    const k = (sum(hs) - at0) / w;
    w = Math.max(1, (area.h - fixed - at0) / k);
    hs = heights(w);
  }
  const H = sum(hs) + fixed;
  const x0 = area.x + (area.w - w) / 2;
  let y = area.y + (area.h - H) / 2;
  const cells: Box[] = [];
  lines.forEach((l, r) => {
    let x = x0;
    const h = Math.max(0.5, hs[r] as number);
    for (const i of l) {
      const cw = h * (a[i] as number);
      cells[i] = { x, y, w: cw, h };
      x += cw + gap;
    }
    y += h + label + gap;
  });
  return { cells, fill: sum(cells.map((b) => b.w * b.h)) / (area.w * area.h), even: evenness(cells) };
}

function columnsOf(lines: readonly number[][], a: readonly number[], area: Box, gap: number, label: number): { cells: Box[]; fill: number; even: number } {
  const widths = (h: number) => lines.map((l) => Math.max(0.5, (h - gap * (l.length - 1) - label * l.length) / sum(l.map((i) => 1 / (a[i] as number)))));
  const fixed = gap * (lines.length - 1);
  let h = area.h;
  let ws = widths(h);
  if (sum(ws) + fixed > area.w) {
    const at0 = sum(lines.map((l) => (-gap * (l.length - 1) - label * l.length) / sum(l.map((i) => 1 / (a[i] as number)))));
    const k = (sum(ws) - at0) / h;
    h = Math.max(1, (area.w - fixed - at0) / k);
    ws = widths(h);
  }
  const W = sum(ws) + fixed;
  let x = area.x + (area.w - W) / 2;
  const y0 = area.y + (area.h - h) / 2;
  const cells: Box[] = [];
  lines.forEach((l, c) => {
    const w = ws[c] as number;
    let y = y0;
    for (const i of l) {
      const ch = w / (a[i] as number);
      cells[i] = { x, y, w, h: ch };
      y += ch + label + gap;
    }
    x += w + gap;
  });
  return { cells, fill: sum(cells.map((b) => b.w * b.h)) / (area.w * area.h), even: evenness(cells) };
}

/** One large picture with a row below or a column beside it that is exactly as long. */
function hero(g: readonly number[], sizes: readonly Size[], area: Box, gap: number, label: number, cover: boolean, order: CollageOptions["order"]): CollageCell[] {
  const a = g.map((i) => Math.min(3, Math.max(0.34, aspectOf(sizes[i] as Size))));
  const rest = a.slice(1);
  const mirror = order === "rows-rtl" || order === "columns-rtl";
  if (cover) {
    // Fixed frame: two thirds for the first picture, the rest in equal cells.
    const wide = area.w > area.h;
    const share = 0.66;
    const m = rest.length;
    const cells: CollageCell[] = [];
    if (wide) {
      const w = (area.w - gap) * share;
      cells.push({ index: g[0] as number, box: { x: area.x, y: area.y, w, h: area.h - label }, crop: true });
      const h = (area.h - gap * (m - 1)) / m;
      for (let i = 0; i < m; i++) cells.push({ index: g[i + 1] as number, box: { x: area.x + w + gap, y: area.y + i * (h + gap), w: area.w - w - gap, h: h - label }, crop: true });
    } else {
      const h = (area.h - gap) * share;
      cells.push({ index: g[0] as number, box: { x: area.x, y: area.y, w: area.w, h: h - label }, crop: true });
      const w = (area.w - gap * (m - 1)) / m;
      for (let i = 0; i < m; i++) cells.push({ index: g[i + 1] as number, box: { x: area.x + i * (w + gap), y: area.y + h + gap, w, h: area.h - h - gap - label }, crop: true });
    }
    if (mirror) for (const c of cells) c.box = { ...c.box, x: area.x * 2 + area.w - c.box.x - c.box.w };
    return cells;
  }
  // Below: big one of width w, small ones share the same width.
  const below = (() => {
    const s = sum(rest);
    const big = (w: number) => w / (a[0] as number);
    const row = (w: number) => (w - gap * (rest.length - 1)) / s;
    let w = area.w;
    const total = (v: number) => big(v) + row(v) + gap + label * 2;
    if (total(w) > area.h) w = (area.h - gap - label * 2 + (gap * (rest.length - 1)) / s) / (1 / (a[0] as number) + 1 / s);
    const x0 = area.x + (area.w - w) / 2;
    const y0 = area.y + (area.h - total(w)) / 2;
    const cells: Box[] = [{ x: x0, y: y0, w, h: big(w) }];
    let x = x0;
    for (const r of rest) {
      cells.push({ x, y: y0 + big(w) + label + gap, w: row(w) * r, h: row(w) });
      x += row(w) * r + gap;
    }
    return cells;
  })();
  const beside = (() => {
    const s = sum(rest.map((r) => 1 / r));
    const big = (h: number) => (h - label) * (a[0] as number);
    const col = (h: number) => (h - gap * (rest.length - 1) - label * rest.length) / s;
    let h = area.h;
    const total = (v: number) => big(v) + col(v) + gap;
    if (total(h) > area.w) h = (area.w - gap + label * (a[0] as number) + (gap * (rest.length - 1) + label * rest.length) / s) / ((a[0] as number) + 1 / s);
    const x0 = area.x + (area.w - total(h)) / 2;
    const y0 = area.y + (area.h - h) / 2;
    const cells: Box[] = [{ x: x0, y: y0, w: big(h), h: h - label }];
    let y = y0;
    for (const r of rest) {
      cells.push({ x: x0 + big(h) + gap, y, w: col(h), h: col(h) / r });
      y += col(h) / r + label + gap;
    }
    return cells;
  })();
  const size = (b: readonly Box[]): number => (b.some((c) => c.w < 4 || c.h < 4) ? 0 : sum(b.map((c) => c.w * c.h)));
  const cells = size(below) >= size(beside) * 0.96 ? below : beside;
  return cells.map((b, i) => ({
    index: g[i] as number,
    box: containRect(ratio(sizes[g[i] as number] as Size), mirror ? { ...b, x: area.x * 2 + area.w - b.x - b.w } : b),
    crop: false,
  }));
}

/** Columns of equal width; the next picture goes where there is most room. */
function masonry(g: readonly number[], sizes: readonly Size[], area: Box, gap: number, label: number, order: CollageOptions["order"]): { cells: CollageCell[]; width: number } {
  const a = g.map((i) => Math.max(0.08, aspectOf(sizes[i] as Size)));
  let best: { cells: CollageCell[]; width: number; score: number } | null = null;
  for (let cols = 1; cols <= Math.min(5, g.length); cols++) {
    const w0 = (area.w - gap * (cols - 1)) / cols;
    const stacks: number[][] = Array.from({ length: cols }, () => []);
    const height = (s: readonly number[], w: number) => sum(s.map((i) => w / (a[i] as number) + label)) + gap * Math.max(0, s.length - 1);
    a.forEach((_, i) => {
      let c = 0;
      for (let k = 1; k < cols; k++) if (height(stacks[k] as number[], w0) < height(stacks[c] as number[], w0) - 0.01) c = k;
      (stacks[c] as number[]).push(i);
    });
    // Narrower columns if the longest one doesn't fit.
    let w = w0;
    for (const s of stacks) {
      const free = area.h - label * s.length - gap * Math.max(0, s.length - 1);
      w = Math.min(w, Math.max(1, free / sum(s.map((i) => 1 / (a[i] as number)))));
    }
    // Receipts are 58 or 80 mm wide: blowing one up to a whole page helps nobody.
    w = Math.min(w, Math.max(80, area.w / 2.2));
    const W = w * cols + gap * (cols - 1);
    const x0 = area.x + (area.w - W) / 2;
    const cells: CollageCell[] = [];
    const tallest = Math.max(...stacks.map((s) => height(s, w)));
    stacks.forEach((s, c) => {
      const col = order === "rows-rtl" || order === "columns-rtl" ? cols - 1 - c : c;
      let y = area.y + Math.min((area.h - tallest) / 2, area.h * 0.04);
      for (const i of s) {
        const h = w / (a[i] as number);
        cells.push({ index: g[i] as number, box: { x: x0 + col * (w + gap), y, w, h }, crop: false });
        y += h + label + gap;
      }
    });
    cells.sort((p, q) => p.index - q.index);
    const score = w * (1 + 0.02 * cols);
    if (!best || score > best.score) best = { cells, width: w, score };
  }
  return best as { cells: CollageCell[]; width: number };
}

/** At their real size, one above the other, or side by side when they are upright. */
function realSize(g: readonly number[], sizes: readonly Size[], area: Box, gap: number, mm: (aspect: number) => { w: number; h: number }): CollageCell[] {
  const s = g.map((i) => mm(aspectOf(sizes[i] as Size)));
  const upright = s.every((v) => v.h > v.w) && s.length > 1;
  const along = (v: { w: number; h: number }) => (upright ? v.w : v.h);
  const total = sum(s.map(along)) + gap * (s.length - 1);
  const across = Math.max(...s.map((v) => (upright ? v.h : v.w)));
  const k = Math.min(1, (upright ? area.w : area.h) / total, (upright ? area.h : area.w) / across);
  // A little above the middle looks centred.
  let at = (upright ? area.x + (area.w - total * k) / 2 : area.y + (area.h - total * k) * 0.42) as number;
  return g.map((index, i) => {
    const v = s[i] as { w: number; h: number };
    const box = upright ? { x: at, y: area.y + (area.h - v.h * k) * 0.42, w: v.w * k, h: v.h * k } : { x: area.x + (area.w - v.w * k) / 2, y: at, w: v.w * k, h: v.h * k };
    at += (along(v) + gap) * k;
    return { index, box, crop: true };
  });
}

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

export async function* collageSheets(pictures: readonly PictureSource[], options: CollageOptions = {}): AsyncGenerator<Sheet> {
  const plan = planCollage(pictures, options);
  const background = options.background ?? "#ffffff";
  const dark = luminance(background) < 0.3;
  const text = dark ? "#F2F3F6" : "#475069";
  const lang: Lang = options.lang ?? (hasHan(options.caption ?? "") ? "zh-Hant" : "en");
  const border = options.border ?? "none";
  const line = options.borderColor ?? (dark ? "#5A6172" : "#C9CED8");
  for (const [s, cells] of plan.sheets.entries()) {
    const { canvas, ctx } = mmPage(plan, options.dpi ?? 200, background);
    for (const c of cells) {
      const source = pictures[c.index];
      if (!source) continue;
      const { box } = c;
      if (border === "paper") {
        ctx.save();
        shadow(ctx, "rgba(24,30,48,0.26)", Math.min(3.4, box.w * 0.05), 0, Math.min(1, box.w * 0.014));
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        roundRect(ctx, box, plan.radiusMm);
        ctx.fill();
        noShadow(ctx);
        ctx.restore();
      }
      await withPicture(source, (p) => {
        ctx.save();
        ctx.beginPath();
        roundRect(ctx, box, plan.radiusMm);
        ctx.clip();
        drawPicture(ctx, p, c.crop ? coverRect(p, box) : box);
        ctx.restore();
      });
      if (border === "hairline") {
        ctx.strokeStyle = line;
        ctx.lineWidth = 0.2;
        ctx.beginPath();
        roundRect(ctx, box, plan.radiusMm);
        ctx.stroke();
      }
      if (options.numbers) {
        const size = 2.9;
        const t = typeFit(String(c.index + 1), { face: "geo", size, weight: 600, lang: "en", maxWidth: box.w, maxLines: 1 });
        put(ctx, t, box.x + box.w / 2, box.y + box.h + 1.7, text, { anchor: "center" });
      }
    }
    footer(ctx, plan, options, s, plan.sheets.length, text, lang, background);
    yield sheetOf(canvas, plan, s, plan.sheets.length);
  }
}

function footer(ctx: OffscreenCanvasRenderingContext2D, plan: CollagePlan, o: CollageOptions, index: number, count: number, color: string, lang: Lang, background: string): void {
  const caption = o.caption?.trim();
  const pages = o.pageNumbers ? `${index + 1} / ${count}` : "";
  const size = Math.min(3.9, plan.widthMm * 0.026);
  const mid = plan.widthMm / 2;
  const soft = contrast(color, background) > 6 ? alpha(color, 0.72) : color;
  if (caption) {
    const t = typeFit(caption, { face: "sans", size, weight: 500, lang, maxWidth: plan.widthMm * (pages ? 0.62 : 0.8), maxLines: 1, tracking: hasHan(caption) ? 0.04 : 0 });
    put(ctx, t, mid, plan.footerY, color, { anchor: "center" });
  }
  if (pages) {
    const t = typeFit(pages, { face: "geo", size: size * 0.86, weight: 500, lang: "en", maxWidth: plan.widthMm * 0.2, maxLines: 1 });
    if (caption) put(ctx, t, plan.widthMm - Math.max(8, plan.widthMm * 0.048), plan.footerY + size * 0.07, soft, { anchor: "right" });
    else put(ctx, t, mid, plan.footerY, soft, { anchor: "center" });
  }
}

export const collage = (pictures: readonly PictureSource[], options: CollageOptions = {}): Promise<Sheet[]> => collect(collageSheets(pictures, options));
