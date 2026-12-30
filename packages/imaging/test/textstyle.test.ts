import { describe, expect, it } from "vitest";
import { blendText, clearText, type Quad, type RgbaImage, textStyle } from "../src/index.ts";
import { both, same } from "./native-pages.ts";

/** Capitals drawn from bars, in cap heights: x0, y0 (up from the baseline), x1, y1. */
interface Face {
  cap: number;
  stem: number;
  hair: number;
  serif: boolean;
  slant: number;
}
type Bar = [number, number, number, number];
const WIDTH: Record<string, number> = { H: 0.74, E: 0.6, T: 0.64, L: 0.56, I: 0.2, F: 0.56, N: 0.74, " ": 0.3 };
/** Ideographs in a square of 1 (stem s, level strokes h): their strokes don't stand as high as those of their neighbours. */
const SQUARE: Record<string, (s: number, h: number) => Bar[]> = {
  工: (s, h) => [[0.06, 0.02, 0.94, 0.02 + h], [0.12, 0.92 - h, 0.88, 0.92], [0.5 - s / 2, 0.02, 0.5 + s / 2, 0.92]],
  王: (s, h) => [[0.06, 0.045, 0.94, 0.045 + h], [0.14, 0.48, 0.86, 0.48 + h], [0.1, 0.945 - h, 0.9, 0.945], [0.5 - s / 2, 0.045, 0.5 + s / 2, 0.945]],
  日: (s, h) => [[0.14, 0, 0.14 + s, 0.96], [0.86 - s, 0, 0.86, 0.96], [0.14, 0.96 - h, 0.86, 0.96], [0.14, 0.455, 0.86, 0.455 + h], [0.14, 0.03, 0.86, 0.03 + h]],
};

function barsOf(text: string, f: Face): { bars: Bar[]; width: number } {
  const s = f.stem / f.cap;
  const h = f.hair / f.cap;
  const bars: Bar[] = [];
  let x = 0;
  for (const c of text) {
    if (SQUARE[c]) {
      bars.push(...SQUARE[c](s, h).map(([a, b, d, e]): Bar => [x + a, b, x + d, e]));
      x += 1;
      continue;
    }
    const w = WIDTH[c];
    const mid: Bar = [x, 0.5 - h / 2, x + 0.88 * w, 0.5 + h / 2];
    const stems = c === "T" ? [x + w / 2 - s / 2] : c === "I" ? [x + (w - s) / 2] : c === "H" || c === "N" ? [x, x + w - s] : c === " " ? [] : [x];
    for (const a of stems) {
      bars.push([a, 0, a + s, 1]);
      if (f.serif) bars.push([a - 0.7 * s, 0, a + 1.7 * s, h], [a - 0.7 * s, 1 - h, a + 1.7 * s, 1]);
    }
    if (c === "H") bars.push([x, 0.5 - h / 2, x + w, 0.5 + h / 2]);
    if (c === "N") bars.push([x, 1 - h, x + w, 1]);
    if (c === "E") bars.push([x, 0, x + w, h], mid, [x, 1 - h, x + w, 1]);
    if (c === "F") bars.push(mid, [x, 1 - h, x + w, 1]);
    if (c === "L") bars.push([x, 0, x + w, h]);
    if (c === "T") bars.push([x, 1 - h, x + w, 1]);
    x += w + 0.24;
  }
  return { bars, width: SQUARE[text.at(-1)!] ? x : x - 0.24 };
}

/** Coverage of a line with its baseline starting at (x, y), turned clockwise by `angle` degrees. */
function draw(out: Float32Array, W: number, H: number, text: string, f: Face, x: number, y: number, angle: number): void {
  const { bars, width } = barsOf(text, f);
  const c = Math.cos((angle * Math.PI) / 180);
  const s = Math.sin((angle * Math.PI) / 180);
  const t = Math.tan((f.slant * Math.PI) / 180);
  const reach = f.cap * (width + 1);
  for (let j = Math.max(0, Math.floor(y - reach * Math.abs(s) - 2 * f.cap)); j < Math.min(H, y + reach * Math.abs(s) + 2 * f.cap); j++) {
    for (let i = Math.max(0, Math.floor(x - 2 * f.cap)); i < Math.min(W, x + reach + f.cap); i++) {
      let n = 0;
      for (let q = 0; q < 16; q++) {
        const dx = i + ((q & 3) + 0.5) / 4 - x;
        const dy = j + ((q >> 2) + 0.5) / 4 - y;
        const v = -(dy * c - dx * s) / f.cap;
        const u = (dx * c + dy * s) / f.cap - v * t;
        if (bars.some((b) => u >= b[0] && u < b[2] && v >= b[1] && v < b[3])) n++;
      }
      out[j * W + i] = Math.max(out[j * W + i], n / 16);
    }
  }
}

function blurred(p: Float32Array, W: number, H: number, sigma: number): Float32Array {
  const r = Math.ceil(3 * sigma);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const pass = (src: Float32Array, dx: number, dy: number): Float32Array =>
    src.map((_, i) => {
      const x = i % W;
      const y = (i - x) / W;
      let v = 0;
      for (let d = -r; d <= r; d++) v += k[d + r] * src[Math.min(H - 1, Math.max(0, y + d * dy)) * W + Math.min(W - 1, Math.max(0, x + d * dx))];
      return v / sum;
    });
  return pass(pass(p, 1, 0), 0, 1);
}

/** A page with ink of this coverage: shaded paper, grain. */
function page(cover: Float32Array, W: number, H: number, paper: number[], ink: number[], noise: number): RgbaImage {
  const data = new Uint8ClampedArray(4 * W * H);
  let seed = 11;
  const random = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return ((seed >>> 8) & 0xffff) / 65536;
  };
  for (let i = 0; i < W * H; i++) {
    const light = 1 - (0.12 * (i % W)) / W - (0.1 * i) / (W * H);
    const grain = noise * (random() + random() + random() - 1.5) * 2;
    for (let k = 0; k < 3; k++) data[4 * i + k] = (paper[k] + (ink[k] - paper[k]) * cover[i]) * light + grain;
    data[4 * i + 3] = 255;
  }
  return { width: W, height: H, data };
}

const W = 760;
const H = 260;

describe("text style", () => {
  it("reads typeface, size, weight, slant, colour, baseline and focus of a line", () => {
    const cases = [
      { face: { cap: 24, stem: 3.1, hair: 2.7, serif: false, slant: 0 }, angle: 0, sigma: 0.7, ink: [28, 30, 34], paper: [244, 242, 236], family: "sans", weight: [400, 400], inverse: false },
      { face: { cap: 30, stem: 6.2, hair: 1.6, serif: true, slant: 0 }, angle: 1.4, sigma: 1.1, ink: [185, 38, 42], paper: [240, 234, 214], family: "serif", weight: [600, 800], inverse: false },
      { face: { cap: 18, stem: 2.3, hair: 2, serif: false, slant: 12 }, angle: 0, sigma: 0.9, ink: [30, 60, 160], paper: [250, 250, 250], family: "sans", weight: [300, 500], inverse: false },
      { face: { cap: 26, stem: 3.4, hair: 3, serif: false, slant: 0 }, angle: 0, sigma: 0.8, ink: [245, 245, 245], paper: [38, 72, 130], family: "sans", weight: [400, 500], inverse: true },
    ];
    for (const c of cases) {
      const text = "THE FELT HILL FILE";
      const cover = new Float32Array(W * H);
      draw(cover, W, H, text, c.face, 60.4, 120.3, c.angle);
      const img = page(blurred(cover, W, H, c.sigma), W, H, c.paper, c.ink, 1.5);
      const width = c.face.cap * barsOf(text, c.face).width;
      const drop = width * Math.sin((c.angle * Math.PI) / 180);
      const style = textStyle(img, { x: 58, y: 118 - c.face.cap, width: width + 10, height: c.face.cap + 5 + drop });
      expect(style, c.family).not.toBeNull();
      const s = style!;
      expect(s.family).toBe(c.family);
      expect(s.script).toBe("latin");
      expect(Math.abs(s.capHeight / c.face.cap - 1)).toBeLessThan(0.05);
      expect(Math.abs(s.stroke / c.face.stem - 1)).toBeLessThan(0.12);
      expect(s.weight).toBeGreaterThanOrEqual(c.weight[0]);
      expect(s.weight).toBeLessThanOrEqual(c.weight[1]);
      expect(Math.abs(s.slant - c.face.slant)).toBeLessThan(1.5);
      expect(s.italic).toBe(c.face.slant > 0);
      expect(Math.abs(s.angle - c.angle)).toBeLessThan(0.15);
      expect(Math.abs(s.baseline.y - 120.3)).toBeLessThan(0.7);
      expect(Math.abs(s.blur - c.sigma)).toBeLessThan(0.3);
      // colours as the camera saw them: ink and paper under the same light (thin soft strokes may be
      // thinner and darker, or broader and paler: less certain)
      const light = s.paper[0] / c.paper[0];
      for (let k = 0; k < 3; k++) expect(Math.abs(s.color[k] - c.ink[k] * light)).toBeLessThan(c.sigma / c.face.stem > 0.35 ? 28 : 10);
    }
    // (nothing there)
    expect(textStyle(page(new Float32Array(W * H), W, H, [240, 238, 230], [0, 0, 0], 1.5), { x: 60, y: 90, width: 300, height: 30 })).toBeNull();
  });

  it("takes a few upright ideographs for upright, and finds the tilt of a line of them", () => {
    const face: Face = { cap: 40, stem: 4, hair: 3, serif: false, slant: 0 };
    const angle = (text: string, tilt: number): number => {
      const cover = new Float32Array(W * H);
      draw(cover, W, H, text, face, 60.4, 120.3, tilt);
      const drop = 40 * text.length * Math.sin((tilt * Math.PI) / 180);
      const y = 120.3 + drop / 2;
      const quad: Quad = [{ x: 60, y: y - 40 }, { x: 60 + 40 * text.length, y: y - 40 }, { x: 60 + 40 * text.length, y: y + 1 }, { x: 60, y: y + 1 }];
      return textStyle(page(blurred(cover, W, H, 0.8), W, H, [244, 242, 236], [28, 30, 34], 1.5), quad, { text })!.angle;
    };
    // (the level strokes of neighbours, a hair apart, were followed as one that rises or falls)
    for (const text of ["工王", "王工", "日工王", "王工日", "工日王工"]) expect(Math.abs(angle(text, 0)), text).toBeLessThan(0.15);
    for (const tilt of [-1, 1]) expect(Math.abs(angle("工王日工王日工王", tilt) - tilt)).toBeLessThan(0.3);
  });

  it("knows how high small letters stand", () => {
    const face: Face = { cap: 24, stem: 3.1, hair: 2.7, serif: false, slant: 0 };
    const small: Face = { ...face, cap: 0.73 * 24 };
    const size = (text: string, dot: boolean): number => {
      const cover = new Float32Array(W * H);
      draw(cover, W, H, "HH HHH", small, 60.4, 120.3, 0);
      const width = small.cap * barsOf("HH HHH", small).width;
      // An "i" reaches up to its dot.
      if (dot) draw(cover, W, H, "I", face, 60.4 + width + 6, 120.3, 0);
      return textStyle(page(blurred(cover, W, H, 0.8), W, H, [244, 242, 236], [28, 30, 34], 1.5), { x: 58, y: 90, width: width + 24, height: 36 }, { text })!.capHeight;
    };
    expect(Math.abs(size("nu nan", false) / 24 - 1)).toBeLessThan(0.06);
    expect(Math.abs(size("nu nuni", true) / 24 - 1)).toBeLessThan(0.06);
    expect(Math.abs(size("nu nuñi", true) / 24 - 1)).toBeLessThan(0.06);
  });

  it("clears a word and sets text that looks like the rest of the line", () => {
    const face: Face = { cap: 24, stem: 3.2, hair: 2.8, serif: false, slant: 0 };
    const sigma = 1;
    const paper = [238, 233, 218];
    const ink = [30, 32, 40];
    const words = new Float32Array(W * H);
    draw(words, W, H, "THE HILL", face, 60, 120, 0);
    const alone = words.slice();
    draw(words, W, H, "FELT FINE", face, 300, 120, 0); // the neighbour
    const img = page(blurred(words, W, H, sigma), W, H, paper, ink, 1.5);
    const box = { x: 56, y: 92, width: 8 + face.cap * barsOf("THE HILL", face).width, height: 32 };
    const clean = page(blurred(words.map((v, i) => v - alone[i]), W, H, sigma), W, H, paper, ink, 1.5);
    const error = (a: RgbaImage, b: RgbaImage): number => {
      let e = 0;
      for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) e += Math.abs(a.data[4 * (y * W + x) + 1] - b.data[4 * (y * W + x) + 1]);
      return e / (box.width * box.height);
    };
    const style = textStyle(img, box)!;
    const cleared = clearText(img, box);
    expect(error(img, clean)).toBeGreaterThan(20);
    expect(error(cleared, clean)).toBeLessThan(2.6); // (grain against other grain)
    const quad: Quad = [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y }, { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }];
    expect(error(clearText(img, [quad]), clean)).toBeLessThan(2.6);
    // the same letters, drawn by an "app" on a transparent canvas of their own
    const layer: RgbaImage = { width: 320, height: 60, data: new Uint8ClampedArray(4 * 320 * 60) };
    const drawn = new Float32Array(320 * 60);
    draw(drawn, 320, 60, "THE HILL", face, 20, 40, 0);
    for (let i = 0; i < drawn.length; i++) layer.data.set([...style.color, 255 * drawn[i]], 4 * i);
    const done = blendText(cleared, layer, style, { x: 40, y: 80 });
    expect(error(done, img)).toBeLessThan(4);
    // without the style it would show: too crisp
    expect(error(blendText(cleared, layer, { ...style, blur: 0 }, { x: 40, y: 80 }), img)).toBeGreaterThan(1.4 * error(done, img));
    // the neighbour has not been touched
    for (let y = 80; y < 130; y++) for (let x = 296; x < 560; x++) expect(done.data[4 * (y * W + x)]).toBe(img.data[4 * (y * W + x)]);
  });

  it("reads and clears the same in Rust", { timeout: 30_000 }, () => {
    const faces: [Face, number, number[], number[]][] = [
      [{ cap: 24, stem: 3.1, hair: 2.7, serif: false, slant: 0 }, 0, [28, 30, 34], [244, 242, 236]],
      [{ cap: 30, stem: 6.2, hair: 1.6, serif: true, slant: 0 }, 1.4, [185, 38, 42], [240, 234, 214]],
      [{ cap: 26, stem: 3.4, hair: 3, serif: false, slant: 12 }, 0, [245, 245, 245], [38, 72, 130]],
    ];
    for (const [face, angle, ink, paper] of faces) {
      const text = "THE FELT HILL FILE";
      const cover = new Float32Array(W * H);
      draw(cover, W, H, text, face, 60.4, 120.3, angle);
      const width = face.cap * barsOf(text, face).width;
      const box = { x: 58, y: 118 - face.cap, width: width + 10, height: face.cap + 5 + width * Math.sin((angle * Math.PI) / 180) };
      const [ts, rust] = both(page(blurred(cover, W, H, 0.8), W, H, paper, ink, 1.5), (img) => [textStyle(img, box), textStyle(img, box, { text }), clearText(img, box)]);
      expect(ts[0]).not.toBeNull();
      same(ts, rust, face.serif ? "serif" : "sans");
    }
  });
});
