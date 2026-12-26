/** 春節, 元宵, 端午, 中秋. */
import { at, disc, fillBox, GOLD_SOFT, gold, goldFill, linear, paperTexture, radial, ring, scoped, shadow, vignette } from "../kit/draw.ts";
import { seeded, TAU } from "../kit/math.ts";
import { type BranchPart, blossom, leaf, osmanthus, plum, stem } from "./flora.ts";
import { by, type Card, circle, columnType, dateOf, type Draw, innerShadow, pathOf, photoIn, sheet, stack } from "./kit.ts";
import { type Bump, clouds, doubleRing, floatCloud, fretFrame, glowDisc, glyph, lantern, notched, sealStamp, seigaiha, starfield, tassel, waves } from "./ornament.ts";

const CREAM = "#FFF3D9";

// ---------------------------------------------------------------------------------------------
// 春節: moon gate, plum blossom, lanterns on red
// ---------------------------------------------------------------------------------------------

export const springFestival: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const g = by(c, { x: 500, y: 452, r: 288 }, { x: 330, y: 452, r: 246 }, { x: 500, y: 640, r: 350 });
  fillBox(ctx, all, radial(ctx, g.x, g.y, 0, Math.hypot(w, h) * 0.68, [[0, "#D7232C"], [0.45, "#B9131D"], [1, "#7C0912"]]));
  seigaiha(ctx, all, 46, "rgba(255,205,130,0.09)", 1.6);
  const metal = gold(ctx, all, GOLD_SOFT);
  fretFrame(ctx, { x: 32, y: 32, w: w - 64, h: h - 64 }, 62, metal, 3);

  // The gate: rings of cut paper around the picture.
  sheet(ctx, circle(g.x, g.y, g.r + 34), "#9A0E17", { shade: "rgba(50,0,5,0.5)", blur: 44, dy: 14 });
  sheet(ctx, circle(g.x, g.y, g.r + 14), metal, { shade: "rgba(50,0,5,0.4)", blur: 14, dy: 4 });
  const hole = circle(g.x, g.y, g.r);
  if (c.photo) photoIn(c, hole, { x: g.x - g.r, y: g.y - g.r, w: g.r * 2, h: g.r * 2 });
  else {
    disc(ctx, g.x, g.y, g.r, radial(ctx, g.x, g.y, 0, g.r, [[0, "#C41821"], [1, "#8B0B14"]]));
    scoped(ctx, () => {
      ctx.clip(hole);
      seigaiha(ctx, { x: g.x - g.r, y: g.y - g.r, w: g.r * 2, h: g.r * 2 }, 40, "rgba(255,214,140,0.24)", 1.8);
      disc(ctx, g.x, g.y, g.r * 0.72, radial(ctx, g.x, g.y, g.r * 0.3, g.r * 0.72, [[0, "rgba(154,14,23,0.95)"], [1, "rgba(154,14,23,0)"]]));
    });
    scoped(ctx, () => {
      shadow(ctx, "rgba(50,0,5,0.6)", 14, 0, 8);
      glyph(ctx, "福", g.x, g.y, g.r * 1.12, gold(ctx, { x: g.x - g.r / 2, y: g.y - g.r / 2, w: g.r, h: g.r }), { lang: c.lang, face: "serif", weight: 900 });
    });
  }
  innerShadow(ctx, hole, "rgba(40,0,5,0.55)", 30, 0, 8);
  ring(ctx, g.x, g.y, g.r - 7, "rgba(255,226,170,0.65)", 1.8);

  const wood = { wood: "#3A1510", petal: "#FBDAD5", heart: "#DD5066" };
  const k = by(c, 1, 0.74, 1.22);
  at(ctx, w, by(c, 0, -14, 40), { scale: k }, () => {
    const parts: BranchPart[] = [
      { curve: { x0: 30, y0: 60, cx: -170, cy: 70, x1: -372, y1: 214 }, from: 20, to: 5 },
      { curve: { x0: -150, y0: 98, cx: -168, cy: 240, x1: -118, y1: 372 }, from: 10, to: 3 },
      { curve: { x0: -262, y0: 138, cx: -330, cy: 96, x1: -420, y1: 92 }, from: 8, to: 2.5 },
    ];
    plum(
      ctx,
      parts,
      [
        { p: 0, t: 0.3, r: 38, dy: 8 },
        { p: 0, t: 0.58, r: 46 },
        { p: 0, t: 0.86, r: 36, dy: 10 },
        { p: 1, t: 0.42, r: 40, dx: 12 },
        { p: 1, t: 0.76, r: 31, dx: -14 },
        { p: 2, t: 0.52, r: 29, dy: -6 },
        { p: 0, t: 1, r: 12, bud: true },
        { p: 1, t: 1, r: 12, bud: true },
        { p: 2, t: 1, r: 11, bud: true },
        { p: 0, t: 0.44, r: 11, bud: true, dy: -30, dx: -6 },
        { p: 1, t: 0.6, r: 10, bud: true, dx: 34, dy: 6 },
      ],
      wood,
    );
  });
  const l = by(c, { x: 170, y: 190, s: 150 }, { x: 120, y: 150, s: 118 }, { x: 178, y: 250, s: 180 });
  lantern(ctx, l.x, l.y, l.s, { color: "#D9222B", glow: "#FFC565", hang: l.y, text: "春", lang: c.lang });
  if (!c.square) lantern(ctx, l.x + l.s * 0.98, l.y * 0.5, l.s * 0.56, { color: "#D9222B", glow: "#FFC565", hang: l.y * 0.5 });

  const base = h + 20;
  const back: Bump[] = [{ x: 40, y: h - 92, r: 86 }, { x: 190, y: h - 60, r: 78 }, { x: 340, y: h - 34, r: 62 }, { x: 660, y: h - 34, r: 62 }, { x: 810, y: h - 60, r: 78 }, { x: 960, y: h - 92, r: 86 }];
  const front: Bump[] = [{ x: -10, y: h - 20, r: 74 }, { x: 116, y: h - 6, r: 66 }, { x: 240, y: h + 8, r: 52 }, { x: 760, y: h + 8, r: 52 }, { x: 884, y: h - 6, r: 66 }, { x: 1010, y: h - 20, r: 74 }];
  const half = (b: readonly Bump[], left: boolean): Bump[] => b.filter((v) => v.x < 500 === left).map((v) => ({ ...v, turn: left ? 1 : -1 }));
  for (const left of [true, false]) clouds(ctx, half(back, left), base, "#A5131C", { line: metal, width: 2.6, shade: "rgba(40,0,5,0.45)" });
  for (const left of [true, false]) clouds(ctx, half(front, left), base, "#C9252C", { line: metal, width: 2.6, shade: "rgba(40,0,5,0.45)" });

  const box = by(c, { x: 120, y: 812, w: 760, h: 376 }, { x: 622, y: 330, w: 320, h: 500 }, { x: 110, y: 1080, w: 780, h: 480 });
  stack(
    c,
    box,
    [
      { text: t.title, size: by(c, c.en ? 84 : 116, c.en ? 62 : 128, c.en ? 96 : 140), face: "serif", weight: 900, color: goldFill(), tracking: c.en ? 0 : 0.1, maxLines: c.square ? 3 : c.en ? 2 : 1, lineHeight: 1.18, foil: "rgba(70,0,8,0.75)", min: 0.45 },
      { text: t.to, size: by(c, 36, 34, 42), face: "serif", weight: 600, color: CREAM, gap: 38, tracking: c.en ? 0 : 0.06 },
      { text: t.message, size: by(c, 36, 34, 42), face: "serif", weight: 500, color: CREAM, gap: t.to ? 20 : 38, maxLines: 5, lineHeight: 1.72, tracking: c.en ? 0 : 0.04 },
      { text: [t.from, dateOf(c, "plain")].filter(Boolean).join("　"), size: 26, face: "serif", color: "#F3CF94", gap: 30, tracking: c.en ? 0 : 0.06, maxLines: 2 },
    ],
    { valign: c.square ? "middle" : "top" },
  );
  paperTexture(ctx, all, 0.05);
};

// ---------------------------------------------------------------------------------------------
// 元宵: a palace lantern among sky lanterns
// ---------------------------------------------------------------------------------------------

function skyLantern(c: Card, x: number, y: number, s: number, dim: number): void {
  const { ctx } = c;
  disc(ctx, x, y, s * 1.7, radial(ctx, x, y, s * 0.2, s * 1.7, [[0, `rgba(255,176,84,${0.5 * dim})`], [0.5, `rgba(255,150,70,${0.16 * dim})`], [1, "rgba(255,150,70,0)"]]));
  ctx.save();
  ctx.globalAlpha = 0.45 + dim * 0.55;
  ctx.fillStyle = linear(ctx, 0, y - s * 0.62, 0, y + s * 0.6, [[0, "#D9542B"], [0.5, "#F38B3A"], [0.86, "#FFD98A"], [1, "#FFF3C9"]]);
  ctx.beginPath();
  ctx.moveTo(x - s * 0.33, y + s * 0.58);
  ctx.bezierCurveTo(x - s * 0.44, y, x - s * 0.52, y - s * 0.3, x - s * 0.42, y - s * 0.5);
  ctx.quadraticCurveTo(x, y - s * 0.74, x + s * 0.42, y - s * 0.5);
  ctx.bezierCurveTo(x + s * 0.52, y - s * 0.3, x + s * 0.44, y, x + s * 0.33, y + s * 0.58);
  ctx.quadraticCurveTo(x, y + s * 0.66, x - s * 0.33, y + s * 0.58);
  ctx.fill();
  ctx.strokeStyle = "rgba(150,50,20,0.28)";
  ctx.lineWidth = s * 0.012;
  ctx.beginPath();
  for (const q of [-0.16, 0.16]) {
    ctx.moveTo(x + s * q * 0.8, y + s * 0.6);
    ctx.quadraticCurveTo(x + s * q * 1.3, y - s * 0.2, x + s * q * 0.7, y - s * 0.6);
  }
  ctx.stroke();
  ctx.restore();
}

/** Porcelain bowl with round dumplings; (`x`, `y`) is the middle of its rim. */
function tangyuan(c: Card, x: number, y: number, s: number): void {
  const { ctx } = c;
  at(ctx, x, y, { scale: s / 200 }, () => {
    scoped(ctx, () => {
      shadow(ctx, "rgba(90,40,10,0.35)", 24, 0, 12);
      ctx.fillStyle = linear(ctx, -100, 0, 100, 0, [[0, "#FFFFFF"], [0.55, "#F2F4F8"], [1, "#CBD5E4"]]);
      ctx.beginPath();
      ctx.moveTo(-100, 0);
      ctx.bezierCurveTo(-94, 62, -56, 92, -34, 96);
      ctx.lineTo(-38, 110);
      ctx.lineTo(38, 110);
      ctx.lineTo(34, 96);
      ctx.bezierCurveTo(56, 92, 94, 62, 100, 0);
      ctx.closePath();
      ctx.fill();
    });
    ctx.strokeStyle = "#3563A8";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-95, 22);
    ctx.quadraticCurveTo(0, 46, 95, 22);
    ctx.moveTo(-66, 74);
    ctx.quadraticCurveTo(0, 92, 66, 74);
    ctx.stroke();
    for (let i = -2; i <= 2; i++) blossom(ctx, i * 34, 56 - Math.abs(i) * 4, 11, i, { petal: "#4A78BD", heart: "#7FA3D6", stamen: "#DDE8F7", shade: false });
    ctx.fillStyle = "#E9EEF5";
    ctx.beginPath();
    ctx.ellipse(0, 0, 100, 27, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = linear(ctx, 0, -22, 0, 22, [[0, "#C9742F"], [1, "#F0B25E"]]);
    ctx.beginPath();
    ctx.ellipse(0, 2, 91, 22, 0, 0, TAU);
    ctx.fill();
    for (const [dx, dy, r] of [[-48, -4, 24], [46, -6, 25], [0, -12, 27], [-24, 7, 24], [25, 8, 24]] as const) disc(ctx, dx, dy, r, radial(ctx, dx - 8, dy - 9, 2, r * 1.15, [[0, "#FFFFFF"], [0.6, "#FBF3EA"], [1, "#E3CDBB"]]));
    ctx.strokeStyle = "rgba(255,255,255,0.75)";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (const dx of [-34, 0, 34]) {
      ctx.moveTo(dx, -48);
      ctx.bezierCurveTo(dx - 16, -66, dx + 16, -80, dx, -102);
    }
    ctx.stroke();
  });
}

export const lanternFestival: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#14123B"], [0.45, "#2C1E5C"], [0.8, "#5B2F68"], [1, "#8B4060"]]));
  starfield(ctx, { x: 0, y: 0, w, h: h * 0.7 }, 90, "#FFF2D6", 12, 0.06);
  const m = by(c, { x: 830, y: 170, r: 92 }, { x: 880, y: 140, r: 84 }, { x: 800, y: 210, r: 104 });
  glowDisc(ctx, m.x, m.y, m.r, ["#FFF9E4", "#F7DE9E"], "#FFE7AE", 2.6);
  floatCloud(ctx, m.x - 40, m.y + 66, 110, "rgba(74,52,118,0.92)", "rgba(240,206,150,0.8)");
  const rnd = seeded(41);
  const area = by(c, { x: 120, y: 928, w: 760, h: 340 }, { x: 590, y: 250, w: 340, h: 600 }, { x: 110, y: 1230, w: 780, h: 440 });
  for (let i = 0; i < 34; i++) {
    const s = rnd.range(16, 46);
    const x = rnd() * w;
    const y = rnd() * h * 0.92;
    const behind = x > area.x - 20 && x < area.x + area.w + 20 && y > area.y - 30 && y < area.y + area.h + 30;
    if (!behind && Math.hypot(x - m.x, y - m.y) > m.r * 1.5) skyLantern(c, x, y, s, 0.35 + (s - 16) / 60);
  }
  for (const [x, y, s] of by(c, [[118, 300, 118], [905, 520, 104], [90, 760, 74], [930, 800, 62]] as const, [[70, 120, 92], [948, 900, 84], [560, 110, 58]] as const, [[120, 360, 140], [900, 640, 120], [90, 1000, 84], [920, 1090, 74]] as const)) skyLantern(c, x, y, s, 1);

  // The large lantern
  const b = by(c, { x: 250, y: 176, w: 500, h: 566 }, { x: 78, y: 170, w: 440, h: 560 }, { x: 214, y: 280, w: 572, h: 690 });
  const cx = b.x + b.w / 2;
  const metal = linear(ctx, b.x, 0, b.x + b.w, 0, [[0, "#B57B35"], [0.25, "#F6DDA4"], [0.5, "#D9A654"], [0.75, "#FBE9BE"], [1, "#B98240"]]);
  disc(ctx, cx, b.y + b.h / 2, b.h * 0.95, radial(ctx, cx, b.y + b.h / 2, b.w * 0.3, b.h * 0.95, [[0, "rgba(255,170,80,0.55)"], [0.5, "rgba(255,140,70,0.2)"], [1, "rgba(255,140,70,0)"]]));
  ctx.strokeStyle = "#E9C27A";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx, 0);
  ctx.lineTo(cx, b.y - 60);
  ctx.stroke();
  const plate = (y: number, w0: number, w1: number, ph: number): void => {
    const p = new Path2D();
    p.moveTo(cx - w0 / 2, y);
    p.lineTo(cx + w0 / 2, y);
    p.quadraticCurveTo(cx + w1 / 2 - 8, y + ph * 0.4, cx + w1 / 2, y + ph);
    p.lineTo(cx - w1 / 2, y + ph);
    p.quadraticCurveTo(cx - w1 / 2 + 8, y + ph * 0.4, cx - w0 / 2, y);
    sheet(ctx, p, metal, { shade: "rgba(20,5,30,0.45)", blur: 16, dy: 5 });
  };
  for (const s of [-1, 1]) tassel(ctx, cx + s * b.w * 0.36, b.y + b.h + 34, b.h * 0.17, "#D9362F");
  tassel(ctx, cx, b.y + b.h + 38, b.h * 0.24, "#D9362F");
  plate(b.y - 66, 120, 220, 26);
  plate(b.y - 42, b.w * 0.56, b.w * 1.1, 44);
  const bottom = b.y + b.h;
  sheet(ctx, pathOf({ x: cx - b.w * 0.5, y: bottom - 4, w: b.w, h: 24 }, 8), metal, { shade: "rgba(20,5,30,0.45)", blur: 16, dy: 5 });
  sheet(ctx, pathOf({ x: cx - b.w * 0.36, y: bottom + 18, w: b.w * 0.72, h: 20 }, 8), metal, { shade: "rgba(20,5,30,0.45)", blur: 12, dy: 4 });
  sheet(ctx, pathOf(b, 46), "#B3262A", { shade: "rgba(20,5,30,0.5)", blur: 40, dy: 12 });
  ctx.strokeStyle = metal;
  ctx.lineWidth = 5;
  ctx.stroke(pathOf({ x: b.x + 7, y: b.y + 7, w: b.w - 14, h: b.h - 14 }, 40));
  const inner = { x: b.x + 28, y: b.y + 28, w: b.w - 56, h: b.h - 56 };
  const pane = notched(inner, 30);
  if (c.photo) photoIn(c, pane, inner);
  else {
    ctx.fillStyle = radial(ctx, cx, b.y + b.h * 0.56, 0, b.h * 0.62, [[0, "#FFF3CF"], [0.45, "#FFDF9C"], [0.8, "#F6B25C"], [1, "#E58F43"]]);
    ctx.fill(pane);
    scoped(ctx, () => {
      ctx.clip(pane);
      const s = b.w / 500;
      at(ctx, b.x + b.w, b.y + 10, { scale: s }, () =>
        plum(
          ctx,
          [
            { curve: { x0: 10, y0: 70, cx: -180, cy: 60, x1: -400, y1: 190 }, from: 14, to: 4 },
            { curve: { x0: -190, y0: 92, cx: -240, cy: 170, x1: -210, y1: 262 }, from: 7, to: 2.5 },
          ],
          [
            { p: 0, t: 0.32, r: 34 },
            { p: 0, t: 0.66, r: 38 },
            { p: 0, t: 0.95, r: 28 },
            { p: 1, t: 0.7, r: 30, dx: 8 },
            { p: 1, t: 1, r: 10, bud: true },
            { p: 0, t: 0.5, r: 10, bud: true, dy: -24 },
          ],
          { wood: "#5B2A1B", petal: "#E9606B", heart: "#B32C40", stamen: "#FFE9A6" },
        ),
      );
    });
    tangyuan(c, cx, b.y + b.h * 0.66, b.w * 0.58);
  }
  innerShadow(ctx, pane, "rgba(70,10,10,0.5)", 22, 0, 6);
  ctx.strokeStyle = metal;
  ctx.lineWidth = 3;
  ctx.stroke(pane);

  stack(
    c,
    area,
    [
      { text: t.title, size: by(c, c.en ? 78 : 108, c.en ? 66 : 124, c.en ? 92 : 132), face: "serif", weight: 900, color: goldFill([[0, "#FFE9B8"], [0.5, "#FFF7DF"], [1, "#F6C878"]]), tracking: c.en ? 0 : 0.1, maxLines: c.square ? 3 : c.en ? 2 : 1, lineHeight: 1.18, foil: "rgba(24,8,40,0.7)", min: 0.45 },
      { text: t.to, size: 32, face: "serif", weight: 600, color: CREAM, gap: 34 },
      { text: t.message, size: by(c, 37, 34, 42), face: "serif", weight: 500, color: CREAM, gap: t.to ? 18 : 36, maxLines: 5, lineHeight: 1.75, tracking: c.en ? 0 : 0.04 },
      { text: [t.from, dateOf(c, "plain")].filter(Boolean).join("　"), size: 25, face: "serif", color: "#F5CB98", gap: 28, maxLines: 2, tracking: c.en ? 0 : 0.05 },
    ],
    { valign: c.square ? "middle" : "top" },
  );
  paperTexture(ctx, all, 0.035);
};

// ---------------------------------------------------------------------------------------------
// 端午: leaves, rice dumplings, a dragon boat on paper waves
// ---------------------------------------------------------------------------------------------

/** Rice dumpling in a leaf; (`x`, `y`) its middle. */
function zongzi(c: Card, x: number, y: number, s: number, a: number): void {
  const { ctx } = c;
  at(ctx, x, y, { rotate: a, scale: s / 200 }, () => {
    const body = new Path2D("M-6 -92 C6 -98 18 -92 26 -78 L96 52 C104 68 96 82 78 84 L-78 84 C-96 82 -104 68 -94 52 L-26 -76 C-20 -86 -14 -90 -6 -92 Z");
    sheet(ctx, body, "#4E8A4C", { shade: "rgba(20,50,30,0.35)", blur: 26, dy: 10 });
    scoped(ctx, () => {
      ctx.clip(body);
      ctx.fillStyle = linear(ctx, -100, -90, 20, 90, [[0, "#8DBF6E"], [1, "#4F8E4E"]]);
      ctx.fillRect(-110, -100, 220, 200);
      const fold = new Path2D("M2 -96 C-10 -30 -34 34 -92 90 L110 90 L110 40 Z");
      ctx.fillStyle = linear(ctx, 0, -90, 90, 80, [[0, "#5E9C55"], [1, "#2F6B42"]]);
      ctx.fill(fold);
      const flap = new Path2D("M-100 92 C-40 48 30 34 104 46 L104 92 Z");
      ctx.fillStyle = linear(ctx, -90, 50, 90, 90, [[0, "#79B163"], [1, "#3E7D49"]]);
      ctx.fill(flap);
      ctx.strokeStyle = "rgba(230,245,205,0.3)";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let i = 0; i < 9; i++) {
        ctx.moveTo(-8 - i * 2, -96);
        ctx.quadraticCurveTo(-26 - i * 9, -6 + i * 3, -96 - i * 4, 84 - i * 14);
        ctx.moveTo(4 + i * 3, -92);
        ctx.quadraticCurveTo(10 + i * 9, -20, 8 + i * 15, 44);
        ctx.moveTo(-86 + i * 10, 88);
        ctx.quadraticCurveTo(0, 54 + i * 3, 104, 52 + i * 5);
      }
      ctx.stroke();
    });
    // Twine with a bow
    ctx.strokeStyle = "#D8432F";
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-58, -14);
    ctx.quadraticCurveTo(0, 8, 58, -16);
    ctx.moveTo(-70, 10);
    ctx.quadraticCurveTo(0, 30, 72, 8);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(4, 14);
    ctx.bezierCurveTo(-34, -16, -50, 14, 4, 14);
    ctx.bezierCurveTo(44, -18, 58, 14, 4, 14);
    ctx.moveTo(4, 14);
    ctx.quadraticCurveTo(-10, 36, -24, 46);
    ctx.moveTo(4, 14);
    ctx.quadraticCurveTo(18, 38, 30, 44);
    ctx.stroke();
    disc(ctx, 4, 14, 6, "#F1B84B");
  });
}

/** Paper-cut dragon boat; origin at the middle of the waterline, 600 units long. */
function dragonBoat(c: Card, x: number, y: number, s: number): void {
  const { ctx } = c;
  at(ctx, x, y, { scale: s / 600 }, () => {
    const red = "#C8372D";
    const deep = "#8E1F1F";
    const goldC = "#F0BE5B";
    // Rowers behind the side of the boat
    for (let i = 0; i < 5; i++) {
      const px = -150 + i * 70;
      const lean = 0.2;
      at(ctx, px, -38, { rotate: lean }, () => {
        ctx.strokeStyle = "#7A4A2A";
        ctx.lineWidth = 6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(30, -26);
        ctx.lineTo(8, 74);
        ctx.stroke();
        ctx.fillStyle = "#7A4A2A";
        ctx.beginPath();
        ctx.ellipse(6, 82, 7, 20, 0.2, 0, TAU);
        ctx.fill();
        ctx.fillStyle = i % 2 ? "#F4E3C0" : goldC;
        ctx.beginPath();
        ctx.moveTo(-18, 26);
        ctx.quadraticCurveTo(-20, -20, 0, -28);
        ctx.quadraticCurveTo(20, -20, 18, 26);
        ctx.fill();
        ctx.strokeStyle = i % 2 ? "#E2C89A" : "#D59C3A";
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.moveTo(4, -14);
        ctx.lineTo(28, -20);
        ctx.stroke();
        disc(ctx, 2, -42, 15, "#F2C9A1");
        ctx.fillStyle = "#2B2A33";
        ctx.beginPath();
        ctx.arc(2, -45, 15, Math.PI * 0.95, Math.PI * 2.05);
        ctx.fill();
        ctx.fillStyle = red;
        ctx.fillRect(-13, -48, 30, 5);
      });
    }
    // Drum and flag
    ctx.fillStyle = red;
    ctx.fillRect(176, -64, 40, 34);
    ctx.fillStyle = "#F8E9C9";
    ctx.beginPath();
    ctx.ellipse(196, -64, 21, 7, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#6B3B22";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-214, -30);
    ctx.lineTo(-214, -150);
    ctx.stroke();
    ctx.fillStyle = goldC;
    ctx.beginPath();
    ctx.moveTo(-212, -150);
    ctx.quadraticCurveTo(-260, -160, -300, -138);
    ctx.quadraticCurveTo(-272, -122, -296, -104);
    ctx.quadraticCurveTo(-250, -112, -212, -98);
    ctx.fill();
    // Hull
    const hull = new Path2D("M-292 -40 C-250 -30 -160 -26 0 -26 C120 -26 196 -30 236 -52 C250 -10 210 34 150 40 L-190 40 C-240 36 -280 6 -292 -40 Z");
    sheet(ctx, hull, red, { shade: "rgba(20,40,40,0.4)", blur: 18, dy: 6 });
    scoped(ctx, () => {
      ctx.clip(hull);
      ctx.strokeStyle = goldC;
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let i = 0; i < 26; i++) {
        ctx.moveTo(-290 + i * 22 + 15, 6);
        ctx.arc(-290 + i * 22, 6, 15, 0, Math.PI);
      }
      ctx.stroke();
      ctx.fillStyle = goldC;
      ctx.fillRect(-300, -28, 600, 7);
      ctx.fillStyle = deep;
      ctx.fillRect(-300, 26, 600, 20);
    });
    // Tail
    ctx.fillStyle = red;
    ctx.fill(new Path2D("M-286 -34 C-312 -60 -318 -96 -300 -122 C-304 -96 -290 -84 -276 -78 C-290 -98 -282 -120 -268 -130 C-274 -104 -256 -78 -244 -62 C-240 -50 -250 -34 -262 -28 Z"));
    // Head: neck, jaw, horns, mane
    const head = new Path2D("M214 -36 C234 -60 238 -92 226 -118 C222 -142 240 -164 268 -166 C288 -168 300 -158 318 -156 C334 -156 344 -146 342 -134 C330 -132 318 -130 306 -122 C318 -120 330 -114 332 -104 C314 -98 296 -98 284 -106 C282 -80 274 -44 236 -22 Z");
    sheet(ctx, head, red, { shade: "rgba(20,40,40,0.3)", blur: 10, dy: 4 });
    ctx.strokeStyle = goldC;
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.stroke(new Path2D("M250 -164 C240 -186 222 -194 204 -190 M262 -166 C260 -190 248 -206 232 -212"));
    ctx.fillStyle = goldC;
    ctx.fill(new Path2D("M228 -146 C208 -146 200 -132 188 -134 C196 -122 210 -120 222 -122 C204 -116 198 -102 186 -100 C198 -92 214 -94 228 -100 C214 -90 212 -76 202 -70 C216 -66 230 -74 238 -86 Z"));
    disc(ctx, 274, -144, 8, "#FFFFFF");
    disc(ctx, 276, -144, 4, "#1D1A22");
    ctx.lineWidth = 3;
    ctx.stroke(new Path2D("M330 -146 C346 -152 352 -166 346 -178 M300 -122 C290 -118 284 -114 284 -106"));
  });
}

function leafCorner(c: Card, x: number, y: number, flip: boolean, k: number): void {
  const { ctx } = c;
  at(ctx, x, y, { flip, scale: k }, () => {
    const g = ["#2C6446", "#3D7C4F", "#5B9A5C", "#84B774"];
    const list: [number, number, number][] = [[0.1, 420, 0], [0.42, 460, 1], [0.76, 430, 0], [1.08, 380, 2], [1.42, 330, 1], [0.26, 330, 3], [0.6, 340, 2], [0.94, 300, 3], [1.26, 250, 3]];
    for (const [a, l, i] of list)
      scoped(ctx, () => {
        shadow(ctx, "rgba(15,45,30,0.28)", 16, 0, 6);
        leaf(ctx, -30, -30, l, l * 0.17, a, { color: g[i] as string, vein: "rgba(225,240,200,0.55)", bend: 0.25 });
      });
  });
}

export const dragonBoatFestival: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const green = "#1F5140";
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#F7F3E1"], [0.6, "#E6EDD6"], [1, "#CFE2CF"]]));
  const s = by(c, { x: 640, y: 420, r: 330 }, { x: 330, y: 380, r: 290 }, { x: 610, y: 560, r: 390 });
  disc(ctx, s.x, s.y, s.r, radial(ctx, s.x, s.y, 0, s.r, [[0, "rgba(246,199,120,0.85)"], [0.75, "rgba(246,205,140,0.55)"], [1, "rgba(246,214,160,0.35)"]]));
  floatCloud(ctx, s.x + s.r * 0.72, s.y - s.r * 0.5, 96, "rgba(255,255,255,0.85)", "rgba(94,154,92,0.55)");
  floatCloud(ctx, s.x - s.r * 0.95, s.y + s.r * 0.72, 86, "rgba(255,255,255,0.85)", "rgba(94,154,92,0.55)", true);

  const sea = by(c, h - 206, h - 158, h - 300);
  const box = by(c, { x: 132, y: 190, w: 500, h: 600 }, { x: 110, y: 130, w: 440, h: 520 }, { x: 120, y: 270, w: 540, h: 740 });
  leafCorner(c, 0, 0, false, by(c, 0.92, 0.7, 1.05));
  leafCorner(c, w, 0, true, by(c, 0.66, 0.6, 0.86));
  if (c.photo) {
    const frame = notched(box, 40);
    sheet(ctx, frame, "#FFFDF4", { shade: "rgba(25,60,40,0.35)", blur: 34, dy: 12 });
    const inner = { x: box.x + 20, y: box.y + 20, w: box.w - 40, h: box.h - 40 };
    const pane = notched(inner, 34);
    photoIn(c, pane, inner);
    ctx.strokeStyle = "#C79A4B";
    ctx.lineWidth = 2.4;
    ctx.stroke(pane);
    zongzi(c, c.square ? box.x + 34 : box.x + box.w - 6, box.y + box.h - 30, by(c, 170, 150, 196), c.square ? -0.12 : 0.12);
  } else {
    const k = by(c, 1, 0.86, 1.25);
    const cx = by(c, 370, 330, 370);
    const cy = by(c, 520, 420, 700);
    ctx.strokeStyle = "#C8372D";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx - 96 * k, 0);
    ctx.lineTo(cx - 96 * k, cy - 80 * k);
    ctx.moveTo(cx + 110 * k, 0);
    ctx.lineTo(cx + 110 * k, cy + 30 * k);
    ctx.stroke();
    leaf(ctx, cx - 210 * k, cy + 210 * k, 460 * k, 92 * k, -0.42, { color: "#3D7C4F", vein: "rgba(225,240,200,0.55)", bend: 0.3 });
    leaf(ctx, cx + 250 * k, cy + 230 * k, 420 * k, 84 * k, Math.PI + 0.36, { color: "#5B9A5C", vein: "rgba(225,240,200,0.55)", bend: -0.3 });
    zongzi(c, cx - 96 * k, cy, 270 * k, -0.06);
    zongzi(c, cx + 110 * k, cy + 104 * k, 238 * k, 0.1);
  }
  waves(ctx, 0, w, sea, h, { r: by(c, 50, 46, 56), colors: by(c, ["#7DB6A6", "#4F9389"], ["#7DB6A6", "#4F9389"], ["#9CC9B6", "#7DB6A6", "#4F9389"]), line: "rgba(250,246,222,0.75)", width: 2.2 });
  dragonBoat(c, by(c, 640, 700, 560), sea + by(c, 74, 62, 128), by(c, 560, 460, 700));
  waves(ctx, 0, w, sea + by(c, 98, 82, 156), h, { r: by(c, 50, 46, 56), colors: ["#2F7470", "#1D5558"], line: "rgba(250,246,222,0.75)", width: 2.2, shift: 26 });

  if (!c.en && !c.square) {
    const col = columnType(c, t.title, { x: by(c, 796, 0, 812), y: by(c, 250, 0, 330), h: by(c, 480, 0, 600), size: by(c, 122, 0, 146), face: "serif", weight: 900, color: green, tracking: 0.1, maxLines: [...t.title].length > 7 ? 2 : 1, pitch: 1.24 });
    sealStamp(ctx, col.x + col.w / 2 - 34, col.y + col.h + 34, 68, c.lang === "zh-Hans" ? "端午" : "端午", c.lang, "#C8372D");
    stack(
      c,
      by(c, { x: 132, y: 832, w: 736, h: 200 }, all, { x: 120, y: 1070, w: 760, h: 340 }),
      [
        { text: t.to, size: 32, face: "serif", weight: 700, color: green },
        { text: t.message, size: by(c, 38, 34, 44), face: "serif", weight: 500, color: "#2E4F42", gap: 18, maxLines: 4, lineHeight: 1.75, tracking: 0.04 },
        { text: [t.from, dateOf(c, "plain")].filter(Boolean).join("　"), size: 26, face: "serif", color: "#5B7A6A", gap: 26, maxLines: 2 },
      ],
      { align: "left" },
    );
    return void paperTexture(ctx, all, 0.06);
  }
  const area = by(c, { x: 110, y: 824, w: 780, h: 210 }, { x: 596, y: 220, w: 336, h: 440 }, { x: 110, y: 1070, w: 780, h: 350 });
  stack(
    c,
    area,
    [
      { text: t.title, size: by(c, 74, c.en ? 58 : 118, 92), face: "serif", weight: 900, color: green, tracking: c.en ? 0 : 0.08, maxLines: c.square ? 3 : 2, lineHeight: 1.18, min: 0.45 },
      { text: t.to, size: 30, face: "serif", weight: 700, color: green, gap: 26 },
      { text: t.message, size: c.square ? 31 : 34, face: "serif", weight: 500, color: "#2E4F42", gap: 26, maxLines: 5, lineHeight: 1.68 },
      { text: [t.from, dateOf(c, "plain")].filter(Boolean).join("　"), size: 24, face: "serif", color: "#5B7A6A", gap: 24, maxLines: 2 },
    ],
    { align: c.square ? "left" : "center", valign: c.square ? "middle" : "top" },
  );
  paperTexture(ctx, all, 0.06);
};

// ---------------------------------------------------------------------------------------------
// 中秋: the picture is the moon
// ---------------------------------------------------------------------------------------------

/** Sitting rabbit seen from the side, looking up; origin between its feet, about 200 high. */
function rabbit(c: Card, x: number, y: number, s: number, flip = false): void {
  const { ctx } = c;
  at(ctx, x, y, { scale: s / 200, flip }, () => {
    const fur = linear(ctx, -80, -160, 80, 10, [[0, "#FFFDF6"], [0.6, "#F6EBD8"], [1, "#DCC9AE"]]);
    scoped(ctx, () => {
      shadow(ctx, "rgba(5,20,35,0.4)", 20, 0, 6);
      ctx.fillStyle = fur;
      ctx.beginPath();
      // back, tail, belly, front paws, chest
      ctx.moveTo(38, 0);
      ctx.bezierCurveTo(-20, 6, -86, 6, -92, -26);
      ctx.bezierCurveTo(-104, -78, -62, -112, -20, -116);
      ctx.bezierCurveTo(10, -118, 38, -100, 44, -70);
      ctx.bezierCurveTo(50, -44, 46, -22, 60, -10);
      ctx.bezierCurveTo(66, -2, 54, 0, 38, 0);
      ctx.fill();
      disc(ctx, -96, -24, 19, "#FFFDF6");
      // ears
      for (const [a, k] of [[-0.42, 1], [-0.05, 0.96]] as const)
        at(ctx, 18, -160, { rotate: a, scale: k }, () => {
          ctx.fillStyle = fur;
          ctx.beginPath();
          ctx.moveTo(-14, 6);
          ctx.bezierCurveTo(-30, -44, -18, -88, -2, -92);
          ctx.bezierCurveTo(16, -86, 22, -40, 14, 6);
          ctx.fill();
        });
      // head
      ctx.fillStyle = fur;
      ctx.beginPath();
      ctx.ellipse(26, -132, 47, 39, -0.38, 0, TAU);
      ctx.fill();
    });
    at(ctx, 18, -160, { rotate: -0.42 }, () => {
      ctx.fillStyle = "rgba(236,160,150,0.6)";
      ctx.beginPath();
      ctx.moveTo(-6, -4);
      ctx.bezierCurveTo(-18, -44, -10, -74, -2, -78);
      ctx.bezierCurveTo(8, -70, 12, -38, 7, -4);
      ctx.fill();
    });
    ctx.strokeStyle = "rgba(150,120,90,0.5)";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.stroke(new Path2D("M-70 -8 C-84 -46 -50 -76 -18 -62 C6 -50 4 -18 -10 -2"));
    disc(ctx, 42, -142, 5.6, "#3A2A2C");
    disc(ctx, 43.8, -144, 1.8, "#FFFFFF");
    disc(ctx, 28, -120, 11, "rgba(240,150,140,0.4)");
    ctx.fillStyle = "#D98A80";
    ctx.beginPath();
    ctx.ellipse(70, -142, 5, 3.6, 0.3, 0, TAU);
    ctx.fill();
  });
}

function osmanthusBranch(c: Card, x: number, y: number, k: number, flip: boolean): void {
  const { ctx } = c;
  at(ctx, x, y, { scale: k, flip }, () => {
    const main = { x0: -20, y0: 40, cx: 190, cy: 40, x1: 400, y1: 190 };
    const side = { x0: 150, y0: 62, cx: 190, cy: 170, x1: 160, y1: 300 };
    stem(ctx, main, 13, 4, "#4A3326");
    stem(ctx, side, 7, 2.6, "#4A3326");
    const leaves: [typeof main, number, number, number][] = [[main, 0.16, -0.9, 110], [main, 0.24, 0.9, 120], [main, 0.42, -0.8, 116], [main, 0.55, 0.85, 124], [main, 0.7, -0.75, 104], [main, 0.84, 0.7, 104], [main, 1, 0, 98], [side, 0.4, 0.9, 104], [side, 0.62, -0.8, 100], [side, 0.86, 0.7, 92], [side, 1, 0, 88]];
    leaves.forEach(([curve, u, da, l], i) => {
      const v = 1 - u;
      const px = v * v * curve.x0 + 2 * v * u * curve.cx + u * u * curve.x1;
      const py = v * v * curve.y0 + 2 * v * u * curve.cy + u * u * curve.y1;
      const a = Math.atan2(v * (curve.cy - curve.y0) + u * (curve.y1 - curve.cy), v * (curve.cx - curve.x0) + u * (curve.x1 - curve.cx));
      leaf(ctx, px, py, l, l * 0.36, a + da, { color: i % 2 ? "#3F7F63" : "#2F6B5A", vein: "rgba(240,214,150,0.6)" });
      if (i % 2 === 0 || i > 6) osmanthus(ctx, px + 6, py + 8, 26, i + 3);
    });
    osmanthus(ctx, 220, 74, 28, 21);
    osmanthus(ctx, 160, 190, 26, 34);
  });
}

export const midAutumn: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#0A2038"], [0.5, "#174661"], [1, "#24647A"]]));
  starfield(ctx, { x: 0, y: 0, w, h: h * 0.6 }, 70, "#FFEFC4", 5, 0.08);
  const m = by(c, { x: 500, y: 454, r: 306 }, { x: 340, y: 430, r: 262 }, { x: 500, y: 620, r: 372 });
  glowDisc(ctx, m.x, m.y, m.r, ["#FFF6DA", "#F5CF7C"], "#FFDF9A", 1.75);
  const moon = circle(m.x, m.y, m.r);
  if (c.photo) {
    const hole = circle(m.x, m.y, m.r - 16);
    photoIn(c, hole, { x: m.x - m.r, y: m.y - m.r, w: m.r * 2, h: m.r * 2 });
    innerShadow(ctx, hole, "rgba(90,50,0,0.4)", 26, 0, 4);
  } else {
    scoped(ctx, () => {
      ctx.clip(moon);
      const rnd = seeded(6);
      for (let i = 0; i < 9; i++) disc(ctx, m.x + rnd.range(-0.75, 0.75) * m.r, m.y + rnd.range(-0.8, 0.5) * m.r, m.r * rnd.range(0.05, 0.2), "rgba(226,170,80,0.16)");
      floatCloud(ctx, m.x - m.r * 0.3, m.y - m.r * 0.34, m.r * 0.34, "rgba(255,250,232,0.75)", "rgba(204,142,58,0.55)");
      floatCloud(ctx, m.x + m.r * 0.42, m.y + m.r * 0.06, m.r * 0.3, "rgba(255,250,232,0.75)", "rgba(204,142,58,0.55)", true);
    });
  }
  ring(ctx, m.x, m.y, m.r - 8, "rgba(255,247,220,0.75)", 2);
  doubleRing(ctx, m.x, m.y, m.r + 22, "rgba(255,226,160,0.4)", 1.8, 12);
  osmanthusBranch(c, 0, by(c, 0, -10, 30), by(c, 0.96, 0.74, 1.16), false);
  if (!c.square) osmanthusBranch(c, w, by(c, -36, 0, -10), by(c, 0.6, 0, 0.74), true);

  const line = gold(ctx, all, GOLD_SOFT);
  const y = by(c, 730, 640, 1000);
  const row = (dy: number, r: number, color: string, xs: readonly number[], quiet = false): void => clouds(ctx, xs.map((x, i) => ({ x, y: y + dy * by(c, 1, 0.8, 1) + (i % 2 ? r * 0.26 : 0), r: r * (i % 3 === 1 ? 0.86 : 1), turn: x < 500 ? 1 : -1 })), h + 20, color, { line: quiet ? "rgba(240,212,150,0.3)" : line, width: 2.6, shade: "rgba(4,18,32,0.5)", blur: 34 });
  row(-26, 104, "#4F93A4", [-10, 168, 830, 1010]);
  row(52, 98, "#2E7189", [70, 236, 400, 604, 768, 936]);
  rabbit(c, by(c, 778, 640, 800), y + by(c, 8, 6, 12), by(c, 170, 138, 206), true);
  row(130, 112, "#195270", [-20, 160, 330, 510, 690, 850, 1020]);
  // Deep blue ground for the text
  row(210, 118, "#0E3450", [60, 250, 440, 630, 820, 990], true);
  const top = y + by(c, 236, 160, 236);
  fillBox(ctx, { x: 0, y: top, w, h: h - top }, linear(ctx, 0, top, 0, h, [[0, "rgba(14,52,80,0)"], [0.22, "rgba(12,42,66,0.96)"], [1, "#0A2A45"]]));

  const area = by(c, { x: 120, y: 946, w: 760, h: 320 }, { x: 640, y: 130, w: 300, h: 390 }, { x: 110, y: 1262, w: 780, h: 420 });
  if (c.square) {
    stack(c, { x: 90, y: 836, w: 820, h: 126 }, [{ text: t.message, size: 34, face: "serif", weight: 500, color: CREAM, maxLines: 3, lineHeight: 1.6 }, { text: [t.to, t.from, dateOf(c, "plain")].filter(Boolean).join("　"), size: 23, face: "serif", color: "#F0CC8E", gap: 18, maxLines: 2 }], { valign: "middle" });
    stack(c, area, [{ text: t.title, size: c.en ? 72 : 128, face: "serif", weight: 900, color: goldFill(), maxLines: 3, lineHeight: 1.2, tracking: c.en ? 0 : 0.06, foil: "rgba(4,18,32,0.7)", min: 0.45 }], { valign: "middle" });
  } else {
    stack(c, area, [
      { text: t.title, size: by(c, c.en ? 82 : 112, 0, c.en ? 96 : 136), face: "serif", weight: 900, color: goldFill(), tracking: c.en ? 0 : 0.12, maxLines: c.en ? 2 : 1, lineHeight: 1.18, foil: "rgba(4,18,32,0.7)", min: 0.45 },
      { text: t.to, size: 32, face: "serif", weight: 600, color: CREAM, gap: 32 },
      { text: t.message, size: by(c, 37, 34, 42), face: "serif", weight: 500, color: CREAM, gap: t.to ? 18 : 36, maxLines: 4, lineHeight: 1.72, tracking: c.en ? 0 : 0.08 },
      { text: [t.from, dateOf(c, "plain")].filter(Boolean).join("　"), size: 26, face: "serif", color: "#F0CC8E", gap: 28, maxLines: 2, tracking: c.en ? 0 : 0.05 },
    ]);
  }
  vignette(ctx, all, "#04121F", 0.28);
  paperTexture(ctx, all, 0.04);
};
