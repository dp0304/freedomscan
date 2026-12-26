/** 生日, 結婚, 彌月. */
import { splitClusters } from "../../paint/text.ts";
import { alpha, darken, lighten } from "../kit/color.ts";
import { weekday } from "../kit/date.ts";
import { at, disc, fillBox, gold, linear, noShadow, paperTexture, radial, ring, rule, scoped, shadow } from "../kit/draw.ts";
import { seeded, TAU } from "../kit/math.ts";
import { type Face, put, type, typeFit } from "../kit/type.ts";
import type { Box, Ctx } from "../types.ts";
import { eucalyptus, rose, spray, sprig } from "./flora.ts";
import { arch, by, type Card, circle, dateOf, type Draw, innerShadow, type Line, momentOf, pathOf, photoIn, print, sheet, stack } from "./kit.ts";
import { bow, clouds, glyph, rays, star, starfield } from "./ornament.ts";
import { balloon, bunting, confetti, gift, heartPath } from "./party.ts";

// ---------------------------------------------------------------------------------------------
// 生日: balloons, bunting, an instant photo; or a cake
// ---------------------------------------------------------------------------------------------

/** Letters in changing colours that dance a little on the line. */
function jumpTitle(c: Card, text: string, box: Box, size: number, colors: readonly string[], o: { face?: Face; lines?: number; edge?: string } = {}): number {
  const { ctx } = c;
  const spec = { face: o.face ?? "sans", weight: 900, lang: c.lang } as const;
  const fit = typeFit(text, { ...spec, size, maxWidth: box.w * 0.97, maxLines: o.lines ?? 1, lineHeight: 1.24, min: size * 0.4 });
  const s = fit.size;
  const track = c.en ? 0.01 : 0.06;
  let n = 0;
  let read = 0;
  fit.layout.lines.forEach((line, row) => {
    // The layout leaves spaces out of its runs: take them from the title again.
    const chars: string[] = [];
    for (const ch of splitClusters(line.runs.map((r) => r.text).join("").trim())) {
      const next = text.indexOf(ch, read);
      if (chars.length && ch !== " " && /\s/.test(text.slice(read, Math.max(read, next)))) chars.push(" ");
      chars.push(ch);
      if (next >= 0) read = next + ch.length;
    }
    const blocks = chars.map((ch) => type(ch === " " ? "\u00a0" : ch, { ...spec, size: s, lineHeight: 1 }));
    const wide = blocks.map((b, i) => (chars[i] === " " ? s * 0.3 : b.w));
    const w = wide.reduce((a, q) => a + q + track * s, -track * s);
    let x = box.x + (box.w - w) / 2;
    blocks.forEach((b, i) => {
      const blank = chars[i] === " ";
      const up = blank ? 0 : (n % 2 ? 1 : -1) * s * 0.045;
      at(ctx, x + (wide[i] as number) / 2, box.y + row * s * 1.24 + s / 2 + up, { rotate: blank ? 0 : (n % 2 ? 1 : -1) * 0.055 }, () => {
        scoped(ctx, () => {
          shadow(ctx, "rgba(90,50,40,0.3)", s * 0.1, 0, s * 0.045);
          put(ctx, b, 0, -s / 2, o.edge ?? "#FFFFFF", { anchor: "center", outline: { color: o.edge ?? "#FFFFFF", width: s * 0.13 } });
        });
        put(ctx, b, 0, -s / 2, colors[n % colors.length] as string, { anchor: "center" });
      });
      if (!blank) n++;
      x += (wide[i] as number) + track * s;
    });
  });
  return box.y + fit.lines * s * 1.24;
}

const PARTY = ["#F2675C", "#F6A623", "#35B58A", "#4A8BF5", "#A56BE2"] as const;

function cake(c: Card, x: number, base: number, k: number): void {
  const { ctx } = c;
  at(ctx, x, base, { scale: k }, () => {
    const tier = (w: number, top: number, h: number, color: string, icing: string, dots: readonly string[], seed: number): void => {
      const b = { x: -w / 2, y: top, w, h };
      sheet(ctx, pathOf(b, [16, 16, 8, 8]), linear(ctx, b.x, 0, b.x + w, 0, [[0, lighten(color, 0.14)], [0.55, color], [1, darken(color, 0.12)]]), { shade: "rgba(110,50,60,0.25)", blur: 18, dy: 6 });
      const rnd = seeded(seed);
      // Icing runs down in drops
      const p = new Path2D();
      p.moveTo(b.x - 6, top + 14);
      p.quadraticCurveTo(b.x - 6, top - 10, b.x + 18, top - 10);
      p.lineTo(b.x + w - 18, top - 10);
      p.quadraticCurveTo(b.x + w + 6, top - 10, b.x + w + 6, top + 14);
      const n = Math.round(w / 34);
      const step = (w + 12) / n;
      let px = b.x + w + 6;
      for (let i = 0; i < n; i++) {
        const d = h * rnd.range(0.2, 0.5);
        const q = px - step;
        p.lineTo(px, top + d - 6);
        p.bezierCurveTo(px, top + d + 12, px - step * 0.52, top + d + 12, px - step * 0.55, top + d - 6);
        p.lineTo(px - step * 0.55, top + 24);
        p.bezierCurveTo(px - step * 0.6, top + 15, q + step * 0.05, top + 15, q, top + 24);
        px = q;
      }
      p.closePath();
      sheet(ctx, p, linear(ctx, b.x, 0, b.x + w, 0, [[0, lighten(icing, 0.2)], [1, darken(icing, 0.06)]]), { shade: "rgba(110,50,60,0.22)", blur: 8, dy: 3 });
      for (let i = 0; i < w / 13; i++) {
        const sx = rnd.range(b.x + 12, b.x + w - 12);
        const sy = rnd.range(top - 4, top + 14);
        at(ctx, sx, sy, { rotate: rnd() * Math.PI }, () => fillBox(ctx, { x: -5, y: -1.7, w: 10, h: 3.4 }, dots[i % dots.length] as string, 1.7));
      }
      for (let i = 0; i < Math.floor(w / 46); i++) disc(ctx, b.x + (w / Math.floor(w / 46)) * (i + 0.5), top + h - 15, 8, icing);
    };
    // Stand
    sheet(ctx, new Path2D("M-40 26 L40 26 L60 78 L-60 78 Z"), linear(ctx, -60, 0, 60, 0, [[0, "#FFFFFF"], [1, "#DDE3EE"]]), { shade: "rgba(90,60,70,0.2)", blur: 14 });
    sheet(ctx, pathOf({ x: -262, y: 0, w: 524, h: 28 }, 14), linear(ctx, -262, 0, 262, 0, [[0, "#FFFFFF"], [0.6, "#F1F3F8"], [1, "#D6DDEA"]]), { shade: "rgba(90,60,70,0.25)", blur: 18 });
    tier(430, -150, 150, "#F7B9BE", "#FFF6EC", PARTY, 3);
    tier(310, -276, 126, "#FFE3B0", "#F2857D", ["#FFFFFF", "#FFE08A", "#BFE8D8"], 8);
    tier(196, -376, 100, "#BFE3DA", "#FFF6EC", PARTY, 5);
    [-62, -22, 22, 62].forEach((cx, i) => {
      const color = PARTY[(i * 2) % PARTY.length] as string;
      const top = -470 - (i % 2 ? 8 : 0);
      disc(ctx, cx, top - 18, 46, radial(ctx, cx, top - 18, 2, 46, [[0, "rgba(255,214,120,0.65)"], [1, "rgba(255,214,120,0)"]]));
      fillBox(ctx, { x: cx - 6, y: top, w: 12, h: -386 - top }, linear(ctx, cx - 6, 0, cx + 6, 0, [[0, lighten(color, 0.4)], [1, color]]), 4);
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let y = top + 14; y < -390; y += 18) {
        ctx.moveTo(cx - 6, y);
        ctx.lineTo(cx + 6, y - 9);
      }
      ctx.stroke();
      ctx.fillStyle = linear(ctx, 0, top - 36, 0, top, [[0, "#FFF1B0"], [0.6, "#FFC043"], [1, "#F27D2E"]]);
      ctx.beginPath();
      ctx.moveTo(cx, top - 38);
      ctx.bezierCurveTo(cx + 15, top - 18, cx + 11, top - 2, cx, top - 2);
      ctx.bezierCurveTo(cx - 11, top - 2, cx - 15, top - 18, cx, top - 38);
      ctx.fill();
    });
  });
}

export const birthday: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#FFF4DF"], [1, "#FFE9E3"]]));
  for (const [x, y, r, col] of [[0.08, 0.2, 260, "#FFD9C4"], [0.95, 0.3, 300, "#FFE7A8"], [0.1, 0.86, 320, "#CDEBE0"], [0.92, 0.9, 260, "#D9DCFB"]] as const) disc(ctx, w * x, h * y, r, alpha(col, 0.5));
  const text = by(c, { x: 100, y: 880, w: 800, h: 380 }, { x: 566, y: 240, w: 396, h: 620 }, { x: 90, y: 1190, w: 820, h: 480 });
  const pic = by(c, { x: 235, y: 180, w: 530, h: 610 }, { x: 90, y: 210, w: 430, h: 530 }, { x: 190, y: 250, w: 620, h: 770 });
  confetti(ctx, all, by(c, 90, 70, 120), PARTY, 8, { size: 19, streamers: 9, free: [{ x: text.x + 20, y: text.y - 10, w: text.w - 40, h: text.h }, { x: pic.x - 10, y: pic.y - 10, w: pic.w + 20, h: pic.h + 20 }] });
  const flags = [...PARTY, "#F78FB3"];
  const peg = by(c, 14, 10, 24);
  bunting(ctx, -20, peg + 34, w * 0.52, peg, 40, flags, by(c, 62, 54, 70));
  bunting(ctx, w * 0.52, peg, w + 20, peg + 44, 40, [...flags].reverse(), by(c, 62, 54, 70));
  if (c.photo) {
    const b1 = by(c, [[116, 520, 72, PARTY[0]], [60, 640, 56, PARTY[1]], [178, 660, 52, PARTY[3]]], [[56, 720, 50, PARTY[0]], [545, 170, 44, PARTY[3]]], [[110, 700, 84, PARTY[0]], [50, 850, 62, PARTY[1]], [170, 880, 58, PARTY[3]]]) as [number, number, number, string][];
    const b2 = by(c, [[890, 470, 74, PARTY[2]], [946, 600, 54, PARTY[4]], [838, 640, 50, PARTY[1]]], [], [[892, 640, 88, PARTY[2]], [950, 800, 62, PARTY[4]], [836, 850, 58, PARTY[1]]]) as [number, number, number, string][];
    for (const [x, y, r, col] of b1) balloon(ctx, x, y, r, col, { string: { x: 118, y: y + r * 6 }, a: x < 100 ? -0.12 : 0.08 });
    for (const [x, y, r, col] of b2) balloon(ctx, x, y, r, col, { string: { x: 888, y: y + r * 6 }, a: x > 920 ? 0.12 : -0.08 });
    at(ctx, pic.x + pic.w / 2, pic.y + pic.h / 2, { rotate: -0.052 }, () => {
      print(c, { x: -pic.w / 2, y: -pic.h / 2, w: pic.w, h: pic.h }, { border: 26, foot: 84, tone: "rgba(110,60,50,0.36)" });
      ctx.fill(heartPath(0, pic.h / 2 - 42, 38));
      ctx.fillStyle = PARTY[0];
      ctx.fill(heartPath(0, pic.h / 2 - 42, 38));
      at(ctx, 0, -pic.h / 2 + 4, { rotate: 0.03 }, () => {
        fillBox(ctx, { x: -76, y: -22, w: 152, h: 44 }, "rgba(120,200,178,0.82)");
        ctx.strokeStyle = "rgba(255,255,255,0.5)";
        ctx.lineWidth = 7;
        ctx.beginPath();
        for (let i = -64; i < 76; i += 24) {
          ctx.moveTo(i, -22);
          ctx.lineTo(i, 22);
        }
        ctx.stroke();
      });
    });
  } else {
    const k = by(c, 1.12, 0.94, 1.36);
    const x = pic.x + pic.w / 2;
    const y = pic.y + pic.h - 62 * k;
    const bw = (bx: number, by2: number, bs: number): void => bow(ctx, bx, by2, bs, "#FFFFFF", { tails: false });
    balloon(ctx, x - 270 * k, y - 420 * k, 60 * k, PARTY[3], { string: { x: x - 214 * k, y: y - 40 * k }, a: -0.1 });
    balloon(ctx, x + 262 * k, y - 392 * k, 64 * k, PARTY[2], { string: { x: x + 214 * k, y: y - 40 * k }, a: 0.1 });
    if (!c.square) {
      const s = Math.min(k, 1.16);
      gift(ctx, x - 404 * s, y + 78 * k, 130 * s, 112 * s, PARTY[1], "#FFFFFF", bw);
      gift(ctx, x + 280 * s, y + 78 * k, 116 * s, 136 * s, PARTY[4], "#FFFFFF", bw);
    }
    cake(c, x, y, k);
  }
  const y = jumpTitle(c, t.title, { x: text.x, y: text.y, w: text.w, h: text.h }, by(c, c.en ? 102 : 142, c.en ? 82 : 150, c.en ? 112 : 162), PARTY, { lines: c.square ? 3 : c.en ? 2 : 1, face: "round" });
  const ink = "#5A4038";
  stack(
    c,
    { x: text.x, y: y + 24, w: text.w, h: text.y + text.h - y - 24 },
    [
      { text: t.to, size: by(c, 37, 32, 42), weight: 700, color: ink },
      { text: t.message, size: by(c, 36, 32, 42), weight: 500, color: ink, gap: 18, maxLines: 5, lineHeight: 1.62 },
      { text: [t.from, dateOf(c, "dots")].filter(Boolean).join("　"), size: by(c, 27, 24, 31), weight: 600, color: "#C2604F", gap: 26, maxLines: 2 },
    ],
  );
  paperTexture(ctx, all, 0.03);
};

// ---------------------------------------------------------------------------------------------
// 結婚: an arch, white roses, thin gold
// ---------------------------------------------------------------------------------------------

function garland(c: Card, x: number, y: number, k: number, a: number, flip = false): void {
  const { ctx } = c;
  at(ctx, x, y, { rotate: a, scale: k, flip }, () => {
    const g = "#93AE9C";
    eucalyptus(ctx, { x0: 0, y0: 0, cx: 130, cy: -36, x1: 330, y1: 20 }, { pairs: 10, size: 29, color: g, stem: "#71876F", seed: 3 });
    eucalyptus(ctx, { x0: 0, y0: 0, cx: -10, cy: -150, x1: 50, y1: -340 }, { pairs: 10, size: 29, color: g, stem: "#71876F", seed: 5 });
    sprig(ctx, { x0: 0, y0: 0, cx: 120, cy: -110, x1: 230, y1: -170 }, { leaves: 9, length: 66, width: 23, look: { color: "#6F9173" }, stem: "#5C7858", seed: 9 });
    sprig(ctx, { x0: 0, y0: 0, cx: 90, cy: 60, x1: 220, y1: 110 }, { leaves: 8, length: 62, width: 22, look: { color: "#6F9173" }, stem: "#5C7858", seed: 11 });
    sprig(ctx, { x0: 0, y0: 0, cx: -80, cy: -70, x1: -110, y1: -200 }, { leaves: 8, length: 60, width: 21, look: { color: "#6F9173" }, stem: "#5C7858", seed: 12 });
    spray(ctx, 40, -40, -0.55, 250, { color: "#D9B06E", stem: "#A9B596", dots: 9, dot: 8, seed: 5 });
    spray(ctx, 0, -20, -1.95, 200, { color: "#D9B06E", stem: "#A9B596", dots: 7, dot: 7, seed: 8 });
    rose(ctx, 138, -20, 52, "#FBF3EA", { heart: "#E7C7AE" });
    rose(ctx, 6, -142, 50, "#F6DDD3", { heart: "#DFA294" });
    rose(ctx, 66, 46, 44, "#F6DDD3", { heart: "#DFA294" });
    rose(ctx, -56, -34, 46, "#FBF3EA", { heart: "#E7C7AE" });
    rose(ctx, 34, -46, 78, "#FFFAF3", { heart: "#EBCFB6" });
  });
}

/** Two rings, one through the other. */
function twoRings(ctx: Ctx, x: number, y: number, r: number): void {
  const metal = linear(ctx, x - r * 1.7, y - r, x + r * 1.7, y + r, [[0, "#FFF3CF"], [0.3, "#E3BD73"], [0.52, "#FFF6DA"], [0.75, "#C99A4C"], [1, "#F6DFA6"]]);
  const band = (cx: number, from: number, to: number, soft: boolean): void =>
    scoped(ctx, () => {
      if (soft) shadow(ctx, "rgba(30,50,38,0.45)", 16, 0, 6);
      ctx.strokeStyle = metal;
      ctx.lineWidth = r * 0.17;
      ctx.beginPath();
      ctx.arc(cx, y, r, from, to);
      ctx.stroke();
      noShadow(ctx);
      ctx.strokeStyle = "rgba(255,255,255,0.65)";
      ctx.lineWidth = r * 0.03;
      ctx.beginPath();
      ctx.arc(cx, y, r * 1.035, from, to);
      ctx.stroke();
    });
  const d = r * 0.62;
  band(x - d, 0, TAU, true);
  band(x + d, 0, TAU, true);
  // The left ring comes up again where they cross below.
  band(x - d, 0.08, 1.35, false);
}

export const wedding: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const brown = "#5B4636";
  const goldC = "#9A7038";
  fillBox(ctx, all, linear(ctx, 0, 0, w, h, [[0, "#FCFAF5"], [1, "#F5EEE3"]]));
  const metal = gold(ctx, all, [[0, "#C79A5B"], [0.3, "#E6C88F"], [0.6, "#B98847"], [1, "#DDB97C"]]);
  ctx.strokeStyle = metal;
  ctx.lineWidth = 2;
  ctx.strokeRect(34, 34, w - 68, h - 68);
  ctx.lineWidth = 0.9;
  ctx.strokeRect(44, 44, w - 88, h - 88);
  const b = by(c, { x: 262, y: 108, w: 476, h: 610 }, { x: 108, y: 128, w: 400, h: 700 }, { x: 222, y: 170, w: 556, h: 780 });
  const p = arch(b);
  sheet(ctx, p, "#FFFFFF", { shade: "rgba(90,70,45,0.28)", blur: 36, dy: 12 });
  if (c.photo) photoIn(c, p, b);
  else {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h * 0.47;
    if (c.en) {
      ctx.fillStyle = linear(ctx, 0, b.y, 0, b.y + b.h, [[0, "#A9BFAE"], [1, "#7E9D88"]]);
      ctx.fill(p);
      const first = (s: string): string => splitClusters(s)[0]?.toUpperCase() ?? "";
      const s = b.w * 0.36;
      const put1 = (text: string, x: number, y: number, size: number, face: Face, color: string): void => glyphOf(c, text, x, y, size, face, color);
      const [one, other] = [first(t.name), first(t.name2)];
      if (one && other) {
        put1(one, cx - b.w * 0.19, cy - s * 0.12, s, "display", "#FFFFFF");
        put1(other, cx + b.w * 0.19, cy + s * 0.3, s, "display", "#FFFFFF");
        put1("&", cx, cy + s * 0.08, s * 0.5, "script", "#5F4620");
      } else twoRings(ctx, cx, cy, b.w * 0.17);
    } else {
      ctx.fillStyle = radial(ctx, cx, cy, 0, b.h * 0.7, [[0, "#B5202B"], [1, "#7E1019"]]);
      ctx.fill(p);
      rays(ctx, cx, cy, b.w * 0.3, b.w * 0.62, 72, "rgba(246,214,150,0.5)", 0.34);
      ring(ctx, cx, cy, b.w * 0.345, metal, 3);
      ring(ctx, cx, cy, b.w * 0.325, metal, 1.2);
      disc(ctx, cx, cy, b.w * 0.315, "#A51823");
      scoped(ctx, () => {
        shadow(ctx, "rgba(50,0,5,0.6)", 10, 0, 6);
        glyph(ctx, "囍", cx, cy, b.w * 0.4, gold(ctx, { x: cx - 90, y: cy - 90, w: 180, h: 180 }), { lang: c.lang, face: "serif", weight: 900 });
      });
    }
  }
  innerShadow(ctx, p, "rgba(70,50,30,0.3)", 16, 0, 4);
  const o = 20;
  ctx.strokeStyle = metal;
  ctx.lineWidth = 2.6;
  ctx.stroke(arch({ x: b.x - o, y: b.y - o, w: b.w + o * 2, h: b.h + o * 2 }));
  ctx.lineWidth = 1.1;
  ctx.stroke(arch({ x: b.x - o - 9, y: b.y - o - 9, w: b.w + o * 2 + 18, h: b.h + o * 2 + 18 }));
  const k = by(c, 0.9, 0.78, 1.06);
  garland(c, b.x - 4, b.y + b.h + 2, k, 0);
  garland(c, b.x + b.w + 2, b.y + b.h * 0.2, k * 0.62, Math.PI + 0.25);

  const m = momentOf(c);
  const day = m ? (c.en ? `${weekday(m, c.lang)}, ${dateOf(c, "plain")}` : `${dateOf(c, "dots")}　${weekday(m, c.lang)}`) : t.date;
  const area = by(c, { x: 110, y: 806, w: 780, h: 460 }, { x: 556, y: 130, w: 384, h: 720 }, { x: 110, y: 1100, w: 780, h: 578 });
  const names = [t.name, t.name2].filter(Boolean);
  const pair: Line | null = names.length
    ? { text: names.join(c.en ? " & " : c.square ? "\n" : "　"), size: by(c, 74, 56, 84), face: c.en ? "display" : "serif", weight: c.en ? 500 : 700, color: brown, gap: 30, maxLines: c.square ? 2 : 1, lineHeight: 1.3, tracking: c.en ? 0 : 0.1, min: 0.5, decorate: (q) => names.length > 1 && !c.en && !c.square && between(q) }
    : null;
  function between(q: Box & { size: number }): void {
    // A small heart between the two names, where the wide space is.
    const a = type(names[0] as string, { face: "serif", weight: 700, lang: c.lang, size: q.size, tracking: 0.1 }).w;
    ctx.fillStyle = "#C4503F";
    ctx.fill(heartPath(q.x + a + q.size * 0.6, q.y + q.size * 0.54, q.size * 0.34));
  }
  stack(
    c,
    area,
    [
      { text: c.en ? t.title.toUpperCase() : t.title, size: by(c, c.en ? 27 : 36, c.en ? 24 : 32, c.en ? 30 : 40), face: c.en ? "book" : "serif", weight: 600, color: goldC, tracking: c.en ? 0.2 : 0.34, maxLines: 2 },
      pair,
      { text: t.message, size: by(c, 30, 28, 35), face: c.en ? "book" : "serif", weight: 500, color: "#7A6554", gap: 30, maxLines: 5, lineHeight: 1.72, tracking: c.en ? 0 : 0.05 },
      {
        text: [day, t.time].filter(Boolean).join(c.en ? " at " : "　"),
        size: by(c, 33, 29, 38),
        face: c.en ? "book" : "serif",
        weight: 700,
        color: brown,
        gap: 44,
        maxLines: 2,
        lineHeight: 1.45,
        tracking: c.en ? 0 : 0.03,
        decorate: (q) => rule(ctx, q.x + q.w / 2 - 60, q.y - 22, q.x + q.w / 2 + 60, q.y - 22, goldC, 1.4),
      },
      { text: t.place, size: by(c, 28, 26, 33), face: c.en ? "book" : "serif", weight: 500, color: "#7A6554", gap: 18, maxLines: 2, tracking: c.en ? 0 : 0.05 },
    ],
    { valign: "middle" },
  );
  paperTexture(ctx, all, 0.05);
};
function glyphOf(c: Card, s: string, x: number, y: number, size: number, face: Face, color: string): void {
  const b = type(s, { face, size, weight: 500, lang: c.lang, lineHeight: 1 });
  put(c.ctx, b, x, y - size / 2, color, { anchor: "center" });
}

// ---------------------------------------------------------------------------------------------
// 彌月: cradle of the moon
// ---------------------------------------------------------------------------------------------

/** A small bear asleep under a blanket; origin at the middle of the blanket's lower edge. */
function sleepingBear(c: Card, x: number, y: number, k: number): void {
  const { ctx } = c;
  at(ctx, x, y, { scale: k }, () => {
    const fur = "#D9A878";
    scoped(ctx, () => {
      shadow(ctx, "rgba(70,50,80,0.28)", 20, 0, 8);
      for (const s of [-1, 1]) disc(ctx, -96 + s * 56, -150, 27, fur);
      disc(ctx, -96, -98, 74, fur);
    });
    for (const s of [-1, 1]) disc(ctx, -96 + s * 56, -148, 14, "#F2CDB0");
    disc(ctx, -96, -98, 74, radial(ctx, -116, -124, 8, 96, [[0, "#EBC297"], [1, fur]]));
    ctx.fillStyle = "#F8E5D0";
    ctx.beginPath();
    ctx.ellipse(-96, -76, 32, 25, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#6B4632";
    ctx.beginPath();
    ctx.ellipse(-96, -88, 9, 6.5, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#6B4632";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.stroke(new Path2D("M-96 -82 L-96 -74 M-106 -72 Q-96 -64 -86 -72 M-138 -108 Q-128 -98 -118 -108 M-74 -108 Q-64 -98 -54 -108"));
    disc(ctx, -140, -84, 13, "rgba(240,130,120,0.35)");
    disc(ctx, -52, -84, 13, "rgba(240,130,120,0.35)");
    const blanket = new Path2D("M-176 -30 C-150 -56 -60 -54 -20 -66 C40 -86 130 -74 164 -26 C176 -6 168 6 150 6 L-160 6 C-182 4 -186 -18 -176 -30 Z");
    sheet(ctx, blanket, linear(ctx, -170, -60, 160, 10, [[0, "#8FB3DC"], [1, "#6C93C6"]]), { shade: "rgba(50,60,100,0.3)", blur: 14, dy: 5 });
    scoped(ctx, () => {
      ctx.clip(blanket);
      for (const [sx, sy, sr] of [[-130, -16, 11], [-70, -30, 9], [-14, -40, 12], [48, -52, 10], [104, -36, 12], [20, -10, 9], [-96, 0, 8], [78, -8, 9], [142, -10, 9]] as const) star(ctx, sx, sy, sr, "#FFF1C2");
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 9;
      ctx.stroke(new Path2D("M-182 -26 C-150 -50 -60 -48 -20 -60 C40 -80 134 -66 168 -20"));
    });
    // Night cap
    ctx.fillStyle = "#6C93C6";
    ctx.fill(new Path2D("M-156 -140 C-140 -186 -86 -214 -40 -196 C-10 -184 8 -158 10 -136 C-6 -150 -26 -152 -40 -136 C-76 -164 -120 -164 -156 -140 Z"));
    disc(ctx, 12, -128, 15, "#FFF6E4");
    ctx.strokeStyle = "#FFF6E4";
    ctx.lineWidth = 15;
    ctx.stroke(new Path2D("M-156 -138 C-122 -162 -76 -162 -40 -134"));
  });
}

export const fullMonth: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const blue = "#466A97";
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#B9D3EE"], [0.42, "#D9E2F3"], [0.72, "#F6E6E2"], [1, "#FDEEDC"]]));
  starfield(ctx, { x: 0, y: 0, w, h: h * 0.6 }, 50, "#FFFFFF", 9, 0.2);
  const g = by(c, { x: 500, y: 446, r: 312 }, { x: 330, y: 440, r: 262 }, { x: 500, y: 610, r: 372 });
  // Stars on strings
  for (const [x, l, s, col] of by(c, [[110, 210, 30, "#FFD887"], [206, 110, 20, "#FFFFFF"], [884, 260, 32, "#FFD887"], [800, 120, 20, "#FFFFFF"], [944, 130, 18, "#F7B7A8"], [54, 380, 18, "#F7B7A8"]] as const, [[60, 150, 24, "#FFD887"], [600, 110, 20, "#FFFFFF"], [930, 170, 26, "#FFD887"], [830, 90, 18, "#F7B7A8"]] as const, [[110, 260, 34, "#FFD887"], [210, 130, 22, "#FFFFFF"], [890, 330, 36, "#FFD887"], [800, 150, 22, "#FFFFFF"], [946, 160, 20, "#F7B7A8"], [50, 480, 20, "#F7B7A8"]] as const)) {
    rule(ctx, x, 0, x, l - s, "rgba(255,255,255,0.85)", 2);
    scoped(ctx, () => {
      shadow(ctx, "rgba(70,90,140,0.25)", 10, 0, 4);
      ctx.lineJoin = "round";
      star(ctx, x, l, s, col, { inner: 0.52 });
    });
  }
  disc(ctx, g.x, g.y, g.r * 1.5, radial(ctx, g.x, g.y, g.r * 0.8, g.r * 1.5, [[0, "rgba(255,244,206,0.75)"], [1, "rgba(255,244,206,0)"]]));
  const q = { x: g.x + g.r * 0.16, y: g.y - g.r * 0.13, r: g.r * 0.77 };
  sheet(ctx, circle(g.x, g.y, g.r), radial(ctx, g.x - g.r * 0.5, g.y + g.r * 0.4, g.r * 0.1, g.r * 1.5, [[0, "#FFF3CB"], [0.55, "#FFE09A"], [1, "#F7C66E"]]), { shade: "rgba(90,90,140,0.3)", blur: 40, dy: 14 });
  for (const [dx, dy, r] of [[-0.72, 0.18, 0.07], [-0.52, 0.6, 0.1], [-0.12, 0.84, 0.06], [0.3, 0.84, 0.05], [-0.8, -0.16, 0.045]] as const) disc(ctx, g.x + dx * g.r, g.y + dy * g.r, r * g.r, "rgba(240,180,90,0.26)");
  const hole = circle(q.x, q.y, q.r);
  if (c.photo) photoIn(c, hole, { x: q.x - q.r, y: q.y - q.r, w: q.r * 2, h: q.r * 2 });
  else {
    ctx.fillStyle = linear(ctx, 0, q.y - q.r, 0, q.y + q.r, [[0, "#5D7FB5"], [1, "#A9B9DE"]]);
    ctx.fill(hole);
    scoped(ctx, () => {
      ctx.clip(hole);
      starfield(ctx, { x: q.x - q.r, y: q.y - q.r, w: q.r * 2, h: q.r * 1.3 }, 44, "#FFF6D9", 15, 0.22);
      const k = q.r / 186;
      clouds(ctx, [{ x: q.x - q.r * 0.86, y: q.y + q.r * 0.62, r: q.r * 0.3 }, { x: q.x - q.r * 0.42, y: q.y + q.r * 0.66, r: q.r * 0.34 }, { x: q.x + q.r * 0.1, y: q.y + q.r * 0.7, r: q.r * 0.3 }, { x: q.x + q.r * 0.6, y: q.y + q.r * 0.62, r: q.r * 0.36 }], q.y + q.r, "#E6ECFA", { shade: "rgba(40,50,110,0.25)" });
      sleepingBear(c, q.x + q.r * 0.05, q.y + q.r * 0.66, k);
      clouds(ctx, [{ x: q.x - q.r * 0.6, y: q.y + q.r * 0.92, r: q.r * 0.28 }, { x: q.x - q.r * 0.12, y: q.y + q.r * 0.96, r: q.r * 0.32 }, { x: q.x + q.r * 0.4, y: q.y + q.r * 0.92, r: q.r * 0.32 }], q.y + q.r * 1.1, "#FFFFFF", { shade: "rgba(40,50,110,0.25)" });
    });
  }
  innerShadow(ctx, hole, "rgba(80,60,60,0.42)", 24, 0, 7);
  ring(ctx, q.x, q.y, q.r + 1, "rgba(255,252,236,0.9)", 5);
  const base = h + 10;
  const y = by(c, h - 60, h - 40, h - 80);
  clouds(ctx, [{ x: 60, y: y - 40, r: 110 }, { x: 230, y: y + 4, r: 92 }, { x: 420, y: y + 26, r: 80 }, { x: 610, y: y + 24, r: 84 }, { x: 790, y: y, r: 96 }, { x: 960, y: y - 44, r: 116 }], base, "rgba(255,255,255,0.72)", { shade: "rgba(120,120,170,0.2)" });
  clouds(ctx, [{ x: -10, y: y + 30, r: 90 }, { x: 150, y: y + 52, r: 78 }, { x: 860, y: y + 52, r: 80 }, { x: 1010, y: y + 28, r: 92 }], base, "#FFFFFF", { shade: "rgba(120,120,170,0.2)" });
  if (!c.square) clouds(ctx, [{ x: g.x - g.r * 0.92, y: g.y + g.r * 0.86, r: 52 }, { x: g.x - g.r * 0.68, y: g.y + g.r * 0.78, r: 66 }, { x: g.x - g.r * 0.4, y: g.y + g.r * 0.88, r: 48 }], g.y + g.r * 1.04, "#FFFFFF", { shade: "rgba(120,120,170,0.28)", blur: 20, pill: 34 });

  const area = by(c, { x: 120, y: 806, w: 760, h: 400 }, { x: 606, y: 170, w: 350, h: 620 }, { x: 110, y: 1040, w: 780, h: 540 });
  const born = dateOf(c, "plain");
  stack(
    c,
    area,
    [
      { text: t.title, size: by(c, c.en ? 82 : 104, c.en ? 66 : 84, c.en ? 92 : 124), face: c.en ? "script" : "round", weight: 700, color: blue, tracking: c.en ? 0 : 0.08, maxLines: c.square ? 3 : 2, lineHeight: 1.22, min: 0.45 },
      { text: t.name, size: by(c, 58, 50, 68), face: "round", weight: 700, color: "#BF5F3D", gap: 24, tracking: c.en ? 0 : 0.14 },
      { text: t.message, size: by(c, 33, 30, 38), weight: 400, color: "#5F6C84", gap: 26, maxLines: 5, lineHeight: 1.66 },
      { text: [born ? (c.lang === "en" ? `Born ${born}` : `${born}${c.lang === "zh-Hans" ? "出生" : "出生"}`) : "", t.time].filter(Boolean).join("　"), size: by(c, 26, 23, 30), weight: 500, color: blue, gap: 28, maxLines: 2 },
      { text: [t.place, t.from].filter(Boolean).join("　"), size: by(c, 26, 23, 30), weight: 500, color: "#8A7F8E", gap: 13, maxLines: 2 },
    ],
    { valign: "middle" },
  );
  paperTexture(ctx, all, 0.03);
};

