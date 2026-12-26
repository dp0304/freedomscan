import { describe, expect, it } from "vitest";
import { cornersOf, fromBox, type Rect } from "../src/paint/geometry.ts";
import { boxOf } from "../src/paint/layers.ts";
import { bandView, Camera, clampView, fitView, limits, maxScale, minScale, reveal, zoomAround, type Frame } from "../src/stage/camera.ts";
import { apply, draggedShape, duplicate, keepOnPage, resizeBox, resizeText, scaleRange, tappedShape } from "../src/stage/edit.ts";
import { fitPage } from "../src/stage/fit.ts";
import { handleAt, onSelection, selectionOf, TOUCH } from "../src/stage/handles.ts";
import { InkInput, strokesTouch } from "../src/stage/ink-input.ts";
import { hotspotAt } from "../src/stage/overlays.ts";
import { snapAngle, snapBox, snapEdge, snapLines } from "../src/stage/snap.ts";
import type { Hotspot, ImageLayer, InkLayer, InkStroke, Layer, PageInfo, ShapeLayer, TextLayer } from "../src/types.ts";

const HIGH = 1414;
const page: PageInfo = { title: "", page: 1, pages: 1, date: "" };
const frame: Frame = { w: 412, h: 915, dpr: 2.625, insets: { top: 96, right: 0, bottom: 150, left: 0 }, high: HIGH, native: 0.945 };
const box = (cx: number, cy: number, w: number, h: number, rotation = 0) => ({ cx, cy, w, h, rotation });
const image = (b: ReturnType<typeof box>, id = "i"): ImageLayer => ({ id, kind: "image", role: "signature", asset: "a", ...b });
const shape = (s: ShapeLayer["shape"], b: ReturnType<typeof box>): ShapeLayer => ({ id: "s", kind: "shape", shape: s, stroke: "#f00", strokeWidth: 4, fill: null, ...b });
const text = (b: ReturnType<typeof box>, more: Partial<TextLayer> = {}): TextLayer => ({ id: "t", kind: "text", text: "字", font: "sans", size: 20, weight: 400, color: "#000", align: "left", ...b, ...more });

describe("camera", () => {
  it("fits the page into what the bars leave, on whole device pixels", () => {
    const v = fitView(frame);
    const r = fitPage(frame.w, frame.h, frame.insets, { width: 1000, height: HIGH });
    expect(v.x).toBeCloseTo(r.x, 0);
    expect(v.y).toBeCloseTo(r.y, 0);
    for (const n of [v.x * 2.625, v.y * 2.625, 1000 * v.s * 2.625]) expect(Math.abs(n - Math.round(n))).toBeLessThan(1e-6);
    expect(v.y).toBeGreaterThanOrEqual(96);
    expect(v.y + HIGH * v.s).toBeLessThanOrEqual(915 - 150);
  });

  it("keeps the point under the fingers while zooming", () => {
    const v = fitView(frame);
    const z = zoomAround(v, v.s * 3, 200, 400);
    expect((200 - z.x) / z.s).toBeCloseTo((200 - v.x) / v.s, 6);
    expect((400 - z.y) / z.s).toBeCloseTo((400 - v.y) / v.s, 6);
  });

  it("never shows less than the whole page or leaves it off screen", () => {
    const out = clampView(frame, { s: 0.01, x: 900, y: -4000 });
    expect(out).toEqual(clampView(frame, fitView(frame)));
    const z = clampView(frame, { s: minScale(frame) * 3, x: 5000, y: -5000 });
    const l = limits(frame, z.s);
    expect(z.x).toBe(l.x1);
    expect(z.y).toBe(l.y0);
    expect(clampView(frame, { s: 99, x: 0, y: 0 }).s).toBe(maxScale(frame));
  });

  it("gives way softly past the edges: always further, never as far as the finger", () => {
    const s = minScale(frame) * 2;
    const l = limits(frame, s);
    let last = l.x1;
    for (const pull of [10, 40, 120, 400]) {
      const v = bandView(frame, { s, x: l.x1 + pull, y: l.y1 }, 0, 0);
      expect(v.x).toBeGreaterThan(last);
      expect(v.x - l.x1).toBeLessThan(pull);
      last = v.x;
    }
  });

  it("glides on after a fling, stops inside the limits and on whole pixels", () => {
    const c = new Camera();
    const s = minScale(frame) * 3;
    const l = limits(frame, s);
    c.jump({ s, x: (l.x0 + l.x1) / 2, y: l.y1 - 20 });
    const x0 = c.view.x;
    c.fling(-0.6, 3, 0);
    let t = 0;
    while (c.step((t += 16), frame, true)) expect(t).toBeLessThan(6000);
    expect(c.view.x).toBeLessThan(x0 - 60);
    expect(c.view.y).toBeCloseTo(l.y1, 0);
    expect(Math.abs(c.view.x * 2.625 - Math.round(c.view.x * 2.625))).toBeLessThan(1e-6);
  });

  it("moves the page just enough to show a layer above the keyboard", () => {
    const f: Frame = { ...frame, insets: { ...frame.insets, bottom: 420 } };
    expect(reveal(f, { x: 100, y: 200, w: 80, h: 40 }, 20)).toEqual({ dx: 0, dy: 0 });
    expect(reveal(f, { x: 100, y: 600, w: 80, h: 40 }, 20).dy).toBe(915 - 420 - 20 - 640);
  });
});

describe("handles", () => {
  const v = fitView(frame);
  const wrapped = text(box(500, 500, 200, 27), { wrap: true, text: "一行" });
  const tiny: Layer[] = [
    image(box(500, 500, 6, 4)),
    image(box(500, 500, 6, 4, 37)),
    text(box(500, 500, 20, 27)),
    text(box(500, 500, 20, 27), { wrap: true }),
    text(box(500, 500, 27, 20), { wrap: true, vertical: true }),
    text(box(500, 500, 40, 27), { role: "cell", text: "12" }),
    wrapped,
    ...(["rect", "oval", "highlight", "underline", "redact", "mosaic", "check", "dot", "line", "arrow"] as const).map((s) => shape(s, box(500, 500, 12, 8, 20))),
    ...(["rect", "highlight", "redact", "arrow"] as const).map((s) => shape(s, box(500, 500, 400, 12))),
    shape("rect", box(500, 500, 120, 700)),
    { id: "ink", kind: "ink", strokes: [{ tool: "pen", color: "#000", width: 3, points: [500, 500, 0.5] }] },
  ];

  it("keep 44 px between each other however small the layer is, at every zoom", () => {
    for (const k of [1, 1.7, 4])
      for (const l of tiny) {
        const s = selectionOf(l, zoomAround(v, v.s * k, 200, 450), frame, page)!;
        expect(s.handles.length).toBeGreaterThanOrEqual(3);
        for (const a of s.handles)
          for (const b of s.handles) {
            if (a === b) continue;
            expect(Math.hypot(a.x - b.x, a.y - b.y), `${"shape" in l ? l.shape : l.kind} ${a.id}–${b.id} at ×${k}`).toBeGreaterThanOrEqual(TOUCH - 0.01);
          }
      }
  });

  it("offer width handles for wrapped text and form lines, not for free text", () => {
    const ids = (l: Layer) => selectionOf(l, v, frame, page)!.handles.map((h) => h.id);
    expect(ids(wrapped)).toEqual(expect.arrayContaining(["left", "right"]));
    expect(ids({ ...wrapped, vertical: true })).toEqual(expect.arrayContaining(["top", "bottom"]));
    expect(ids({ ...wrapped, wrap: false })).not.toContain("left");
    expect(ids(shape("arrow", box(500, 500, 300, 20)))).toEqual(expect.arrayContaining(["start", "end", "delete", "copy"]));
  });

  it("put the rotate knob above a layer at the bottom of the free area", () => {
    const at = (cy: number) => {
      const s = selectionOf(image(box(500, cy, 200, 120)), v, frame, page)!;
      return s.handles.find((h) => h.id === "rotate")!.y - s.y;
    };
    expect(at(700)).toBeGreaterThan(0);
    const low: Frame = { ...frame, insets: { ...frame.insets, bottom: 915 - Math.round(v.y + 780 * v.s) } };
    expect(selectionOf(image(box(500, 700, 200, 120)), v, low, page)!.handles.find((h) => h.id === "rotate")!.y).toBeLessThan(v.y + 700 * v.s);
  });

  it("are found by the nearest touch, and a tiny layer can be grabbed with a thumb", () => {
    const s = selectionOf(image(box(500, 500, 10, 10)), v, frame, page)!;
    for (const h of s.handles) expect(handleAt(s, h.x + 9, h.y - 9)?.id).toBe(h.id);
    expect(onSelection(s, s.x + 20, s.y - 20)).toBe(true);
    expect(onSelection(s, s.x + 60, s.y)).toBe(false);
  });
});

describe("changes", () => {
  it("scale around a corner keeps that corner", () => {
    const l = image(box(300, 300, 100, 40, 25));
    const [tl] = cornersOf(l);
    const out = apply(l, { ax: tl.x, ay: tl.y, k: 1.8, turn: 0, dx: 0, dy: 0 });
    expect(cornersOf(out)[0].x).toBeCloseTo(tl.x, 6);
    expect(cornersOf(out)[0].y).toBeCloseTo(tl.y, 6);
    expect(out.w).toBeCloseTo(180, 6);
  });

  it("scales the letters of a text, the pen of a tick, and leaves the line of a frame", () => {
    const by = { ax: 0, ay: 0, k: 2, turn: 0, dx: 0, dy: 0 };
    expect(apply(text(box(10, 10, 20, 27)), by).size).toBe(40);
    expect(apply(shape("check", box(10, 10, 20, 20)), by).strokeWidth).toBe(8);
    expect(apply(shape("rect", box(10, 10, 20, 20)), by).strokeWidth).toBe(4);
  });

  it("bakes a turn into ink", () => {
    const ink: InkLayer = { id: "k", kind: "ink", strokes: [{ tool: "pen", color: "#000", width: 2, points: [10, 0, 0.5, 20, 0, 0.7] }] };
    const out = apply(ink, { ax: 0, ay: 0, k: 1, turn: 90, dx: 5, dy: 0 });
    expect(out.strokes[0]!.points).toEqual([5, 10, 0.5, 5, 20, 0.7]);
    expect(ink.strokes[0]!.points[0]).toBe(10);
  });

  it("pulls one corner of a turned box and leaves the opposite one", () => {
    const b = box(300, 300, 100, 40, 30);
    const far = fromBox(b, -50, -20);
    const to = fromBox(b, 90, 45);
    const out = resizeBox(b, { x: 1, y: 1 }, to);
    const still = fromBox(out, -out.w / 2, -out.h / 2);
    expect(still.x).toBeCloseTo(far.x, 6);
    expect(still.y).toBeCloseTo(far.y, 6);
    expect(fromBox(out, out.w / 2, out.h / 2).x).toBeCloseTo(to.x, 6);
    expect(resizeBox(b, { x: 1, y: 0 }, fromBox(b, -500, 0)).w).toBe(8);
  });

  it("changes the wrap width of a text and the pitch of a form line", () => {
    const l = text(box(300, 300, 100, 27), { wrap: true });
    const out = resizeText(l, 1, { x: 420, y: 300 });
    expect(out.w).toBeCloseTo(170, 6);
    expect(out.cx - out.w / 2).toBeCloseTo(250, 6);
    const cells = resizeText(text(box(300, 300, 80, 27), { role: "cell", text: "1234" }), 1, { x: 420, y: 300 });
    expect((1 + cells.letterSpacing!) * 20 * 4).toBeCloseTo(cells.w, 6);
  });

  it("keeps a piece of every layer on the page", () => {
    const far = (r: Rect) => {
      const k = keepOnPage(r, HIGH);
      return { x: r.x + k.dx, y: r.y + k.dy };
    };
    expect(far({ x: -500, y: 100, w: 200, h: 50 }).x).toBe(-156);
    expect(far({ x: 1200, y: 2000, w: 200, h: 50 })).toEqual({ x: 956, y: HIGH - 25 });
    expect(keepOnPage({ x: 100, y: 100, w: 10, h: 10 }, HIGH)).toEqual({ dx: 0, dy: 0 });
  });

  it("limits scaling so that a layer never vanishes", () => {
    const [lo, hi] = scaleRange(image(box(0, 0, 200, 90)));
    expect(200 * lo).toBeGreaterThanOrEqual(6);
    expect(hi).toBeGreaterThan(5);
    const [tl] = scaleRange(text(box(0, 0, 100, 27)));
    expect(20 * tl).toBeCloseTo(7, 6);
  });

  it("puts a copy beside the original, inside the page", () => {
    const l = image(box(940, 1390, 100, 40));
    const c = duplicate(l, HIGH) as ImageLayer;
    expect(c.id).not.toBe(l.id);
    expect(c.cx).toBeLessThan(l.cx);
    expect(c.cy).toBeLessThan(l.cy);
  });

  it("makes shapes from a tap and from a drag", () => {
    const tool = { tool: "shape", shape: "highlight", stroke: null, strokeWidth: 0, fill: "#ff0" } as const;
    expect(tappedShape(tool, { x: 100, y: 100 }, "a")).toMatchObject({ cx: 100, cy: 100 });
    // Along a line of text the hand hardly moves up or down: the marker keeps its height.
    expect(draggedShape(tool, { x: 100, y: 100 }, { x: 400, y: 104 }, "a", 14)).toMatchObject({ w: 300, h: 32, cy: 100 });
    expect(draggedShape(tool, { x: 100, y: 100 }, { x: 400, y: 180 }, "a", 14)).toMatchObject({ h: 80, cy: 140 });
    const arrow = draggedShape({ ...tool, shape: "arrow" }, { x: 400, y: 100 }, { x: 100, y: 100 }, "a", 14);
    expect(arrow.rotation).toBe(180);
    const tick = draggedShape({ ...tool, shape: "check" }, { x: 100, y: 100 }, { x: 160, y: 120 }, "a", 14);
    expect(tick.w).toBe(tick.h);
  });
});

describe("snapping", () => {
  const other = image(box(300, 300, 100, 60), "o");
  const lines = snapLines([other, { ...other, id: "me" }], "me", HIGH, page);

  it("pulls the middle of a layer to the middle of the page", () => {
    const s = snapBox({ x: 446, y: 700, w: 100, h: 40 }, lines, 6);
    expect(s.dx).toBe(4);
    expect(s.guides.map((g) => g.axis + g.at)).toContain("x500");
  });
  it("lines up edges with other layers and draws the line across both", () => {
    const s = snapBox({ x: 253, y: 600, w: 80, h: 40 }, lines, 6);
    expect(s.dx).toBe(-3);
    const g = s.guides.find((k) => k.axis === "x")!;
    expect(g.kind).toBe("layer");
    expect(g.from).toBeLessThanOrEqual(270);
    expect(g.to).toBeGreaterThanOrEqual(640);
  });
  it("does nothing when nothing is near", () => {
    expect(snapBox({ x: 700, y: 900, w: 33, h: 21 }, lines, 6)).toEqual({ dx: 0, dy: 0, guides: [] });
  });
  it("ignores the layer that is being moved", () => {
    const alone = snapLines([other], "o", HIGH, page);
    expect(alone.x.some((l) => l.kind === "layer")).toBe(false);
  });
  it("snaps single edges and straight angles", () => {
    expect(snapEdge("x", 937, lines, 6, 0, 10).shift).toBe(3);
    expect(snapAngle(43.2, 3)).toEqual({ angle: 45, snapped: true });
    expect(snapAngle(-178.5, 3)).toEqual({ angle: 180, snapped: true });
    expect(snapAngle(30, 3)).toEqual({ angle: 30, snapped: false });
    expect(snapAngle(31, 8, 15).angle).toBe(30);
  });
});

describe("hotspots", () => {
  const spot = (id: string, x: number, y: number, w: number, h: number, look: Hotspot["look"] = "line"): Hotspot => ({ id, look, quad: [x, y, x + w, y, x + w, y + h, x, y + h] });
  it("prefers the smaller of two nested areas and forgives a near miss", () => {
    const spots = [spot("table", 100, 100, 600, 400, "area"), spot("line", 120, 120, 300, 30)];
    expect(hotspotAt(spots, 200, 130, 10)?.id).toBe("line");
    expect(hotspotAt(spots, 200, 300, 10)?.id).toBe("table");
    expect(hotspotAt(spots, 200, 92, 10)?.id).toBe("table");
    expect(hotspotAt(spots, 200, 80, 10)).toBeNull();
  });
  it("takes the nearest dot", () => {
    const spots = [spot("a", 100, 100, 20, 20, "dot"), spot("b", 130, 100, 20, 20, "dot")];
    expect(hotspotAt(spots, 122, 110, 14)?.id).toBe("a");
    expect(hotspotAt(spots, 128, 110, 14)?.id).toBe("b");
  });
});

describe("ink input", () => {
  const make = (tool: InkStroke["tool"] = "pen") => new InkInput({ tool, width: 4, color: "#000", stylus: false, toPage: (x, y) => ({ x, y }) });
  const feed = (i: InkInput, n: number, f: (k: number) => [number, number], ms = 8) => {
    for (let k = 0; k <= n; k++) {
      const [x, y] = f(k);
      i.add({ x, y, t: k * ms, pressure: 0.5 });
    }
  };
  const pressures = (s: InkStroke) => s.points.filter((_, i) => i % 3 === 2);

  it("always reaches the finger while drawing", () => {
    const i = make();
    feed(i, 20, (k) => [k * 9, Math.sin(k) * 20]);
    const p = i.current().points;
    expect(p.at(-3)).toBeCloseTo(180, 1);
    expect(p.at(-2)).toBeCloseTo(Math.sin(20) * 20, 1);
  });
  it("draws slow lines thicker than fast ones", () => {
    const slow = make();
    feed(slow, 60, (k) => [k * 1.5, 0]);
    const fast = make();
    feed(fast, 30, (k) => [k * 16, 0]);
    const mid = (s: InkStroke) => pressures(s)[Math.floor(pressures(s).length / 2)]!;
    expect(mid(slow.finish())).toBeGreaterThan(mid(fast.finish()) + 0.2);
  });
  it("lets a flick run out thin, but not a line that stopped", () => {
    const flick = make();
    feed(flick, 14, (k) => [k * 14, 0]);
    flick.lift(14 * 8 + 9);
    expect(pressures(flick.finish()).at(-1)!).toBeLessThan(0.1);
    const stop = make();
    feed(stop, 14, (k) => [k * 14, 0]);
    stop.lift(14 * 8 + 180);
    expect(pressures(stop.finish()).at(-1)!).toBeGreaterThan(0.25);
  });
  it("calms a shaky hand", () => {
    const i = make();
    const noise = (k: number) => (k % 2 === 0 ? 1.6 : -1.6);
    feed(i, 120, (k) => [k * 2, noise(k)], 16);
    const ys = i.finish().points.filter((_, k) => k % 3 === 1).slice(6, -4);
    expect(Math.max(...ys.map(Math.abs))).toBeLessThan(1);
  });
  it("straightens a held line and levels it with the text, but leaves curves alone", () => {
    const line = make("marker");
    feed(line, 40, (k) => [k * 6, 2 + Math.sin(k / 4) * 2]);
    expect(line.straighten()).toBe(true);
    const p = line.finish().points;
    expect(p).toHaveLength(6);
    expect(p[1]).toBe(p[4]);
    const curve = make();
    feed(curve, 40, (k) => [Math.cos(k / 8) * 80, Math.sin(k / 8) * 80]);
    expect(curve.straighten()).toBe(false);
  });
  it("tells which strokes an eraser touched", () => {
    const pen: InkStroke = { tool: "pen", color: "#000", width: 3, points: [0, 50, 0.5, 200, 50, 0.5] };
    const eraser = (points: number[]): InkStroke => ({ tool: "eraser", color: "#000", width: 20, points });
    // Two samples far on either side of the line: the eraser still went through it.
    expect(strokesTouch(eraser([100, 0, 0.5, 100, 100, 0.5]), pen)).toBe(true);
    expect(strokesTouch(eraser([100, 80, 0.5, 200, 90, 0.5]), pen)).toBe(false);
  });
});

describe("boxes of layers", () => {
  it("follow the text, not the numbers the app guessed", () => {
    const b = boxOf(text(box(100, 100, 1, 1), { text: "四個漢字" }))!;
    expect(b.w).toBeCloseTo(80, 3);
    expect(b.cx - b.w / 2).toBeCloseTo(99.5, 3);
  });
});
