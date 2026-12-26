/**
 * Capture robustness (v2): rounded card corners, faint outlines on light tables, ruled paper,
 * cluttered backgrounds, the `expect` shape prior and the `reliable` / `edgeSupport` fields.
 */
import { describe, expect, it } from "vitest";
import { detectDocument, type Point, type QuadDetection, type RgbaImage } from "../src/index.ts";
import { apply3, inv3, type Mat3, maxCornerError, rng, type RGB, texturedBackground } from "./helpers.ts";

/** Homography taking the plane rectangle (0..w) × (0..h) onto `q` (TL, TR, BR, BL). */
function rectToQuad(w: number, h: number, q: readonly Point[]): Mat3 {
  const src = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const { x: u, y: v } = q[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  const m = A.map((row, i) => row[8] / row[i]);
  return [m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], 1];
}

interface Layer {
  quad: Point[];
  /** Plane size (e.g. mm). */
  w: number;
  h: number;
  /** Colour at plane point (u, v); null = transparent (rounded corner, hole). */
  paint: (u: number, v: number) => RGB | null;
}

/** Planar objects (later ones on top) over an image-space background, 3 × 3 supersampled. */
function compose(W: number, H: number, bg: (x: number, y: number) => RGB, layers: Layer[]): RgbaImage {
  const inv = layers.map((l) => inv3(rectToQuad(l.w, l.h, l.quad)));
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      const back = bg(x, y);
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          const px = x + (sx + 0.5) / 3;
          const py = y + (sy + 0.5) / 3;
          let c: RGB | null = null;
          for (let k = layers.length - 1; k >= 0 && !c; k--) {
            const p = apply3(inv[k], px, py);
            if (p.x >= 0 && p.y >= 0 && p.x <= layers[k].w && p.y <= layers[k].h) c = layers[k].paint(p.x, p.y);
          }
          c ??= back;
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const o = (y * W + x) * 4;
      data[o] = r / 9;
      data[o + 1] = g / 9;
      data[o + 2] = b / 9;
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

function imageBg(img: RgbaImage): (x: number, y: number) => RGB {
  return (x, y) => {
    const o = (y * img.width + x) * 4;
    return [img.data[o], img.data[o + 1], img.data[o + 2]];
  };
}

/** Plain surface with per-pixel noise (± amp). */
function plainBg(rgb: RGB, amp: number, seed: number, W: number, H: number): (x: number, y: number) => RGB {
  const rand = rng(seed);
  const noise = new Float32Array(W * H).map(() => (rand() - 0.5) * 2 * amp);
  return (x, y) => {
    const n = noise[y * W + x];
    return [rgb[0] + n, rgb[1] + n, rgb[2] + n];
  };
}

/** Granite: dense light and dark speckles of 1–3 px. */
function graniteBg(W: number, H: number, seed: number): (x: number, y: number) => RGB {
  const rand = rng(seed);
  const v = new Float32Array(W * H).fill(105);
  for (let k = 0; k < (W * H) / 6; k++) {
    const x0 = Math.floor(rand() * W);
    const y0 = Math.floor(rand() * H);
    const s = 1 + Math.floor(rand() * 3);
    const val = rand() < 0.5 ? 40 + rand() * 40 : 150 + rand() * 70;
    for (let y = y0; y < Math.min(H, y0 + s); y++) for (let x = x0; x < Math.min(W, x0 + s); x++) v[y * W + x] = val;
  }
  return (x, y) => {
    const g = v[y * W + x];
    return [g, g, g + 4];
  };
}

/** Text rows (dark bars) on a page painter. */
function withText(base: RGB, w: number, h: number, seed: number, ink: RGB = [45, 45, 50]): (u: number, v: number) => RGB {
  const rand = rng(seed);
  const rows: { v: number; spans: [number, number][] }[] = [];
  for (let v = 0.1 * h; v < 0.9 * h; v += 0.06 * h) {
    const spans: [number, number][] = [];
    let u = 0.1 * w;
    while (u < 0.85 * w) {
      const len = (0.03 + rand() * 0.1) * w;
      spans.push([u, Math.min(0.9 * w, u + len)]);
      u += len + 0.025 * w;
    }
    rows.push({ v, spans });
  }
  const t = 0.004 * h;
  return (u, v) => {
    for (const r of rows) {
      if (Math.abs(v - r.v) > t) continue;
      for (const [a, b] of r.spans) if (u >= a && u <= b) return ink;
    }
    return base;
  };
}

/** ID-1 card, 85.6 × 53.98 mm with 3.18 mm corner radius: photo block, text lines. */
function cardPaint(u: number, v: number): RGB | null {
  const W = 85.6;
  const H = 53.98;
  const r = 3.18;
  const cx = u < r ? r : u > W - r ? W - r : u;
  const cy = v < r ? r : v > H - r ? H - r : v;
  if ((u - cx) ** 2 + (v - cy) ** 2 > r * r) return null;
  if (u > 58 && u < 80 && v > 10 && v < 42) return [150, 135, 125];
  for (let k = 0; k < 6; k++) {
    const y = 12 + k * 6;
    if (v > y && v < y + 1.6 && u > 8 && u < 50 - k * 3) return [60, 60, 70];
  }
  return [226, 232, 238];
}

const CARD = { w: 85.6, h: 53.98 };

describe("detectDocument v2: rounded card corners", () => {
  const W = 1000;
  const H = 750;
  const cases: Array<[string, Point[]]> = [
    [
      "frontal",
      [
        { x: 260, y: 210 },
        { x: 740, y: 205 },
        { x: 744, y: 508 },
        { x: 262, y: 514 },
      ],
    ],
    [
      "tilted 25° with perspective",
      [
        { x: 300, y: 160 },
        { x: 760, y: 250 },
        { x: 700, y: 560 },
        { x: 210, y: 450 },
      ],
    ],
  ];
  for (const [name, quad] of cases) {
    it(`puts the corners on the virtual sharp corners (${name})`, () => {
      const img = compose(W, H, imageBg(texturedBackground(W, H, 4)), [{ quad, ...CARD, paint: cardPaint }]);
      const det = detectDocument(img, { expect: "card" });
      expect(det).not.toBeNull();
      // ≈ 5.5 px/mm here: 2 px ≈ 0.35 mm (the hull of a rounded card cuts its corners by ≈ 1 mm)
      expect(maxCornerError(det!.quad, quad)).toBeLessThan(2);
      expect(det!.reliable).toBe(true);
    });
  }
});

describe("detectDocument v2: faint outlines", () => {
  const W = 800;
  const H = 600;
  const page: Point[] = [
    { x: 210, y: 70 },
    { x: 590, y: 95 },
    { x: 640, y: 540 },
    { x: 150, y: 520 },
  ];

  it("finds a white page on a light table (step ≈ 12 levels)", () => {
    const img = compose(W, H, plainBg([224, 223, 219], 3, 5, W, H), [
      { quad: page, w: 210, h: 297, paint: withText([238, 238, 234], 210, 297, 6) },
    ]);
    const det = detectDocument(img);
    expect(det).not.toBeNull();
    expect(maxCornerError(det!.quad, page)).toBeLessThan(4);
    expect(det!.reliable).toBe(true);
  });

  it("takes the whole ruled page, not a band between ruled lines", () => {
    const ruled = (u: number, v: number): RGB => {
      // blue rules every 8 mm, a red margin line, a soft shadow over the lower half
      const shade = v > 160 ? 0.93 : 1;
      let c: RGB = [242, 242, 238];
      if (v > 20 && (v - 20) % 8 < 0.5) c = [150, 172, 222];
      if (u > 28 && u < 28.6) c = [222, 140, 140];
      return [c[0] * shade, c[1] * shade, c[2] * shade];
    };
    const img = compose(W, H, plainBg([214, 214, 211], 3, 8, W, H), [{ quad: page, w: 210, h: 297, paint: ruled }]);
    const det = detectDocument(img);
    expect(det).not.toBeNull();
    expect(maxCornerError(det!.quad, page)).toBeLessThan(4);
  });

  it("finds a receipt on granite next to a sticky note that touches it", () => {
    const Wr = 640;
    const Hr = 800;
    const receipt: Point[] = [
      { x: 250, y: 60 },
      { x: 390, y: 80 },
      { x: 380, y: 740 },
      { x: 235, y: 725 },
    ];
    const note: Point[] = [
      { x: 383, y: 400 },
      { x: 560, y: 390 },
      { x: 570, y: 560 },
      { x: 378, y: 575 },
    ];
    const img = compose(Wr, Hr, graniteBg(Wr, Hr, 9), [
      { quad: note, w: 76, h: 76, paint: () => [236, 214, 84] },
      { quad: receipt, w: 80, h: 380, paint: withText([236, 236, 232], 80, 380, 10) },
    ]);
    const det = detectDocument(img);
    expect(det).not.toBeNull();
    expect(maxCornerError(det!.quad, receipt)).toBeLessThan(4);
  });
});

describe("detectDocument v2: shape prior and reliability", () => {
  const W = 900;
  const H = 600;
  const sheet: Point[] = [
    { x: 60, y: 90 },
    { x: 440, y: 70 },
    { x: 460, y: 500 },
    { x: 80, y: 520 },
  ];
  const card: Point[] = [
    { x: 540, y: 200 },
    { x: 830, y: 215 },
    { x: 822, y: 400 },
    { x: 532, y: 385 },
  ];
  const scene = () =>
    compose(W, H, imageBg(texturedBackground(W, H, 12)), [
      { quad: sheet, w: 100, h: 110, paint: withText([236, 236, 232], 100, 110, 13) },
      { quad: card, ...CARD, paint: cardPaint },
    ]);

  it("expect: 'card' picks the card over a larger sheet", () => {
    const img = scene();
    const plain = detectDocument(img);
    expect(plain).not.toBeNull();
    expect(maxCornerError(plain!.quad, sheet)).toBeLessThan(4);
    const det = detectDocument(img, { expect: "card" });
    expect(det).not.toBeNull();
    expect(maxCornerError(det!.quad, card)).toBeLessThan(3);
  });

  it("reports edge support and reliable for a clean page", () => {
    const img = compose(W, H, imageBg(texturedBackground(W, H, 3)), [
      { quad: sheet, w: 100, h: 110, paint: withText([236, 236, 232], 100, 110, 14) },
    ]);
    const det = detectDocument(img) as QuadDetection;
    expect(det.reliable).toBe(true);
    expect(det.edgeSupport).toHaveLength(4);
    for (const s of det.edgeSupport!) expect(s).toBeGreaterThan(0.9);
  });

  it("flags a page cut off by the frame as unreliable", () => {
    const cut: Point[] = [
      { x: 300, y: -120 },
      { x: 700, y: -90 },
      { x: 690, y: 420 },
      { x: 310, y: 400 },
    ];
    const img = compose(W, H, imageBg(texturedBackground(W, H, 5)), [
      { quad: cut, w: 100, h: 130, paint: withText([236, 236, 232], 100, 130, 15) },
    ]);
    const det = detectDocument(img);
    expect(det).not.toBeNull();
    expect(det!.reliable).toBe(false);
    expect(Math.min(...det!.edgeSupport!)).toBeLessThan(0.4);
  });

  it("returns nothing reliable on an empty table", () => {
    const det = detectDocument(texturedBackground(W, H, 21));
    expect(det === null || det.reliable === false).toBe(true);
    const plain = detectDocument(compose(W, H, plainBg([220, 220, 216], 3, 22, W, H), []));
    expect(plain === null || plain.reliable === false).toBe(true);
  });
});

describe("detectDocument v2: pictures on the page", () => {
  const W = 640;
  const H = 860;
  const A4 = { w: 210, h: 297 };
  const quad: Point[] = [
    { x: 118, y: 96 },
    { x: 520, y: 118 },
    { x: 560, y: 742 },
    { x: 74, y: 716 },
  ];
  /** A photograph of hills under a sky: light above, dark below, soft forms. */
  const hills = (u: number, v: number): RGB => {
    const line = 0.45 + 0.12 * Math.sin(u * 9) + 0.05 * Math.sin(u * 23);
    const k = v < line ? 0 : Math.min(1, (v - line) * 6);
    return [178 - 140 * k + 10 * v, 194 - 150 * k, 214 - 160 * k];
  };
  const letters = withText([244, 244, 241], A4.w, A4.h, 5);

  it("a picture that runs to the edges at one end belongs to the page (dark desk, wood, light desk)", () => {
    const page = (u: number, v: number): RGB => (v < 100 ? hills(u / A4.w, v / 100) : letters(u, v));
    const desks: [string, (x: number, y: number) => RGB][] = [
      ["dark", plainBg([58, 60, 66], 4, 3, W, H)],
      ["wood", imageBg(texturedBackground(W, H, 4, [150, 105, 66], 16))],
      ["light", plainBg([222, 221, 218], 3, 5, W, H)],
    ];
    for (const [name, bg] of desks) {
      const det = detectDocument(compose(W, H, bg, [{ quad, ...A4, paint: page }]), { whole: true });
      expect(det, name).not.toBeNull();
      expect(maxCornerError(det!.quad, quad), name).toBeLessThan(6);
    }
  });

  it("so does one at the other end, or along a side", () => {
    const bg = plainBg([92, 94, 100], 4, 6, W, H);
    const foot = (u: number, v: number): RGB => (v > 205 ? hills(u / A4.w, (v - 205) / 92) : letters(u, v));
    const side = (u: number, v: number): RGB => (u > 140 ? hills((u - 140) / 70, v / A4.h) : letters(u, v));
    for (const paint of [foot, side]) {
      const det = detectDocument(compose(W, H, bg, [{ quad, ...A4, paint }]), { whole: true });
      expect(det).not.toBeNull();
      expect(maxCornerError(det!.quad, quad)).toBeLessThan(6);
    }
  });

  it("a photograph inside a white page on a white desk is not the page", () => {
    const paint = (u: number, v: number): RGB => (u > 24 && u < 150 && v > 150 && v < 235 ? hills((u - 24) / 126, (v - 150) / 85) : letters(u, v));
    // The page is only a little lighter than the desk, with a thin shadow along two sides.
    const shadow: Layer = { quad: quad.map((p) => ({ x: p.x + 3, y: p.y + 4 })), ...A4, paint: () => [206, 206, 204] };
    const det = detectDocument(compose(W, H, plainBg([228, 228, 225], 2, 7, W, H), [shadow, { quad, ...A4, paint }]), { whole: true });
    expect(det).not.toBeNull();
    expect(det!.whole).toBeUndefined();
    expect(maxCornerError(det!.quad, quad)).toBeLessThan(6);
  });

  it("two sheets that do not lie in line stay two", () => {
    const left: Point[] = [
      { x: 60, y: 250 },
      { x: 300, y: 236 },
      { x: 320, y: 570 },
      { x: 80, y: 590 },
    ];
    const right: Point[] = [
      { x: 345, y: 262 },
      { x: 560, y: 290 },
      { x: 520, y: 600 },
      { x: 305, y: 572 },
    ].map((p) => ({ x: p.x + 24, y: p.y }));
    const det = detectDocument(compose(W, H, plainBg([70, 72, 78], 4, 8, W, H), [
      { quad: left, ...A4, paint: letters },
      { quad: right, ...A4, paint: letters },
    ]), { whole: true });
    expect(det).not.toBeNull();
    expect(Math.min(maxCornerError(det!.quad, left), maxCornerError(det!.quad, right))).toBeLessThan(6);
  });

  it("a sheet on a noisy grey desk is no picture that is the page already", () => {
    const square: Point[] = [
      { x: 120, y: 90 },
      { x: 520, y: 90 },
      { x: 520, y: 656 },
      { x: 120, y: 656 },
    ];
    const bg = plainBg([150, 152, 155], 26, 9, W, H);
    const det = detectDocument(compose(W, H, bg, [{ quad: square, ...A4, paint: letters }]), { whole: true });
    expect(det).not.toBeNull();
    expect(det!.whole).toBeUndefined();
    expect(maxCornerError(det!.quad, square)).toBeLessThan(5);
  });
});
