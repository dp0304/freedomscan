import { describe, expect, it } from "vitest";
import { rotate } from "../src/basics.ts";
import { cleanCarbonForm, findMrz, passportDataPageQuad } from "../src/customs.ts";
import { dilateMask } from "../src/internal/binmorph.ts";
import { labelComponents } from "../src/internal/components.ts";
import type { Point, RgbaImage } from "../src/types.ts";
import { solid } from "./helpers.ts";
import { camera, carbonScene, cardScene, examScene, glyph, mrzScene, passportBookletScene, rotateSmall, stroke } from "./modes-synth.ts";
import { both, same } from "./native-pages.ts";

const log = (...a: unknown[]) => (globalThis as unknown as { console: { log: (...x: unknown[]) => void } }).console.log(...a);
const lumaAt = (img: RgbaImage, i: number) => 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
const crAt = (img: RgbaImage, i: number) => 0.5 * img.data[i * 4] - 0.418688 * img.data[i * 4 + 1] - 0.081312 * img.data[i * 4 + 2];
const chromaAt = (img: RgbaImage, i: number) => {
  const p = i * 4;
  return Math.max(img.data[p], img.data[p + 1], img.data[p + 2]) - Math.min(img.data[p], img.data[p + 1], img.data[p + 2]);
};

describe("findMrz", () => {
  for (const kind of ["TD1", "TD2", "TD3"] as const) {
    it(`${kind}: format, box and upright rotation in all four orientations`, () => {
      const { img, box } = mrzScene(kind, 1);
      const photo = camera(img, { seed: 2, noise: 3 });
      const m0 = findMrz(photo)!;
      expect(m0).not.toBeNull();
      expect(m0.format).toBe(kind);
      expect(m0.charsPerLine).toBe(kind === "TD1" ? 30 : kind === "TD2" ? 36 : 44);
      expect(m0.lines).toHaveLength(kind === "TD1" ? 3 : 2);
      expect(m0.rotation).toBe(0);
      expect(m0.upsideDown).toBe(false);
      expect(m0.confidence).toBeGreaterThan(0.6);
      expect(m0.pitch).toBeGreaterThan(27);
      expect(m0.pitch).toBeLessThan(33);
      // The box covers the characters and is not much larger.
      expect(m0.box.x).toBeLessThanOrEqual(box.x + 2);
      expect(m0.box.y).toBeLessThanOrEqual(box.y + 2);
      expect(m0.box.x + m0.box.width).toBeGreaterThanOrEqual(box.x + box.width - 2);
      expect(m0.box.y + m0.box.height).toBeGreaterThanOrEqual(box.y + box.height - 2);
      expect(m0.box.width * m0.box.height).toBeLessThan(1.8 * box.width * box.height);
      // `chars` is the tight character box (within ~ ⅓ of a character of the truth).
      const tol = 0.35 * m0.pitch;
      expect(Math.abs(m0.chars.x - box.x)).toBeLessThan(tol);
      expect(Math.abs(m0.chars.y - box.y)).toBeLessThan(tol);
      expect(Math.abs(m0.chars.x + m0.chars.width - (box.x + box.width))).toBeLessThan(tol);
      expect(Math.abs(m0.chars.y + m0.chars.height - (box.y + box.height))).toBeLessThan(tol);
      for (const rot of [90, 180, 270] as const) {
        const turned = rotate(photo, rot);
        const m = findMrz(turned)!;
        expect(m, `${kind} ${rot}`).not.toBeNull();
        expect(m.format).toBe(kind);
        expect(m.rotation).toBe(360 - rot);
        expect(m.upsideDown).toBe(rot === 180);
        // Applying the reported rotation makes it upright.
        const upright = findMrz(rotate(turned, m.rotation as 90 | 180 | 270))!;
        expect(upright.rotation).toBe(0);
      }
    });
  }

  it("deskews tilted photos (±8° searched) and reports the tilt", () => {
    const { img } = mrzScene("TD3", 3);
    for (const deg of [-5, 3]) {
      for (const flip of [false, true]) {
        let tilted = rotateSmall(camera(img, { seed: 5, noise: 3 }), deg);
        if (flip) tilted = rotate(tilted, 180);
        const m = findMrz(tilted)!;
        expect(m, `${deg}° ${flip}`).not.toBeNull();
        expect(m.format).toBe("TD3");
        expect(m.rotation).toBe(flip ? 180 : 0);
        expect(Math.abs(m.skew - deg)).toBeLessThan(0.6);
      }
    }
  });

  it("finds a document that fills only part of the frame", () => {
    const { img } = mrzScene("TD1", 4);
    const frame = solid(2400, 1800, [92, 80, 66]);
    for (let y = 0; y < img.height; y++) frame.data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + 500) * 2400 + 700) * 4);
    const m = findMrz(camera(frame, { seed: 6 }))!;
    expect(m?.format).toBe("TD1");
    expect(m.box.x).toBeGreaterThan(700);
    expect(m.box.y).toBeGreaterThan(500 + img.height / 2);
  });

  it("returns null for pages without an MRZ (card front, exam page, monospace digits)", () => {
    expect(findMrz(cardScene("front", 2))).toBeNull();
    expect(findMrz(camera(examScene(2).img, { seed: 1 }))).toBeNull();
    // Three lines of 30 monospace characters but no '<' fillers (e.g. a table of numbers).
    const block = solid(1100, 600, [240, 240, 236]);
    for (let l = 0; l < 3; l++) for (let c = 0; c < 30; c++) glyph(block, null, 60 + c * 30, 200 + l * 58, 24, 36, l * 100 + c, 3.2, [25, 25, 25]);
    expect(findMrz(block)).toBeNull();
    expect(findMrz(solid(800, 600, [250, 250, 250]))).toBeNull();
  });
});

describe("passportDataPageQuad", () => {
  // Corner error as a fraction of the data page diagonal.
  const err = (q: Point[], gt: Point[]) =>
    Math.max(...q.map((p, k) => Math.hypot(p.x - gt[k].x, p.y - gt[k].y))) / Math.hypot(gt[2].x - gt[0].x, gt[2].y - gt[0].y);
  const cases = {
    // An already-warped booklet (upright, no perspective) and the same turned upside down.
    warped: { width: 900, height: 1240, corners: [{ x: 6, y: 6 }, { x: 894, y: 6 }, { x: 894, y: 1234 }, { x: 6, y: 1234 }] },
    warped180: { width: 900, height: 1240, corners: [{ x: 894, y: 1234 }, { x: 6, y: 1234 }, { x: 6, y: 6 }, { x: 894, y: 6 }] },
    // Raw photos: tilted camera (top of the booklet ≈ 75 % as wide as the bottom), and turned 90°.
    photo: { width: 1600, height: 1200, corners: [{ x: 500, y: 100 }, { x: 1110, y: 125 }, { x: 1230, y: 1120 }, { x: 410, y: 1085 }] },
    photo90: { width: 1600, height: 1200, corners: [{ x: 1480, y: 260 }, { x: 1440, y: 1000 }, { x: 140, y: 1060 }, { x: 160, y: 200 }] },
  };
  for (const [name, c] of Object.entries(cases)) {
    it(`${name}: data page corners in document order, ≤ 1.5 % of the diagonal off`, () => {
      const sc = passportBookletScene({ ...c, seed: 2 });
      const img = camera(sc.img, { noise: 3, seed: 4 });
      const mrz = findMrz(img);
      expect(mrz?.format).toBe("TD3");
      const q = passportDataPageQuad(img, mrz!)!;
      const e = err(q, sc.page);
      log(`data page ${name}: rotation ${mrz!.rotation}, corner error ${(100 * e).toFixed(2)} % (MRZ geometry alone ${(100 * err(passportDataPageQuad(img, mrz!, { refine: false })!, sc.page)).toFixed(2)} %)`);
      expect(e).toBeLessThan(0.015);
    });
  }
  it("MRZ geometry alone is close on a flat page; null for TD1 / TD2; rejects junk", () => {
    const sc = passportBookletScene({ ...cases.warped, seed: 3 });
    const mrz = findMrz(sc.img)!;
    expect(err(passportDataPageQuad(sc.img, mrz, { refine: false })!, sc.page)).toBeLessThan(0.01);
    const td1 = mrzScene("TD1", 4).img;
    expect(passportDataPageQuad(td1, findMrz(td1)!)).toBeNull();
    expect(() => passportDataPageQuad(sc.img, {} as never)).toThrow();
  });
});

describe("the Rust version", () => {
  it.each(["TD1", "TD2", "TD3"] as const)("finds the lines of a %s where the TypeScript finds them", { timeout: 30_000 }, (kind) => {
    const photo = camera(mrzScene(kind, 5).img, { noise: 3, seed: 2 });
    const [ts, rust] = both(photo, (img) => [img, rotate(img, 90), rotate(img, 180), rotateSmall(img, 4.5)].map((img) => findMrz(img)));
    expect(ts.map((m) => m?.format)).toEqual([kind, kind, kind, kind]);
    same(ts, rust, kind);
  });
  it("and the page of a booklet", { timeout: 30_000 }, () => {
    const photo = camera(passportBookletScene({ width: 1600, height: 1200, corners: [{ x: 500, y: 100 }, { x: 1110, y: 125 }, { x: 1230, y: 1120 }, { x: 410, y: 1085 }], seed: 2 }).img, { noise: 3, seed: 4 });
    const [ts, rust] = both(photo, (img) => {
      const mrz = findMrz(img)!;
      return [mrz, passportDataPageQuad(img, mrz), passportDataPageQuad(img, mrz, { refine: false })];
    });
    same(ts, rust, "it");
  });
});

describe("cleanCarbonForm", () => {
  const scene = carbonScene(1);
  const photo = camera(scene.img, { tint: [1, 0.96, 0.88], level: 0.85, noise: 4, seed: 4 });
  const W = photo.width;
  const H = photo.height;
  const N = W * H;
  const ink = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (scene.gt.print[i] || scene.gt.carbon[i] || scene.gt.stamp[i]) ink[i] = 1;
  // Paper pixels: ≥ 3 px from any ink (blur halo excluded).
  const nearInk = new Uint8Array(N);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!ink[y * W + x]) continue;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < W && yy < H) nearInk[yy * W + xx] = 1;
        }
      }
    }
  }
  const carbonDarkness = (img: RgbaImage) => {
    const v: number[] = [];
    for (let i = 0; i < N; i++) if (scene.gt.carbon[i] >= 230 && !scene.gt.print[i]) v.push(255 - lumaAt(img, i));
    v.sort((a, b) => a - b);
    return v[v.length >> 1];
  };

  it("coloured paper → white, print black, faint carbon darkened, red seal kept", () => {
    const before = photo.data.slice();
    const out = cleanCarbonForm(photo);
    expect(out.width).toBe(W);
    expect(photo.data).toEqual(before);
    let paper = 0;
    let white = 0;
    let print = 0;
    let printN = 0;
    let stamp = 0;
    let red = 0;
    let colourful = 0;
    let other = 0;
    for (let i = 0; i < N; i++) {
      if (!nearInk[i]) {
        paper++;
        if (lumaAt(out, i) >= 240) white++;
      }
      if (scene.gt.print[i] >= 230 && !scene.gt.carbon[i] && !scene.gt.stamp[i]) {
        print += lumaAt(out, i);
        printN++;
      }
      if (scene.gt.stamp[i] >= 230) {
        stamp++;
        if (crAt(out, i) >= 20) red++;
      } else if (!nearInk[i] || scene.gt.print[i] || scene.gt.carbon[i]) {
        other++;
        if (chromaAt(out, i) > 12) colourful++;
      }
    }
    // Carbon in the (flat) scene vs paper: how faint it was.
    const flatCarbon = carbonDarkness(scene.img) - (255 - (0.299 * 245 + 0.587 * 211 + 0.114 * 218));
    const outCarbon = carbonDarkness(out);
    log(
      `cleanCarbonForm: paper→white ${((100 * white) / paper).toFixed(2)}%, print luma ${(print / printN).toFixed(0)}, carbon darkness ${flatCarbon.toFixed(0)} (vs paper) → ${outCarbon.toFixed(0)}, seal red ${((100 * red) / stamp).toFixed(1)}%, colour elsewhere ${((100 * colourful) / other).toFixed(3)}%`,
    );
    expect(white / paper).toBeGreaterThan(0.97);
    expect(print / printN).toBeLessThan(70);
    expect(outCarbon).toBeGreaterThan(110);
    expect(outCarbon).toBeGreaterThan(2.5 * flatCarbon);
    expect(red / stamp).toBeGreaterThan(0.9);
    expect(colourful / other).toBeLessThan(0.001);
  });

  it("keepStamps false → all gray; boostFaint false → plain contrast stretch", () => {
    const gray = cleanCarbonForm(photo, { keepStamps: false });
    let colourful = 0;
    let stamp = 0;
    for (let i = 0; i < N; i++) {
      if (scene.gt.stamp[i] < 230) continue;
      stamp++;
      if (chromaAt(gray, i) > 12) colourful++;
    }
    expect(colourful / stamp).toBeLessThan(0.01);
    const plain = cleanCarbonForm(photo, { boostFaint: false });
    const boosted = cleanCarbonForm(photo);
    expect(carbonDarkness(plain)).toBeLessThan(carbonDarkness(boosted) - 20);
  });

  it("no speckle under a strong shadow gradient; carbon in the shadow still boosted", () => {
    // A deep soft shadow over the lower right: the paper estimate lags behind its edge and the
    // shadowed paper is noisier once normalised (round 1 left hundreds of gray specks here).
    const shaded = camera(scene.img, {
      tint: [1, 0.95, 0.86],
      level: 0.9,
      noise: 3,
      seed: 7,
      shadow: { cx: 0.72, cy: 0.6, rx: 0.32, ry: 0.28, depth: 0.45 },
    });
    const out = cleanCarbonForm(shaded);
    // Paper ≥ ~1 mm (6 px) from any ink; isolated dark pieces smaller than 0.3 mm².
    const far = dilateMask(ink, W, H, 6);
    const dark = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (!far[i] && lumaAt(out, i) < 230) dark[i] = 1;
    const comps = labelComponents(dark, W, H, true);
    const pxPerMm = H / 297;
    let specks = 0;
    let speckPx = 0;
    for (let l = 1; l <= comps.count; l++) {
      speckPx += comps.area[l];
      if (comps.area[l] < 0.3 * pxPerMm * pxPerMm) specks++;
    }
    // Carbon under the shadow (right half, below 30 % of the height).
    const v: number[] = [];
    for (let i = 0; i < N; i++) {
      const x = i % W;
      if (scene.gt.carbon[i] >= 230 && !scene.gt.print[i] && x > 0.55 * W && i > 0.3 * N) v.push(255 - lumaAt(out, i));
    }
    v.sort((a, b) => a - b);
    const shadowCarbon = v[v.length >> 1];
    const visible = v.filter((t) => t >= 50).length / v.length;
    const flatCarbon = carbonDarkness(scene.img) - (255 - (0.299 * 245 + 0.587 * 211 + 0.114 * 218));
    log(
      `cleanCarbonForm (deep shadow): specks < 0.3 mm² ${specks} (${speckPx} px in paper areas), shadowed carbon ${flatCarbon.toFixed(0)} → ${shadowCarbon}, visible ${(100 * visible).toFixed(1)}%`,
    );
    expect(specks).toBeLessThanOrEqual(5);
    expect(speckPx).toBeLessThan(25);
    expect(shadowCarbon).toBeGreaterThan(110);
    expect(shadowCarbon).toBeGreaterThan(2.5 * flatCarbon);
    expect(visible).toBeGreaterThan(0.95);
  });

  // Three rows of the same faint figures: small and close together, right under a dark label with
  // creases that run from one to the other, and on their own.
  const faint = (() => {
    const w = 1240;
    const h = 1754;
    const page = solid(w, h, [244, 236, 200]);
    const carbon: [number, number, number] = [160, 156, 176];
    const dark: [number, number, number] = [34, 34, 38];
    const gt = [new Uint8Array(w * h), new Uint8Array(w * h), new Uint8Array(w * h)];
    const eight = (g: Uint8Array, x: number, y: number, cw: number, ch: number) => {
      const p = [0, 0.5, 1].map((t) => [{ x, y: y + t * ch }, { x: x + cw, y: y + t * ch }] as const);
      for (const [a, b] of p) stroke(page, g, a, b, 2, carbon);
      stroke(page, g, p[0][0], p[2][0], 2, carbon);
      stroke(page, g, p[0][1], p[2][1], 2, carbon);
    };
    for (let y = 200; y <= 1500; y += 100) stroke(page, null, { x: 80, y }, { x: 1160, y }, 2, dark);
    for (let x = 80; x <= 1160; x += 360) stroke(page, null, { x, y: 200 }, { x, y: 1500 }, 2, dark);
    for (let k = 0; k < 9; k++) stroke(page, null, { x: 116 + k * 30, y: 424 }, { x: 122 + k * 30, y: 450 }, 7, [120, 116, 130], 0.045);
    for (let k = 0; k < 12; k++) glyph(page, null, 108 + k * 18, 410, 15, 18, 40 + k, 3, dark);
    for (let k = 0; k < 24; k++) eight(gt[0], 100 + k * 10, 260, 7, 13);
    for (let k = 0; k < 10; k++) eight(gt[1], 112 + k * 26, 446, 16, 24);
    for (let k = 0; k < 10; k++) eight(gt[2], 832 + k * 26, 846, 16, 24);
    const out = cleanCarbonForm(camera(camera(page, { tint: [1, 1, 1], level: 1, noise: 0 }), { tint: [1, 0.98, 0.94], level: 0.8, noise: 3, seed: 9 }));
    /** Median darkness of a row's strokes, in the part `from`–`to` of its height. */
    const level = (row: number, top: number, high: number, from = 0, to = 1) => {
      const v: number[] = [];
      for (let y = Math.round(top + from * high); y <= Math.round(top + to * high); y++) {
        for (let x = 0; x < w; x++) if (gt[row][y * w + x] >= 230) v.push(255 - lumaAt(out, y * w + x));
      }
      return v.sort((a, b) => a - b)[v.length >> 1];
    };
    return { out, level, w };
  })();

  it("small figures in a row are writing, not a table rule", () => {
    // Their middles run together into long lines; toned as rules, by the depth of the print, they
    // were pale lines through the figures.
    const middle = faint.level(0, 260, 13, 0.45, 0.55);
    const alone = faint.level(2, 846, 24);
    log(`small figures: middles ${middle.toFixed(0)}, large ones ${alone.toFixed(0)}`);
    expect(middle).toBeGreaterThan(0.85 * alone);
  });

  it("faint words come out equally dark, under a dark label and on their own", () => {
    const under = faint.level(1, 446, 24);
    const alone = faint.level(2, 846, 24);
    log(`faint words: under a label ${under.toFixed(0)}, alone ${alone.toFixed(0)}`);
    expect(under).toBeGreaterThan(150);
    expect(Math.abs(under - alone)).toBeLessThan(0.12 * alone);
  });

  it("table rules keep a smooth edge", () => {
    // Beside a rule nothing is darker than the rule itself.
    let rough = 0;
    let seen = 0;
    for (let x = 460; x < 780; x++) {
      const at = (y: number) => 255 - lumaAt(faint.out, y * faint.w + x);
      for (const y of [600, 700, 1000, 1100]) {
        seen++;
        if (Math.max(at(y - 3), at(y + 3)) > 0.5 * at(y)) rough++;
      }
    }
    expect(rough / seen).toBeLessThan(0.01);
  });

  it("a clean white form stays clean", () => {
    const img = solid(900, 700, [250, 250, 248]);
    for (let c = 0; c < 20; c++) glyph(img, null, 80 + c * 30, 300, 24, 30, c, 2.5, [30, 30, 30]);
    const out = cleanCarbonForm(img);
    expect(lumaAt(out, 50 * 900 + 50)).toBeGreaterThanOrEqual(250);
    let dark = 0;
    for (let i = 0; i < 900 * 700; i++) if (lumaAt(out, i) < 100) dark++;
    expect(dark).toBeGreaterThan(500);
  });
});
