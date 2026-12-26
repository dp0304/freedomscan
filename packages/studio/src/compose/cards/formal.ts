/** 邀請函 and 獎狀. */
import type { Ctx } from "../../types.ts";
import { alpha } from "../kit/color.ts";
import { weekday } from "../kit/date.ts";
import { at, disc, fillBox, gold, GOLD_SOFT, goldFill, linear, paperTexture, radial, ring, scoped } from "../kit/draw.ts";
import { TAU } from "../kit/math.ts";
import { put, type TypeBlock, typeFit } from "../kit/type.ts";
import type { Box } from "../types.ts";
import { arch, by, type Card, dateOf, type Draw, innerShadow, momentOf, pathOf, photoIn, sheet, stack } from "./kit.ts";
import { seigaiha } from "./ornament.ts";
import { laurel } from "./places.ts";

// ---------------------------------------------------------------------------------------------
// 邀請函: green and gold, art deco
// ---------------------------------------------------------------------------------------------

/** Frame whose corners go in by two steps. */
function stepped(b: Box, s: number): Path2D {
  const p = new Path2D();
  const { x, y, w, h } = b;
  const r = x + w;
  const d = y + h;
  const pts: [number, number][] = [
    [x + 2 * s, y], [r - 2 * s, y], [r - 2 * s, y + s], [r - s, y + s], [r - s, y + 2 * s], [r, y + 2 * s],
    [r, d - 2 * s], [r - s, d - 2 * s], [r - s, d - s], [r - 2 * s, d - s], [r - 2 * s, d],
    [x + 2 * s, d], [x + 2 * s, d - s], [x + s, d - s], [x + s, d - 2 * s], [x, d - 2 * s],
    [x, y + 2 * s], [x + s, y + 2 * s], [x + s, y + s], [x + 2 * s, y + s],
  ];
  pts.forEach(([px, py], i) => (i ? p.lineTo(px, py) : p.moveTo(px, py)));
  p.closePath();
  return p;
}

/** Fan of petals between two angles. */
function fan(ctx: Ctx, x: number, y: number, r: number, a0: number, a1: number, n: number, line: CanvasGradient | string, width: number, fill?: string): void {
  const step = (a1 - a0) / n;
  ctx.strokeStyle = line;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  for (const [q, inner] of [[1, 0.3], [0.8, 0.3]] as const) {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = a0 + step * i;
      const m = a + step / 2;
      const pr = r * q;
      ctx.moveTo(x + Math.cos(a) * r * inner, y + Math.sin(a) * r * inner);
      ctx.lineTo(x + Math.cos(a) * pr * 0.88, y + Math.sin(a) * pr * 0.88);
      ctx.quadraticCurveTo(x + Math.cos(m - step * 0.24) * pr * 1.04, y + Math.sin(m - step * 0.24) * pr * 1.04, x + Math.cos(m) * pr * 1.04, y + Math.sin(m) * pr * 1.04);
      ctx.quadraticCurveTo(x + Math.cos(m + step * 0.24) * pr * 1.04, y + Math.sin(m + step * 0.24) * pr * 1.04, x + Math.cos(a + step) * pr * 0.88, y + Math.sin(a + step) * pr * 0.88);
      ctx.lineTo(x + Math.cos(a + step) * r * inner, y + Math.sin(a + step) * r * inner);
    }
    if (q === 1 && fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(x, y, r * 0.3, a0, a1);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.2, a0, a1);
  ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = line;
  ctx.fill();
}

export const invitation: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const green = "#17382D";
  fillBox(ctx, all, radial(ctx, w * 0.5, h * 0.36, 0, Math.hypot(w, h) * 0.62, [[0, "#235041"], [0.6, green], [1, "#0F2820"]]));
  seigaiha(ctx, all, 50, "rgba(233,200,120,0.075)", 1.8, 4);
  const metal = gold(ctx, all, GOLD_SOFT);
  const F = { x: 44, y: 44, w: w - 88, h: h - 88 };
  const s = by(c, 30, 26, 36);
  // Quiet ground inside the frame
  ctx.fillStyle = "rgba(15,40,31,0.62)";
  ctx.fill(stepped({ x: F.x + 18, y: F.y + 18, w: F.w - 36, h: F.h - 36 }, s));
  ctx.strokeStyle = metal;
  ctx.lineWidth = 5;
  ctx.stroke(stepped(F, s));
  ctx.lineWidth = 1.8;
  ctx.stroke(stepped({ x: F.x + 18, y: F.y + 18, w: F.w - 36, h: F.h - 36 }, s));
  for (const [x, y, a] of [[F.x + 18 + s, F.y + F.h - 18 - s, -Math.PI / 2], [F.x + F.w - 18 - s, F.y + F.h - 18 - s, -Math.PI]] as const) if (!c.square) fan(ctx, x, y, by(c, 118, 0, 150), a, a + Math.PI / 2, 4, metal, 2.2);

  // Picture under an arch, or a rising sun in line and gold
  const A: Box = by(c, { x: 262, y: 132, w: 476, h: 372 }, { x: 108, y: 170, w: 330, h: 640 }, { x: 226, y: 196, w: 548, h: 560 });
  const pane = arch(A);
  for (const [d, lw] of [[24, 1.8], [12, 5]] as const) {
    ctx.strokeStyle = metal;
    ctx.lineWidth = lw;
    ctx.stroke(arch({ x: A.x - d, y: A.y - d, w: A.w + d * 2, h: A.h + d }));
  }
  const cx = A.x + A.w / 2;
  for (const u of [-0.44, -0.22, 0, 0.22, 0.44]) {
    const a = -Math.PI / 2 + u;
    const r0 = A.w / 2 + 38;
    const r1 = r0 + (u === 0 ? 40 : Math.abs(u) < 0.3 ? 28 : 18);
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, A.y + A.w / 2 + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, A.y + A.w / 2 + Math.sin(a) * r1);
    ctx.stroke();
  }
  if (c.photo) {
    photoIn(c, pane, A);
    innerShadow(ctx, pane, "rgba(5,24,17,0.6)", 22, 0, 8);
  } else
    scoped(ctx, () => {
      ctx.clip(pane);
      fillBox(ctx, A, linear(ctx, 0, A.y, 0, A.y + A.h, [[0, "#2C6350"], [1, "#1B4436"]]));
      const y = A.y + A.h * by(c, 0.8, 0.74, 0.78);
      const n = 15;
      for (let i = 0; i < n; i++) {
        const a = Math.PI + (i * Math.PI) / n;
        ctx.fillStyle = i % 2 ? "rgba(233,200,120,0.13)" : "rgba(233,200,120,0.34)";
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.arc(cx, y, A.h * 1.1, a, a + Math.PI / n);
        ctx.fill();
      }
      const r = A.w * 0.21;
      disc(ctx, cx, y, r * 1.25, "#1F4C3D");
      disc(ctx, cx, y, r, metal);
      for (const k of [1.25, 1.42]) ring(ctx, cx, y, r * k, metal, 2.4);
      // Hills and water
      ctx.fillStyle = "#143A2D";
      ctx.beginPath();
      ctx.rect(A.x, y, A.w, A.h);
      ctx.fill();
      ctx.strokeStyle = metal;
      ctx.lineWidth = 2.4;
      for (let i = 0; i < 9; i++) {
        const yy = y + 2 + i * (A.h * 0.034);
        const half = A.w * (0.5 - (i % 2) * 0.1 - i * 0.022);
        ctx.beginPath();
        ctx.moveTo(cx - half, yy);
        ctx.lineTo(cx + half, yy);
        ctx.stroke();
      }
      for (const side of [-1, 1]) {
        const bx = cx + side * A.w * 0.5;
        for (const [q, col] of [[1, "#1B4A3A"], [0.72, "rgba(33,87,69,0)"]] as const) {
          const p = new Path2D();
          p.moveTo(bx, y);
          p.lineTo(bx, y - A.h * 0.34 * q);
          p.quadraticCurveTo(bx - side * A.w * 0.12 * q, y - A.h * 0.3 * q, bx - side * A.w * 0.34 * q, y);
          p.closePath();
          ctx.fillStyle = col;
          ctx.fill(p);
          ctx.lineWidth = 2.4;
          ctx.stroke(p);
        }
      }
    });

  // Words
  const cream = "#F6EFD9";
  const T = by(c, { x: 130, y: 530, w: 740, h: 440 }, { x: 492, y: 126, w: 400, h: 440 }, { x: 120, y: 800, w: 760, h: 480 });
  const head = stack(
    c,
    T,
    [
      { text: t.title, size: by(c, c.en ? 84 : 104, c.en ? 66 : 96, c.en ? 92 : 122), face: "serif", weight: 900, color: goldFill(GOLD_SOFT), foil: "rgba(6,24,17,0.7)", tracking: c.en ? 0.01 : 0.3, maxLines: 2, lineHeight: 1.16, min: 0.45 },
      { text: t.to, size: by(c, 36, 30, 42), face: "serif", weight: 700, color: cream, gap: by(c, 26, 22, 34), maxLines: 2, lineHeight: 1.4 },
      { text: t.message, size: by(c, 29, 25, 34), face: "serif", weight: 500, color: "#D8DDCB", gap: by(c, 16, 16, 22), maxLines: 5, lineHeight: 1.66 },
      { text: t.name, size: by(c, 42, 34, 50), face: "serif", weight: 700, color: "#F1D9A0", gap: by(c, 26, 24, 36), maxLines: 3, lineHeight: 1.4 },
    ],
    { valign: c.square ? "top" : "middle" },
  );
  // Facts between hairlines
  const m = momentOf(c);
  const label = c.en ? ["Date", "Time", "Venue", "Host"] : c.lang === "zh-Hans" ? ["日期", "时间", "地点", "主办"] : ["日期", "時間", "地點", "主辦"];
  const day = m ? `${dateOf(c, "plain")}${c.en ? ", " : "　"}${weekday(m, c.lang)}` : t.date;
  const facts = ([[label[0], day], [label[1], t.time], [label[2], t.place], [label[3], t.from]] as [string, string][]).filter((f) => f[1]);
  const B = by(c, { x: 214, y: Math.max(head.bottom + 26, 960), w: 572, bottom: h - 132 }, { x: 500, y: Math.max(head.bottom + 22, 560), w: 384, bottom: h - 124 }, { x: 196, y: Math.max(head.bottom + 34, 1270), w: 608, bottom: h - 176 });
  let size = by(c, 28, 24, 34);
  const rsvp = t.contact ? 1.9 : 0;
  let blocks: { l: TypeBlock; v: TypeBlock }[] = [];
  let total = 0;
  for (; size > 12; size -= 1) {
    const lw = size * (c.en ? 3.6 : 3.4);
    blocks = facts.map(([l, v]) => ({ l: typeFit(l, { face: "serif", size: size * 0.92, weight: 500, lang: c.lang, maxWidth: lw, maxLines: 1, tracking: c.en ? 0.02 : 0.1 }), v: typeFit(v, { face: "serif", size, weight: 700, lang: c.lang, maxWidth: B.w - lw - size * 0.3, maxLines: 2, lineHeight: 1.36, min: size * 0.72 }) }));
    total = blocks.reduce((a, b) => a + b.v.h + size * 0.95, 0) + rsvp * size;
    if (total <= B.bottom - B.y) break;
  }
  let y = B.y + (B.bottom - B.y - total) * (c.square ? 0 : 0.4);
  const hair = linear(ctx, B.x, 0, B.x + B.w, 0, [[0, "rgba(233,200,120,0.15)"], [0.5, "rgba(233,200,120,0.75)"], [1, "rgba(233,200,120,0.15)"]]);
  for (const b of blocks) {
    fillBox(ctx, { x: B.x, y, w: B.w, h: 1.6 }, hair);
    const ty = y + size * 0.5;
    put(ctx, b.l, B.x + size * 0.3, ty + size * 0.04, "#E3C583", { anchor: "left" });
    put(ctx, b.v, B.x + size * (c.en ? 3.9 : 3.7), ty, cream, { anchor: "left" });
    y += b.v.h + size * 0.95;
  }
  if (blocks.length) fillBox(ctx, { x: B.x, y, w: B.w, h: 1.6 }, hair);
  if (t.contact) {
    const b = typeFit(t.contact, { face: "serif", size: size * 0.88, weight: 500, lang: c.lang, maxWidth: B.w, maxLines: 1, min: size * 0.5, tracking: 0.02 });
    put(ctx, b, B.x + B.w / 2, y + size * 0.72, "#E3C583", { anchor: "center" });
  }
  paperTexture(ctx, all, 0.045);
};

// ---------------------------------------------------------------------------------------------
// 獎狀: engraved border, gold seal
// ---------------------------------------------------------------------------------------------

/** Braid of sine lines along the four sides; the corners are covered by rosettes. */
function guilloche(ctx: Ctx, b: Box, amp: number, wave: number, sets: readonly (readonly [string, number, number])[], width: number): void {
  const sides: [number, number, number, number, number][] = [
    [b.x, b.y, 1, 0, b.w],
    [b.x, b.y + b.h, 1, 0, b.w],
    [b.x, b.y, 0, 1, b.h],
    [b.x + b.w, b.y, 0, 1, b.h],
  ];
  ctx.lineWidth = width;
  ctx.lineJoin = "bevel";
  for (const [color, lines, harmonic] of sets) {
    ctx.strokeStyle = color;
    for (const [x, y, dx, dy, len] of sides) {
      const n = Math.max(1, Math.round(len / wave));
      const steps = n * 14;
      for (let l = 0; l < lines; l++) {
        const phase = (l * TAU) / lines;
        thread(ctx, steps, (u) => {
          const o = amp * Math.sin(u * n * TAU * harmonic + phase) * (0.72 + 0.28 * Math.cos(u * n * TAU));
          return [x + dx * u * len + dy * o, y + dy * u * len + dx * o];
        });
      }
    }
  }
}
/** Curve in short strokes: one long path that crosses itself hundreds of times takes seconds to fill. */
function thread(ctx: Ctx, steps: number, point: (u: number) => [number, number]): void {
  const CHUNK = 48;
  for (let from = 0; from < steps; from += CHUNK) {
    ctx.beginPath();
    for (let i = from; i <= Math.min(steps, from + CHUNK); i++) ctx.lineTo(...point(i / steps));
    ctx.stroke();
  }
}
function rosette(ctx: Ctx, x: number, y: number, r: number, petals: number, color: string, width: number, o: { inner?: number; phases?: number } = {}): void {
  const phases = o.phases ?? 5;
  const inner = o.inner ?? 0.4;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  for (let k = 0; k < phases; k++)
    thread(ctx, petals * 16, (u) => {
      const a = u * TAU;
      const d = r * (inner + (1 - inner) * (0.5 + 0.5 * Math.cos(petals * a + (k * TAU) / phases)));
      return [x + Math.cos(a) * d, y + Math.sin(a) * d];
    });
}

/** Embossed gold seal with two ribbons. */
function goldSeal(c: Card, x: number, y: number, r: number): void {
  const { ctx } = c;
  for (const s of [-1, 1])
    at(ctx, x, y, { rotate: s * -0.3 }, () => {
      const rw = r * 0.5;
      sheet(ctx, new Path2D(`M${-rw / 2} 0 L${rw / 2} 0 L${rw / 2} ${r * 1.95} L0 ${r * 1.7} L${-rw / 2} ${r * 1.95} Z`), linear(ctx, -rw / 2, 0, rw / 2, 0, [[0, "#C5353A"], [0.5, "#A81E27"], [1, "#7F141C"]]), { shade: "rgba(70,20,10,0.35)", blur: 10, dy: 4 });
      fillBox(ctx, { x: -rw * 0.34, y: r * 0.6, w: rw * 0.08, h: r * 1.05 }, "rgba(255,220,150,0.65)");
      fillBox(ctx, { x: rw * 0.26, y: r * 0.6, w: rw * 0.08, h: r * 1.05 }, "rgba(255,220,150,0.65)");
    });
  const burst = new Path2D();
  const n = 44;
  for (let i = 0; i < n * 2; i++) {
    const a = (i * Math.PI) / n;
    const d = i % 2 ? r * 0.93 : r;
    burst.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  burst.closePath();
  sheet(ctx, burst, linear(ctx, x - r, y - r, x + r, y + r, [[0, "#FBE7B2"], [0.3, "#D9A948"], [0.52, "#FFF1C4"], [0.72, "#C99233"], [1, "#F3D58F"]]), { shade: "rgba(80,45,5,0.45)", blur: 14, dy: 5 });
  ring(ctx, x, y, r * 0.8, "rgba(130,82,14,0.6)", r * 0.02);
  ring(ctx, x, y, r * 0.765, "rgba(255,248,220,0.8)", r * 0.016);
  disc(ctx, x, y, r * 0.72, linear(ctx, x - r * 0.6, y - r * 0.6, x + r * 0.6, y + r * 0.6, [[0, "#E2B65A"], [0.5, "#F7DFA0"], [1, "#C8932F"]]));
  laurel(c, x, y + r * 0.02, r * 0.5, "#8F5E12", false, 0.56, 1.36);
  laurel(c, x, y + r * 0.02, r * 0.5, "#8F5E12", true, 0.56, 1.36);
  // Cup
  at(ctx, x, y - r * 0.02, { scale: r / 100 }, () => {
    ctx.fillStyle = "#8F5E12";
    ctx.fill(new Path2D("M-15 -22 H15 V-8 C15 4 8 10 0 10 C-8 10 -15 4 -15 -8 Z M-3 8 H3 V17 H-3 Z M-11 17 H11 V22 H-11 Z"));
    ctx.strokeStyle = "#8F5E12";
    ctx.lineWidth = 3;
    ctx.stroke(new Path2D("M-15 -17 H-22 C-22 -6 -18 -1 -13 0 M15 -17 H22 C22 -6 18 -1 13 0"));
  });
}

export const award: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const red = "#B0222B";
  const ink = "#33261C";
  fillBox(ctx, all, radial(ctx, w / 2, h * 0.46, 0, Math.hypot(w, h) * 0.6, [[0, "#FFFDF4"], [0.7, "#FFF6E1"], [1, "#F8E6C2"]]));
  // Engraved ground
  const gy = by(c, h * 0.5, h * 0.5, h * 0.5);
  for (const [r, p, a] of [[by(c, 400, 350, 420), 24, 0.17], [by(c, 270, 236, 284), 16, 0.17], [by(c, 140, 122, 148), 12, 0.2]] as const) rosette(ctx, w / 2, gy, r, p, alpha("#D9A948", a), 1.3, { inner: 0.62, phases: 6 });
  const B: Box = { x: 62, y: 62, w: w - 124, h: h - 124 };
  const band = pathOf({ x: B.x - 36, y: B.y - 36, w: B.w + 72, h: B.h + 72 });
  band.addPath(pathOf({ x: B.x + 40, y: B.y + 40, w: B.w - 80, h: B.h - 80 }));
  ctx.fillStyle = "rgba(176,34,43,0.05)";
  ctx.fill(band, "evenodd");
  guilloche(ctx, B, 25, 58, [[alpha("#C99233", 0.95), 6, 1], [alpha(red, 0.85), 6, 0.5]], 1.5);
  const metal = gold(ctx, all, GOLD_SOFT);
  for (const [d, lw, col] of [[-36, 4, red], [-29, 1.4, "#C99233"], [32, 1.4, "#C99233"], [40, 4, red]] as const) {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.stroke(pathOf({ x: B.x + d, y: B.y + d, w: B.w - d * 2, h: B.h - d * 2 }));
  }
  for (const x of [B.x, B.x + B.w]) for (const y of [B.y, B.y + B.h]) {
    disc(ctx, x, y, 50, "#FFF6E1");
    ring(ctx, x, y, 49, red, 4);
    rosette(ctx, x, y, 44, 12, alpha("#C99233", 0.95), 1.4, { inner: 0.3, phases: 4 });
    rosette(ctx, x, y, 26, 8, alpha(red, 0.9), 1.4, { inner: 0.2, phases: 3 });
    disc(ctx, x, y, 7, red);
  }

  const L = by(c, { x: 150, w: 700 }, { x: 150, w: 700 }, { x: 150, w: 700 });
  const title = stack(c, { x: L.x, y: by(c, 158, 142, 214), w: L.w, h: by(c, 210, 160, 250) }, [{ text: t.title, size: by(c, c.en ? 88 : 158, c.en ? 66 : 124, c.en ? 96 : 184), face: "serif", weight: 900, color: (g, _w, hh) => linear(g, 0, 0, 0, hh, [[0, "#CF3A3C"], [1, "#8E151E"]]), tracking: c.en ? 0 : 0.42, maxLines: 2, lineHeight: 1.16, min: 0.4 }]);
  const lineY = title.bottom + by(c, 26, 18, 34);
  for (const s of [-1, 1]) fillBox(ctx, { x: s < 0 ? w / 2 - 190 : w / 2 + 22, y: lineY, w: 168, h: 2.4 }, linear(ctx, w / 2 + s * 190, 0, w / 2 + s * 22, 0, [[0, "rgba(201,146,51,0)"], [1, "#C99233"]]));
  at(ctx, w / 2, lineY + 1, { rotate: Math.PI / 4 }, () => fillBox(ctx, { x: -8, y: -8, w: 16, h: 16 }, "#C99233"));

  const footH = by(c, 214, 186, 280);
  const footY = h - by(c, 124, 118, 158) - footH;
  let top = lineY + by(c, 34, 26, 48);
  let textBox: Box = { x: L.x, y: top, w: L.w, h: footY - top - by(c, 18, 10, 30) };
  if (c.photo) {
    const pw = by(c, 372, 262, 480);
    const ph = by(c, 270, 330, 372);
    const pic: Box = c.square ? { x: 146, y: top + 16, w: pw, h: ph } : { x: w / 2 - pw / 2, y: top + 14, w: pw, h: ph };
    sheet(ctx, pathOf({ x: pic.x - 20, y: pic.y - 20, w: pic.w + 40, h: pic.h + 40 }, 3), metal, { shade: "rgba(90,50,10,0.35)", blur: 20, dy: 8 });
    fillBox(ctx, { x: pic.x - 12, y: pic.y - 12, w: pic.w + 24, h: pic.h + 24 }, "#FFFDF6");
    photoIn(c, pathOf(pic), pic);
    innerShadow(ctx, pathOf(pic), "rgba(60,30,10,0.35)", 8, 0, 2);
    if (c.square) textBox = { x: pic.x + pw + 50, y: top, w: 850 - (pic.x + pw + 50), h: footY - top - 10 };
    else {
      top = pic.y + ph + by(c, 40, 0, 60);
      textBox = { x: L.x, y: top, w: L.w, h: footY - top - by(c, 14, 0, 26) };
    }
  }
  // Without a picture there is room for larger type
  const k = c.photo ? 1 : by(c, 1.2, 1.1, 1.28);
  stack(
    c,
    textBox,
    [
      c.en && t.to ? { text: "This certificate is presented to", size: by(c, 28, 24, 33) * k, face: "serif", weight: 400, italic: true, color: "#7A6246" } : null,
      {
        text: t.to,
        size: by(c, c.en ? 74 : 66, c.en ? 56 : 52, c.en ? 86 : 78) * k,
        face: c.en ? "script" : "kai",
        weight: 700,
        color: ink,
        gap: 14,
        tracking: c.en ? 0 : 0.08,
        maxLines: 2,
        lineHeight: 1.24,
        min: 0.5,
        decorate: (b) => fillBox(ctx, { x: b.x - 34, y: b.y + b.h + by(c, 10, 8, 12), w: b.w + 68, h: 2.4 }, "#C99233"),
      },
      { text: t.award, size: by(c, 48, 38, 56) * k, face: "serif", weight: 900, color: red, gap: by(c, 38, 32, 48), tracking: c.en ? 0 : 0.05, maxLines: 2, lineHeight: 1.34, min: 0.5 },
      { text: t.message, size: by(c, 32, 26, 38) * k, face: "serif", weight: 500, color: "#4E3E31", gap: by(c, 24, 18, 32) * k, maxLines: 7, lineHeight: 1.74, tracking: c.en ? 0 : 0.03 },
    ],
    { valign: "middle" },
  );
  const r = by(c, 74, 62, 92);
  goldSeal(c, by(c, 268, 250, 284), footY + footH * 0.4, r);
  stack(
    c,
    { x: by(c, 440, 430, 440), y: footY, w: by(c, 410, 410, 410), h: footH - by(c, 14, 12, 20) },
    [
      { text: t.from, size: by(c, 37, 31, 43), face: "serif", weight: 700, color: ink, maxLines: 2, lineHeight: 1.4 },
      { text: dateOf(c, c.en ? "plain" : "formal"), size: by(c, 29, 25, 34), face: "serif", weight: 500, color: "#6A5440", gap: 16, maxLines: 2 },
    ],
    { valign: "middle" },
  );
  paperTexture(ctx, all, 0.05);
};
