/** 母親節, 父親節, 教師節. */
import { contextOf, freeCanvas, makeCanvas } from "../kit/canvas.ts";
import { alpha, darken, lighten, mix } from "../kit/color.ts";
import { at, disc, fillBox, linear, paperTexture, radial, roundRect, scoped, shadow } from "../kit/draw.ts";
import { seeded, TAU } from "../kit/math.ts";
import { carnation, eucalyptus, spray, sprig } from "./flora.ts";
import { by, type Card, dateOf, type Draw, innerShadow, oval, pathOf, photoIn, print, sheet, stack } from "./kit.ts";
import { bow, star } from "./ornament.ts";

// ---------------------------------------------------------------------------------------------
// 母親節: an oval portrait in carnations
// ---------------------------------------------------------------------------------------------

/** Soft spot of watercolour. */
export function wash(c: Card, x: number, y: number, r: number, color: string, a: number): void {
  disc(c.ctx, x, y, r, radial(c.ctx, x, y, r * 0.1, r, [[0, alpha(color, a)], [0.62, alpha(color, a * 0.6)], [1, alpha(color, 0)]]));
}

const PINKS = ["#E58A92", "#F1ABAE", "#D9697A", "#F3BFBF", "#C9505F"] as const;

/** Loose cluster of carnations and green, growing to the right and up from (0, 0); about 300 wide. */
function posy(c: Card, x: number, y: number, k: number, a: number, flip = false): void {
  const { ctx } = c;
  at(ctx, x, y, { rotate: a, scale: k, flip }, () => {
    // Nothing reaches to the right and up: there lies the picture.
    eucalyptus(ctx, { x0: 0, y0: 0, cx: -60, cy: -130, x1: -40, y1: -300 }, { pairs: 9, size: 29, color: "#A9C1AB", stem: "#7B927B", seed: 8 });
    sprig(ctx, { x0: 0, y0: 0, cx: 130, cy: 20, x1: 250, y1: 90 }, { leaves: 9, length: 66, width: 22, look: { color: "#7E9E7C" }, stem: "#6B8468", seed: 2 });
    sprig(ctx, { x0: 0, y0: 0, cx: -80, cy: -60, x1: -110, y1: -210 }, { leaves: 9, length: 64, width: 21, look: { color: "#7E9E7C" }, stem: "#6B8468", seed: 6 });
    spray(ctx, -20, -30, -2.45, 230, { color: "#F3CFC6", stem: "#9DB08F", dots: 9, dot: 9, seed: 5 });
    carnation(ctx, 132, -64, 56, 0.75, PINKS[1]);
    carnation(ctx, 0, -150, 56, -0.12, PINKS[3]);
    carnation(ctx, 84, 34, 52, 1.7, PINKS[3]);
    carnation(ctx, -66, -52, 52, -0.9, PINKS[0]);
    carnation(ctx, 24, -40, 78, 0.12, PINKS[2]);
  });
}

function bouquet(c: Card, x: number, y: number, k: number): void {
  const { ctx } = c;
  at(ctx, x, y, { scale: k }, () => {
    // Back of the wrapping
    const back = new Path2D("M-232 -196 C-150 -246 -60 -226 0 -262 C70 -226 150 -250 236 -190 L62 250 L-62 250 Z");
    sheet(ctx, back, linear(ctx, -200, -200, 200, 200, [[0, "#F9E3DC"], [1, "#EBC5BE"]]), { shade: "rgba(110,50,50,0.25)", blur: 30, dy: 14 });
    for (const [x1, y1, seed] of [[-190, -300, 1], [-70, -360, 2], [90, -350, 3], [196, -290, 4]] as const) eucalyptus(ctx, { x0: x1 * 0.2, y0: -60, cx: x1 * 0.7, cy: -200, x1, y1 }, { pairs: 9, size: 31, color: "#9DB8A2", stem: "#7B927B", seed });
    for (const [a, l, seed] of [[-2.05, 330, 7], [-1.2, 330, 9], [-1.62, 360, 12]] as const) spray(ctx, 0, -60, a, l, { color: "#F6D9D2", stem: "#9DB08F", dots: 10, dot: 10, seed });
    for (const [fx, fy, r, a, i] of [[-158, -166, 66, -0.62, 1], [160, -160, 66, 0.62, 3], [-84, -250, 66, -0.28, 3], [84, -252, 66, 0.28, 0], [0, -198, 74, 0.02, 4], [-104, -112, 74, -0.42, 0], [106, -108, 74, 0.42, 2], [0, -78, 88, 0, 1]] as const) carnation(ctx, fx, fy, r, a, PINKS[i]);
    const front = new Path2D("M-238 -150 C-170 -60 -70 0 -14 26 C-40 110 -56 190 -58 268 L58 268 C56 190 40 110 14 26 C70 0 172 -58 240 -146 C196 40 118 160 70 300 L-70 300 C-118 160 -196 40 -238 -150 Z");
    sheet(ctx, front, linear(ctx, -240, 0, 240, 0, [[0, "#FBEAE4"], [0.5, "#F4D6CE"], [1, "#FBEAE4"]]), { shade: "rgba(110,50,50,0.28)", blur: 24, dy: 8 });
    ctx.strokeStyle = "rgba(200,130,125,0.35)";
    ctx.lineWidth = 2;
    ctx.stroke(new Path2D("M-190 -70 C-130 40 -84 150 -64 270 M190 -70 C130 40 84 150 64 270 M-120 -8 C-84 80 -62 170 -52 262 M120 -8 C84 80 62 170 52 262"));
    bow(ctx, 0, 176, 210, "#C9505F", { tail: 1.05 });
  });
}

export const mothersDay: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const deep = "#A63D4E";
  const text = "#6A4747";
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#FDF5EF"], [1, "#FAE9E4"]]));
  wash(c, w * 0.12, h * 0.1, 420, "#F5C9C4", 0.55);
  wash(c, w * 0.94, h * 0.42, 460, "#F8DCC8", 0.6);
  wash(c, w * 0.2, h * 0.86, 420, "#E9D2DE", 0.5);
  if (c.photo) {
    const b = by(c, { x: 264, y: 108, w: 472, h: 590 }, { x: 92, y: 150, w: 430, h: 560 }, { x: 222, y: 170, w: 556, h: 730 });
    const p = oval(b);
    sheet(ctx, oval({ x: b.x - 14, y: b.y - 14, w: b.w + 28, h: b.h + 28 }), "#FFFFFF", { shade: "rgba(130,60,60,0.28)", blur: 40, dy: 14 });
    photoIn(c, p, b);
    innerShadow(ctx, p, "rgba(90,40,40,0.28)", 18, 0, 4);
    ctx.strokeStyle = "#D8A27E";
    ctx.lineWidth = 2.4;
    ctx.stroke(oval({ x: b.x - 30, y: b.y - 30, w: b.w + 60, h: b.h + 60 }));
    ctx.lineWidth = 1.2;
    ctx.stroke(oval({ x: b.x - 38, y: b.y - 38, w: b.w + 76, h: b.h + 76 }));
    const k = by(c, 1, 0.84, 1.2);
    // Outside the oval: faces are often close to its edge.
    posy(c, b.x + b.w * 0.09, b.y + b.h * 0.985, k * 0.86, -0.06);
    posy(c, b.x + b.w * 0.96, b.y + b.h * 0.1, k * 0.66, Math.PI + 0.12);
  } else bouquet(c, by(c, 500, 300, 500), by(c, 452, 520, 620), by(c, 0.98, 0.98, 1.26));
  stack(
    c,
    by(c, { x: 110, y: 812, w: 780, h: 446 }, { x: 560, y: 170, w: 370, h: 660 }, { x: 110, y: 1080, w: 780, h: 600 }),
    [
      { text: t.title, size: by(c, c.en ? 80 : 104, c.en ? 70 : 96, c.en ? 92 : 124), face: c.en ? "script" : "serif", weight: c.en ? 700 : 900, color: deep, tracking: c.en ? 0 : 0.08, maxLines: c.square ? 3 : 2, lineHeight: 1.22, min: 0.45, breaks: "phrase" },
      { text: t.to, size: by(c, 36, 32, 40), face: "serif", weight: 700, color: text, gap: 38, tracking: c.en ? 0 : 0.05 },
      { text: t.message, size: by(c, 37, 32, 41), face: "serif", weight: 500, color: text, gap: t.to ? 20 : 36, maxLines: 6, lineHeight: 1.72, tracking: c.en ? 0 : 0.03 },
      { text: t.from, size: 30, face: "serif", weight: 600, color: deep, gap: 32, tracking: c.en ? 0 : 0.05 },
      { text: dateOf(c, "plain"), size: 23, face: "serif", color: alpha(text, 0.72), gap: 14 },
    ],
    { valign: "middle" },
  );
  paperTexture(ctx, all, 0.04);
};

// ---------------------------------------------------------------------------------------------
// 父親節: a travel poster
// ---------------------------------------------------------------------------------------------

/** Two people walking hand in hand; origin between them on the ground, the taller one 200 high. */
function twoWalkers(c: Card, x: number, y: number, s: number, color: string): void {
  const { ctx } = c;
  at(ctx, x, y, { scale: s / 200 }, () => {
    // Long shadows on the hill
    ctx.fillStyle = alpha("#000000", 0.16);
    ctx.beginPath();
    ctx.ellipse(46, 4, 120, 9, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    disc(ctx, -34, -178, 20, color);
    ctx.fill(new Path2D("M-56 -146 C-52 -158 -16 -158 -10 -146 C-6 -120 -8 -92 -12 -76 L-10 2 L-28 2 L-34 -62 L-46 2 L-66 2 L-56 -76 C-60 -100 -62 -126 -56 -146 Z"));
    ctx.lineWidth = 14;
    ctx.stroke(new Path2D("M-54 -140 C-68 -118 -72 -100 -68 -82 M-12 -140 C2 -118 12 -96 20 -78"));
    // Hat and backpack
    ctx.fillRect(-60, -188, 52, 6);
    ctx.fill(new Path2D("M-52 -188 C-50 -208 -18 -208 -16 -188 Z"));
    ctx.beginPath();
    roundRect(ctx, { x: -78, y: -146, w: 26, h: 50 }, 10);
    ctx.fill();
    disc(ctx, 40, -106, 15, color);
    ctx.fill(new Path2D("M24 -84 C28 -92 54 -92 58 -84 C62 -66 60 -50 58 -40 L58 2 L45 2 L41 -34 L34 2 L20 2 L24 -40 C20 -56 20 -72 24 -84 Z"));
    ctx.lineWidth = 9;
    ctx.stroke(new Path2D("M27 -80 C23 -78 21 -78 20 -76 M56 -80 C66 -66 70 -56 68 -46"));
  });
}
function firs(c: Card, list: readonly (readonly [number, number, number])[], color: string): void {
  const { ctx } = c;
  ctx.fillStyle = color;
  for (const [x, y, s] of list) {
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const top = y - s * (1 - i * 0.21);
      const half = s * (0.11 + i * 0.06);
      ctx.moveTo(x, top);
      ctx.quadraticCurveTo(x + half * 0.3, top + s * 0.2, x + half, top + s * 0.33);
      ctx.lineTo(x - half, top + s * 0.33);
      ctx.quadraticCurveTo(x - half * 0.3, top + s * 0.2, x, top);
    }
    ctx.rect(x - s * 0.02, y - s * 0.1, s * 0.04, s * 0.13);
    ctx.fill();
  }
}

export const fathersDay: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const cream = "#FBF0D9";
  const navy = "#17324D";
  fillBox(ctx, all, cream);
  const m = 44;
  const b = by(c, { x: m, y: m, w: w - m * 2, h: 812 }, { x: m, y: m, w: 520, h: h - m * 2 }, { x: m, y: m, w: w - m * 2, h: 1090 });
  const pane = pathOf(b, 22);
  const hill = b.y + b.h * by(c, 0.86, 0.84, 0.87);
  scoped(ctx, () => {
    ctx.clip(pane);
    if (c.photo) photoIn(c, pane, { x: b.x, y: b.y, w: b.w, h: b.h * 0.94 });
    else {
      fillBox(ctx, b, linear(ctx, 0, b.y, 0, b.y + b.h, [[0, "#F2B57C"], [0.45, "#F7CF94"], [0.8, "#FBE6BD"]]));
      const sx = b.x + b.w * 0.6;
      const sy = b.y + b.h * 0.42;
      ctx.fillStyle = "rgba(255,247,222,0.26)";
      ctx.beginPath();
      for (let i = 0; i < 18; i++) {
        const a = (i * TAU) / 18;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(a) * 1500, sy + Math.sin(a) * 1500);
        ctx.lineTo(sx + Math.cos(a + 0.17) * 1500, sy + Math.sin(a + 0.17) * 1500);
      }
      ctx.fill();
      disc(ctx, sx, sy, b.w * 0.17, "#FFF7DF");
    }
    // Mountains as flat layers
    const range = (base: number, amp: number, color: string, pts: readonly number[]): void => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(b.x - 10, b.y + b.h + 10);
      pts.forEach((v, i) => ctx.lineTo(b.x - 10 + ((b.w + 20) * i) / (pts.length - 1), base - v * amp));
      ctx.lineTo(b.x + b.w + 10, b.y + b.h + 10);
      ctx.fill();
    };
    const amp = b.h * (c.photo ? 0.13 : 0.27);
    if (!c.photo) {
      const base = hill - b.h * 0.13;
      range(base, amp, "#C9877A", [0.1, 0.42, 0.36, 0.86, 0.62, 1, 0.52, 0.7, 0.3, 0.46, 0.2]);
      // Snow caps
      const peak = (i: number, v: number): void => {
        const px = b.x - 10 + ((b.w + 20) * i) / 10;
        const py = base - v * amp;
        ctx.fillStyle = "#FBE8CF";
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + b.w * 0.03, py + amp * 0.17);
        ctx.lineTo(px + b.w * 0.012, py + amp * 0.14);
        ctx.lineTo(px, py + amp * 0.22);
        ctx.lineTo(px - b.w * 0.014, py + amp * 0.13);
        ctx.lineTo(px - b.w * 0.032, py + amp * 0.17);
        ctx.fill();
      };
      peak(3, 0.86);
      peak(5, 1);
      range(hill - b.h * 0.06, amp * 0.72, "#6F6D86", [0.62, 0.4, 0.74, 0.5, 0.3, 0.62, 0.44, 0.92, 0.6, 0.8, 0.5]);
    }
    range(hill + b.h * 0.01, amp * 0.55, "#2F5A73", [0.5, 0.7, 0.42, 0.3, 0.5, 0.34, 0.22, 0.46, 0.7, 0.52, 0.76]);
    ctx.fillStyle = navy;
    ctx.beginPath();
    ctx.moveTo(b.x - 10, hill + b.h * 0.04);
    ctx.bezierCurveTo(b.x + b.w * 0.2, hill - b.h * 0.05, b.x + b.w * 0.42, hill - b.h * 0.03, b.x + b.w * 0.6, hill + b.h * 0.03);
    ctx.bezierCurveTo(b.x + b.w * 0.78, hill + b.h * 0.07, b.x + b.w * 0.9, hill + b.h * 0.02, b.x + b.w + 10, hill);
    ctx.lineTo(b.x + b.w + 10, b.y + b.h + 10);
    ctx.lineTo(b.x - 10, b.y + b.h + 10);
    ctx.fill();
    const fs = b.h * 0.2;
    firs(c, [[b.x + b.w * 0.9, hill + b.h * 0.05, fs], [b.x + b.w * 0.98, hill + b.h * 0.06, fs * 1.3], [b.x + b.w * 0.82, hill + b.h * 0.07, fs * 0.72], [b.x + b.w * 0.03, hill + b.h * 0.06, fs * 1.05]], navy);
    twoWalkers(c, b.x + b.w * by(c, 0.33, 0.38, 0.35), hill - b.h * 0.016, b.h * by(c, 0.2, 0.16, 0.17), navy);
    // A few birds
    ctx.strokeStyle = c.photo ? "rgba(255,255,255,0.9)" : navy;
    ctx.lineWidth = 3.4;
    ctx.lineCap = "round";
    for (const [bx, by2, bs] of [[0.2, 0.2, 15], [0.27, 0.16, 11], [0.31, 0.22, 9]] as const) {
      const px = b.x + b.w * bx;
      const py = b.y + b.h * by2;
      ctx.beginPath();
      ctx.moveTo(px - bs, py - bs * 0.4);
      ctx.quadraticCurveTo(px - bs * 0.4, py - bs * 0.7, px, py);
      ctx.quadraticCurveTo(px + bs * 0.4, py - bs * 0.7, px + bs, py - bs * 0.4);
      ctx.stroke();
    }
  });
  ctx.strokeStyle = alpha(navy, 0.9);
  ctx.lineWidth = 3;
  ctx.stroke(pane);

  const box = by(c, { x: 84, y: 896, w: 832, h: 390 }, { x: 604, y: 110, w: 350, h: 780 }, { x: 84, y: 1184, w: 832, h: 530 });
  const title = c.en ? t.title.toUpperCase() : t.title;
  const s = stack(
    c,
    box,
    [
      { text: title, size: by(c, c.en ? 82 : 128, c.en ? 74 : 112, c.en ? 100 : 146), face: "sans", weight: 900, color: "#D9532C", tracking: c.en ? 0.01 : 0.05, maxLines: c.square ? 3 : 2, lineHeight: 1.12, min: 0.45 },
      { text: t.to, size: by(c, 37, 34, 42), weight: 700, color: navy, gap: 36 },
      { text: t.message, size: by(c, 36, 33, 41), weight: 500, color: "#33495C", gap: t.to ? 18 : 34, maxLines: 6, lineHeight: 1.66 },
      { text: [t.from, dateOf(c, "dots")].filter(Boolean).join("　"), size: 26, weight: 600, color: "#C4643C", gap: 28, maxLines: 2 },
    ],
    { align: "left", valign: "middle" },
  );
  // Compass rose as a printer's mark
  if (!c.square) {
    const x = 890;
    const y = s.bottom - 40;
    star(ctx, x, y, 50, alpha("#D9532C", 0.24), { points: 4, inner: 0.24, a: -Math.PI / 4 });
    star(ctx, x, y, 66, "#D9532C", { points: 4, inner: 0.18 });
    disc(ctx, x, y, 7, cream);
  }
  paperTexture(ctx, all, 0.085);
};

// ---------------------------------------------------------------------------------------------
// 教師節: a blackboard
// ---------------------------------------------------------------------------------------------

const CHALK = "#F6F4EA";

/** Chalk drawings on a 100 × 100 field, stroked. */
const DOODLE: Readonly<Record<string, string>> = {
  apple: "M50 30 C38 20 16 24 16 50 C16 74 34 90 44 86 C48 84 52 84 56 86 C66 90 84 74 84 50 C84 24 62 20 50 30 Z M50 30 C50 20 54 12 62 8 M52 20 C60 10 74 10 80 14 C74 24 62 26 52 20 M28 44 C28 38 32 34 37 33",
  book: "M50 26 C38 16 20 16 8 20 L8 78 C20 74 38 74 50 84 C62 74 80 74 92 78 L92 20 C80 16 62 16 50 26 Z M50 26 L50 84 M18 34 C26 32 34 33 41 37 M18 46 C26 44 34 45 41 49 M18 58 C26 56 34 57 41 61 M82 34 C74 32 66 33 59 37 M82 46 C74 44 66 45 59 49 M82 58 C74 56 66 57 59 61",
  bulb: "M34 66 C22 56 18 46 20 36 C22 18 36 10 50 10 C64 10 78 18 80 36 C82 46 78 56 66 66 C63 69 62 72 62 76 L38 76 C38 72 37 69 34 66 Z M39 83 L61 83 M43 90 L57 90 M42 42 L50 52 L58 42 M50 52 L50 74",
  plane: "M6 52 L94 12 L66 86 L46 62 Z M46 62 L94 12 M46 62 L44 84 L56 73",
  atom: "M50 50 m-44 0 a44 16 0 1 0 88 0 a44 16 0 1 0 -88 0 M28 12 C36 7 58 26 72 50 C86 74 86 93 78 88 C64 96 42 74 28 50 C14 26 20 17 28 12 Z M72 12 C80 17 86 26 72 50 C58 74 36 93 28 88 C14 93 14 74 28 50 C42 26 64 7 72 12 Z",
  cap: "M4 40 L50 20 L96 40 L50 60 Z M24 50 L24 70 C36 80 64 80 76 70 L76 50 M88 44 L88 70 M84 78 L88 70 L92 78",
  heart: "M50 84 C20 62 10 48 10 34 C10 20 22 14 32 14 C40 14 46 20 50 28 C54 20 60 14 68 14 C78 14 90 20 90 34 C90 48 80 62 50 84 Z",
};
function doodle(c: Card, name: string, x: number, y: number, s: number, color = CHALK, a = 0): void {
  const { ctx } = c;
  at(ctx, x, y, { rotate: a, scale: s / 100 }, () => {
    ctx.translate(-50, -50);
    ctx.strokeStyle = color;
    ctx.lineWidth = 340 / s + 0.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke(new Path2D(DOODLE[name] as string));
  });
}

export const teachersDay: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const rail = 46;
  // Wooden frame
  fillBox(ctx, all, linear(ctx, 0, 0, w, h, [[0, "#C58A54"], [0.5, "#B57944"], [1, "#9C6437"]]));
  const rnd = seeded(17);
  ctx.strokeStyle = "rgba(90,45,15,0.28)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 9; i++) {
    const d = 4 + i * 5;
    ctx.moveTo(0, d + rnd.range(-1, 1));
    ctx.bezierCurveTo(w * 0.3, d + rnd.range(-3, 3), w * 0.7, d + rnd.range(-3, 3), w, d);
    ctx.moveTo(0, h - d);
    ctx.bezierCurveTo(w * 0.3, h - d + rnd.range(-3, 3), w * 0.7, h - d + rnd.range(-3, 3), w, h - d);
    ctx.moveTo(d, 0);
    ctx.bezierCurveTo(d + rnd.range(-3, 3), h * 0.3, d + rnd.range(-3, 3), h * 0.7, d, h);
    ctx.moveTo(w - d, 0);
    ctx.bezierCurveTo(w - d + rnd.range(-3, 3), h * 0.3, w - d + rnd.range(-3, 3), h * 0.7, w - d, h);
  }
  ctx.stroke();
  const board = { x: rail, y: rail, w: w - rail * 2, h: h - rail * 2 };
  const pane = pathOf(board, 6);
  ctx.fillStyle = radial(ctx, w * 0.46, h * 0.36, 0, h * 0.8, [[0, "#3C6350"], [0.6, "#2B4D3E"], [1, "#20392E"]]);
  ctx.fill(pane);
  scoped(ctx, () => {
    ctx.clip(pane);
    // Wiped chalk
    for (let i = 0; i < 15; i++) wash(c, rnd() * w, rnd() * h, rnd.range(120, 330), "#FFFFFF", 0.05);
    ctx.lineWidth = 60;
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(255,255,255,0.018)";
    for (let i = 0; i < 12; i++) {
      ctx.beginPath();
      const y = rnd() * h;
      ctx.moveTo(rnd() * w * 0.5, y);
      ctx.quadraticCurveTo(w * 0.5, y + rnd.range(-90, 90), w * rnd.range(0.6, 1), y + rnd.range(-60, 60));
      ctx.stroke();
    }
  });
  innerShadow(ctx, pane, "rgba(0,0,0,0.55)", 26, 0, 8);

  // Everything written goes on a layer of its own: chalk leaves gaps.
  const scale = ctx.getTransform().a;
  const layer = makeCanvas(Math.ceil(w * scale), Math.ceil(h * scale));
  const g = contextOf(layer);
  g.scale(scale, scale);
  const d: Card = { ...c, ctx: g };
  const yellow = "#FBE08A";
  const pink = "#F6B3B0";
  const blue = "#A9D3EE";
  const photo = by(c, { x: 190, y: 128, w: 620, h: 500 }, { x: 96, y: 150, w: 440, h: 500 }, { x: 160, y: 190, w: 680, h: 660 });
  const py = photo.y + photo.h;
  if (c.square) {
    for (const [n, x, y, s, k, a] of [["apple", 128, 780, 96, pink, -0.1], ["bulb", 262, 800, 100, yellow, 0.1], ["book", 408, 796, 120, CHALK, 0], ["plane", 868, 146, 96, blue, 0]] as const) doodle(d, n, x, y, s, k, a);
  } else {
    const list = by(c, [["apple", 118, 152, 88, pink, -0.12], ["bulb", 884, 176, 96, yellow, 0.12], ["book", 124, 560, 104, blue, -0.06], ["atom", 880, 520, 106, CHALK, 0]] as const, [] as const, [["apple", 120, 160, 96, pink, -0.12], ["bulb", 884, 260, 108, yellow, 0.12], ["book", 130, 1580, 130, blue, -0.06], ["atom", 866, 1560, 126, CHALK, 0], ["cap", 500, 1600, 130, yellow, 0]] as const);
    for (const [n, x, y, s, k, a] of list) doodle(d, n, x, y, s, k, a);
  }
  if (!c.photo) {
    // An open book from which things grow
    const cx = photo.x + photo.w / 2;
    const k = photo.w / 520;
    doodle(d, "book", cx, py - 90 * k, 300 * k, CHALK);
    g.strokeStyle = "#BFE3B4";
    g.lineWidth = 4;
    g.lineCap = "round";
    const stems: [number, number, string][] = [[-120, -330, pink], [-52, -400, yellow], [30, -430, pink], [112, -345, blue], [170, -262, yellow]];
    for (const [sx, sy, col] of stems) {
      const x1 = cx + sx * k;
      const y1 = py + (sy + 40) * k;
      g.beginPath();
      g.moveTo(cx, py - 160 * k);
      g.quadraticCurveTo(cx + sx * 0.2 * k, y1 + 90 * k, x1, y1);
      g.stroke();
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6;
        g.save();
        g.translate(x1, y1);
        g.rotate(a);
        g.strokeStyle = col;
        g.beginPath();
        g.ellipse(20 * k, 0, 15 * k, 9 * k, 0, 0, TAU);
        g.stroke();
        g.restore();
      }
      disc(g, x1, y1, 7 * k, yellow);
      g.strokeStyle = "#BFE3B4";
    }
    for (const [sx, sy, s] of [[-210, -300, 15], [220, -390, 18], [-170, -430, 11], [90, -470, 12], [-245, -190, 10], [240, -210, 11]] as const) star(g, cx + sx * k, py + (sy + 40) * k, s * k, yellow);
  }
  const area = by(c, { x: 110, y: 690, w: 780, h: 480 }, { x: 570, y: 196, w: 352, h: 640 }, { x: 110, y: 925, w: 780, h: 560 });
  const s = stack(
    d,
    area,
    [
      { text: t.title, size: by(c, c.en ? 92 : 132, c.en ? 74 : 124, c.en ? 104 : 150), face: c.en ? "script" : "kai", weight: 700, color: CHALK, tracking: c.en ? 0 : 0.08, maxLines: c.square ? 3 : 2, lineHeight: 1.2, min: 0.45 },
      { text: t.to, size: 36, face: "kai", weight: 700, color: yellow, gap: 46, tracking: c.en ? 0 : 0.06 },
      { text: t.message, size: 37, face: "kai", color: CHALK, gap: t.to ? 20 : 44, maxLines: 6, lineHeight: 1.66, tracking: c.en ? 0 : 0.03 },
      { text: t.from, size: 32, face: "kai", weight: 700, color: pink, gap: 34 },
      { text: dateOf(c, "plain"), size: 26, face: "kai", color: alpha(CHALK, 0.8), gap: 12 },
    ],
    { valign: "middle" },
  );
  // Chalk line under the title
  const tb = s.boxes[0];
  if (tb && t.title) {
    g.strokeStyle = yellow;
    g.lineWidth = 6;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(tb.x + tb.w * 0.1, tb.y + tb.h + 17);
    g.bezierCurveTo(tb.x + tb.w * 0.4, tb.y + tb.h + 8, tb.x + tb.w * 0.6, tb.y + tb.h + 27, tb.x + tb.w * 0.92, tb.y + tb.h + 14);
    g.stroke();
  }
  g.globalCompositeOperation = "destination-out";
  paperTexture(g, all, 0.62, 1.15);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
  freeCanvas(layer);

  if (c.photo) {
    at(ctx, photo.x + photo.w / 2, photo.y + photo.h / 2, { rotate: -0.035 }, () => {
      print(c, { x: -photo.w / 2, y: -photo.h / 2, w: photo.w, h: photo.h }, { border: 20, tone: "rgba(0,0,0,0.5)" });
      for (const [mx, col] of [[-photo.w / 2 + 46, "#E2584D"], [photo.w / 2 - 46, "#F2B63D"]] as const) {
        scoped(ctx, () => {
          shadow(ctx, "rgba(0,0,0,0.45)", 10, 2, 5);
          disc(ctx, mx, -photo.h / 2 + 10, 17, col);
        });
        disc(ctx, mx - 5, -photo.h / 2 + 5, 6, "rgba(255,255,255,0.6)");
      }
    });
  }
  // Tray with chalk
  const ty = h - rail - 10;
  scoped(ctx, () => {
    shadow(ctx, "rgba(0,0,0,0.4)", 14, 0, 6);
    fillBox(ctx, { x: rail - 10, y: ty, w: w - rail * 2 + 20, h: 22 }, linear(ctx, 0, ty, 0, ty + 22, [[0, "#D9A067"], [1, "#9C6437"]]), 4);
  });
  for (const [x, l, col] of [[w * 0.13, 58, "#FDFBF3"], [w * 0.21, 44, "#F6B3B0"], [w * 0.27, 50, "#FBE08A"]] as const) fillBox(ctx, { x, y: ty - 13, w: l, h: 13 }, linear(ctx, 0, ty - 13, 0, ty, [[0, lighten(col, 0.3)], [1, darken(col, 0.16)]]), 4);
  scoped(ctx, () => {
    fillBox(ctx, { x: w * 0.76, y: ty - 34, w: 120, h: 18 }, "#C7462F", 5);
    fillBox(ctx, { x: w * 0.76, y: ty - 18, w: 120, h: 18 }, "#EFE7D6", 3);
    fillBox(ctx, { x: w * 0.76, y: ty - 6, w: 120, h: 6 }, mix("#EFE7D6", "#8C8472", 0.4), 2);
  });
};
