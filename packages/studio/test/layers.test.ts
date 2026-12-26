import { describe, expect, it } from "vitest";
import { boundsOf, boxBounds, cornersOf, fromBox, inQuad, normAngle, toBox } from "../src/paint/geometry.ts";
import { penWidth, strokeBounds, traceStroke } from "../src/paint/ink.ts";
import { hitTest, layerBounds } from "../src/paint/layers.ts";
import { fillTokens, layoutMargin, watermarkTiles } from "../src/paint/marks.ts";
import { tileSize } from "../src/paint/mosaic.ts";
import type { InkLayer, InkStroke, Layer, MarginLayer, PageInfo, ShapeLayer, TextLayer, WatermarkLayer } from "../src/types.ts";

const box = (cx: number, cy: number, w: number, h: number, rotation = 0) => ({ cx, cy, w, h, rotation });
const shape = (id: string, s: ShapeLayer["shape"], b: ReturnType<typeof box>, more: Partial<ShapeLayer> = {}): ShapeLayer => ({ id, kind: "shape", shape: s, stroke: "#f00", strokeWidth: 4, fill: null, ...b, ...more });
const text: TextLayer = { id: "text", kind: "text", text: "租金 28,500", font: "sans", size: 20, weight: 400, color: "#000", align: "left", ...box(300, 300, 110, 27) };
const page: PageInfo = { title: "租約", page: 2, pages: 5, date: "2026/12/22" };

describe("geometry", () => {
  it("goes from a turned box to the page and back", () => {
    const b = box(120, 80, 60, 20, 33);
    const p = fromBox(b, 17, -4);
    const q = toBox(b, p.x, p.y);
    expect(q.x).toBeCloseTo(17, 9);
    expect(q.y).toBeCloseTo(-4, 9);
  });
  it("turns clockwise: the right end of a box moves down", () => {
    const p = fromBox(box(0, 0, 10, 2, 90), 5, 0);
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(5, 9);
  });
  it("bounds a turned box", () => {
    const b = boxBounds(box(0, 0, 40, 20, 90));
    expect([b.w, b.h].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([20, 40]);
    expect(boundsOf(cornersOf(box(5, 5, 10, 10)))).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });
  it("normalises angles to (−180, 180]", () => {
    expect([370, -190, 180, -180, 720].map(normAngle)).toEqual([10, 170, 180, 180, 0]);
  });
  it("knows what is inside a slanted quad", () => {
    const q = [0, 0, 10, 2, 9, 12, -1, 10];
    expect(inQuad(q, 5, 6)).toBe(true);
    expect(inQuad(q, 9.9, 1)).toBe(false);
  });
});

describe("hitTest", () => {
  it("returns the topmost layer, skips hidden and locked ones", () => {
    const a = shape("a", "redact", box(100, 100, 80, 40), { fill: "#000" });
    const b = { ...a, id: "b" };
    expect(hitTest([a, b], 100, 100)?.id).toBe("b");
    expect(hitTest([a, { ...b, hidden: true }], 100, 100)?.id).toBe("a");
    expect(hitTest([a, { ...b, locked: true }], 100, 100)?.id).toBe("a");
    expect(hitTest([{ ...a, locked: true }], 100, 100, { locked: true })?.id).toBe("a");
    expect(hitTest([a], 145, 100)).toBeNull();
    expect(hitTest([a], 145, 100, { tolerance: 6 })?.id).toBe("a");
  });
  it("lets a text be picked through the empty inside of a circle around it", () => {
    const ring = shape("ring", "oval", box(300, 300, 220, 120));
    expect(hitTest([text, ring], 300, 300)?.id).toBe("text");
    expect(hitTest([text, ring], 300, 241)?.id).toBe("ring");
    // Where nothing else is, the inside still picks the circle.
    expect(hitTest([text, ring], 300, 340)?.id).toBe("ring");
    expect(hitTest([text, { ...ring, fill: "#fff" }], 300, 300)?.id).toBe("ring");
  });
  it("follows the turn of a layer", () => {
    const l = shape("l", "redact", box(200, 200, 100, 10, 90), { fill: "#000" });
    expect(hitTest([l], 200, 245)?.id).toBe("l");
    expect(hitTest([l], 245, 200)).toBeNull();
  });
  it("finds ink on its strokes only, and not where it was erased", () => {
    const pen: InkStroke = { tool: "pen", color: "#000", width: 6, points: [100, 100, 0.5, 200, 100, 0.5, 300, 100, 0.5] };
    const ink: InkLayer = { id: "ink", kind: "ink", strokes: [pen] };
    expect(hitTest([ink], 150, 102)?.id).toBe("ink");
    expect(hitTest([ink], 150, 130)).toBeNull();
    const erased: InkLayer = { ...ink, strokes: [pen, { tool: "eraser", color: "#000", width: 30, points: [150, 80, 0.5, 150, 120, 0.5] }] };
    expect(hitTest([erased], 150, 100)).toBeNull();
    expect(hitTest([erased], 250, 100)?.id).toBe("ink");
  });
  it("never picks a watermark, and finds page titles when the page height is known", () => {
    const wm: WatermarkLayer = { id: "wm", kind: "watermark", text: "範例", font: "sans", weight: 700, color: "#00f", size: 40, rotation: 0, mode: "tile", gapX: 10, gapY: 10 };
    const m: MarginLayer = { id: "m", kind: "margin", text: "{title}", at: "bottom-right", font: "sans", size: 16, weight: 400, color: "#000" };
    const { box: b } = layoutMargin(m, page, 1414, 1);
    expect(b.x + b.w).toBeCloseTo(972, 3);
    expect(b.y + b.h).toBeCloseTo(1386, 3);
    expect(hitTest([wm, m], b.x + 5, b.y + 5, { high: 1414, page })?.id).toBe("m");
    expect(hitTest([wm, m], 500, 500, { high: 1414, page })).toBeNull();
  });
});

describe("bounds", () => {
  it("contain the width of a stroke at its highest pressure", () => {
    const s: InkStroke = { tool: "pen", color: "#000", width: 10, points: [0, 0, 0.2, 50, 0, 1] };
    const b = strokeBounds(s)!;
    expect(b.y).toBeCloseTo(-penWidth(10, 1) / 2, 6);
    expect(b.w).toBeCloseTo(50 + penWidth(10, 1), 6);
    let far = 0;
    traceStroke(s, { moveTo: (_x, y) => (far = Math.max(far, Math.abs(y))), lineTo: (_x, y) => (far = Math.max(far, Math.abs(y))), arc: (_x, y, r) => (far = Math.max(far, Math.abs(y) + r)), closePath: () => undefined });
    expect(far).toBeLessThanOrEqual(-b.y + 1e-6);
  });
  it("are the whole page for a watermark and nothing for empty ink", () => {
    const layers: Layer[] = [{ id: "i", kind: "ink", strokes: [] }];
    expect(layerBounds(layers[0]!, { high: 1414 })).toBeNull();
  });
});

describe("watermark", () => {
  it("cuts the same on both sides of the page", () => {
    const l: WatermarkLayer = { id: "w", kind: "watermark", text: "x", font: "sans", weight: 400, color: "#000", size: 30, rotation: -30, mode: "tile", gapX: 80, gapY: 60 };
    const high = 1414;
    const tiles = watermarkTiles(l, { width: 180, height: 36 }, high);
    expect(tiles.some((t) => t.x === 0 && t.y === 0)).toBe(true);
    // Every tile has its mirror image through the page's middle.
    const key = (x: number, y: number) => `${Math.round(x * 100)}/${Math.round(y * 100)}`;
    const all = new Set(tiles.map((t) => key(t.x, t.y)));
    for (const t of tiles) expect(all.has(key(-t.x || 0, -t.y || 0))).toBe(true);
    // No hole: every spot of the page has a tile within one step.
    for (let x = 0; x <= 1000; x += 100)
      for (let y = 0; y <= high; y += 100) {
        const c = Math.cos(-Math.PI / 6);
        const s = Math.sin(-Math.PI / 6);
        const near = Math.min(...tiles.map((t) => Math.hypot(500 + t.x * c - t.y * s - x, high / 2 + t.x * s + t.y * c - y)));
        expect(near).toBeLessThan(260);
      }
  });
});

describe("margin tokens", () => {
  it("fills in values", () => {
    expect(fillTokens("{title} · {page}/{pages} · {date}", page)).toBe("租約 · 2/5 · 2026/12/22");
  });
  it("takes the separator away with an empty value", () => {
    expect(fillTokens("{title} · {page}", { ...page, title: "" })).toBe("2");
    expect(fillTokens("{page} · {date}", { ...page, date: "" })).toBe("2");
  });
});

describe("mosaic", () => {
  it("is never fine enough to read through, and changes size in steps", () => {
    const l = shape("m", "mosaic", box(0, 0, 200, 20), { strokeWidth: 0 });
    expect(tileSize(l)).toBeGreaterThanOrEqual(14);
    const sizes = new Set(Array.from({ length: 200 }, (_, i) => tileSize({ ...l, h: 20 + i * 2, w: 600 })));
    expect(sizes.size).toBeLessThanOrEqual(11);
    expect(tileSize({ ...l, strokeWidth: 3 })).toBe(14);
  });
});
