/**
 * New layers and tools for a tool bar: good values for every kind, and a place in the middle of what the
 * user sees. No canvas and no DOM, so the app (React Native) can use it as `@freedomscan/studio/create`.
 *
 *   const l = placeLayer(defaultLayer("stamp", { asset: "s1", picture: { width: 700, height: 700 } }), stage.visible(), layers);
 *   setState((s) => ({ ...s, layers: [...s.layers, l], selected: l.id, tool: defaultTool("select") }));
 */
import { roughWidth } from "./paint/rough.ts";
import type { ImageLayer, Layer, MarginLayer, PageArea, ShapeLayer, ShapeName, StageTool, TextLayer, WatermarkLayer } from "./types.ts";

let serial = 0;
/** Unique without `crypto.randomUUID`, which pages opened from a file don't have. */
export const newId = (prefix: string): string => `${prefix}_${Date.now().toString(36)}${(serial++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

/** Ink of a ball pen, felt-tip red, printed text. */
const BLUE = "#12329B";
const RED = "#E5484D";
const INK = "#101828";

type ImageRole = ImageLayer["role"];
type TextRole = NonNullable<TextLayer["role"]>;

/** A picture fits into this box, w × h in page units (1000 = the width of the page, 210 mm on A4). */
const IMAGE_BOX: Record<ImageRole, readonly [number, number]> = {
  signature: [230, 110],
  // A company stamp measures about 4 cm.
  stamp: [180, 180],
  picture: [420, 420],
  qr: [170, 170],
};

const TEXT: Record<TextRole, Pick<TextLayer, "size" | "weight" | "align"> & Partial<TextLayer>> = {
  text: { size: 28, weight: 400, align: "left" },
  date: { size: 26, weight: 400, align: "left" },
  title: { size: 44, weight: 700, align: "center" },
  // One character per box of a form.
  cell: { size: 26, weight: 500, align: "left", letterSpacing: 0.4 },
};

type ShapeStyle = Pick<ShapeLayer, "stroke" | "strokeWidth" | "fill">;
const line = (stroke: string, strokeWidth: number): ShapeStyle => ({ stroke, strokeWidth, fill: null });
const SHAPE: Record<ShapeName, ShapeStyle & { size: readonly [number, number] }> = {
  rect: { size: [240, 130], ...line(RED, 5) },
  oval: { size: [220, 130], ...line(RED, 5) },
  line: { size: [240, 24], ...line(RED, 5) },
  arrow: { size: [220, 30], ...line(RED, 8) },
  check: { size: [38, 38], ...line(BLUE, 5.5) },
  cross: { size: [32, 32], ...line(BLUE, 5) },
  dot: { size: [22, 22], ...line(BLUE, 5) },
  highlight: { size: [260, 32], stroke: null, strokeWidth: 0, fill: "#FFD60A" },
  underline: { size: [260, 34], ...line(RED, 4) },
  strikeout: { size: [260, 34], ...line(RED, 4) },
  redact: { size: [240, 38], stroke: null, strokeWidth: 0, fill: "#111111" },
  // 0: tiles that suit the box.
  mosaic: { size: [240, 60], stroke: null, strokeWidth: 0, fill: null },
};

/** Handy size of a shape that is placed with a tap, w × h in page units. */
export const shapeSize = (s: ShapeName): readonly [number, number] => SHAPE[s].size;

/** The finger's tool with good values; the name of a shape is the tool that draws it. */
export function defaultTool(name: Exclude<StageTool["tool"], "shape"> | ShapeName): StageTool {
  switch (name) {
    case "pen":
      return { tool: "pen", color: BLUE, width: 4.5 };
    case "marker":
      return { tool: "marker", color: "#FFD60A", width: 26 };
    case "eraser":
      return { tool: "eraser", width: 30 };
    case "mask-brush":
      return { tool: "mask-brush", width: 36 };
    case "select":
    case "pan":
    case "mask-box":
    case "hotspot":
      return { tool: name };
    default: {
      const { stroke, strokeWidth, fill } = SHAPE[name];
      return { tool: "shape", shape: name, stroke, strokeWidth, fill };
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------------------------

/** Size of the picture in pixels: the layer gets its proportions. */
export interface PictureSize {
  width: number;
  height: number;
}

/** Everything but `kind`, `role` and `shape`, which come from the name. */
type More<L extends Layer> = Partial<Omit<L, "kind" | "role" | "shape">>;

/**
 * A new layer with good values; `set` overrides any of them. It lies in the middle of an A4 page until
 * `placeLayer` puts it where the user is looking.
 *
 *   defaultLayer("text", { text: "Approved", color: "#D1281C" })
 *   defaultLayer("signature", { asset: "sig", picture: { width: 900, height: 380 }, tint: "#12329B" })
 *   defaultLayer("arrow")
 *   defaultLayer("watermark", { text: "Copy, for the bank only" })
 *   defaultLayer("margin", { text: "{page} / {pages}", at: "bottom-center" })
 */
export function defaultLayer(name: ImageRole, set: More<ImageLayer> & { asset: string; picture?: PictureSize }): ImageLayer;
export function defaultLayer(name: TextRole, set?: More<TextLayer>): TextLayer;
export function defaultLayer(name: ShapeName, set?: More<ShapeLayer>): ShapeLayer;
export function defaultLayer(name: "watermark", set: More<WatermarkLayer> & { text: string }): WatermarkLayer;
export function defaultLayer(name: "margin", set?: More<MarginLayer>): MarginLayer;
export function defaultLayer(name: ImageRole | TextRole | ShapeName | "watermark" | "margin", set: Record<string, unknown> = {}): Layer {
  const at = { cx: 500, cy: 707, rotation: 0 };
  switch (name) {
    case "watermark":
      return { id: newId(name), kind: name, text: "", font: "sans", weight: 700, color: "#2E5BFF", size: 34, rotation: -30, mode: "tile", gapX: 110, gapY: 90, opacity: 0.14, ...set };
    case "margin":
      return { id: newId(name), kind: name, text: "{page} / {pages}", at: "bottom-center", font: "sans", size: 17, weight: 400, color: "#667085", ...set };
    case "signature":
    case "stamp":
    case "picture":
    case "qr": {
      const { picture, ...rest } = set as More<ImageLayer> & { asset: string; picture?: PictureSize };
      const [bw, bh] = IMAGE_BOX[name];
      const { width, height } = picture && picture.width > 0 && picture.height > 0 ? picture : { width: bw, height: bh };
      const k = Math.min(bw / width, bh / height);
      // Table lines and print stay visible through the ink of a stamp.
      const ink = name === "stamp" ? { blend: "multiply" as const, opacity: 0.92 } : {};
      return { id: newId(name), kind: "image", role: name, ...at, w: round(width * k), h: round(height * k), ...ink, ...rest };
    }
    case "text":
    case "date":
    case "title":
    case "cell": {
      const l: TextLayer = { id: newId("text"), kind: "text", role: name, text: "", font: "sans", color: INK, ...TEXT[name], ...at, w: 0, h: 0, ...(set as More<TextLayer>) };
      const { w, h } = roughSize(l);
      return { ...l, w: l.w || w, h: l.h || h };
    }
    default: {
      const { size, ...style } = SHAPE[name];
      return { id: newId("shape"), kind: "shape", shape: name, ...at, w: size[0], h: size[1], ...style, ...set };
    }
  }
}

const round = (v: number): number => Math.round(v * 1000) / 1000;

/** What a text layer will measure, near enough to centre it; the painter knows better and corrects the box. */
function roughSize(l: TextLayer): { w: number; h: number } {
  const lines = l.text.split("\n");
  const extra = l.letterSpacing ?? 0;
  const long = lines.map((t) => {
    const n = Array.from(t).length;
    return l.role === "cell" ? n * (1 + extra) : roughWidth(t) + n * extra;
  });
  const along = Math.max(0.5, ...long) * l.size;
  const pitch = l.size * (l.lineHeight ?? 1.35);
  const wrapAt = l.wrap ? (l.vertical ? l.h : l.w) : 0;
  const rows = wrapAt > 0 ? long.reduce((n, w) => n + Math.max(1, Math.ceil((w * l.size) / wrapAt)), 0) : lines.length;
  const a = wrapAt > 0 ? wrapAt : along;
  return l.vertical ? { w: rows * pitch, h: a } : { w: a, h: rows * pitch };
}

// ---------------------------------------------------------------------------------------------
// Where they go
// ---------------------------------------------------------------------------------------------

/**
 * Put a new layer in the middle of `visible`, the part of the page between the app's bars (`view` event,
 * `stage.visible()`). It gets smaller only when it would not fit there, and steps aside when another layer
 * already sits at that place. Watermarks and margin texts belong to the whole page and stay as they are.
 */
export function placeLayer<L extends Layer>(layer: L, visible: PageArea, others: readonly Layer[] = []): L {
  if (!("cx" in layer)) return layer;
  const [x, y, w, h] = visible;
  const k = Math.min(1, (w * 0.8) / Math.max(1, layer.w), (h * 0.7) / Math.max(1, layer.h));
  const out: ImageLayer | TextLayer | ShapeLayer = { ...(layer as ImageLayer | TextLayer | ShapeLayer) };
  out.w = round(out.w * k);
  out.h = round(out.h * k);
  if (out.kind === "text") out.size = round(out.size * k);
  else if (out.kind === "shape") out.strokeWidth = round(out.strokeWidth * k);
  const step = Math.min(30, w * 0.07, h * 0.07);
  const taken = (cx: number, cy: number): boolean => others.some((o) => "cx" in o && !o.hidden && o.id !== layer.id && Math.hypot(o.cx - cx, o.cy - cy) < step * 0.8);
  out.cx = x + w / 2;
  out.cy = y + h / 2;
  // Down and to the right, as far as the layer stays in sight; after that they pile up.
  for (let i = 0; i < 12 && taken(out.cx, out.cy); i++) {
    if (out.cx + step + out.w / 2 > x + w || out.cy + step + out.h / 2 > y + h) break;
    out.cx += step;
    out.cy += step;
  }
  out.cx = round(out.cx);
  out.cy = round(out.cy);
  return out as Layer as L;
}

/** Paper left free beside a text that is made to wrap. */
const TEXT_MARGIN = 30;

/**
 * The layer with another text, for every change of the text field. The edge it is aligned to stays where it
 * is; a line that would run off the page starts to wrap there.
 *
 * With `visible` it is a layer that was just added and that no finger has moved yet: it grows from its middle
 * and wraps inside the part of the page that can be seen.
 */
export function withText(l: TextLayer, text: string, visible?: PageArea): TextLayer {
  if (visible) return grown(l, text, visible);
  const next: TextLayer = { ...l, text };
  // Turned or vertical text has its own idea of room, and form cells never wrap.
  if (l.wrap || l.vertical || l.role === "cell" || Math.abs(l.rotation) > 1) return next;
  const left = l.cx - l.w / 2;
  const right = l.cx + l.w / 2;
  const room = l.align === "left" ? 1000 - TEXT_MARGIN - left : l.align === "right" ? right - TEXT_MARGIN : 2 * (Math.min(l.cx, 1000 - l.cx) - TEXT_MARGIN);
  if (roughSize(next).w <= room) return next;
  const w = round(Math.max(room, l.size * 6));
  const cx = l.align === "left" ? left + w / 2 : l.align === "right" ? right - w / 2 : l.cx;
  return { ...next, wrap: true, w, cx: round(cx) };
}

function grown(l: TextLayer, text: string, [x, y, w, h]: PageArea): TextLayer {
  const { wrap: _, ...rest } = l;
  const line: TextLayer = { ...rest, text };
  const size = roughSize(line);
  // As far to one side as to the other, with a little air for the handles.
  const room = Math.max(l.size * 6, 1.8 * (l.vertical ? Math.min(l.cy - y, y + h - l.cy) : Math.min(l.cx - x, x + w - l.cx)));
  if (l.role === "cell" || (l.vertical ? size.h : size.w) <= room) return { ...line, w: round(size.w), h: round(size.h) };
  const box: TextLayer = { ...line, wrap: true, ...(l.vertical ? { h: round(room) } : { w: round(room) }) };
  const { w: bw, h: bh } = roughSize(box);
  return { ...box, w: round(bw), h: round(bh) };
}
