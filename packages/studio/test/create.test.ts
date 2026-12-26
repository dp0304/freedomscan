import { describe, expect, it } from "vitest";
import { defaultLayer, defaultTool, placeLayer, withText } from "../src/create.ts";
import { boxBounds } from "../src/paint/geometry.ts";
import { boxOf } from "../src/paint/layers.ts";
import { maskBounds } from "../src/paint/mask.ts";
import type { Layer, LayerBox, PageArea, ShapeName, TextLayer } from "../src/types.ts";

const WHOLE: PageArea = [0, 0, 1000, 1414];
const SHAPES: ShapeName[] = ["rect", "oval", "line", "arrow", "check", "cross", "dot", "highlight", "underline", "strikeout", "redact", "mosaic"];
/** The box as the painter sees it. */
const box = (l: Layer): LayerBox => boxOf(l) as LayerBox;

describe("new layers", () => {
  it("keep the proportions of a picture, inside a size that suits its role", () => {
    const wide = defaultLayer("signature", { asset: "a", picture: { width: 1800, height: 400 } });
    expect(wide.w / wide.h).toBeCloseTo(4.5, 2);
    expect(wide.w).toBe(230);
    const tall = defaultLayer("signature", { asset: "a", picture: { width: 400, height: 800 } });
    expect(tall.h).toBe(110);
    const stamp = defaultLayer("stamp", { asset: "s", picture: { width: 700, height: 700 } });
    expect([stamp.w, stamp.h, stamp.blend]).toEqual([180, 180, "multiply"]);
    // How large the file is goes nowhere near the stored layer.
    expect(stamp).not.toHaveProperty("picture");
  });

  it("take what is given and have an id of their own", () => {
    const a = defaultLayer("text", { text: "OK", color: "#D1281C", size: 40 });
    expect(a).toMatchObject({ kind: "text", role: "text", text: "OK", color: "#D1281C", size: 40 });
    expect(a.id).not.toBe(defaultLayer("text").id);
    expect(defaultLayer("arrow", { stroke: "#000000" })).toMatchObject({ kind: "shape", shape: "arrow", stroke: "#000000" });
    expect(defaultLayer("watermark", { text: "Copy" })).toMatchObject({ kind: "watermark", mode: "tile" });
    expect(defaultLayer("margin")).toMatchObject({ kind: "margin", text: "{page} / {pages}", at: "bottom-center" });
  });

  it("are drawn by the tool of the same name in the same style", () => {
    for (const s of SHAPES) {
      const { stroke, strokeWidth, fill } = defaultLayer(s);
      expect(defaultTool(s)).toEqual({ tool: "shape", shape: s, stroke, strokeWidth, fill });
    }
    expect(defaultTool("eraser")).toEqual({ tool: "eraser", width: 30 });
    expect(defaultTool("mask-box")).toEqual({ tool: "mask-box" });
  });
});

describe("placing", () => {
  it("puts the middle of a layer in the middle of what is visible", () => {
    const area: PageArea = [300, 800, 400, 500];
    const l = placeLayer(defaultLayer("stamp", { asset: "s" }), area);
    expect([l.cx, l.cy, l.w]).toEqual([500, 1050, 180]);
    // The painter measures text itself: its middle has to be near the one that was guessed.
    for (const text of ["已核對", "Checked by finance", "第一行比較長一點\n2nd"]) {
      const b = box(placeLayer(defaultLayer("text", { text }), area));
      expect(Math.abs(b.cx - 500), text).toBeLessThan(b.w * 0.06);
      expect(Math.abs(b.cy - 1050), text).toBeLessThan(5);
    }
  });

  it("makes a layer smaller only when it would not fit", () => {
    const near: PageArea = [600, 200, 120, 160];
    const stamp = placeLayer(defaultLayer("stamp", { asset: "s" }), near);
    expect(stamp.w).toBeCloseTo(96, 6);
    const text = placeLayer(defaultLayer("text", { text: "請於簽名前確認" }), near);
    expect(text.size).toBeLessThan(28);
    const b = boxBounds(box(text));
    expect(b.x).toBeGreaterThan(600);
    expect(b.x + b.w).toBeLessThan(720);
    expect(placeLayer(defaultLayer("check"), near).w).toBe(38);
  });

  it("steps aside for a layer that is already there, but not out of sight", () => {
    const layers: Layer[] = [];
    for (let i = 0; i < 20; i++) layers.push(placeLayer(defaultLayer("stamp", { asset: "s" }), WHOLE, layers));
    const [a, b, c] = layers as LayerBox[] as [LayerBox, LayerBox, LayerBox];
    expect(b.cx - a.cx).toBe(30);
    expect(c.cy - a.cy).toBe(60);
    for (const l of layers as LayerBox[]) expect(l.cx + l.w / 2).toBeLessThanOrEqual(1000);
    expect(layers[0]).not.toBe(layers[1]);
  });

  it("leaves alone what belongs to the whole page", () => {
    const w = defaultLayer("watermark", { text: "Copy" });
    expect(placeLayer(w, [10, 10, 50, 50])).toBe(w);
  });
});

describe("typing into a text layer", () => {
  const at = (l: TextLayer): { left: number; top: number; right: number } => {
    const b = box(l);
    return { left: b.cx - b.w / 2, top: b.cy - b.h / 2, right: b.cx + b.w / 2 };
  };

  it("keeps the corner where the text began, and wraps before the edge of the page", () => {
    let l = placeLayer(defaultLayer("text", { text: "請" }), WHOLE);
    const from = at(l);
    for (const text of ["請於簽名前", "請於簽名前確認租期與金額，", "請於簽名前確認租期與金額，如有疑問請先聯絡承辦人再行用印，謝謝。"]) {
      l = withText(l, text);
      const now = at(l);
      expect(now.left).toBeCloseTo(from.left, 1);
      expect(now.top).toBeCloseTo(from.top, 1);
      expect(now.right).toBeLessThanOrEqual(971);
    }
    expect(l.wrap).toBe(true);
    expect(box(l).h).toBeGreaterThan(l.size * 2.5);
  });

  it("grows a new text from its middle, inside what can be seen", () => {
    // Zoomed in, near the right edge of the page, and beside a stamp that is already there.
    const area: PageArea = [385, 510, 590, 600];
    const stamp = placeLayer(defaultLayer("stamp", { asset: "s" }), area);
    let l = placeLayer(defaultLayer("text", { text: "" }), area, [stamp]);
    const { cx, cy } = l;
    expect(cx).toBeGreaterThan(stamp.cx);
    for (const text of ["已", "已核對租期", "已核對租期與金額，請於簽名後三日內寄回正本一份，謝謝", "已核對租期與金額，請於簽名後三日內寄回正本一份，謝謝。Please send one signed original back within three days."]) {
      l = withText(l, text, area);
      const b = box(l);
      expect(Math.abs(b.cx - cx), text).toBeLessThan(8);
      expect(Math.abs(b.cy - cy), text).toBeLessThan(l.size * 0.8);
      expect(at(l).left, text).toBeGreaterThan(area[0]);
      expect(at(l).right, text).toBeLessThan(area[0] + area[2]);
    }
    expect(l.wrap).toBe(true);
    // Shorter again: one line, as wide as its text.
    l = withText(l, "已核對", area);
    expect(l.wrap).toBeUndefined();
    expect(box(l).w).toBeLessThan(l.size * 3.2);
    // Columns of vertical text wrap at the height.
    const v = withText(placeLayer(defaultLayer("text", { text: "字", vertical: true }), area), "天地玄黃宇宙洪荒".repeat(6), area);
    expect(box(v).h).toBeLessThan(600);
    expect(box(v).w).toBeGreaterThan(v.size * 2);
  });

  it("wraps right-aligned and centred text at its own side", () => {
    const long = "A long remark that would never fit on one line of this page, whatever one does about it. ".repeat(2);
    const right = withText(defaultLayer("text", { text: "a", align: "right", cx: 900, w: 20 }), long);
    expect(at(right).right).toBeCloseTo(910, 1);
    expect(at(right).left).toBeGreaterThanOrEqual(29);
    const mid = withText(defaultLayer("text", { text: "a", align: "center", cx: 400, w: 20 }), long);
    expect(box(mid).cx).toBeCloseTo(400, 1);
    expect(at(mid).left).toBeGreaterThanOrEqual(29);
  });

  it("never wraps form cells or text that already has a width", () => {
    const cell = defaultLayer("cell", { text: "1" });
    expect(withText(cell, "1".repeat(80)).wrap).toBeUndefined();
    const boxed = defaultLayer("text", { text: "a", wrap: true, w: 200 });
    expect(withText(boxed, "b".repeat(300)).w).toBe(200);
  });
});

describe("mask", () => {
  it("bounds strokes with their width, and boxes, inside the page", () => {
    expect(maskBounds({ strokes: [], boxes: [] }, 1414)).toBeNull();
    expect(maskBounds({ strokes: [{ points: [100, 200, 300, 220], width: 40 }], boxes: [[500, 100, 50, 20]] }, 1414)).toEqual({ x: 80, y: 100, w: 470, h: 140 });
    expect(maskBounds({ strokes: [{ points: [5, 1410], width: 40 }], boxes: [] }, 1414, 10)).toEqual({ x: 0, y: 1380, w: 35, h: 34 });
  });
});
