import { describe, expect, it } from "vitest";
import { type Blank, blankAt, formPage, isAnswer, isFormLayer, layersFor, signatureFor, valueOf, widthOf, withValue } from "../src/forms.ts";
import { layerBounds } from "../src/index.ts";
import type { ImageLayer, Layer, ShapeLayer, TextLayer } from "../src/types.ts";

const INK = { color: "#1a3fbf" };
/** An A4 page with print of about 3.5 mm. */
const PAGE = formPage(1654, 2339, 0.0117);
const LINE = 0.028;

const blank = (name: string, box: [number, number, number, number], more: Partial<Blank> = {}): Blank => ({ name, kind: "text", page: 1, box, parts: [{ box, base: box[3] - 0.004 }], look: "line", ...more });
const text = (l: Layer | undefined): TextLayer => l as TextLayer;

describe("a value on its line", () => {
  const name = blank("p1f0", [0.2, 0.1, 0.5, 0.1 + LINE]);

  it("stands on the line, in the size of the page", () => {
    const [l] = layersFor(name, "王小明", INK, PAGE);
    expect(l).toMatchObject({ id: "form:f0", kind: "text", text: "王小明", color: INK.color, size: PAGE.size });
    const t = text(l);
    // The foot of the letters is on the line, and they start inside the blank.
    expect(t.cy + 0.38 * t.size).toBeCloseTo((0.1 + LINE - 0.004) * PAGE.high, 0);
    expect(t.cx - t.w / 2).toBeGreaterThan(200);
    expect(t.cx - t.w / 2).toBeLessThan(212);
  });

  it("gets smaller where it does not fit, and never too small to read", () => {
    const small = text(layersFor(name, "106臺北市大安區和平東路一段10號5樓之3", INK, PAGE)[0]);
    expect(small.size).toBeLessThan(PAGE.size);
    expect(widthOf(small.text) * small.size).toBeLessThanOrEqual(301);
    expect(text(layersFor(name, "很長".repeat(60), INK, PAGE)[0]).size).toBeGreaterThanOrEqual(12);
  });

  it("a date with ones in it fits as well: digits are all equally wide", () => {
    // What a phone's font needs for it: five characters of 1 em and seven digits of 0.5615 em.
    const l = text(layersFor(name, "民國111年11月11日", INK, formPage(1654, 2339, 0.03))[0]);
    expect((5 + 7 * 0.5615) * l.size).toBeLessThanOrEqual(300);
  });

  it("and in a browser, which leaves room between characters and figures", () => {
    // Measured in Chrome on a Mac: figures of 0.62 em, and 0.125 em at each of the six borders.
    const short = blank("p1f1", [0.517, 0.1, 0.7, 0.1 + LINE]);
    const l = text(layersFor(short, "民國115年12月25日", INK, formPage(1654, 2339, 0.03))[0]);
    expect(l.cx - l.w / 2 + (5 + 7 * 0.62 + 6 * 0.125) * l.size).toBeLessThanOrEqual(700);
  });

  it("is read from the page again", () => {
    for (const v of ["王小明", "10, rue de la Paix", ""]) expect(valueOf(name, layersFor(name, v, INK, PAGE))).toBe(v);
  });

  it("does not depend on the number of the page", () => {
    const layers = layersFor(name, "王小明", INK, PAGE);
    expect(valueOf({ ...name, name: "p3f0" }, layers)).toBe("王小明");
    expect(isFormLayer(layers[0]!.id)).toBe(true);
    // Eleven is not one.
    expect(valueOf({ ...name, name: "p1f01" }, layers)).toBe("");
  });
});

describe("cells, dates and lines", () => {
  it("puts one character into each cell", () => {
    const id = blank("p1f1", [0.3, 0.2, 0.7, 0.225], { cells: true, maxLength: 10, look: "cells", parts: [{ box: [0.3, 0.2, 0.7, 0.225], base: 0.222, cells: 10 }] });
    const l = text(layersFor(id, "A123 456 789", INK, PAGE)[0]);
    const pitch = 40;
    expect(l).toMatchObject({ role: "cell", text: "A123456789" });
    expect(l.size * (1 + l.letterSpacing!)).toBeCloseTo(pitch, 1);
    expect(l.cx - l.w / 2).toBeCloseTo(300, 1);
    expect(l.size).toBeLessThan(pitch);
  });

  it("goes on in the next group of cells", () => {
    const code = blank("p1f2", [0.3, 0.2, 0.6, 0.22], { cells: true, maxLength: 5, look: "cells", parts: [{ box: [0.3, 0.2, 0.42, 0.22], base: 0.218, cells: 3 }, { box: [0.5, 0.2, 0.58, 0.22], base: 0.218, cells: 2 }] });
    const layers = layersFor(code, "10601", INK, PAGE);
    expect(layers.map((l) => [l.id, text(l).text])).toEqual([["form:f2:0", "106"], ["form:f2:1", "01"]]);
    expect(valueOf(code, layers)).toBe("10601");
  });

  it("writes year, month and day before their characters", () => {
    const born = blank("p1f3", [0.2, 0.3, 0.6, 0.325], { units: ["year", "month", "day"], parts: [{ box: [0.25, 0.3, 0.32, 0.325], base: 0.32, unit: "year" }, { box: [0.36, 0.3, 0.41, 0.325], base: 0.32, unit: "month" }, { box: [0.45, 0.3, 0.5, 0.325], base: 0.32, unit: "day" }] });
    const layers = layersFor(born, ["79", "1", "5"], INK, PAGE);
    expect(layers.map((l) => text(l).text)).toEqual(["79", "1", "5"]);
    expect(layers.map((l) => Math.round(text(l).cx))).toEqual([285, 385, 475]);
    expect(valueOf(born, layers)).toEqual(["79", "1", "5"]);
  });

  it("uses the lines the form has, the first one behind its label", () => {
    const why = blank("p1f4", [0.1, 0.4, 0.9, 0.49], { multiline: true, look: "room", parts: [{ box: [0.3, 0.4, 0.9, 0.43], base: 0.426 }, { box: [0.1, 0.43, 0.9, 0.46], base: 0.456 }, { box: [0.1, 0.46, 0.9, 0.49], base: 0.486 }] });
    const l = text(layersFor(why, "I would like to change the date of my appointment because I am travelling", INK, PAGE)[0]);
    const pitch = 0.03 * PAGE.high;
    expect(l.wrap).toBe(true);
    expect(l.size * l.lineHeight!).toBeCloseTo(pitch, 0);
    // The first row starts behind the label.
    expect(/^\u3000{8,14}I would/.test(l.text)).toBe(true);
    expect(valueOf(why, [l])).toBe("I would like to change the date of my appointment because I am travelling");
  });
});

describe("boxes and signatures", () => {
  const male = blank("p1f5", [0.3, 0.5, 0.315, 0.511], { kind: "checkbox", group: "g1", look: "tick" });
  const female = blank("p1f6", [0.4, 0.5, 0.415, 0.511], { kind: "checkbox", group: "g1", look: "tick" });
  const news = blank("p1f7", [0.1, 0.6, 0.115, 0.611], { kind: "checkbox", look: "tick" });

  it("ticks one of the boxes that answer a question", () => {
    const all = [male, female, news];
    let layers: Layer[] = withValue([], news, true, INK, PAGE, all);
    layers = withValue(layers, male, true, INK, PAGE, all);
    layers = withValue(layers, female, true, INK, PAGE, all);
    expect(all.map((b) => valueOf(b, layers))).toEqual([false, true, true]);
    layers = withValue(layers, female, false, INK, PAGE, all);
    expect(all.map((b) => valueOf(b, layers))).toEqual([false, false, true]);
    const [mark] = layersFor(male, true, INK, PAGE) as ShapeLayer[];
    expect(mark).toMatchObject({ kind: "shape", shape: "check", fill: null });
    // In its box, and large enough to be seen.
    expect(Math.abs(mark!.cx - 307.5)).toBeLessThan(4);
    expect(mark!.w).toBeGreaterThan(14);
  });

  it("signs on the line", () => {
    const sign = blank("p1f8", [0.6, 0.8, 0.9, 0.83], { kind: "signature" });
    const l: ImageLayer = signatureFor(sign, { id: "signature-1", width: 900, height: 300 }, "#111111", PAGE);
    expect(l).toMatchObject({ id: "form:f8", role: "signature", asset: "signature-1" });
    expect(l.w / l.h).toBeCloseTo(3, 1);
    expect(l.cx - l.w / 2).toBeGreaterThan(598);
    expect(l.cx + l.w / 2).toBeLessThan(902);
    expect(valueOf(sign, [l])).toBe(true);
  });

  it("finds the blank under a finger", () => {
    const all = [male, female, news];
    expect(blankAt(all, 307, 0.505 * PAGE.high, PAGE.high)?.name).toBe("p1f5");
    expect(blankAt(all, 330, 0.505 * PAGE.high, PAGE.high)?.name).toBe("p1f5");
    expect(blankAt(all, 600, 0.9 * PAGE.high, PAGE.high)).toBeNull();
  });
});

describe("what a finger changed", () => {
  const name = blank("p1f0", [0.2, 0.1, 0.5, 0.1 + LINE]);
  it("stays while the words change", () => {
    const [l] = layersFor(name, "王小明", INK, PAGE) as TextLayer[];
    const pushed = { ...l!, cx: l!.cx + 40, cy: l!.cy - 12 };
    const next = text(withValue([pushed], name, "王大明", INK, PAGE)[0]);
    expect(next).toMatchObject({ text: "王大明", cx: pushed.cx, cy: pushed.cy });
  });
  it("and what nobody moved is laid out again", () => {
    const [l] = layersFor(name, "王小明", INK, PAGE) as TextLayer[];
    // The painter measures the words by itself: another width, the same corner.
    const settled = { ...l!, w: l!.w + 6, cx: l!.cx + 3 };
    const long = "很長很長很長很長很長很長很長很長很長很長";
    const next = text(withValue([settled], name, long, INK, PAGE)[0]);
    expect(next.size).toBeLessThan(l!.size);
    expect(withValue([settled], name, "", INK, PAGE)).toEqual([]);
  });
  it("the bounds of what is placed lie on the page", () => {
    const edge = blank("p1f9", [0.9, 0.98, 0.99, 0.999]);
    const b = layerBounds(layersFor(edge, "一二三四五六七八九十", INK, PAGE)[0]!, { high: PAGE.high })!;
    expect(b.x + b.w).toBeLessThanOrEqual(1001);
    expect(b.y + b.h).toBeLessThanOrEqual(PAGE.high + 8);
  });
});

it("a signature in a field for text stays on the page", () => {
  expect(isAnswer({ id: "form:x2", kind: "text" })).toBe(true);
  expect(isAnswer({ id: "form:x2", kind: "image" })).toBe(false);
  // Found on the page, not in the file.
  expect(isAnswer({ id: "form:f2", kind: "text" })).toBe(false);
  expect(isAnswer({ id: "t1", kind: "text" })).toBe(false);
});
