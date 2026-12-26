import { describe, expect, it } from "vitest";
import { classifyCardSide, DOCUMENT_SIZES_MM, isIdCard, layoutCopies, orderCardSides } from "../src/copies.ts";
import { computeIdCardLayout, layoutIdCard, type TextRenderer } from "../src/idcard.ts";
import type { RgbaImage } from "../src/types.ts";
import { now, pixel, solid } from "./helpers.ts";
import { camera, cardScene } from "./modes-synth.ts";

const pxAt = (mm: number, dpi: number) => Math.floor((mm * dpi) / 25.4);
const card = (w = 1012, h = 638, rgb: [number, number, number] = [200, 60, 50]) => solid(w, h, rgb);

const renderText: TextRenderer = (text, sizePx) => {
  const w = Math.max(4, Math.round(text.length * sizePx * 0.6));
  const h = Math.max(4, Math.round(sizePx * 1.2));
  const img: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = Math.round(h * 0.2); y < Math.round(h * 0.85); y++) {
    for (let x = 0; x < w; x++) if (Math.floor(x / Math.max(1, sizePx * 0.3)) % 2 === 0) img.data[(y * w + x) * 4 + 3] = 255;
  }
  return img;
};

const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("document size registry", () => {
  it("has the ISO / ICAO sizes, each with a source and a verified flag", () => {
    expect(DOCUMENT_SIZES_MM.id1).toMatchObject({ widthMm: 85.6, heightMm: 53.98, verified: true });
    expect(DOCUMENT_SIZES_MM.id2).toMatchObject({ widthMm: 105, heightMm: 74, verified: true });
    expect(DOCUMENT_SIZES_MM.passport).toMatchObject({ widthMm: 125, heightMm: 88, verified: true });
    expect(DOCUMENT_SIZES_MM.cn_id_card).toMatchObject({ widthMm: 85.6, heightMm: 53.98 });
    expect(DOCUMENT_SIZES_MM.a4).toMatchObject({ widthMm: 210, heightMm: 297, verified: true });
    for (const [id, s] of Object.entries(DOCUMENT_SIZES_MM)) {
      expect(s.widthMm, id).toBeGreaterThan(0);
      expect(s.heightMm, id).toBeGreaterThan(0);
      expect(s.source.length, id).toBeGreaterThan(3);
      expect(typeof s.verified, id).toBe("boolean");
    }
  });
});

describe("layoutCopies", () => {
  it("places ID-1 front and back at exact size (300 dpi A4), centred column", () => {
    const front = card(1012, 638, [200, 40, 40]);
    const back = card(1012, 638, [40, 60, 200]);
    const t = now();
    const res = layoutCopies([
      { image: front, sizeId: "cn_id_card" },
      { image: back, sizeId: "cn_id_card" },
    ]);
    const ms = now() - t;
    expect(res.page).toEqual({ width: 2480, height: 3508 });
    expect(res.pages).toHaveLength(1);
    expect(res.warnings).toEqual([]);
    const [a, b] = res.placements;
    for (const p of [a, b]) {
      expect([p.rect.width, p.rect.height]).toEqual([pxAt(85.6, 300), pxAt(53.98, 300)]); // 1011 × 637
      expect(p.rotated).toBe(false);
      expect(Math.abs(p.rect.x + p.rect.width / 2 - 1240)).toBeLessThanOrEqual(1);
    }
    expect(b.rect.y).toBeGreaterThan(a.rect.y + a.rect.height);
    // Content: front red at the top copy, back blue below; untouched page stays white.
    expect(pixel(res.pages[0], a.rect.x + 500, a.rect.y + 300)[0]).toBeGreaterThan(190);
    expect(pixel(res.pages[0], b.rect.x + 500, b.rect.y + 300)[2]).toBeGreaterThan(190);
    expect(pixel(res.pages[0], 20, 20).slice(0, 3)).toEqual([255, 255, 255]);
    // (layoutIdCard keeps working, same true size)
    const l = computeIdCardLayout("A4");
    expect([l.front.width, l.front.height]).toEqual([1011, 637]);
    expect(layoutIdCard(front, back, { paper: "A4", dpi: 300 }).width).toBe(2480);
    expect(ms).toBeLessThan(5000);
  });

  it("follows the image orientation and other dpi / papers", () => {
    const portrait = card(638, 1012);
    const res = layoutCopies([{ image: portrait, sizeId: "id1" }], { dpi: 600, paper: "letter" });
    expect(res.page).toEqual({ width: 5100, height: 6600 });
    expect([res.placements[0].rect.width, res.placements[0].rect.height]).toEqual([pxAt(53.98, 600), pxAt(85.6, 600)]);
    expect(res.placements[0].widthMm).toBeCloseTo(53.98);
  });

  it("packs many passports over pages without overlap", () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ image: card(1476, 1040, [30 * i, 80, 120]), sizeId: "passport" as const }));
    const res = layoutCopies(items);
    expect(res.pages.length).toBe(4);
    for (const p of res.placements) {
      expect([p.rect.width, p.rect.height]).toEqual([pxAt(125, 300), pxAt(88, 300)]);
      expect(p.rect.x).toBeGreaterThanOrEqual(pxAt(10, 300) - 1);
      expect(p.rect.y + p.rect.height).toBeLessThanOrEqual(3508 - pxAt(10, 300) + 1);
    }
    for (let i = 0; i < res.placements.length; i++) {
      for (let j = i + 1; j < res.placements.length; j++) {
        const a = res.placements[i];
        const b = res.placements[j];
        if (a.page === b.page) expect(overlap(a.rect, b.rect)).toBe(false);
      }
    }
    // Order kept: item k on page floor(k / 2).
    expect(res.placements.map((p) => p.page)).toEqual([0, 0, 1, 1, 2, 2, 3]);
    // "auto" orientation: landscape A4 fits 2 passports side by side and 2 rows? (fewer pages)
    const auto = layoutCopies(items, { orientation: "auto" });
    expect(auto.pages.length).toBeLessThanOrEqual(res.pages.length);
  });

  it("turns a document only when that is the only way it fits; scales down (warning) when nothing fits", () => {
    const wide = card(3000, 2040); // 305 dpi at 250 × 170 mm
    const res = layoutCopies([{ image: wide, sizeMm: { width: 250, height: 170 } }]);
    expect(res.placements[0].rotated).toBe(true);
    expect([res.placements[0].rect.width, res.placements[0].rect.height]).toEqual([pxAt(170, 300), pxAt(250, 300)]);
    expect(res.warnings).toEqual([]);
    const huge = layoutCopies([{ image: card(4000, 3000), sizeMm: { width: 400, height: 300 } }]);
    expect(huge.warnings.map((w) => w.code)).toEqual(["too_large"]);
    expect(huge.placements[0].rect.width).toBeLessThanOrEqual(2480 - 2 * pxAt(10, 300) + 2);
  });

  it("never upscales silently, flags unverified sizes and wrong aspect", () => {
    const res = layoutCopies([
      { image: card(200, 126), sizeId: "id1" }, // 59 dpi at true size
      { image: card(880, 600), sizeId: "cn_driving_licence" }, // unverified size
      { image: card(800, 800), sizeId: "id1" }, // square photo of a card
    ]);
    const codes = res.warnings.map((w) => `${w.item}:${w.code}`);
    expect(codes).toContain("0:upscaled");
    expect(codes).toContain("1:unverified_size");
    expect(codes).toContain("2:aspect");
    expect(res.placements[0].sourceDpi).toBeLessThan(70);
    // Aspect mismatch: fitted inside the true-size frame (frame keeps the exact size).
    expect([res.placements[2].rect.width, res.placements[2].rect.height]).toEqual([pxAt(85.6, 300), pxAt(53.98, 300)]);
  });

  it("applies the filter, watermark (on copies only) and captions", () => {
    let calls = 0;
    const res = layoutCopies([{ image: card(1012, 638, [180, 180, 180]), sizeId: "id1", label: "SPECIMEN 样本" }], {
      filter: (img) => {
        calls++;
        return img;
      },
      watermark: "仅供办理签证使用 SPECIMEN",
      renderText,
      border: true,
    });
    expect(calls).toBe(1);
    const p = res.placements[0];
    expect(p.labelRect).toBeDefined();
    // Watermark darkens some pixels inside the copy, none outside it.
    let inside = 0;
    for (let y = p.rect.y; y < p.rect.y + p.rect.height; y += 3) {
      for (let x = p.rect.x; x < p.rect.x + p.rect.width; x += 3) if (pixel(res.pages[0], x, y)[0] !== 180) inside++;
    }
    expect(inside).toBeGreaterThan(100);
    expect(pixel(res.pages[0], 40, 40).slice(0, 3)).toEqual([255, 255, 255]);
  });

  it("draws the cutting outline at a physical width (0.2 mm default) outside the copy", () => {
    const widthAt = (dpi: number, borderMm?: number) => {
      const res = layoutCopies([{ image: card(1012, 638, [180, 180, 180]), sizeId: "id1" }], { dpi, border: true, borderMm });
      const { rect } = res.placements[0];
      const y = rect.y + (rect.height >> 1);
      expect(pixel(res.pages[0], rect.x, y)[0]).toBe(180); // the copy itself is untouched
      let t = 0;
      while (pixel(res.pages[0], rect.x - 1 - t, y)[0] === 190) t++;
      let b = 0;
      while (pixel(res.pages[0], rect.x + rect.width + b, y)[0] === 190) b++;
      expect(b).toBe(t);
      return t;
    };
    expect(widthAt(300)).toBe(2); // 0.2 mm = 2.4 px
    expect(widthAt(600)).toBe(5);
    expect(widthAt(150)).toBe(1);
    expect(widthAt(300, 0.5)).toBe(6);
  });

  it("rounds card corners to the ISO/IEC 7810 radius (3.18 mm), so the desk in the corners doesn't print", () => {
    const ink: [number, number, number] = [20, 20, 20];
    const res = layoutCopies([
      { image: card(1012, 638, ink), sizeId: "cn_id_card" },
      { image: card(1476, 1040, ink), sizeId: "passport" },
    ]);
    const [c, p] = res.placements;
    const at = (pl: typeof c, x: number, y: number) => pixel(res.pages[pl.page], pl.rect.x + x, pl.rect.y + y)[0];
    const { width: w, height: h } = c.rect;
    const r = (3.18 * 300) / 25.4; // 37.6 px
    // All four corners are paper; the arc is anti-aliased, not stair-stepped.
    for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [4, 4]]) expect(at(c, x, y)).toBe(255);
    const topRow = Array.from({ length: Math.ceil(r) }, (_, x) => at(c, x, 0));
    expect(topRow.some((v) => v > 20 && v < 255)).toBe(true);
    // Inside the arc and along the straight edges the card is untouched.
    const inside = Math.ceil(r * (1 - Math.SQRT1_2)) + 2;
    expect(at(c, inside, inside)).toBe(20);
    expect(at(c, 0, h >> 1)).toBe(20);
    expect(at(c, w >> 1, 0)).toBe(20);
    expect(at(c, Math.ceil(r), 0)).toBe(20);
    // Booklet pages (passport) keep square corners.
    expect(at(p, 0, 0)).toBe(20);
    // 0 turns it off; a radius can be given for a measured size; a turned card is rounded too.
    const off = layoutCopies([{ image: card(1012, 638, ink), sizeId: "id1", cornerRadiusMm: 0 }]);
    expect(pixel(off.pages[0], off.placements[0].rect.x, off.placements[0].rect.y)[0]).toBe(20);
    const measured = layoutCopies([{ image: card(1012, 638, ink), sizeMm: { width: 86, height: 54 } }]);
    expect(pixel(measured.pages[0], measured.placements[0].rect.x, measured.placements[0].rect.y)[0]).toBe(20);
    const given = layoutCopies([{ image: card(1012, 638, ink), sizeMm: { width: 86, height: 54 }, cornerRadiusMm: 3 }]);
    expect(pixel(given.pages[0], given.placements[0].rect.x, given.placements[0].rect.y)[0]).toBe(255);
    const turned = layoutCopies([{ image: card(638, 1012, ink) }]);
    const tr = turned.placements[0].rect;
    expect(pixel(turned.pages[0], tr.x + tr.width - 1, tr.y + tr.height - 1)[0]).toBe(255);
    expect(pixel(turned.pages[0], tr.x + (tr.width >> 1), tr.y + tr.height - 1)[0]).toBe(20);
    // An off-aspect photo fitted inside the frame is not the card edge to edge: left square.
    const square = layoutCopies([{ image: card(800, 800, ink), sizeId: "id1" }]);
    const sq = square.placements[0].rect;
    const side = sq.height;
    expect(pixel(square.pages[0], sq.x + ((sq.width - side) >> 1) + 1, sq.y + 1)[0]).toBe(20);
    expect(() => layoutCopies([{ image: card(), cornerRadiusMm: -1 }])).toThrow();
  });

  it("rejects bad input", () => {
    expect(() => layoutCopies([])).toThrow();
    expect(() => layoutCopies([{ image: card(), sizeId: "nope" as never }])).toThrow();
    expect(() => layoutCopies([{ image: card() }], { dpi: 0 })).toThrow();
  });
});

describe("classifyCardSide / orderCardSides", () => {
  const front = cardScene("front", 1);
  const back = cardScene("back", 1);

  it("tells the portrait side from the emblem side under different lights", () => {
    for (const tint of [
      [1, 0.95, 0.82],
      [0.86, 0.93, 1],
      [1, 1, 1],
    ] as [number, number, number][]) {
      const f = classifyCardSide(camera(front, { tint, seed: 7 }));
      const b = classifyCardSide(camera(back, { tint, seed: 8 }));
      expect(f.side).toBe("front");
      expect(b.side).toBe("back");
      expect(f.confidence).toBeGreaterThan(0.2);
      expect(b.confidence).toBeGreaterThan(0.5);
    }
  });

  it("holds up when a colour filter greys the face, glare washes the photo out, or the card is turned", () => {
    // "Filter": grey, contrast-stretched (skin tones gone, hair and clothes stay dark).
    const filtered = (src: RgbaImage) => {
      const out = solid(src.width, src.height, [0, 0, 0]);
      for (let p = 0; p < src.data.length; p += 4) {
        const y = 0.299 * src.data[p] + 0.587 * src.data[p + 1] + 0.114 * src.data[p + 2];
        const v = Math.min(255, Math.max(0, (y - 60) * 1.45));
        out.data[p] = out.data[p + 1] = out.data[p + 2] = v;
      }
      return out;
    };
    // Glare: a white hot spot over the photo area (x ≈ 0.78 W) that wipes the portrait out.
    const glare = (src: RgbaImage) => {
      const out = solid(src.width, src.height, [0, 0, 0]);
      for (let y = 0; y < src.height; y++) {
        for (let x = 0; x < src.width; x++) {
          const d = Math.hypot((x - 0.78 * src.width) / (0.3 * src.width), (y - 0.45 * src.height) / (0.55 * src.height));
          const a = d < 1 ? 1 : Math.max(0, 1 - (d - 1) * 2.5);
          const p = (y * src.width + x) * 4;
          for (let c = 0; c < 3; c++) out.data[p + c] = src.data[p + c] + (255 - src.data[p + c]) * a;
        }
      }
      return out;
    };
    const turn180 = (src: RgbaImage) => {
      const out = solid(src.width, src.height, [0, 0, 0]);
      const n = src.width * src.height;
      for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) out.data[i * 4 + c] = src.data[(n - 1 - i) * 4 + c];
      return out;
    };
    const turn90 = (src: RgbaImage) => {
      const out = solid(src.height, src.width, [0, 0, 0]);
      for (let y = 0; y < src.height; y++) {
        for (let x = 0; x < src.width; x++) {
          const q = (x * src.height + (src.height - 1 - y)) * 4;
          for (let c = 0; c < 4; c++) out.data[q + c] = src.data[(y * src.width + x) * 4 + c];
        }
      }
      return out;
    };
    const f = camera(front, { seed: 7 });
    const b = camera(back, { seed: 8 });
    const ff = classifyCardSide(filtered(f));
    expect(ff.features.photo).toBeLessThan(0.05); // skin test defeated …
    expect(ff.features.portrait).toBeGreaterThan(0.12); // … the photo's dark print still found
    expect(ff.side).toBe("front");
    const fg = classifyCardSide(glare(f));
    expect(fg.features.portrait).toBeLessThan(0.03); // photo gone: the field rows decide
    expect(fg.features.rows).toBeGreaterThanOrEqual(5);
    expect(fg.side).toBe("front");
    for (const img of [filtered(b), glare(b)]) expect(classifyCardSide(img).side).not.toBe("front");
    expect(classifyCardSide(glare(b)).features.gap).toBeGreaterThan(0.18);
    for (const t of [turn180, turn90]) {
      expect(classifyCardSide(t(f)).side).toBe("front");
      expect(classifyCardSide(t(b)).side).toBe("back");
      expect(classifyCardSide(t(glare(f))).side).toBe("front");
    }
  });

  it("knows an identity card by its shape and its portrait or emblem", () => {
    const [f, b] = [camera(front, { seed: 7 }), camera(back, { seed: 8 })];
    expect([f, b].map(isIdCard)).toEqual([true, true]);
    // the same print on a sheet of paper, and a white card with a few lines on it
    const sheet = solid(f.width, Math.round(f.width * 1.414), [246, 246, 244]);
    for (let y = 0; y < f.height; y++) sheet.data.set(f.data.subarray(4 * y * f.width, 4 * (y + 1) * f.width), 4 * (y + 60) * f.width);
    expect(isIdCard(sheet)).toBe(false);
    const visiting = solid(1012, 638, [244, 244, 242]);
    for (let r = 0; r < 5; r++) for (let y = 0; y < 14; y++) for (let x = 90; x < 520 - 40 * r; x++) if (x % 16 < 9) visiting.data.set([40, 40, 46], ((220 + 60 * r + y) * 1012 + x) * 4);
    expect(isIdCard(visiting)).toBe(false);
  });

  it("orders sides and accepts injected face boxes", () => {
    const o = orderCardSides(back, front);
    expect(o.swapped).toBe(true);
    expect(o.front).toBe(front);
    const blank = solid(1012, 638, [235, 235, 235]);
    expect(classifyCardSide(blank).side).toBe("unknown");
    const withFace = classifyCardSide(blank, { faces: [{ box: { x: 700, y: 150, width: 200, height: 250 }, confidence: 0.9 }] });
    expect(withFace.side).toBe("front");
    expect(withFace.confidence).toBeGreaterThan(0.9);
  });
});
