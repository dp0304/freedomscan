/**
 * The stage in real browsers. What matters most: what is on the screen is what `paintLayers` puts on
 * the saved page. The rest plays fingers on it and looks at what comes out.
 */
import { afterAll, describe, expect, it } from "vitest";
import type { InkLayer, Layer, StageEvent, TextLayer } from "../src/types.ts";
import { browsers, closeBrowsers, line, openStage, type Name } from "./stage/browser.ts";

const names = (Object.keys(browsers) as Name[]).filter((n) => browsers[n]);
const T = 30_000;
afterAll(closeBrowsers);

const layersOf = (e: StageEvent[]): Extract<StageEvent, { type: "layers" }>[] => e.filter((x): x is Extract<StageEvent, { type: "layers" }> => x.type === "layers");
const find = (l: readonly Layer[], id: string): Layer => l.find((k) => k.id === id) as Layer;

describe.skipIf(names.length === 0).each(names)("stage in %s", (name) => {
  // -------------------------------------------------------------------------------------------
  // Same pixels
  // -------------------------------------------------------------------------------------------
  describe.each([false, true])("shows what is saved (GPU that forgets: %s)", (careful) => {
    it("at rest, zoomed in, and after a gesture", { timeout: T }, async () => {
      const s = await openStage(name, {}, { careful });
      const whole = await s.lab((l) => l.compare());
      expect.soft(whole.off, `whole page, ${JSON.stringify(whole)}`).toBeLessThan(2e-5);
      expect.soft(whole.mean).toBeLessThan(0.1);

      await s.lab((l) => l.stage.zoomTo({ area: [300, 850, 420, 420] }, false));
      await s.rest();
      const near = await s.lab((l) => l.compare());
      // Safari enlarges the page picture a little differently on CPU and GPU.
      expect.soft(near.off, `zoomed, ${JSON.stringify(near)}`).toBeLessThan(name === "webkit" && careful ? 2e-4 : 2e-5);

      await s.lab((l) => l.stage.fit(false));
      await s.rest();
      await s.drag(line(await s.at(372, 948), await s.at(610, 700)), { hold: 60 });
      await s.lab((l) => l.set({ selected: null }));
      await s.rest();
      const after = await s.lab((l) => l.compare());
      expect.soft(after.off, `after a drag, ${JSON.stringify(after)}`).toBeLessThan(2e-5);
      await s.close();
    });
  });

  // -------------------------------------------------------------------------------------------
  // Layers
  // -------------------------------------------------------------------------------------------
  it("drags a layer by the way of the finger, as one change", { timeout: T }, async () => {
    const s = await openStage(name, { layers: ["stamp", "sig"] });
    const from = await s.at(372, 948);
    const to = await s.at(330, 640);
    await s.drag(line(from, to));
    const e = await s.lab((l) => l.events());
    expect(e.map((x) => x.type)).toEqual(["select", "layers"]);
    expect(layersOf(e)[0]?.reason).toBe("move");
    const l = find(layersOf(e)[0]?.layers ?? [], "stamp") as TextLayer;
    expect(Math.abs(l.cx - 330)).toBeLessThan(18);
    expect(Math.abs(l.cy - 640)).toBeLessThan(18);
    expect(l.w).toBe(176);
    await s.close();
  });

  it("turns and scales the selected layer with two fingers, and the page beside it", { timeout: T }, async () => {
    const s = await openStage(name, { layers: ["stamp"], state: { selected: "stamp" } });
    const [x, y] = await s.at(372, 948);
    // From a horizontal pair to one that is wider and turned by 45°.
    await s.pinch(
      [
        [x - 25, y],
        [x - 32, y - 32],
      ],
      [
        [x + 25, y],
        [x + 32, y + 32],
      ],
    );
    const e = layersOf(await s.lab((l) => l.events()));
    expect(e).toHaveLength(1);
    const l = find(e[0]?.layers ?? [], "stamp") as TextLayer;
    expect(l.w / 176).toBeCloseTo((32 * Math.SQRT2) / 25, 1);
    expect(l.rotation).toBeGreaterThan(20);
    expect(l.rotation).toBeLessThan(45);
    expect((await s.lab((l) => l.view())).fit).toBe(true);

    await s.pinch(
      [
        [180, 300],
        [120, 260],
      ],
      [
        [230, 300],
        [290, 340],
      ],
    );
    await s.rest();
    expect(await s.lab((l) => l.events())).toEqual([]);
    const v = await s.lab((l) => l.view());
    expect(v.s).toBeGreaterThan(0.38 * 2.5);
    await s.close();
  });

  it("scales with the corner and turns with the knob below", { timeout: T }, async () => {
    const s = await openStage(name, { layers: ["sig"], state: { selected: "sig" } });
    const h = (await s.lab((l) => l.handle("scale"))) as { x: number; y: number };
    await s.drag(line([h.x, h.y], [h.x - 24, h.y - 9]), { hold: 60 });
    let e = layersOf(await s.lab((l) => l.events()));
    expect(e.map((x) => x.reason)).toEqual(["resize"]);
    const small = find(e[0]?.layers ?? [], "sig") as TextLayer;
    expect(small.w).toBeLessThan(190);
    expect(small.w / small.h).toBeCloseTo(214 / 90, 2);

    const c = await s.at(small.cx, small.cy);
    const k = (await s.lab((l) => l.handle("rotate"))) as { x: number; y: number };
    const r = Math.hypot(k.x - c[0], k.y - c[1]);
    const a = Math.atan2(k.y - c[1], k.x - c[0]);
    await s.drag(
      Array.from({ length: 13 }, (_, i) => [c[0] + Math.cos(a + (i / 12) * 0.6) * r, c[1] + Math.sin(a + (i / 12) * 0.6) * r] as const),
      { hold: 60 },
    );
    e = layersOf(await s.lab((l) => l.events()));
    expect(e.map((x) => x.reason)).toEqual(["rotate"]);
    expect((find(e[0]?.layers ?? [], "sig") as TextLayer).rotation).toBeCloseTo(-3 + (0.6 * 180) / Math.PI, 0);
    await s.close();
  });

  it("selects, edits, copies, deletes and lets go with taps", { timeout: T }, async () => {
    const s = await openStage(name, { layers: ["t2", "sig"] });
    const text = await s.at(780, 1210);
    await s.tap(text);
    expect(await s.lab((l) => l.events())).toEqual([{ type: "select", id: "t2" }]);
    await s.rest();
    await s.tap(text);
    expect(await s.lab((l) => l.events())).toEqual([{ type: "edit-text", id: "t2" }]);

    const copy = (await s.lab((l) => l.handle("copy"))) as { x: number; y: number };
    await s.tap([copy.x, copy.y]);
    let e = await s.lab((l) => l.events());
    expect(layersOf(e)[0]?.reason).toBe("duplicate");
    expect(layersOf(e)[0]?.layers).toHaveLength(3);
    const made = e.find((x) => x.type === "select") as { id: string };
    expect(made.id).not.toBe("t2");
    await s.rest();

    const bin = (await s.lab((l) => l.handle("delete"))) as { x: number; y: number };
    await s.tap([bin.x, bin.y]);
    e = await s.lab((l) => l.events());
    expect(layersOf(e)[0]?.layers.map((l) => l.id).sort()).toEqual(["sig", "t2"]);

    await s.lab((l) => l.set({ selected: "sig" }));
    await s.tap(await s.at(300, 400));
    expect(await s.lab((l) => l.events())).toEqual([{ type: "select", id: null }]);
    await s.close();
  });

  it("reports a tap on the page, and a double tap only zooms", { timeout: T }, async () => {
    const s = await openStage(name, { layers: [] });
    const p = await s.at(400, 500);
    await s.tap(p);
    await s.rest();
    const e = await s.lab((l) => l.events());
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ type: "tap" });
    expect(Math.abs((e[0] as { x: number }).x - 400)).toBeLessThan(3);
    expect(Math.abs((e[0] as { y: number }).y - 500)).toBeLessThan(3);
    await s.tap(p);
    await s.wait(60);
    await s.tap(p);
    await s.rest();
    expect(await s.lab((l) => l.events())).toEqual([]);
    const v = await s.lab((l) => l.view());
    expect(v.s / 0.38).toBeCloseTo(2.5, 1);
    // The place under the finger stayed there.
    expect(v.x + 400 * v.s).toBeCloseTo(p[0], -1);
    await s.close();
  });

  it("with `place`, a tap that ends a selection is a tap on the page too", { timeout: T }, async () => {
    const s = await openStage(name, { layers: ["stamp"] });
    await s.lab((l) => l.set({ tool: { tool: "select", place: true }, selected: "stamp" }));
    await s.tap(await s.at(700, 300));
    await s.wait(450);
    const e = (await s.lab((l) => l.events())).filter((x) => x.type === "tap" || x.type === "select");
    expect(e.map((x) => x.type)).toEqual(["select", "tap"]);
    await s.close();
  });

  // -------------------------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------------------------
  it("draws, erases, and shows the same as the saved page", { timeout: T }, async () => {
    const s = await openStage(name, { layers: ["stamp"], state: { tool: { tool: "pen", color: "#12329B", width: 6 } } });
    // Below the text, where the paper is empty.
    await s.drag(line(await s.at(150, 1090), await s.at(800, 1096), 20));
    let e = layersOf(await s.lab((l) => l.events()));
    expect(e.map((x) => [x.reason, x.layers.length])).toEqual([["draw", 2]]);
    await s.drag(line(await s.at(150, 1130), await s.at(800, 1136), 20));
    await s.lab((l) => l.set({ tool: { tool: "marker", color: "#FFD60A", width: 30 } }));
    await s.drag(line(await s.at(120, 1200), await s.at(860, 1202), 20));
    e = layersOf(await s.lab((l) => l.events()));
    // All into one ink layer, stroke by stroke.
    const ink = e[e.length - 1]?.layers.find((l) => l.kind === "ink") as InkLayer;
    expect(ink.strokes.map((k) => k.tool)).toEqual(["pen", "pen", "marker"]);
    expect((await s.lab((l) => l.compare())).off).toBeLessThan(2e-5);
    expect((await s.lab((l) => l.color(560, 1196, 30, 10)))[2]).toBeLessThan(150);

    await s.lab((l) => l.set({ tool: { tool: "eraser", width: 40 } }));
    await s.drag(line(await s.at(480, 1060), await s.at(480, 1240), 10));
    await s.rest();
    e = layersOf(await s.lab((l) => l.events()));
    expect(e).toHaveLength(1);
    // Erased in the middle, still there beside it.
    const [gone, kept] = await s.lab(async (l) => [await l.color(472, 1080, 16, 140), await l.color(540, 1080, 16, 140)]);
    expect(Math.min(...(gone as number[]))).toBeGreaterThan(249);
    expect((kept as number[])[2]).toBeLessThan(235);
    const c = await s.lab((l) => l.compare());
    expect(c.off, JSON.stringify(c)).toBeLessThan(2e-5);
    // Rubbing where nothing is changes nothing.
    await s.drag(line(await s.at(200, 1280), await s.at(300, 1284), 6));
    expect(await s.lab((l) => l.events())).toEqual([]);
    await s.close();
  });

  it("takes a second finger for a pinch at the start of a stroke, and for a palm later", { timeout: T }, async () => {
    const s = await openStage(name, { layers: [], state: { tool: { tool: "pen", color: "#000000", width: 5 } } });
    await s.pinch(
      [
        [180, 300],
        [100, 240],
      ],
      [
        [240, 300],
        [320, 360],
      ],
    );
    await s.rest();
    expect(await s.lab((l) => l.events())).toEqual([]);
    expect((await s.lab((l) => l.view())).fit).toBe(false);
    await s.lab((l) => l.stage.fit(false));
    await s.rest();

    const a = { id: 0, x: 80, y: 300 };
    const palm = { id: 1, x: 330, y: 520 };
    await s.fingers("start", [a], a);
    for (let i = 1; i <= 40; i++) {
      await s.wait(10);
      await s.fingers("move", [{ ...a, x: 80 + i * 4 }], { ...a, x: 80 + i * 4 });
    }
    await s.fingers("start", [{ ...a, x: 240 }, palm], palm);
    for (let i = 1; i <= 10; i++) {
      await s.wait(10);
      await s.fingers("move", [{ ...a, x: 240 + i * 4 }, palm], { ...a, x: 240 + i * 4 });
    }
    if (name === "chrome") await s.fingers("end", [], a);
    else for (const f of [palm, { ...a, x: 280 }]) await s.fingers("end", [], f);
    const e = layersOf(await s.lab((l) => l.events()));
    expect(e).toHaveLength(1);
    const p = (e[0]?.layers[0] as InkLayer).strokes[0]?.points ?? [];
    expect((p[p.length - 3] as number) - (p[0] as number)).toBeGreaterThan(450);
    await s.close();
  });

  it("draws shapes and puts form marks where the finger taps", { timeout: T }, async () => {
    const s = await openStage(name, { layers: [], state: { tool: { tool: "shape", shape: "rect", stroke: "#E5484D", strokeWidth: 4, fill: null } } });
    await s.drag(line(await s.at(120, 800), await s.at(500, 900)), { hold: 40 });
    let e = await s.lab((l) => l.events());
    expect(e.map((x) => x.type)).toEqual(["layers", "select"]);
    const r = layersOf(e)[0]?.layers[0] as TextLayer;
    expect(Math.abs(r.w - 380)).toBeLessThan(20);
    expect(Math.abs(r.h - 100)).toBeLessThan(20);
    await s.lab((l) => l.set({ selected: null, tool: { tool: "shape", shape: "check", stroke: "#0A7A4B", strokeWidth: 5, fill: null } }));
    await s.tap(await s.at(533, 1034));
    await s.rest();
    await s.tap(await s.at(620, 1034));
    e = await s.lab((l) => l.events());
    expect(layersOf(e).map((x) => x.layers.length)).toEqual([2, 3]);
    const c = layersOf(e)[1]?.layers[2] as TextLayer;
    expect(Math.hypot(c.cx - 620, c.cy - 1034)).toBeLessThan(6);
    await s.close();
  });

  // -------------------------------------------------------------------------------------------
  // Mask, hotspots, comparison, insets
  // -------------------------------------------------------------------------------------------
  it("paints what should be erased, and draws and removes boxes", { timeout: T }, async () => {
    const s = await openStage(name, { layers: [], state: { tool: { tool: "mask-brush", width: 40 } } });
    const plain = await s.lab((l) => l.color(300, 660, 40, 20));
    await s.drag(line(await s.at(150, 670), await s.at(600, 670)));
    await s.rest();
    const veiled = await s.lab((l) => l.color(300, 660, 40, 20));
    // The accent (blue) lies over it.
    expect((plain[0] as number) - (veiled[0] as number)).toBeGreaterThan(50);
    await s.lab((l) => l.set({ tool: { tool: "mask-box" } }));
    await s.drag(line(await s.at(150, 1150), await s.at(500, 1280)));
    let m = await s.lab((l) => l.state().mask);
    expect(m?.strokes).toHaveLength(1);
    expect(m?.boxes).toHaveLength(1);
    expect(Math.abs((m?.boxes[0]?.[2] as number) - 350)).toBeLessThan(6);
    // The cross at its first corner.
    await s.tap(await s.at(m?.boxes[0]?.[0] as number, m?.boxes[0]?.[1] as number));
    m = await s.lab((l) => l.state().mask);
    expect(m?.boxes).toHaveLength(0);
    await s.close();
  });

  it.each([false, true])("erases what was veiled, and shows the new page without the old one flashing up (GPU that forgets: %s)", { timeout: T }, async (careful) => {
    // Red paper, a green stamp-sized block on it as a layer; the "erased" page is white.
    const s = await openStage(name, { layers: [], state: { tool: { tool: "mask-brush", width: 60 } } }, { careful });
    await s.lab(async (l) => {
      l.set({ image: { ...l.state().image, uri: await l.paper("#E03020") } });
      await new Promise((r) => setTimeout(r, 500));
      (window as unknown as { plain: Uint8ClampedArray }).plain = l.pixels();
      l.events();
    });
    await s.drag(line(await s.at(200, 500), await s.at(700, 560)));
    await s.lab((l) => l.set({ tool: { tool: "mask-box" } }));
    await s.drag(line(await s.at(300, 900), await s.at(700, 1000)));
    await s.lab((l) => l.set({ tool: { tool: "pan" } }));
    await s.rest();
    // The brush is as wide as it says: 60 units, so 30 to each side of the finger.
    const beside = await s.lab(async (l) => [await l.color(446, 553, 3, 3), await l.color(445, 565, 3, 3)]);
    expect(beside[0]?.[2]).toBeGreaterThan(90);
    expect(beside[1]).toEqual([224, 48, 32]);
    // The engine gets the same area that is veiled on the screen (outlines of boxes apart).
    expect(await s.lab((l) => l.veil((window as unknown as { plain: Uint8ClampedArray }).plain))).toBeLessThan(0.004);

    const film = await s.lab(async (l) => {
      const uri = await l.paper("#FFFFFF");
      const block = { id: "b", kind: "shape" as const, shape: "rect" as const, stroke: null, strokeWidth: 0, fill: "#00A040", cx: 500, cy: 1200, w: 200, h: 100, rotation: 0 };
      l.set({ layers: [block] });
      await new Promise((r) => setTimeout(r, 100));
      const both = async (area: [number, number, number, number]): Promise<number[][]> => {
        const before = l.state();
        const f = await l.film(area, () => l.set({ image: { ...before.image, uri }, mask: undefined, layers: [] }), 700);
        // And back again, as an undo would.
        l.set({ image: before.image, mask: before.mask, layers: before.layers });
        await new Promise((r) => setTimeout(r, 500));
        return f;
      };
      return { veil: await both([400, 920, 200, 60]), layer: await both([440, 1170, 120, 60]), events: l.events().map((e) => e.type) };
    });
    // From veiled red straight to white. The red paper has the least blue (32) of all colours here: less blue
    // than at the start means that it was seen without its veil, or without the layer that lay on it.
    const blue = (f: number[][]): number[] => f.map((c) => c[2] as number);
    expect(blue(film.veil)[0], `${film.veil[0]}`).toBeGreaterThan(100);
    expect(Math.min(...blue(film.veil))).toBeGreaterThan((blue(film.veil)[0] as number) - 6);
    expect(film.veil[film.veil.length - 1]).toEqual([255, 255, 255]);
    // It fades, the page doesn't jump.
    expect(blue(film.veil).filter((b) => b > (blue(film.veil)[0] as number) + 8 && b < 247).length).toBeGreaterThan(1);
    expect(film.layer[0]).toEqual([0, 160, 64]);
    expect(Math.min(...blue(film.layer))).toBeGreaterThan(58);
    expect(film.layer[film.layer.length - 1]).toEqual([255, 255, 255]);
    // Once per picture.
    expect(film.events.filter((t) => t === "ready")).toHaveLength(4);
    await s.close();
  });

  it("shows new layers at once when their page picture can't be read", { timeout: T }, async () => {
    const s = await openStage(name, { layers: [] });
    const e = await s.lab(async (l) => {
      const block = { id: "b", kind: "shape" as const, shape: "rect" as const, stroke: null, strokeWidth: 0, fill: "#00A040", cx: 500, cy: 1200, w: 200, h: 100, rotation: 0 };
      l.set({ image: { ...l.state().image, uri: "blob:nothing" }, layers: [block] });
      await new Promise((r) => setTimeout(r, 400));
      return l.events().map((x) => x.type);
    });
    expect(e).toEqual(["error"]);
    expect(await s.lab((l) => l.color(440, 1170, 120, 60))).toEqual([0, 160, 64]);
    await s.close();
  });

  it("knows what of the page is visible, for new layers", { timeout: T }, async () => {
    const s = await openStage(name, { layers: [] });
    expect(await s.lab((l) => l.stage.visible())).toEqual([0, 0, 1000, 1414.5]);
    await s.lab((l) => l.stage.zoomTo({ area: [500, 900, 300, 300] }, false));
    await s.rest();
    const [x, y, w, h] = await s.lab((l) => l.stage.visible());
    expect(x + w / 2).toBeCloseTo(650, -1);
    expect(y + h / 2).toBeCloseTo(1050, -1);
    expect(w).toBeGreaterThan(300);
    expect(w).toBeLessThan(400);
    // Between the bars: 800 px high, less 60 and 90.
    expect(h / w).toBeCloseTo((800 - 150) / 412, 1);
    await s.close();
  });

  it("answers taps on hotspots, also a little beside them", { timeout: T }, async () => {
    const s = await openStage(name, {
      layers: [],
      state: {
        tool: { tool: "hotspot" },
        hotspots: [
          { id: "a", look: "line", quad: [100, 218, 900, 218, 900, 250, 100, 250] },
          { id: "b", look: "line", quad: [100, 300, 900, 300, 900, 332, 100, 332] },
        ],
      },
    });
    await s.tap(await s.at(500, 316));
    await s.rest();
    await s.tap(await s.at(500, 205));
    await s.rest();
    const e = await s.lab((l) => l.events());
    expect(e).toEqual([
      { type: "hotspot", id: "b" },
      { type: "hotspot", id: "a" },
    ]);
    await s.close();
  });

  it("shows the page before the change on one side of a divider that can be dragged", { timeout: T }, async () => {
    const s = await openStage(name, { layers: [] });
    await s.lab(async (l) => {
      const c = document.createElement("canvas");
      c.width = 760;
      c.height = 1075;
      const g = c.getContext("2d") as CanvasRenderingContext2D;
      g.fillStyle = "#808000";
      g.fillRect(0, 0, 760, 1075);
      const uri = await new Promise<string>((r) => c.toBlob((b) => r(URL.createObjectURL(b as Blob))));
      l.set({ compare: { uri, mode: "split" } });
      await new Promise((r) => setTimeout(r, 300));
    });
    const olive = [128, 128, 0];
    expect(await s.lab((l) => l.color(100, 1300, 100, 20))).toEqual(olive);
    expect((await s.lab((l) => l.color(800, 1250, 60, 20)))[2]).toBeGreaterThan(240);
    const [x] = await s.at(500, 0);
    await s.drag(line([x, 420], [x + 150, 420]));
    expect(await s.lab((l) => l.color(800, 1250, 60, 20))).toEqual(olive);
    await s.close();
  });

  it("keeps the edited text above the keyboard and goes back after it", { timeout: T }, async () => {
    const s = await openStage(name, { layers: ["t2"], state: { selected: "t2" } });
    const before = await s.lab((l) => l.view());
    await s.lab((l) => l.set({ insets: { top: 60, right: 0, bottom: 420, left: 0 } }));
    await s.rest();
    const [, y] = await s.at(780, 1250);
    expect(y).toBeLessThan(800 - 420);
    expect((await s.lab((l) => l.view())).s).toBe(before.s);
    await s.lab((l) => l.set({ insets: { top: 60, right: 0, bottom: 90, left: 0 } }));
    await s.rest();
    expect(await s.lab((l) => l.view())).toEqual(before);
    await s.close();
  });

  it("doesn't animate when the system asks for calm", { timeout: T }, async () => {
    const s = await openStage(name, { layers: ["sig"] }, { calm: true });
    const p = await s.at(400, 500);
    await s.lab((l) => l.stage.zoomTo({ scale: 3 }));
    // One frame later it is there, and so are the handles.
    await s.wait(40);
    expect(await s.lab((l) => l.view().moving)).toBe(false);
    expect((await s.lab((l) => l.view().s)) / 0.38).toBeCloseTo(3, 1);
    expect(p[0]).toBeGreaterThan(0);
    await s.close();
  });
});
