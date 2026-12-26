/** 聖誕, 新年, 情人節, 早安. */
import type { Ctx } from "../../types.ts";
import { alpha, darken, lighten, mix } from "../kit/color.ts";
import { lunarDate, MONTHS_EN, weekday } from "../kit/date.ts";
import { at, disc, fillBox, gold, GOLD_SOFT, goldFill, linear, paperTexture, radial, ring, scoped, shadow } from "../kit/draw.ts";
import { seeded, TAU } from "../kit/math.ts";
import { put, typeFit } from "../kit/type.ts";
import type { Box } from "../types.ts";
import { by, type Card, circle, dateOf, type Draw, innerShadow, momentOf, pathOf, photoIn, sheet, stack } from "./kit.ts";
import { bow, clouds, glint, glowDisc, glyph, starfield } from "./ornament.ts";
import { firework, heartPath, snow } from "./party.ts";

// ---------------------------------------------------------------------------------------------
// 聖誕: a fir wreath around the picture
// ---------------------------------------------------------------------------------------------

/** Adds one fir twig to the current path. */
function twig(ctx: Ctx, x: number, y: number, l: number, a: number): void {
  ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
  const n = 11;
  for (let i = 0; i < n; i++) {
    const t = 0.06 + (i / n) * 0.92;
    const bx = x + Math.cos(a) * l * t;
    const by_ = y + Math.sin(a) * l * t;
    const q = l * 0.36 * (1 - t * 0.55);
    for (const s of [-1, 1]) {
      const b = a + s * (0.78 - t * 0.3);
      ctx.moveTo(bx, by_);
      ctx.lineTo(bx + Math.cos(b) * q, by_ + Math.sin(b) * q);
    }
  }
}

function bauble(ctx: Ctx, x: number, y: number, r: number, color: string, thread = 0): void {
  if (thread) {
    ctx.strokeStyle = alpha("#F3D58F", 0.75);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y - r - thread);
    ctx.lineTo(x, y - r);
    ctx.stroke();
  }
  sheet(ctx, circle(x, y, r), radial(ctx, x - r * 0.34, y - r * 0.38, r * 0.08, r * 1.25, [[0, lighten(color, 0.62)], [0.32, lighten(color, 0.12)], [0.75, color], [1, darken(color, 0.36)]]), { shade: "rgba(0,14,8,0.5)", blur: r * 0.5, dy: r * 0.2 });
  fillBox(ctx, { x: x - r * 0.2, y: y - r * 1.16, w: r * 0.4, h: r * 0.24 }, "#E9C878", r * 0.05);
  ctx.fillStyle = "rgba(255,255,255,0.65)";
  ctx.beginPath();
  ctx.ellipse(x - r * 0.38, y - r * 0.42, r * 0.17, r * 0.1, -0.8, 0, TAU);
  ctx.fill();
}

function firTree(ctx: Ctx, x: number, base: number, h: number, color: string): void {
  fillBox(ctx, { x: x - h * 0.03, y: base - h * 0.1, w: h * 0.06, h: h * 0.12 }, "#4A3527");
  for (const [t, s] of [[0.08, 0.31], [0.34, 0.25], [0.58, 0.18]] as const) {
    const y = base - h * t;
    const p = new Path2D();
    p.moveTo(x, y - h * 0.42);
    p.quadraticCurveTo(x + h * s * 0.45, y - h * 0.12, x + h * s, y);
    p.quadraticCurveTo(x, y + h * 0.05, x - h * s, y);
    p.quadraticCurveTo(x - h * s * 0.45, y - h * 0.12, x, y - h * 0.42);
    ctx.fillStyle = color;
    ctx.fill(p);
    // Snow on the boughs
    ctx.fillStyle = "rgba(240,247,255,0.92)";
    ctx.beginPath();
    ctx.moveTo(x, y - h * 0.42);
    ctx.quadraticCurveTo(x + h * s * 0.36, y - h * 0.14, x + h * s * 0.62, y - h * 0.07);
    ctx.quadraticCurveTo(x + h * s * 0.3, y - h * 0.02, x + h * s * 0.16, y - h * 0.1);
    ctx.quadraticCurveTo(x, y - h * 0.04, x - h * s * 0.2, y - h * 0.11);
    ctx.quadraticCurveTo(x - h * s * 0.2, y - h * 0.2, x, y - h * 0.42);
    ctx.fill();
  }
}

/** A village under the moon, in a circle. */
function village(c: Card, x: number, y: number, r: number): void {
  const { ctx } = c;
  scoped(ctx, () => {
    ctx.clip(circle(x, y, r));
    at(ctx, x, y, { scale: r / 200 }, () => {
      fillBox(ctx, { x: -200, y: -200, w: 400, h: 400 }, linear(ctx, 0, -200, 0, 120, [[0, "#122B52"], [0.6, "#375C90"], [1, "#9DB4D3"]]));
      starfield(ctx, { x: -190, y: -190, w: 380, h: 190 }, 46, "#FFFFFF", 5, 0.12);
      glowDisc(ctx, 84, -100, 34, ["#FFFBE6", "#FFE9AE"], "#FFEFC0", 2.6);
      ctx.fillStyle = "#C9D8EC";
      ctx.fill(new Path2D("M-200 40 C-150 -10 -100 -6 -50 30 C0 -20 60 -26 110 24 C150 0 180 4 200 20 L200 200 L-200 200 Z"));
      for (const [tx, ty, th, col] of [[-158, 62, 120, "#2B5B57"], [-122, 72, 92, "#34695F"], [146, 58, 130, "#2B5B57"], [176, 74, 96, "#34695F"]] as const) firTree(ctx, tx, ty, th, col);
      ctx.fillStyle = "#E7EEF8";
      ctx.fill(new Path2D("M-200 70 C-120 34 -40 44 20 66 C90 40 150 46 200 66 L200 200 L-200 200 Z"));
      const house = (hx: number, hy: number, w: number, h: number, wall: string): void => {
        fillBox(ctx, { x: hx + w * 0.62, y: hy - h * 1.62, w: w * 0.13, h: h * 0.6 }, "#7C4A3A");
        fillBox(ctx, { x: hx + w * 0.6, y: hy - h * 1.68, w: w * 0.17, h: h * 0.12 }, "#FFFFFF", 3);
        fillBox(ctx, { x: hx, y: hy - h, w, h }, linear(ctx, 0, hy - h, 0, hy, [[0, wall], [1, darken(wall, 0.18)]]));
        const roof = new Path2D(`M${hx - w * 0.12} ${hy - h * 0.94} L${hx + w * 0.5} ${hy - h * 1.72} L${hx + w * 1.12} ${hy - h * 0.94} Q${hx + w * 1.12} ${hy - h * 0.82} ${hx + w * 1.02} ${hy - h * 0.86} L${hx + w * 0.5} ${hy - h * 1.46} L${hx - w * 0.02} ${hy - h * 0.86} Q${hx - w * 0.12} ${hy - h * 0.82} ${hx - w * 0.12} ${hy - h * 0.94} Z`);
        ctx.fillStyle = darken(wall, 0.1);
        ctx.fill(new Path2D(`M${hx} ${hy - h} L${hx + w * 0.5} ${hy - h * 1.6} L${hx + w} ${hy - h} Z`));
        ctx.fillStyle = "#FFFFFF";
        ctx.fill(roof);
        const lit = (wx: number, wy: number, ww: number, wh: number): void => {
          disc(ctx, wx + ww / 2, wy + wh / 2, ww * 1.5, radial(ctx, wx + ww / 2, wy + wh / 2, 1, ww * 1.5, [[0, "rgba(255,206,110,0.75)"], [1, "rgba(255,206,110,0)"]]));
          fillBox(ctx, { x: wx, y: wy, w: ww, h: wh }, "#FFD98A", 2);
          ctx.fillStyle = "#8A5A3C";
          ctx.fillRect(wx + ww / 2 - 1, wy, 2, wh);
          ctx.fillRect(wx, wy + wh / 2 - 1, ww, 2);
        };
        lit(hx + w * 0.14, hy - h * 0.72, w * 0.24, h * 0.32);
        lit(hx + w * 0.62, hy - h * 0.72, w * 0.24, h * 0.32);
        lit(hx + w * 0.42, hy - h * 1.22, w * 0.16, h * 0.2);
        fillBox(ctx, { x: hx + w * 0.42, y: hy - h * 0.46, w: w * 0.17, h: h * 0.46 }, "#5B2E26", [w * 0.08, w * 0.08, 0, 0]);
      };
      house(-86, 92, 92, 62, "#B4533F");
      house(34, 88, 76, 52, "#C98A4B");
      ctx.fillStyle = "#FFFFFF";
      ctx.fill(new Path2D("M-200 106 C-130 74 -60 84 0 98 C70 82 140 84 200 104 L200 200 L-200 200 Z"));
      firTree(ctx, -150, 142, 108, "#2F6E5B");
      firTree(ctx, 136, 146, 118, "#2F6E5B");
      ctx.fillStyle = "rgba(170,192,220,0.5)";
      ctx.fill(new Path2D("M-46 96 C-40 120 -10 130 -20 200 L40 200 C36 150 -10 130 -28 95 Z"));
      snow(ctx, { x: -200, y: -200, w: 400, h: 380 }, 70, 8, "#FFFFFF");
    });
  });
}

export const christmas: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const q = by(c, { x: 500, y: 500, r: 312 }, { x: 322, y: 500, r: 240 }, { x: 500, y: 660, r: 356 });
  fillBox(ctx, all, radial(ctx, q.x, q.y, 0, Math.hypot(w, h) * 0.68, [[0, "#2A6A54"], [0.5, "#174436"], [1, "#0A251D"]]));
  const text = by(c, { x: 100, y: 906, w: 800, h: 350 }, { x: 624, y: 150, w: 320, h: 700 }, { x: 90, y: 1116, w: 820, h: 540 });
  snow(ctx, all, by(c, 190, 150, 260), 12, "#FFFFFF", { flakes: 9, free: [text] });
  for (const [x, l, r, col] of by(
    c,
    [[92, 210, 34, "#D9A441"], [196, 96, 24, "#C23A34"], [812, 78, 26, "#E9DFC9"], [908, 176, 36, "#C23A34"]] as const,
    [[700, 40, 22, "#C23A34"], [806, 84, 28, "#D9A441"], [912, 30, 24, "#E9DFC9"]] as const,
    [[96, 250, 40, "#D9A441"], [214, 120, 28, "#C23A34"], [800, 92, 30, "#E9DFC9"], [908, 214, 42, "#C23A34"]] as const,
  ))
    bauble(ctx, x, l + r, r, col, l);
  // Picture first, the twigs reach over its edge
  const pr = q.r * 0.83;
  const pane = circle(q.x, q.y, pr);
  if (c.photo) photoIn(c, pane, { x: q.x - pr, y: q.y - pr, w: pr * 2, h: pr * 2 });
  else village(c, q.x, q.y, pr);
  innerShadow(ctx, pane, "rgba(4,24,16,0.65)", 40, 0, 6);
  scoped(ctx, () => {
    shadow(ctx, "rgba(0,14,8,0.6)", 44, 0, 18);
    ring(ctx, q.x, q.y, q.r, "#10392B", q.r * 0.2);
  });
  const rnd = seeded(24);
  (["#14472F", "#1D6042", "#2F7D55", "#4E9A6D"] as const).forEach((color, i) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = q.r * 0.0115;
    ctx.lineCap = "round";
    ctx.beginPath();
    const n = [58, 54, 46, 30][i] as number;
    for (let k = 0; k < n; k++) {
      const a = ((k + i * 0.37) * TAU) / n + rnd.range(-0.05, 0.05);
      const side = k % 2 ? rnd.range(0.2, 1) : rnd.range(-1, -0.2);
      const d = q.r * (1 + side * (i === 3 ? 0.05 : 0.075));
      twig(ctx, q.x + Math.cos(a) * d, q.y + Math.sin(a) * d, q.r * rnd.range(0.25, 0.34) * (i === 3 ? 0.8 : 1), a + Math.PI / 2 - side * 0.86);
    }
    ctx.stroke();
  });
  // Lights, berries, baubles, bow
  for (let k = 0; k < 26; k++) {
    const a = (k * TAU) / 26 + 0.1;
    const d = q.r * (1 + Math.sin(k * 2.4) * 0.1);
    const x = q.x + Math.cos(a) * d;
    const y = q.y + Math.sin(a) * d;
    disc(ctx, x, y, 17, radial(ctx, x, y, 1, 17, [[0, "rgba(255,222,140,0.75)"], [1, "rgba(255,222,140,0)"]]));
    disc(ctx, x, y, 4, "#FFF3CC");
  }
  const k = q.r / 312;
  const place = (deg: number, off = 0): [number, number] => [q.x + Math.cos((deg * TAU) / 360) * (q.r + off * k), q.y + Math.sin((deg * TAU) / 360) * (q.r + off * k)];
  for (const [deg, off] of [[-150, 8], [-104, -10], [-62, 10], [-22, -6], [14, 8], [166, 8], [-178, -14]] as const) {
    const [x, y] = place(deg, off);
    for (const [dx, dy] of [[-10, 6], [10, 5], [0, -10]] as const) {
      disc(ctx, x + dx * k, y + dy * k, 11.5 * k, radial(ctx, x + dx * k - 3, y + dy * k - 4, 1, 14 * k, [[0, "#FF8B78"], [0.4, "#D93A33"], [1, "#8E1A1E"]]));
    }
  }
  for (const [deg, off, r, col] of [[48, 4, 34, "#D9A441"], [30, -14, 24, "#C23A34"], [132, 4, 34, "#D9A441"], [150, -12, 25, "#E9DFC9"], [-84, 0, 27, "#D9A441"], [-128, 4, 22, "#C23A34"], [-40, 4, 23, "#E9DFC9"]] as const) {
    const [x, y] = place(deg, off);
    bauble(ctx, x, y, r * k, col);
  }
  bow(ctx, q.x, q.y + q.r * 1.06, q.r * 0.74, "#C62F2D", { tail: 0.62 });
  const title = c.en ? "script" : "serif";
  stack(
    c,
    text,
    [
      { text: t.to, size: by(c, 34, 30, 42), face: "serif", weight: 600, color: "#E9F2EA" },
      { text: t.title, size: by(c, c.en ? 124 : 118, c.en ? 100 : 116, c.en ? 142 : 142), face: title, weight: c.en ? 700 : 900, color: goldFill(GOLD_SOFT), foil: "rgba(4,26,18,0.75)", tracking: c.en ? 0 : 0.1, maxLines: c.square ? 3 : 2, lineHeight: 1.18, min: 0.45, gap: 18 },
      { text: t.message, size: by(c, 34, 30, 42), face: "serif", weight: 500, color: "#F2F5EC", gap: 24, maxLines: 6, lineHeight: 1.66, tracking: c.en ? 0 : 0.03 },
      { text: [t.from, dateOf(c, "dots")].filter(Boolean).join("　"), size: by(c, 27, 25, 33), face: "serif", color: "#E8CB8E", gap: 26, maxLines: 2 },
    ],
    { valign: "middle" },
  );
  paperTexture(ctx, all, 0.04);
};

// ---------------------------------------------------------------------------------------------
// 新年: four golden figures, the round one holds the picture
// ---------------------------------------------------------------------------------------------

function clock(c: Card, x: number, y: number, r: number): void {
  const { ctx } = c;
  disc(ctx, x, y, r, radial(ctx, x, y - r * 0.3, 0, r * 1.4, [[0, "#2A3B7C"], [1, "#121A44"]]));
  for (let i = 0; i < 60; i++) {
    const a = (i * TAU) / 60;
    const big = i % 5 === 0;
    ctx.strokeStyle = alpha("#F3D58F", big ? 0.95 : 0.4);
    ctx.lineWidth = big ? r * 0.034 : r * 0.014;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r * 0.9, y + Math.sin(a) * r * 0.9);
    ctx.lineTo(x + Math.cos(a) * r * (big ? 0.76 : 0.85), y + Math.sin(a) * r * (big ? 0.76 : 0.85));
    ctx.stroke();
  }
  // Two minutes to twelve
  for (const [a, l, lw] of [[-Math.PI / 2 - 0.02, 0.44, 0.062], [-Math.PI / 2 - TAU / 30, 0.68, 0.04]] as const) {
    ctx.strokeStyle = "#FFE9B8";
    ctx.lineCap = "round";
    ctx.lineWidth = r * lw;
    ctx.beginPath();
    ctx.moveTo(x - Math.cos(a) * r * 0.1, y - Math.sin(a) * r * 0.1);
    ctx.lineTo(x + Math.cos(a) * r * l, y + Math.sin(a) * r * l);
    ctx.stroke();
  }
  disc(ctx, x, y, r * 0.06, "#FFE9B8");
}

function skyline(c: Card, base: number, top: number, seed: number, color: string, light: string): void {
  const { ctx, w } = c;
  const rnd = seeded(seed);
  let x = -10;
  while (x < w + 10) {
    const bw = rnd.range(34, 86);
    const bh = (base - top) * rnd.range(0.35, 1);
    ctx.fillStyle = color;
    ctx.fillRect(x, base - bh, bw + 1, bh);
    if (rnd() < 0.3) ctx.fillRect(x + bw / 2 - 2, base - bh - 26, 4, 28);
    ctx.fillStyle = light;
    for (let yy = base - bh + 12; yy < base - 8; yy += 15) for (let xx = x + 8; xx < x + bw - 8; xx += 12) if (rnd() < 0.34) ctx.fillRect(xx, yy, 5, 7);
    x += bw + rnd.range(0, 10);
  }
}

export const newYear: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#0A0F2B"], [0.55, "#182357"], [1, "#2D3479"]]));
  const text = by(c, { x: 100, y: 880, w: 800, h: 330 }, { x: 600, y: 170, w: 344, h: 620 }, { x: 90, y: 1120, w: 820, h: 440 });
  starfield(ctx, { x: 0, y: 0, w, h: h * 0.7 }, 90, "#FFFFFF", 31, 0.08, [text]);
  const works = by(
    c,
    [[190, 190, 210, "#FFD27A", "#FF9A76", 3], [850, 270, 190, "#8FD3FF", "#B9A2FF", 8], [560, 110, 120, "#FF9FB2", "#FFD6A0", 5], [120, 640, 120, "#B9A2FF", "#8FD3FF", 9]] as const,
    [[120, 130, 150, "#FFD27A", "#FF9A76", 3], [900, 150, 170, "#8FD3FF", "#B9A2FF", 8], [560, 80, 100, "#FF9FB2", "#FFD6A0", 5]] as const,
    [[200, 240, 240, "#FFD27A", "#FF9A76", 3], [850, 350, 210, "#8FD3FF", "#B9A2FF", 8], [560, 150, 140, "#FF9FB2", "#FFD6A0", 5], [110, 900, 150, "#B9A2FF", "#8FD3FF", 9], [900, 1010, 120, "#FFD27A", "#FF9FB2", 6]] as const,
  );
  for (const [x, y, r, a, b, s] of works) firework(ctx, x, y, r, [a, b], s);
  skyline(c, h, h - by(c, 150, 104, 220), 6, "#1A2259", "rgba(255,214,140,0.28)");
  skyline(c, h, h - by(c, 92, 64, 140), 17, "#101640", "rgba(255,214,140,0.42)");

  const now = momentOf(c)?.year;
  const year = (t.year || (now ? String(now) : "")).replace(/\D/g, "").slice(0, 4);
  const zero = year.indexOf("0");
  const metal = goldFill(GOLD_SOFT);
  const D = by(c, { x: 150, y: 150, w: 700, h: 700, two: true }, { x: 60, y: 176, w: 500, h: 620, two: true }, { x: 110, y: 250, w: 780, h: 830, two: true });
  // Two by two; other lengths, or no 0 for the picture, stay in one row above it.
  const quad = year.length === 4 && (zero >= 0 || !c.photo);
  const roundPicture = (x: number, y: number, r: number, band: number): void => {
    scoped(ctx, () => {
      shadow(ctx, "rgba(3,5,24,0.6)", 36, 0, 14);
      ring(ctx, x, y, r - band / 2, gold(ctx, { x: x - r, y: y - r, w: r * 2, h: r * 2 }, GOLD_SOFT), band);
    });
    const q = r - band - 6;
    if (c.photo) {
      const p = circle(x, y, q);
      photoIn(c, p, { x: x - q, y: y - q, w: q * 2, h: q * 2 });
      innerShadow(ctx, p, "rgba(5,8,34,0.6)", 18, 0, 6);
    } else clock(c, x, y, q);
    ring(ctx, x, y, r - band * 0.5, "rgba(255,250,230,0.55)", 2);
  };
  if (quad) {
    const cw = D.w / 2;
    const ch = D.h / 2;
    [...year].forEach((n, i) => {
      const cx = D.x + cw * (i % 2) + cw / 2;
      const cy = D.y + ch * Math.floor(i / 2) + ch / 2;
      if (i === zero) roundPicture(cx, cy, Math.min(cw, ch) * 0.475, Math.min(cw, ch) * 0.105);
      else {
        const b = typeFit(n, { face: "geo", size: ch * 1.18, weight: 800, lang: "en", maxWidth: cw * 0.98, maxLines: 1 });
        scoped(ctx, () => {
          shadow(ctx, "rgba(3,5,24,0.7)", 34, 0, 14);
          put(ctx, b, cx, cy - b.size * 0.5, "#6B4A17", { anchor: "center" });
        });
        put(ctx, b, cx, cy - b.size * 0.5, metal, { anchor: "center" });
      }
    });
  } else {
    if (year) {
      const b = typeFit(year, { face: "geo", size: D.h * 0.36, weight: 800, lang: "en", maxWidth: D.w, maxLines: 1 });
      put(ctx, b, D.x + D.w / 2, D.y, metal, { anchor: "center" });
    }
    const r = Math.min(D.w, D.h * (year ? 0.62 : 0.9)) / 2;
    roundPicture(D.x + D.w / 2, D.y + D.h - r, r, r * 0.1);
  }
  stack(
    c,
    text,
    [
      { text: t.title, size: by(c, c.en ? 100 : 106, c.en ? 84 : 116, c.en ? 116 : 130), face: "serif", weight: 900, color: "#FFFFFF", tracking: c.en ? 0 : 0.14, maxLines: c.square ? 3 : 2, lineHeight: 1.18, min: 0.45, foil: "rgba(5,8,34,0.6)" },
      { text: t.message, size: by(c, 34, 30, 42), face: "serif", weight: 500, color: "#DCE2FF", gap: 26, maxLines: 6, lineHeight: 1.7, tracking: c.en ? 0 : 0.03 },
      { text: [t.from, dateOf(c, "dots")].filter(Boolean).join("　"), size: by(c, 27, 25, 33), face: "serif", weight: 600, color: "#F3D58F", gap: 26, maxLines: 2 },
    ],
    { valign: "middle" },
  );
  paperTexture(ctx, all, 0.03);
};

// ---------------------------------------------------------------------------------------------
// 情人節: hearts cut into layers of paper
// ---------------------------------------------------------------------------------------------

function paperHeart(ctx: Ctx, x: number, y: number, s: number, color: string, a: number): void {
  at(ctx, x, y, { rotate: a }, () => {
    const p = heartPath(0, 0, s);
    sheet(ctx, p, color, { shade: "rgba(120,20,45,0.32)", blur: s * 0.2, dx: 2, dy: s * 0.09 });
    scoped(ctx, () => {
      ctx.clip(p);
      fillBox(ctx, { x: 0, y: -s, w: s, h: s * 2 }, linear(ctx, 0, 0, s * 0.5, 0, [[0, "rgba(110,10,40,0.24)"], [1, "rgba(110,10,40,0.05)"]]));
      fillBox(ctx, { x: -s, y: -s, w: s, h: s * 2 }, linear(ctx, -s * 0.5, 0, 0, 0, [[0, "rgba(255,255,255,0)"], [1, "rgba(255,255,255,0.32)"]]));
    });
  });
}

export const valentine: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#FCE4E1"], [1, "#FBD9D8"]]));
  const q = by(c, { x: 500, y: 520, s: 900 }, { x: 330, y: 510, s: 640 }, { x: 500, y: 690, s: 980 });
  const layers = ["#F8CBCB", "#F2A9AE", "#E77F8C", "#D4536A", "#B22A48"];
  layers.forEach((color, i) => {
    const s = q.s * (1 - i * 0.088);
    const p = heartPath(q.x, q.y + i * q.s * 0.004, s);
    ctx.fillStyle = color;
    ctx.fill(p);
    innerShadow(ctx, p, `rgba(120,16,44,${0.34 + i * 0.05})`, q.s * 0.026, q.s * 0.004, q.s * 0.012);
  });
  const s = q.s * 0.565;
  const heartBox: Box = { x: q.x - s / 2, y: q.y + q.s * 0.02 - s * 0.46, w: s, h: s * 0.92 };
  const inner = heartPath(q.x, q.y + q.s * 0.02, s);
  if (c.photo) {
    photoIn(c, inner, heartBox, { x: 0.5, y: 0.3 });
    innerShadow(ctx, inner, "rgba(90,8,34,0.6)", q.s * 0.026, q.s * 0.004, q.s * 0.012);
  } else {
    ctx.fillStyle = "#8F1734";
    ctx.fill(inner);
    innerShadow(ctx, inner, "rgba(60,0,20,0.7)", q.s * 0.026, q.s * 0.004, q.s * 0.012);
    if (c.en) {
      const b = typeFit("Love", { face: "script", size: s * 0.42, weight: 700, lang: "en", maxWidth: s * 0.72, maxLines: 1 });
      put(ctx, b, q.x, q.y - s * 0.08 - b.size * 0.42, "#FFE3DA", { anchor: "center" });
    } else glyph(ctx, c.lang === "zh-Hans" ? "爱" : "愛", q.x, q.y - s * 0.04, s * 0.42, "#FFE3DA", { lang: c.lang, face: "kai", weight: 700 });
  }
  const around = by(
    c,
    [[96, 150, 74, "#D4536A", -0.35], [904, 118, 58, "#E77F8C", 0.3], [60, 780, 52, "#E77F8C", 0.2], [930, 760, 80, "#B22A48", 0.34], [200, 900, 34, "#D4536A", -0.2], [812, 910, 34, "#F2A9AE", 0.4], [500, 74, 30, "#B22A48", 0.1]] as const,
    [[70, 120, 56, "#D4536A", -0.35], [600, 110, 48, "#E77F8C", 0.3], [78, 880, 62, "#B22A48", -0.25], [560, 890, 50, "#D4536A", 0.34], [330, 80, 28, "#B22A48", 0.1], [930, 80, 40, "#E77F8C", 0.35], [910, 920, 52, "#B22A48", 0.3]] as const,
    [[100, 190, 84, "#D4536A", -0.35], [900, 150, 66, "#E77F8C", 0.3], [70, 1050, 58, "#E77F8C", 0.2], [926, 1040, 88, "#B22A48", 0.34], [220, 1160, 38, "#D4536A", -0.2], [800, 1170, 38, "#F2A9AE", 0.4], [470, 110, 34, "#B22A48", 0.1], [110, 1690, 60, "#D4536A", -0.3], [890, 1700, 46, "#E77F8C", 0.3]] as const,
  );
  for (const [x, y, k, col, a] of around) paperHeart(ctx, x, y, k, col, a);
  const deep = "#A11B3B";
  const text = by(c, { x: 110, y: 960, w: 780, h: 312 }, { x: 664, y: 150, w: 292, h: 690 }, { x: 100, y: 1200, w: 800, h: 440 });
  stack(
    c,
    text,
    [
      { text: t.to, size: by(c, 34, 30, 42), face: "serif", weight: 700, color: "#7A2438" },
      { text: t.title, size: by(c, c.en ? 112 : 104, c.en ? 90 : 92, c.en ? 132 : 128), face: c.en ? "script" : "serif", weight: c.en ? 700 : 900, color: deep, tracking: c.en ? 0 : 0.08, maxLines: c.square ? 3 : 2, lineHeight: 1.18, min: 0.45, gap: 14 },
      { text: t.message, size: by(c, 34, 30, 42), face: "serif", weight: 500, color: "#7A2438", gap: 22, maxLines: 6, lineHeight: 1.64, tracking: c.en ? 0 : 0.03 },
      { text: [t.from, dateOf(c, "dots")].filter(Boolean).join("　"), size: by(c, 27, 25, 33), face: "serif", weight: 600, color: "#C24A63", gap: 22, maxLines: 2 },
    ],
    { valign: "middle" },
  );
  paperTexture(ctx, all, 0.06);
};

// ---------------------------------------------------------------------------------------------
// 早安: a leaf of the day calendar
// ---------------------------------------------------------------------------------------------

/** First light over hills in the mist. */
function daybreak(c: Card, b: Box): void {
  const { ctx } = c;
  scoped(ctx, () => {
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip();
    fillBox(ctx, b, linear(ctx, 0, b.y, 0, b.y + b.h, [[0, "#7FA9C9"], [0.34, "#C9D7DA"], [0.6, "#FBE3C0"], [1, "#F9C99A"]]));
    const u = b.w / 1000;
    const sy = b.y + b.h * 0.5;
    const sx = b.x + b.w * 0.62;
    glowDisc(ctx, sx, sy, 104 * Math.max(u, 0.7), ["#FFFDF0", "#FFE3A0"], "#FFE9B8", 4.2);
    const m = Math.max(u, 0.66);
    clouds(ctx, [{ x: b.x + b.w * 0.16, y: b.y + b.h * 0.2, r: 34 * m }, { x: b.x + b.w * 0.24, y: b.y + b.h * 0.18, r: 50 * m }, { x: b.x + b.w * 0.33, y: b.y + b.h * 0.2, r: 36 * m }], b.y + b.h * 0.2 + 34 * m, "rgba(255,255,255,0.78)", { pill: 18 * m, shade: "rgba(90,120,150,0.12)" });
    const layers: [number, string, number, number][] = [[0.53, "#B9C3C6", 2, 0.05], [0.61, "#93AAB0", 5, 0.066], [0.71, "#6F929A", 9, 0.056], [0.82, "#4B7680", 12, 0.046], [0.92, "#2E5862", 15, 0.028]];
    layers.forEach(([at_, color, seed, amp], i) => {
      const rnd = seeded(seed);
      const y = b.y + b.h * at_;
      const waves = [[rnd.range(0.8, 1.3), rnd() * TAU, 0.62], [rnd.range(2, 2.8), rnd() * TAU, 0.3], [rnd.range(4.4, 6), rnd() * TAU, 0.1]] as const;
      const p = new Path2D();
      p.moveTo(b.x - 10, b.y + b.h + 10);
      for (let k = 0; k <= 60; k++) {
        const v = k / 60;
        const lift = waves.reduce((sum, [f, ph, q]) => sum + q * Math.sin(v * f * TAU + ph), 0);
        p.lineTo(b.x - 10 + (b.w + 20) * v, y - lift * b.h * amp);
      }
      p.lineTo(b.x + b.w + 10, b.y + b.h + 10);
      p.closePath();
      ctx.fillStyle = linear(ctx, 0, y - b.h * amp, 0, y + b.h * 0.16, [[0, color], [1, mix(color, "#FCE6CB", i < 4 ? 0.62 : 0.1)]]);
      ctx.fill(p);
    });
    // Trees on the last hill
    for (const [tx, s] of [[0.09, 92], [0.135, 66], [0.05, 58], [0.9, 78], [0.945, 54]] as const) {
      const x = b.x + b.w * tx;
      const y = b.y + b.h * 0.93;
      const k = s * m;
      ctx.fillStyle = "#1F444D";
      for (const [dy, r] of [[0, 0.3], [0.3, 0.24], [0.58, 0.17]] as const) {
        ctx.beginPath();
        ctx.moveTo(x, y - k * (dy + 0.55));
        ctx.lineTo(x + k * r, y - k * dy);
        ctx.lineTo(x - k * r, y - k * dy);
        ctx.fill();
      }
      ctx.fillRect(x - 3 * m, y - 4, 6 * m, 24 * m);
    }
    ctx.strokeStyle = "#4F6C78";
    ctx.lineWidth = 3.4 * m;
    ctx.lineCap = "round";
    for (const [bx, by_, s] of [[0.36, 0.33, 22], [0.42, 0.29, 17], [0.465, 0.345, 14]] as const) {
      const x = b.x + b.w * bx;
      const y = b.y + b.h * by_;
      const k = s * m;
      ctx.beginPath();
      ctx.moveTo(x - k, y - k * 0.3);
      ctx.quadraticCurveTo(x - k * 0.4, y - k * 0.6, x, y);
      ctx.quadraticCurveTo(x + k * 0.4, y - k * 0.6, x + k, y - k * 0.3);
      ctx.stroke();
    }
  });
}

export const goodMorning: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const paper = "#FBF7EE";
  const ink = "#2B2A28";
  const red = "#C8452F";
  fillBox(ctx, all, paper);
  const pic: Box = by(c, { x: 0, y: 0, w, h: 836 }, { x: 0, y: 0, w: 548, h }, { x: 0, y: 0, w, h: 1190 });
  if (c.photo) photoIn(c, pathOf(pic), pic);
  else daybreak(c, pic);
  const m = momentOf(c);
  const tab: Box = by(c, { x: 72, y: 716, w: 264, h: 324 }, { x: 446, y: 84, w: 212, h: 262 }, { x: 76, y: 1050, w: 306, h: 376 });
  if (m) {
    sheet(ctx, pathOf(tab, 10), "#FFFFFF", { shade: "rgba(40,30,20,0.34)", blur: 34, dy: 12 });
    const head = tab.h * 0.225;
    scoped(ctx, () => {
      ctx.clip(pathOf(tab, 10));
      fillBox(ctx, { ...tab, h: head }, red);
    });
    // Holes of the binding
    for (const s of [0.24, 0.76]) {
      disc(ctx, tab.x + tab.w * s, tab.y + 3, tab.w * 0.042, "rgba(60,20,10,0.55)");
      ring(ctx, tab.x + tab.w * s, tab.y - tab.w * 0.03, tab.w * 0.055, "#D9D3C6", tab.w * 0.024);
    }
    const month = c.en ? (MONTHS_EN[m.month - 1] as string).toUpperCase() : `${m.month} 月`;
    const mb = typeFit(month, { face: "sans", size: head * 0.5, weight: 700, lang: c.lang, maxWidth: tab.w * 0.8, maxLines: 1, tracking: c.en ? 0.1 : 0.04, min: head * 0.3 });
    put(ctx, mb, tab.x + tab.w / 2, tab.y + head * 0.56 - mb.size / 2, "#FFFFFF", { anchor: "center" });
    const db = typeFit(String(m.day), { face: "geo", size: tab.h * 0.55, weight: 700, lang: "en", maxWidth: tab.w * 0.84, maxLines: 1 });
    put(ctx, db, tab.x + tab.w / 2, tab.y + head + (tab.h * 0.595 - db.size) / 2, ink, { anchor: "center" });
    const wb = typeFit(weekday(m, c.lang), { face: "sans", size: tab.h * 0.086, weight: 600, lang: c.lang, maxWidth: tab.w * 0.84, maxLines: 1, tracking: c.en ? 0.02 : 0.1 });
    put(ctx, wb, tab.x + tab.w / 2, tab.y + tab.h * 0.86 - wb.size / 2, "#6E675C", { anchor: "center" });
  } else if (t.date) {
    stack(c, { x: tab.x, y: tab.y + tab.h - 60, w: tab.w, h: 60 }, [{ text: t.date, size: 32, weight: 600, color: ink }], { align: "left", valign: "bottom" });
  }
  const lunar = m && !c.en ? lunarDate(m, c.lang) : null;
  const days = (y: number, mm: number, d: number): number => Math.round((Date.UTC(y, mm - 1, d) - Date.UTC(y, 0, 0)) / 864e5);
  const foot = [lunar ? `${lunar.year}　${lunar.day}` : m && c.en ? `Day ${days(m.year, m.month, m.day)} of ${days(m.year, 12, 31)}` : "", t.from].filter(Boolean);
  const text = by(c, { x: m ? 390 : 72, y: 882, w: m ? 538 : 856, h: 320 }, { x: 604, y: m ? 400 : 200, w: 340, h: m ? 450 : 640 }, { x: m ? 440 : 80, y: 1250, w: m ? 480 : 840, h: 320 });
  stack(
    c,
    text,
    [
      { text: t.title, size: by(c, c.en ? 96 : 138, c.en ? 78 : 116, c.en ? 104 : 156), face: "serif", weight: 900, color: ink, tracking: c.en ? -0.01 : 0.08, maxLines: c.square ? 3 : 2, lineHeight: 1.12, min: 0.45 },
      { text: t.message, size: by(c, 37, 32, 44), face: "serif", weight: 500, color: "#5A544A", gap: 34, maxLines: 6, lineHeight: 1.66, tracking: c.en ? 0 : 0.03 },
    ],
    { align: "left", valign: c.square ? "middle" : "top" },
  );
  // Foot: hairline, lunar date left, sender right
  const fx = by(c, 72, 604, 80);
  const fw = w - fx - by(c, 72, 56, 80);
  const fy = by(c, h - 104, h - 104, h - 134);
  fillBox(ctx, { x: fx, y: fy, w: fw, h: 2 }, "#D9D0BE");
  const size = by(c, 26, 23, 32);
  foot.forEach((s, i) => {
    const b = typeFit(s, { face: "serif", size, weight: 500, lang: c.lang, maxWidth: fw * (foot.length > 1 ? 0.56 : 1), maxLines: 1, tracking: c.en ? 0 : 0.06, min: size * 0.6 });
    put(ctx, b, i ? fx + fw : fx, fy + 24, "#8A8171", { anchor: i ? "right" : "left" });
  });
  if (!foot.length) glint(ctx, fx + fw / 2, fy + 1, 14, red);
  paperTexture(ctx, all, 0.04);
};
