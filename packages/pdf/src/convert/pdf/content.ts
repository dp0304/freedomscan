/**
 * What a PDF page draws, read from pdf.js's operator list: every character with its exact place,
 * font and colour, straight rules (table lines, underlines), filled areas, pictures and drawings.
 * All coordinates are px of the displayed page (origin top-left).
 */
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { Bounds, Rgb } from "@freedomscan/ocr";
import type { PdfjsModule } from "../../pdfjs.ts";
import { apply, IDENTITY, isMatrix, type Matrix, multiply, unitBox } from "./matrix.ts";
import { cleanGlyph } from "./unicode.ts";

export interface PdfFont {
  name: string;
  bold: boolean;
  italic: boolean;
  family: "serif" | "sans" | "mono";
  /** Vertical writing mode. */
  vertical: boolean;
  /** Drawn by little programs: the font size says nothing reliable about the em. */
  type3: boolean;
  matrix: readonly number[];
}

export interface Glyph {
  text: string;
  /** Baseline origin; top of the cell's centre line in vertical writing. */
  x: number;
  y: number;
  /** Unit vector of the reading direction. */
  ux: number;
  uy: number;
  /** Way to the next character. */
  advance: number;
  /** Em, px. */
  size: number;
  font: PdfFont;
  color?: Rgb;
  /** Outlined as well as filled: how many programs fake bold type. */
  strong: boolean;
  /** Not painted (text layers of scans). */
  hidden: boolean;
  /** Marked as decoration, or half transparent. */
  faint: boolean;
  space: boolean;
  /** Drawing order on the page. */
  z: number;
}

export interface PdfRule {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
  color?: Rgb;
}

export interface PdfFill {
  box: Bounds;
  color: Rgb;
  z: number;
  /** The part that hides everything drawn before it; missing: seen through, or cut to an odd shape. */
  cover?: Bounds;
}

export interface PdfShape {
  box: Bounds;
  color?: Rgb;
  /** A closed curve drawn as an outline: circle, oval. */
  ring?: boolean;
}

export interface PdfPicture {
  /** Unit square (y up) → page px. */
  matrix: Matrix;
  box: Bounds;
  /** Name of a shared picture, or the picture itself. */
  source: string | object;
  /** One-bit masks are painted in the current colour. */
  mask?: Rgb;
}

export interface PageContent {
  width: number;
  height: number;
  glyphs: Glyph[];
  rules: PdfRule[];
  fills: PdfFill[];
  pictures: PdfPicture[];
  /** Drawn shapes that are neither rules nor plain rectangles (charts, logos). */
  shapes: PdfShape[];
}

/** Drawings with more parts than this (maps, CAD) are kept as a few big boxes. */
const MAX_SHAPES = 4000;
const MAX_RULES = 6000;

interface State {
  ctm: Matrix;
  font: PdfFont | null;
  size: number;
  direction: 1 | -1;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
  mode: number;
  text: Matrix;
  x: number;
  y: number;
  lineX: number;
  lineY: number;
  fill: Rgb | null;
  stroke: Rgb | null;
  alpha: number;
  /** Mixed with what is below (highlighters). */
  blend: boolean;
  lineWidth: number;
  /** What is drawn shows only in here; null: in an odd shape. */
  clip: Bounds | null;
}

const initial = (ctm: Matrix, clip: Bounds): State => ({
  ctm,
  clip,
  font: null,
  size: 0,
  direction: 1,
  charSpacing: 0,
  wordSpacing: 0,
  hScale: 1,
  leading: 0,
  rise: 0,
  mode: 0,
  text: IDENTITY,
  x: 0,
  y: 0,
  lineX: 0,
  lineY: 0,
  fill: [0, 0, 0],
  stroke: [0, 0, 0],
  alpha: 1,
  blend: false,
  lineWidth: 1,
});

const overlap = (a: Bounds, b: Bounds): Bounds => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

const rgb = (v: unknown): Rgb | null => {
  if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v)) return null;
  const n = parseInt(v.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

interface RawFont {
  name?: string;
  isSerifFont?: boolean;
  isMonospace?: boolean;
  isType3Font?: boolean;
  vertical?: boolean;
  fontMatrix?: number[];
  bold?: boolean;
  black?: boolean;
  italic?: boolean;
}

export function readFont(raw: RawFont | null | undefined): PdfFont {
  const name = (raw?.name ?? "").replace(/^[A-Z]{6}\+/, "");
  const bold = !!raw?.bold || !!raw?.black || /bold|black|heavy|demi|[-_ ]w[6-9]\b|粗/i.test(name);
  const mono = /mono|courier|consol|menlo|typewriter/i.test(name);
  // The flag is missing or wrong in many files; names are more reliable.
  const serif = /song|simsun|nsun|ming|mincho|times|serif(?<!sans.?serif)|roman|georgia|garamond|cambria|kaiti|simkai|stkai|dfkai|biaukai|fangsong|明|宋|楷|batang|palatino|bookman|\bcm(?:r|b|ti|sl)|nimbusrom/i.test(name);
  const sans = /sans|arial|helvet|gothic|hei|yahei|calibri|verdana|tahoma|roboto|黑|ping ?fang|segoe|inter\b/i.test(name);
  return {
    name,
    bold,
    italic: !!raw?.italic || /italic|oblique|slanted/i.test(name),
    // CJK fonts call themselves fixed pitch, because all their characters are as wide as high.
    family: mono ? "mono" : serif ? "serif" : sans ? "sans" : raw?.isMonospace && !/cjk|[-_](?:gb|sc|tc|jp|kr|hk|big5)/i.test(name) ? "mono" : raw?.isSerifFont ? "serif" : "sans",
    vertical: !!raw?.vertical,
    type3: !!raw?.isType3Font,
    matrix: raw?.fontMatrix ?? [0.001, 0, 0, 0.001, 0, 0],
  };
}

/** A shared object of the page; waits until pdf.js has decoded it. */
export function pageObject(page: PDFPageProxy, id: string): Promise<unknown> {
  const store = (id.startsWith("g_") ? page.commonObjs : page.objs) as { get(id: string, done: (v: unknown) => void): unknown };
  return new Promise((resolve) => store.get(id, resolve));
}

export async function readContent(pdfjs: PdfjsModule, doc: PDFDocumentProxy, page: PDFPageProxy, dpi: number): Promise<PageContent> {
  const viewport = page.getViewport({ scale: dpi / 72 });
  const base = viewport.transform as unknown as Matrix;
  const list = await page.getOperatorList();
  const { OPS } = pdfjs;
  const fonts = new Map<string, PdfFont>();
  const out: PageContent = { width: viewport.width, height: viewport.height, glyphs: [], rules: [], fills: [], pictures: [], shapes: [] };
  const sheet: Bounds = [0, 0, viewport.width, viewport.height];
  let s = initial(base, sheet);
  /** Number of the operation at work. */
  let z = 0;
  /** Set by the clip operators; the path that follows is the shape. */
  let clipping = false;
  const stack: State[] = [];
  const save = () => void stack.push({ ...s });
  const restore = () => {
    const p = stack.pop();
    if (p) s = p;
  };
  /** Open marked content: decoration, hidden layer. */
  const marks: { artifact: boolean; hidden: boolean }[] = [];
  let artifact = 0;
  let layerOff = 0;
  let layers: { isVisible(group: unknown): boolean } | null = null;

  const setFont = async (ref: string, size: number) => {
    let f = fonts.get(ref);
    if (!f) {
      f = readFont((await pageObject(page, ref)) as RawFont);
      fonts.set(ref, f);
    }
    s.font = f;
    s.direction = size < 0 ? -1 : 1;
    s.size = Math.abs(size);
  };
  const moveText = (x: number, y: number) => {
    s.x = s.lineX += x;
    s.y = s.lineY += y;
  };

  /** pdf.js advances exactly like this in `showText` and `showType3Text`. */
  const show = (glyphs: readonly unknown[]) => {
    const f = s.font;
    if (!f || !s.size) return;
    const m = multiply(s.ctm, s.text);
    const unit = s.size * (f.matrix[0] || 0.001);
    const h = s.hScale * s.direction;
    // Text space → page: x along the line, y up.
    const ax = Math.hypot(m[0], m[1]) || 1e-6;
    const ay = Math.hypot(m[2], m[3]) || 1e-6;
    const em = f.type3 ? s.size * Math.abs(f.matrix[3] || 0.001) * 1000 * ay : s.size * ay;
    const [ux, uy] = f.vertical ? [-m[2] / ay, -m[3] / ay] : [(m[0] / ax) * Math.sign(h || 1), (m[1] / ax) * Math.sign(h || 1)];
    const color = s.fill && (s.fill[0] || s.fill[1] || s.fill[2]) ? s.fill : undefined;
    const kind = s.mode & 3;
    const strong = kind === 2;
    const hidden = kind === 3 || s.alpha === 0;
    const faint = artifact > 0 || s.alpha < 0.5;
    let at = 0;
    for (const g of glyphs) {
      if (typeof g === "number") {
        at += ((f.vertical ? 1 : -1) * g * s.size) / 1000;
        continue;
      }
      const glyph = g as { unicode?: string; width: number; isSpace?: boolean; vmetric?: number[] };
      const spacing = (glyph.isSpace ? s.wordSpacing : 0) + s.charSpacing;
      const step = f.vertical ? -(glyph.vmetric?.[0] ?? -1000) * unit - spacing * s.direction : glyph.width * unit + spacing * s.direction;
      const text = cleanGlyph(glyph.unicode ?? "", f.name);
      const space = !!glyph.isSpace || /^\s*$/.test(text);
      if (text) {
        const [x, y] = f.vertical ? apply(m, s.x, s.y + s.rise - at) : apply(m, s.x + at * h, s.y + s.rise);
        out.glyphs.push({ text, x, y, ux, uy, advance: f.vertical ? step * ay : Math.abs(glyph.width * unit * h * ax), size: em, font: f, ...(color ? { color } : {}), strong, hidden, faint, space, z });
      }
      at += step;
    }
    if (f.vertical) s.y -= at;
    else s.x += at * h;
  };

  const rule = (x0: number, y0: number, x1: number, y1: number, width: number, color: Rgb | null) => {
    // White lines separate nothing on white paper.
    if (out.rules.length >= MAX_RULES || (color && Math.min(...color) > 250)) return;
    out.rules.push({ x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1), width, ...(color ? { color } : {}) });
  };
  const shape = (box: Bounds, color: Rgb | null, ring = false) => {
    if (out.shapes.length < MAX_SHAPES) out.shapes.push({ box, ...(color ? { color } : {}), ...(ring ? { ring } : {}) });
    else {
      const last = out.shapes[MAX_SHAPES - 1]!.box;
      out.shapes[MAX_SHAPES - 1] = { box: [Math.min(last[0], box[0]), Math.min(last[1], box[1]), Math.max(last[2], box[2]), Math.max(last[3], box[3])] };
    }
  };
  const filled = (box: Bounds, color: Rgb | null) => {
    const w = box[2] - box[0];
    const h = box[3] - box[1];
    const thin = (dpi / 72) * 2.2;
    if (Math.min(w, h) <= thin) {
      if (Math.max(w, h) < 3) return;
      if (w >= h) rule(box[0], (box[1] + box[3]) / 2, box[2], (box[1] + box[3]) / 2, h, color);
      else rule((box[0] + box[2]) / 2, box[1], (box[0] + box[2]) / 2, box[3], w, color);
    } else if (color && s.alpha > 0.1) area(box, s.alpha < 1 ? (color.map((v) => v * s.alpha + 255 * (1 - s.alpha)) as Rgb) : color);
  };
  const area = (box: Bounds, color: Rgb) => void out.fills.push({ box, color, z, ...(s.clip && s.alpha > 0.98 && !s.blend ? { cover: overlap(box, s.clip) } : {}) });

  /** The path cuts off all that follows, until the state is restored. */
  const clipTo = (data: Float32Array) => {
    if (!s.clip) return;
    const pts: [number, number][] = [];
    for (let i = 0; i < data.length; ) {
      const op = data[i++];
      if (op === 0 || op === 1) pts.push(apply(s.ctm, data[i++]!, data[i++]!));
      else if (op !== 4) return void (s.clip = null);
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const box: Bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const corner = (p: [number, number]) => Math.min(p[0] - box[0], box[2] - p[0]) < 0.5 && Math.min(p[1] - box[1], box[3] - p[1]) < 0.5;
    s.clip = pts.length >= 4 && pts.length <= 5 && pts.every(corner) ? overlap(s.clip, box) : null;
  };

  const paint = (op: number, data: Float32Array) => {
    const stroked = op === OPS.stroke || op === OPS.closeStroke || op === OPS.fillStroke || op === OPS.eoFillStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
    const fills = op === OPS.fill || op === OPS.eoFill || (stroked && op !== OPS.stroke && op !== OPS.closeStroke);
    if (!stroked && !fills) return;
    const closing = op === OPS.closeStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
    const lw = Math.max(0.5, s.lineWidth * Math.sqrt(Math.abs(s.ctm[0] * s.ctm[3] - s.ctm[1] * s.ctm[2])));
    let pts: [number, number][] = [];
    let curved = false;
    let closed = false;
    const flush = () => {
      if (pts.length > 1) subpath(pts, curved, closed || closing || (fills && !stroked), stroked, fills, lw);
      pts = [];
      curved = closed = false;
    };
    for (let i = 0; i < data.length; ) {
      switch (data[i++]) {
        case 0:
          flush();
          pts.push(apply(s.ctm, data[i++]!, data[i++]!));
          break;
        case 1:
          pts.push(apply(s.ctm, data[i++]!, data[i++]!));
          break;
        case 2:
          curved = true;
          pts.push(apply(s.ctm, data[i]!, data[i + 1]!), apply(s.ctm, data[i + 2]!, data[i + 3]!), apply(s.ctm, data[i + 4]!, data[i + 5]!));
          i += 6;
          break;
        case 3:
          curved = true;
          pts.push(apply(s.ctm, data[i]!, data[i + 1]!), apply(s.ctm, data[i + 2]!, data[i + 3]!));
          i += 4;
          break;
        case 4: {
          closed = true;
          const first = pts[0];
          flush();
          if (first) pts.push(first);
          break;
        }
        default:
          i = data.length; // unknown code: the rest cannot be read
      }
    }
    flush();
  };

  function subpath(pts: [number, number][], curved: boolean, closed: boolean, stroked: boolean, fills: boolean, lw: number): void {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const box: Bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    if (box[2] < 0 || box[3] < 0 || box[0] > out.width || box[1] > out.height) return;
    const p = pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1]![0], q[1] - pts[i - 1]![1]) > 0.05);
    if (p.length > 2 && Math.hypot(p[0]![0] - p[p.length - 1]![0], p[0]![1] - p[p.length - 1]![1]) <= 0.05) p.pop();
    const straight = !curved && p.length >= 2 && p.every((q, i) => {
      const n = p[(i + 1) % p.length]!;
      if (i === p.length - 1 && !closed) return true;
      return Math.min(Math.abs(n[0] - q[0]), Math.abs(n[1] - q[1])) < 0.8;
    });
    if (!straight) {
      // A pill or a rounded cell is a filled area; anything else is a drawing.
      if (curved && fills && s.fill && box[2] - box[0] > 40 && box[3] - box[1] > 14 && pts.length <= 20) area(box, s.fill);
      else if (curved || p.length > 2 || Math.hypot(box[2] - box[0], box[3] - box[1]) > 6) shape(box, stroked ? s.stroke : s.fill, curved && closed && stroked);
      return;
    }
    if (fills && p.length <= 4) filled(box, s.fill);
    else if (fills && p.length > 4) shape(box, s.fill);
    if (!stroked) return;
    if (p.length > 12) return shape(box, s.stroke);
    for (let i = 0; i < p.length - (closed ? 0 : 1); i++) {
      const a = p[i]!;
      const b = p[(i + 1) % p.length]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 3) rule(a[0], a[1], b[0], b[1], lw, s.stroke);
    }
  }

  const picture = (source: string | object, matrix: Matrix, mask?: Rgb | null) => {
    if (s.alpha < 0.05) return;
    const [x0, y0, x1, y1] = unitBox(matrix);
    if (x1 <= 0 || y1 <= 0 || x0 >= out.width || y0 >= out.height) return;
    const box: Bounds = [Math.max(0, x0), Math.max(0, y0), Math.min(out.width, x1), Math.min(out.height, y1)];
    out.pictures.push({ matrix, box, source, ...(mask ? { mask } : {}) });
  };

  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i]!;
    z = i;
    const a = (list.argsArray[i] ?? []) as any[];
    if (layerOff && fn !== OPS.beginMarkedContentProps && fn !== OPS.beginMarkedContent && fn !== OPS.endMarkedContent && (fn === OPS.constructPath || (fn >= OPS.paintImageMaskXObject && fn <= OPS.paintSolidColorImageMask))) continue;
    switch (fn) {
      case OPS.save:
        save();
        break;
      case OPS.restore:
        restore();
        break;
      case OPS.transform:
        s.ctm = multiply(s.ctm, a as unknown as Matrix);
        break;
      case OPS.paintFormXObjectBegin:
        save();
        if (isMatrix(a[0])) s.ctm = multiply(s.ctm, a[0]);
        break;
      case OPS.beginGroup:
        save();
        break;
      case OPS.paintFormXObjectEnd:
      case OPS.endGroup:
        restore();
        break;
      case OPS.beginAnnotation:
        stack.length = 0;
        s = initial(base, sheet);
        if (isMatrix(a[2])) s.ctm = multiply(s.ctm, a[2]);
        if (isMatrix(a[3])) s.ctm = multiply(s.ctm, a[3]);
        break;
      case OPS.setLineWidth:
        s.lineWidth = a[0];
        break;
      case OPS.setGState:
        for (const [key, value] of a[0] as [string, any][]) {
          if (key === "LW") s.lineWidth = value;
          else if (key === "ca") s.alpha = value;
          else if (key === "BM") s.blend = value !== "source-over";
          else if (key === "Font") await setFont(value[0], value[1]);
        }
        break;
      case OPS.setFillRGBColor:
        s.fill = rgb(a[0]);
        break;
      case OPS.setStrokeRGBColor:
        s.stroke = rgb(a[0]);
        break;
      case OPS.setFillColorN:
      case OPS.setFillTransparent:
        s.fill = null;
        break;
      case OPS.beginText:
        s.text = IDENTITY;
        s.x = s.y = s.lineX = s.lineY = 0;
        break;
      case OPS.setCharSpacing:
        s.charSpacing = a[0];
        break;
      case OPS.setWordSpacing:
        s.wordSpacing = a[0];
        break;
      case OPS.setHScale:
        s.hScale = a[0] / 100;
        break;
      case OPS.setLeading:
        s.leading = -a[0];
        break;
      case OPS.setTextRise:
        s.rise = a[0];
        break;
      case OPS.setTextRenderingMode:
        s.mode = a[0];
        break;
      case OPS.setFont:
        await setFont(a[0], a[1]);
        break;
      case OPS.setTextMatrix:
        if (isMatrix(a[0])) s.text = a[0];
        s.x = s.y = s.lineX = s.lineY = 0;
        break;
      case OPS.moveText:
        moveText(a[0], a[1]);
        break;
      case OPS.setLeadingMoveText:
        s.leading = a[1];
        moveText(a[0], a[1]);
        break;
      case OPS.nextLine:
        moveText(0, s.leading);
        break;
      case OPS.showText:
      case OPS.showSpacedText:
        if (!layerOff) show(a[0]);
        break;
      case OPS.nextLineShowText:
        moveText(0, s.leading);
        if (!layerOff) show(a[0]);
        break;
      case OPS.nextLineSetSpacingShowText:
        s.wordSpacing = a[0];
        s.charSpacing = a[1];
        moveText(0, s.leading);
        if (!layerOff) show(a[2]);
        break;
      case OPS.beginMarkedContent:
        marks.push({ artifact: a[0] === "Artifact", hidden: false });
        if (a[0] === "Artifact") artifact++;
        break;
      case OPS.beginMarkedContentProps: {
        let off = false;
        if (a[0] === "OC") {
          layers ??= (await doc.getOptionalContentConfig()) as unknown as NonNullable<typeof layers>;
          off = !layers.isVisible(a[1]);
        }
        marks.push({ artifact: a[0] === "Artifact", hidden: off });
        if (a[0] === "Artifact") artifact++;
        if (off) layerOff++;
        break;
      }
      case OPS.endMarkedContent: {
        const m = marks.pop();
        if (m?.artifact) artifact--;
        if (m?.hidden) layerOff--;
        break;
      }
      case OPS.clip:
      case OPS.eoClip:
        clipping = true;
        break;
      case OPS.constructPath: {
        const data = a[1]?.[0];
        const path = data instanceof Float32Array || Array.isArray(data) ? (data as Float32Array) : null;
        if (path) paint(a[0], path);
        if (clipping) {
          if (path) clipTo(path);
          clipping = false;
        }
        break;
      }
      case OPS.paintSolidColorImageMask:
        filled(unitBox(s.ctm), s.fill);
        break;
      case OPS.paintImageXObject:
        picture(a[0], s.ctm);
        break;
      case OPS.paintInlineImageXObject:
        picture(a[0], s.ctm);
        break;
      case OPS.paintImageMaskXObject:
        picture(typeof a[0]?.data === "string" ? a[0].data : a[0], s.ctm, s.fill ?? [0, 0, 0]);
        break;
      case OPS.paintImageMaskXObjectGroup:
        for (const g of a[0] as { data: unknown; transform: Matrix }[]) picture(typeof g.data === "string" ? g.data : (g as object), multiply(s.ctm, g.transform), s.fill ?? [0, 0, 0]);
        break;
      case OPS.paintImageXObjectRepeat:
        for (let k = 0; k + 1 < a[3].length; k += 2) picture(a[0], multiply(s.ctm, [a[1], 0, 0, a[2], a[3][k], a[3][k + 1]]));
        break;
      case OPS.paintImageMaskXObjectRepeat:
        for (let k = 0; k + 1 < a[5].length; k += 2) {
          picture(typeof a[0]?.data === "string" ? a[0].data : a[0], multiply(s.ctm, [a[1], a[2] ?? 0, a[3] ?? 0, a[4], a[5][k], a[5][k + 1]]), s.fill ?? [0, 0, 0]);
        }
        break;
      case OPS.paintInlineImageXObjectGroup:
        for (const e of a[1] as { transform: Matrix }[]) picture(a[0], multiply(s.ctm, e.transform));
        break;
    }
  }
  return out;
}
