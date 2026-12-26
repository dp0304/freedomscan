/** 喬遷, 開業, 畢業, 感謝. */
import { alpha, darken, lighten } from "../kit/color.ts";
import { weekday } from "../kit/date.ts";
import { at, disc, fillBox, gold, GOLD_SOFT, goldFill, linear, paperTexture, radial, ring, scoped, shadow } from "../kit/draw.ts";
import { icon, type IconName } from "../kit/icons.ts";
import { seeded, TAU } from "../kit/math.ts";
import { put, type TypeBlock, typeFit } from "../kit/type.ts";
import type { Box } from "../types.ts";
import { wash } from "./family.ts";
import { eucalyptus, leaf, rose, spray, sprig } from "./flora.ts";
import { by, type Card, dateOf, type Draw, innerShadow, momentOf, pathOf, photoIn, sheet, stack } from "./kit.ts";
import { bow, floatCloud, glint, rays } from "./ornament.ts";
import { confetti, heartPath } from "./party.ts";

/** Date with weekday, time and place, one under the other with icons. */
function details(c: Card, area: Box, o: { color: string; icon: string; size: number; align?: "left" | "center" }): number {
  const m = momentOf(c);
  const day = [m ? `${dateOf(c, "plain")}${c.en ? ", " : "　"}${weekday(m, c.lang)}` : c.t.date, c.t.time].filter(Boolean).join(c.en ? ", " : "　");
  const rows = ([["calendar", day], ["pin", c.t.place]] as [IconName, string][]).filter((r) => r[1]);
  let y = area.y;
  for (const [name, text] of rows) {
    const b: TypeBlock = typeFit(text, { face: "sans", size: o.size, weight: 600, lang: c.lang, maxWidth: area.w - o.size * 1.6, maxLines: 2, lineHeight: 1.4, min: o.size * 0.7 });
    const w = b.w + o.size * 1.55;
    const x = o.align === "left" ? area.x : area.x + (area.w - w) / 2;
    icon(c.ctx, name, x, y + (o.size - o.size * 1.2) / 2, o.size * 1.2, o.icon, { weight: 2.1 });
    put(c.ctx, b, x + o.size * 1.55, y, o.color, { anchor: "left" });
    y += b.h + o.size * 0.85;
  }
  return rows.length ? y - o.size * 0.85 : y;
}
const detailRows = (c: Card): number => (c.t.date || c.t.time ? 1 : 0) + (c.t.place ? 1 : 0);

// ---------------------------------------------------------------------------------------------
// 喬遷: the picture is the window of a house
// ---------------------------------------------------------------------------------------------

export const housewarming: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const brick = "#C9603F";
  const deep = "#7A3524";
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#FCE3C5"], [0.5, "#FDF0DC"], [1, "#FFF6E8"]]));
  const sun = by(c, { x: 894, y: 392, r: 62 }, { x: 900, y: 130, r: 66 }, { x: 884, y: 640, r: 72 });
  disc(ctx, sun.x, sun.y, sun.r * 2.4, radial(ctx, sun.x, sun.y, sun.r * 0.6, sun.r * 2.4, [[0, "rgba(255,214,130,0.6)"], [1, "rgba(255,214,130,0)"]]));
  disc(ctx, sun.x, sun.y, sun.r, "#FFD98C");
  floatCloud(ctx, by(c, 92, 90, 104), by(c, 512, 90, 700), by(c, 76, 76, 92), "rgba(255,255,255,0.9)");
  floatCloud(ctx, by(c, 862, 700, 850), by(c, 92, 170, 130), by(c, 80, 66, 96), "rgba(255,255,255,0.9)", undefined, true);

  const ground = by(c, h - 150, h - 96, h - 220);
  const H = by(c, { x: 140, w: 720, wall: 440, roof: 176 }, { x: 420, w: 520, wall: 400, roof: 134 }, { x: 110, w: 780, wall: 560, roof: 200 });
  const top = ground - H.wall;
  // Garden behind
  ctx.fillStyle = "#B9CFA0";
  ctx.beginPath();
  ctx.ellipse(w * 0.16, ground + 40, w * 0.36, h * 0.13, 0, 0, TAU);
  ctx.ellipse(w * 0.9, ground + 40, w * 0.34, h * 0.1, 0, 0, TAU);
  ctx.fill();
  const tree = (x: number, s: number, color: string): void => {
    fillBox(ctx, { x: x - s * 0.04, y: ground - s * 0.62, w: s * 0.08, h: s * 0.64 }, "#8A5A3C");
    for (const [dx, dy, r] of [[0, -0.95, 0.34], [-0.22, -0.72, 0.27], [0.22, -0.72, 0.27], [0, -0.6, 0.27]] as const) disc(ctx, x + dx * s, ground + dy * s, r * s, color);
    for (const [dx, dy] of [[-0.12, -1.02], [0.14, -0.9], [-0.2, -0.7], [0.2, -0.64], [0.02, -0.74]] as const) disc(ctx, x + dx * s, ground + dy * s, s * 0.022, lighten(color, 0.35));
  };
  tree(by(c, 74, 398, 60), by(c, 330, 150, 400), "#7FA56C");
  tree(by(c, 936, 966, 950), by(c, 280, 240, 340), "#93B57B");

  // Chimney, smoke of hearts
  const chimney = { x: H.x + H.w * 0.72, y: top - H.roof * 0.98, w: H.w * 0.09, h: H.roof * 0.8 };
  fillBox(ctx, chimney, linear(ctx, chimney.x, 0, chimney.x + chimney.w, 0, [[0, "#D98A6B"], [1, "#B9694C"]]));
  fillBox(ctx, { x: chimney.x - 7, y: chimney.y - 14, w: chimney.w + 14, h: 18 }, deep, 3);
  for (const [dx, dy, s, a] of [[0.5, -46, 34, 0.75], [0.9, -100, 26, 0.6], [0.4, -144, 20, 0.45]] as const) {
    ctx.fillStyle = alpha("#E2745A", a);
    ctx.fill(heartPath(chimney.x + chimney.w * dx, chimney.y + dy, s));
  }
  // Wall
  sheet(ctx, pathOf({ x: H.x + 26, y: top - 6, w: H.w - 52, h: H.wall + 6 }), linear(ctx, H.x, 0, H.x + H.w, 0, [[0, "#FFF9EC"], [1, "#F4E3C6"]]), { shade: "rgba(110,60,30,0.3)", blur: 34, dy: 8 });
  ctx.fillStyle = "rgba(190,150,110,0.16)";
  for (let y = top + 34; y < ground - 10; y += 30) ctx.fillRect(H.x + 26, y, H.w - 52, 2);
  // Roof with rows of tiles
  const roof = new Path2D();
  roof.moveTo(H.x - 18, top + 4);
  roof.lineTo(H.x + H.w * 0.17, top - H.roof);
  roof.lineTo(H.x + H.w * 0.83, top - H.roof);
  roof.lineTo(H.x + H.w + 18, top + 4);
  roof.quadraticCurveTo(H.x + H.w + 22, top + 20, H.x + H.w + 4, top + 20);
  roof.lineTo(H.x - 4, top + 20);
  roof.quadraticCurveTo(H.x - 22, top + 20, H.x - 18, top + 4);
  sheet(ctx, roof, linear(ctx, 0, top - H.roof, 0, top + 20, [[0, "#DB7752"], [1, brick]]), { shade: "rgba(90,40,20,0.35)", blur: 20, dy: 10 });
  scoped(ctx, () => {
    ctx.clip(roof);
    ctx.strokeStyle = "rgba(122,53,36,0.42)";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    const r = 21;
    for (let row = 0; row * 30 < H.roof + 30; row++) for (let x = H.x - 40 + (row % 2 ? r : 0); x < H.x + H.w + 40; x += r * 2) {
      const y = top - H.roof + row * 30;
      ctx.moveTo(x - r, y);
      ctx.arc(x, y, r, Math.PI, 0, true);
    }
    ctx.stroke();
  });
  // Big window
  const win: Box = { x: H.x + H.w * 0.105, y: top + H.wall * 0.13, w: H.w * 0.53, h: H.wall * 0.62 };
  const pane = pathOf(win, [win.w * 0.1, win.w * 0.1, 0, 0]);
  sheet(ctx, pathOf({ x: win.x - 15, y: win.y - 15, w: win.w + 30, h: win.h + 28 }, [win.w * 0.12, win.w * 0.12, 4, 4]), "#FFFFFF", { shade: "rgba(100,60,30,0.32)", blur: 16, dy: 6 });
  if (c.photo) photoIn(c, pane, win);
  else {
    scoped(ctx, () => {
      ctx.clip(pane);
      fillBox(ctx, win, linear(ctx, 0, win.y, 0, win.y + win.h, [[0, "#FFE9B4"], [1, "#FFD08A"]]));
      const u = win.w / 380;
      at(ctx, win.x, win.y + win.h, { scale: u }, () => {
        const ph = win.h / u;
        disc(ctx, 250, -ph * 0.6, 150, "rgba(255,248,214,0.55)");
        ctx.strokeStyle = "#8A5A3C";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(250, -ph);
        ctx.lineTo(250, -ph * 0.72);
        ctx.stroke();
        ctx.fillStyle = "#E2745A";
        ctx.beginPath();
        ctx.moveTo(210, -ph * 0.62);
        ctx.quadraticCurveTo(214, -ph * 0.73, 250, -ph * 0.73);
        ctx.quadraticCurveTo(286, -ph * 0.73, 290, -ph * 0.62);
        ctx.fill();
        for (const [fx, fy, fw, fh, col] of [[40, -ph * 0.72, 58, 72, "#9FBF9A"], [112, -ph * 0.66, 46, 46, "#F2B66D"]] as const) {
          fillBox(ctx, { x: fx - 5, y: fy - 5, w: fw + 10, h: fh + 10 }, "#FFFDF5");
          fillBox(ctx, { x: fx, y: fy, w: fw, h: fh }, col);
        }
        // Sofa with a cat
        ctx.fillStyle = "#5E8F86";
        ctx.beginPath();
        ctx.fill(pathOf({ x: 62, y: -128, w: 250, h: 96 }, 26));
        ctx.fillStyle = "#4C7A72";
        ctx.fill(pathOf({ x: 40, y: -86, w: 56, h: 74 }, 20));
        ctx.fill(pathOf({ x: 278, y: -86, w: 56, h: 74 }, 20));
        ctx.fillStyle = "#6FA398";
        ctx.fill(pathOf({ x: 88, y: -72, w: 198, h: 50 }, 12));
        ctx.fillStyle = "#F4C168";
        ctx.fill(pathOf({ x: 108, y: -110, w: 54, h: 50 }, 10));
        ctx.fillStyle = "#4B3B38";
        ctx.beginPath();
        ctx.ellipse(226, -88, 36, 21, 0, 0, TAU);
        ctx.fill();
        disc(ctx, 256, -104, 16, "#4B3B38");
        ctx.fill(new Path2D("M243 -112 L245 -128 L256 -118 Z M258 -118 L268 -128 L270 -111 Z"));
        ctx.strokeStyle = "#4B3B38";
        ctx.lineWidth = 7;
        ctx.lineCap = "round";
        ctx.stroke(new Path2D("M192 -84 C172 -88 170 -112 184 -118"));
        // Plant
        for (const [a, l] of [[-2.2, 80], [-1.85, 104], [-1.5, 112], [-1.15, 96], [-0.85, 76]] as const) leaf(ctx, 352, -52, l, 26, a, { color: "#6F9B62" });
        fillBox(ctx, { x: 334, y: -56, w: 36, h: 44 }, "#C9603F", 4);
        fillBox(ctx, { x: 0, y: -14, w: 380, h: 14 }, "#C28E5F");
      });
    });
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(win.x + win.w * 0.5 - 4, win.y, 8, win.h);
    ctx.fillRect(win.x, win.y + win.h * 0.4, win.w, 8);
  }
  innerShadow(ctx, pane, "rgba(80,40,20,0.45)", 16, 3, 7);
  // Flower box
  const fb = { x: win.x - 26, y: win.y + win.h + 10, w: win.w + 52, h: 40 };
  for (let i = 0; i < 9; i++) {
    const fx = fb.x + 26 + (i * (fb.w - 52)) / 8;
    leaf(ctx, fx - 8, fb.y + 6, 42, 17, -2.1, { color: "#6F9B62" });
    leaf(ctx, fx + 8, fb.y + 6, 42, 17, -1.05, { color: "#7FAE70" });
    rose(ctx, fx, fb.y - 12 - (i % 2) * 9, 17, ["#F2857D", "#F8C6A8", "#FFE08A"][i % 3] as string, { rings: 4 });
  }
  sheet(ctx, pathOf(fb, 6), linear(ctx, 0, fb.y, 0, fb.y + fb.h, [[0, "#B57750"], [1, "#8F5638"]]), { shade: "rgba(80,40,20,0.3)", blur: 10, dy: 4 });
  // Door
  const d: Box = { x: H.x + H.w * 0.7, y: ground - H.wall * 0.7, w: H.w * 0.19, h: H.wall * 0.7 };
  sheet(ctx, pathOf({ x: d.x - 11, y: d.y - 11, w: d.w + 22, h: d.h + 11 }, [d.w * 0.55, d.w * 0.55, 0, 0]), "#FFFFFF", { shade: "rgba(100,60,30,0.3)", blur: 12, dy: 4 });
  const door = pathOf(d, [d.w * 0.5, d.w * 0.5, 0, 0]);
  ctx.fillStyle = linear(ctx, d.x, 0, d.x + d.w, 0, [[0, "#5B9486"], [1, "#41756A"]]);
  ctx.fill(door);
  ctx.strokeStyle = "rgba(255,255,255,0.32)";
  ctx.lineWidth = 3;
  ctx.stroke(pathOf({ x: d.x + d.w * 0.16, y: d.y + d.h * 0.56, w: d.w * 0.68, h: d.h * 0.34 }, 5));
  for (let i = 0; i < 22; i++) {
    const a = (i * TAU) / 22;
    leaf(ctx, d.x + d.w / 2 + Math.cos(a) * d.w * 0.23, d.y + d.h * 0.32 + Math.sin(a) * d.w * 0.23, d.w * 0.2, d.w * 0.085, a + 1.1, { color: i % 2 ? "#3F6B46" : "#8DB57C" });
  }
  bow(ctx, d.x + d.w / 2, d.y + d.h * 0.32 + d.w * 0.25, d.w * 0.42, "#D9503F");
  disc(ctx, d.x + d.w * 0.85, d.y + d.h * 0.56, 6, "#F6D58A");
  // Lamp by the door
  const lx = d.x - d.w * 0.32;
  if (lx > win.x + win.w + 22) {
    disc(ctx, lx, d.y + d.h * 0.26, 46, radial(ctx, lx, d.y + d.h * 0.26, 4, 46, [[0, "rgba(255,214,130,0.8)"], [1, "rgba(255,214,130,0)"]]));
    fillBox(ctx, { x: lx - 9, y: d.y + d.h * 0.26 - 14, w: 18, h: 28 }, "#FFE6A3", 5);
    fillBox(ctx, { x: lx - 12, y: d.y + d.h * 0.26 - 20, w: 24, h: 7 }, deep, 3);
  }
  // Ground, step, path
  fillBox(ctx, { x: 0, y: ground, w, h: h - ground }, linear(ctx, 0, ground, 0, h, [[0, "#86AC6E"], [1, "#4F7A47"]]));
  ctx.fillStyle = "#EED9B6";
  ctx.beginPath();
  ctx.moveTo(d.x - 6, ground + 12);
  ctx.lineTo(d.x + d.w + 6, ground + 12);
  ctx.quadraticCurveTo(d.x + d.w * 1.3, ground + (h - ground) * 0.6, d.x + d.w * 1.7, h + 6);
  ctx.lineTo(d.x - d.w * 0.3, h + 6);
  ctx.quadraticCurveTo(d.x - d.w * 0.1, ground + (h - ground) * 0.6, d.x - 6, ground + 12);
  ctx.fill();
  fillBox(ctx, { x: d.x - 26, y: ground - 8, w: d.w + 52, h: 20 }, "#D8BC91", 4);
  for (const [bx, s] of by(c, [[H.x + 6, 54], [H.x + 74, 40], [H.x + H.w - 8, 50]] as const, [[H.x + 10, 42], [H.x + H.w - 6, 40]] as const, [[H.x + 4, 66], [H.x + 88, 48], [H.x + H.w - 6, 60]] as const)) {
    for (const [dx, dy, r] of [[-0.7, -0.2, 0.62], [0.7, -0.2, 0.6], [0, -0.5, 0.78]] as const) disc(ctx, bx + dx * s, ground + dy * s + 8, r * s, "#5E8A58");
    for (const [dx, dy] of [[-0.8, -0.4], [-0.2, -0.9], [0.4, -0.6], [0.8, -0.2]] as const) disc(ctx, bx + dx * s, ground + dy * s + 6, s * 0.09, "#FFE9B8");
  }

  const { from } = t;
  if (c.square) {
    stack(
      c,
      { x: 62, y: 130, w: 330, h: 640 },
      [
        { text: t.title, size: c.en ? 72 : 110, face: "serif", weight: 900, color: deep, maxLines: 3, lineHeight: 1.18, tracking: c.en ? 0 : 0.05, min: 0.45 },
        { text: t.to, size: 32, face: "serif", weight: 700, color: deep, gap: 30 },
        { text: t.message, size: 30, face: "serif", weight: 500, color: "#6F4A3A", gap: 30, maxLines: 7, lineHeight: 1.68 },
        { text: [dateOf(c, "plain"), t.time].filter(Boolean).join("　"), size: 25, weight: 600, color: brick, gap: 32, maxLines: 2 },
        { text: t.place, size: 25, weight: 600, color: brick, gap: 12, maxLines: 2, lineHeight: 1.4 },
      ],
      { align: "left", valign: "middle" },
    );
    stack(c, { x: 62, y: ground + 14, w: 540, h: 66 }, [{ text: from, size: 28, face: "serif", weight: 700, color: "#FFFBEF" }], { align: "left", valign: "middle" });
  } else {
    const room = top - H.roof - by(c, 90, 0, 170);
    stack(
      c,
      { x: 110, y: by(c, 92, 0, 160), w: 780, h: room - by(c, 92, 0, 160) },
      [
        { text: t.title, size: by(c, c.en ? 88 : 122, 0, c.en ? 104 : 150), face: "serif", weight: 900, color: deep, maxLines: 2, lineHeight: 1.18, tracking: c.en ? 0 : 0.1, min: 0.45 },
        { text: t.to, size: by(c, 35, 0, 42), face: "serif", weight: 700, color: deep, gap: 30 },
        { text: t.message, size: by(c, 34, 0, 41), face: "serif", weight: 500, color: "#6F4A3A", gap: 30, maxLines: 4, lineHeight: 1.66, tracking: c.en ? 0 : 0.03 },
        { text: [dateOf(c, "plain"), t.time, t.place].filter(Boolean).join("　"), size: by(c, 26, 0, 31), weight: 600, color: brick, gap: 26, maxLines: 2, lineHeight: 1.5 },
      ],
      { valign: "middle" },
    );
    stack(c, { x: 60, y: ground + 24, w: 520, h: h - ground - 48 }, [{ text: from, size: by(c, 34, 0, 42), face: "serif", weight: 700, color: "#FFFBEF", maxLines: 2, lineHeight: 1.4, tracking: c.en ? 0 : 0.05 }], { align: "left", valign: "middle" });
  }
  paperTexture(ctx, all, 0.045);
};

// ---------------------------------------------------------------------------------------------
// 開業: a shop front with its ribbon still uncut
// ---------------------------------------------------------------------------------------------

function flowerStand(c: Card, x: number, base: number, k: number, seed: number): void {
  const { ctx } = c;
  at(ctx, x, base, { scale: k }, () => {
    ctx.strokeStyle = "#A9713F";
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    ctx.stroke(new Path2D("M-46 0 L-16 -170 M46 0 L16 -170 M-32 -80 L32 -80"));
    const rnd = seeded(seed);
    const fan = 17;
    for (let i = 0; i < fan; i++) {
      const a = -Math.PI * (0.06 + (0.88 * i) / (fan - 1));
      leaf(ctx, Math.cos(a) * 40, -250 + Math.sin(a) * 40, 132 * rnd.range(0.86, 1.1), 34, a, { color: i % 2 ? "#4F8456" : "#6FA36A" });
    }
    const colors = ["#E2483D", "#F6B0A6", "#FFD15C", "#FFF3E2", "#EE7C6B"];
    for (const [dx, dy, r] of [[-84, -276, 34], [84, -276, 34], [-46, -336, 36], [46, -336, 36], [0, -372, 34], [-104, -222, 28], [104, -222, 28], [0, -300, 42], [-54, -236, 34], [54, -236, 34], [0, -214, 34]] as const) rose(ctx, dx, dy, r, colors[Math.floor(rnd() * colors.length)] as string, { a: rnd() * 6, rings: 5 });
    // Ribbon with a bow
    sheet(ctx, new Path2D("M-34 -176 L34 -176 L24 -40 L10 -58 L0 -40 L-10 -58 L-24 -40 Z"), "#D8322E", { shade: "rgba(90,20,10,0.25)", blur: 10, dy: 3 });
    bow(ctx, 0, -178, 104, "#D8322E", { tails: false });
  });
}

function awning(c: Card, x0: number, x1: number, y: number, h: number, colors: readonly [string, string], n: number): void {
  const { ctx } = c;
  const step = (x1 - x0) / n;
  const flap = step * 0.5;
  scoped(ctx, () => {
    shadow(ctx, "rgba(90,30,10,0.38)", 26, 0, 12);
    ctx.fillStyle = colors[1];
    ctx.beginPath();
    ctx.rect(x0, y, x1 - x0, h);
    for (let i = 0; i < n; i++) {
      ctx.moveTo(x0 + (i + 1) * step, y + h);
      ctx.arc(x0 + (i + 0.5) * step, y + h, flap, 0, Math.PI);
    }
    ctx.fill();
  });
  for (let i = 0; i < n; i++) {
    const color = colors[i % 2] as string;
    const cx = (x0 + x1) / 2;
    const narrow = (x: number): number => cx + (x - cx) * 0.94;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(narrow(x0 + i * step), y);
    ctx.lineTo(narrow(x0 + (i + 1) * step), y);
    ctx.lineTo(x0 + (i + 1) * step, y + h);
    ctx.arc(x0 + (i + 0.5) * step, y + h, flap, 0, Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(90,20,10,0.1)";
    ctx.beginPath();
    ctx.arc(x0 + (i + 0.5) * step, y + h, flap, 0, Math.PI);
    ctx.fill();
  }
  fillBox(ctx, { x: x0, y, w: x1 - x0, h }, linear(ctx, 0, y, 0, y + h, [[0, "rgba(80,20,10,0.2)"], [0.35, "rgba(255,255,255,0.1)"], [1, "rgba(80,20,10,0.12)"]]));
}

export const opening: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const red = "#CF2F2B";
  const cream = "#FFF4E1";
  fillBox(ctx, all, linear(ctx, 0, 0, 0, h, [[0, "#FFE9C7"], [1, "#FFF6E9"]]));
  const S = by(c, { x: 0, w: 1000, top: 0, aw: 118, sign: 96, win: { x: 146, y: 356, w: 708, h: 420 }, floor: 812 }, { x: 36, w: 540, top: 60, aw: 90, sign: 74, win: { x: 92, y: 322, w: 428, h: 470 }, floor: 850 }, { x: 0, w: 1000, top: 0, aw: 180, sign: 116, win: { x: 124, y: 476, w: 752, h: 600 }, floor: 1118 });
  // Wall of the shop
  sheet(ctx, pathOf({ x: S.x + (c.square ? 14 : -20), y: S.top, w: S.w + (c.square ? -28 : 40), h: S.floor - S.top }), linear(ctx, 0, S.top, 0, S.floor, [[0, "#7A3A2A"], [1, "#93503A"]]), { shade: "rgba(90,40,20,0.3)", blur: 24, dy: 8 });
  ctx.fillStyle = "rgba(255,240,220,0.06)";
  for (let y = S.top + 20; y < S.floor; y += 34) ctx.fillRect(S.x, y, S.w, 2);
  awning(c, S.x, S.x + S.w, S.top, S.aw, [red, cream], by(c, 12, 8, 12));
  // Sign
  const name = t.name || t.from;
  const sy = S.top + S.aw + by(c, 66, 52, 74);
  if (name) {
    const b = typeFit(name, { face: "serif", size: S.sign * 0.62, weight: 900, lang: c.lang, maxWidth: S.w * 0.62, maxLines: 1, min: S.sign * 0.3, tracking: c.en ? 0.02 : 0.16 });
    const sw = Math.max(b.w + S.sign * 1.3, S.w * 0.36);
    const sign = { x: S.x + (S.w - sw) / 2, y: sy, w: sw, h: S.sign };
    sheet(ctx, pathOf(sign, 10), linear(ctx, 0, sy, 0, sy + S.sign, [[0, "#3B2A23"], [1, "#271A16"]]), { shade: "rgba(30,10,5,0.5)", blur: 18, dy: 8 });
    ctx.strokeStyle = gold(ctx, sign, GOLD_SOFT);
    ctx.lineWidth = 3;
    ctx.stroke(pathOf({ x: sign.x + 8, y: sign.y + 8, w: sign.w - 16, h: sign.h - 16 }, 6));
    put(ctx, b, sign.x + sw / 2, sy + (S.sign - b.size) / 2, goldFill(), { anchor: "center" });
  }
  // Window
  const win = S.win;
  const pane = pathOf(win, 6);
  sheet(ctx, pathOf({ x: win.x - 18, y: win.y - 18, w: win.w + 36, h: win.h + 36 }, 10), "#4A2C22", { shade: "rgba(40,10,5,0.4)", blur: 18, dy: 6 });
  if (c.photo) photoIn(c, pane, win);
  else
    scoped(ctx, () => {
      ctx.clip(pane);
      fillBox(ctx, win, linear(ctx, 0, win.y, 0, win.y + win.h, [[0, "#FFE6AE"], [1, "#F9C98A"]]));
      at(ctx, win.x + win.w / 2, win.y + win.h, { scale: win.h / 420 }, () => {
        const half = win.w / 2 / (win.h / 420);
        for (const x of [-half * 0.62, 0, half * 0.62]) {
          disc(ctx, x, -330, 120, radial(ctx, x, -330, 6, 120, [[0, "rgba(255,250,220,0.95)"], [1, "rgba(255,250,220,0)"]]));
          fillBox(ctx, { x: x - 2, y: -420, w: 4, h: 62 }, "#4A2C22");
          ctx.fillStyle = "#33524A";
          ctx.beginPath();
          ctx.moveTo(x - 38, -330);
          ctx.quadraticCurveTo(x - 32, -362, x, -364);
          ctx.quadraticCurveTo(x + 32, -362, x + 38, -330);
          ctx.fill();
        }
        // Shelves with jars and plants
        for (const y of [-236, -164]) {
          fillBox(ctx, { x: -half * 0.86, y, w: half * 0.72, h: 8 }, "#A9693F");
          fillBox(ctx, { x: half * 0.14, y, w: half * 0.72, h: 8 }, "#A9693F");
          const rnd = seeded(Math.abs(y));
          for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
            const jx = s < 0 ? -half * 0.82 + i * half * 0.14 : half * 0.19 + i * half * 0.14;
            const jh = rnd.range(26, 46);
            if (rnd() < 0.3) {
              for (const a of [-2.1, -1.57, -1.05]) leaf(ctx, jx + 11, y - 18, 34, 13, a, { color: "#6F9B62" });
              fillBox(ctx, { x: jx, y: y - 22, w: 22, h: 22 }, "#C9603F", 3);
            } else {
              fillBox(ctx, { x: jx, y: y - jh, w: 24, h: jh }, ["#E8D3B0", "#8FB3A6", "#D98A6B", "#F2E9D6"][Math.floor(rnd() * 4)] as string, 4);
              fillBox(ctx, { x: jx + 2, y: y - jh - 6, w: 20, h: 7 }, "#6B4632", 2);
            }
          }
        }
        // Counter with cups
        fillBox(ctx, { x: -half, y: -100, w: half * 2, h: 100 }, linear(ctx, 0, -100, 0, 0, [[0, "#B8784C"], [1, "#8F5638"]]));
        fillBox(ctx, { x: -half, y: -106, w: half * 2, h: 12 }, "#F6E3C4");
        for (const x of [-half * 0.4, half * 0.36]) {
          ctx.fillStyle = "#FFFFFF";
          ctx.fill(new Path2D(`M${x - 24} -142 L${x + 24} -142 L${x + 18} -106 L${x - 18} -106 Z`));
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(x + 25, -128, 10, -1.3, 1.5);
          ctx.stroke();
          ctx.strokeStyle = "rgba(255,255,255,0.8)";
          ctx.lineWidth = 4;
          ctx.stroke(new Path2D(`M${x - 8} -152 c-8 -12 8 -18 0 -32 M${x + 8} -152 c-8 -12 8 -18 0 -32`));
        }
      });
    });
  innerShadow(ctx, pane, "rgba(40,10,5,0.5)", 20, 3, 8);
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.beginPath();
  ctx.moveTo(win.x + win.w * 0.7, win.y);
  ctx.lineTo(win.x + win.w * 0.84, win.y);
  ctx.lineTo(win.x + win.w * 0.56, win.y + win.h);
  ctx.lineTo(win.x + win.w * 0.42, win.y + win.h);
  ctx.fill();
  // Pavement, flower stands, ribbon
  if (!c.square) fillBox(ctx, { x: 0, y: S.floor, w, h: 26 }, "#E3C9A3");
  const stand = by(c, 1.04, 0.72, 1.3);
  const base = S.floor + by(c, 34, 24, 46);
  flowerStand(c, S.x + by(c, 92, 58, 104), base, stand, 5);
  flowerStand(c, S.x + S.w - by(c, 92, 88, 104), base, stand, 11);
  const ry = S.floor - by(c, 78, 90, 104);
  const cx = S.x + S.w / 2;
  const rh = by(c, 42, 34, 54);
  const r0 = S.x + by(c, 150, 86, 176);
  const r1 = S.x + S.w - by(c, 150, 86, 176);
  const band = new Path2D();
  band.moveTo(r0, ry - 16);
  band.quadraticCurveTo((r0 + cx) / 2, ry + 18, cx, ry);
  band.quadraticCurveTo((r1 + cx) / 2, ry + 18, r1, ry - 16);
  band.lineTo(r1, ry - 16 + rh);
  band.quadraticCurveTo((r1 + cx) / 2, ry + 18 + rh, cx, ry + rh);
  band.quadraticCurveTo((r0 + cx) / 2, ry + 18 + rh, r0, ry - 16 + rh);
  band.closePath();
  sheet(ctx, band, linear(ctx, 0, ry - 16, 0, ry + rh + 16, [[0, "#EE4B41"], [0.5, "#D8322E"], [1, "#A81F20"]]), { shade: "rgba(60,10,5,0.45)", blur: 16, dy: 8 });
  bow(ctx, cx, ry + rh * 0.45, by(c, 230, 176, 290), "#D8322E", { tail: 0.72 });

  const text = by(c, { x: 110, y: 890, w: 780, h: 300 }, { x: 618, y: 130, w: 336, h: 560 }, { x: 100, y: 1206, w: 800, h: 370 });
  const rows = detailRows(c);
  const ds = by(c, 29, 26, 34);
  const dh = rows * ds * 1.85;
  const s = stack(
    c,
    { ...text, h: by(c, h - 56 - text.y - dh, 730 - dh, h - 110 - text.y - dh) },
    [
      { text: t.title, size: by(c, c.en ? 92 : 128, c.en ? 76 : 136, c.en ? 106 : 156), face: "sans", weight: 900, color: red, tracking: c.en ? -0.01 : 0.06, maxLines: c.square ? 3 : 2, lineHeight: 1.16, min: 0.45 },
      { text: t.message, size: by(c, 33, 30, 40), weight: 500, color: "#5E3B2C", gap: 30, maxLines: 5, lineHeight: 1.62 },
    ],
    { align: c.square ? "left" : "center", valign: c.square ? "middle" : "top" },
  );
  const end = details(c, { x: text.x, y: s.bottom + by(c, 34, 38, 44), w: text.w, h: dh }, { color: "#5E3B2C", icon: red, size: ds, align: c.square ? "left" : "center" });
  confetti(ctx, by(c, { x: 0, y: 850, w, h: h - 850 }, { x: 590, y: 0, w: 410, h }, { x: 0, y: 1170, w, h: h - 1170 }), by(c, 46, 40, 60), ["#E2483D", "#FFC145", "#4DA88F", "#F6B0A6"], 7, { size: 17, streamers: 4, free: [{ x: text.x - 10, y: s.top - 10, w: text.w + 20, h: end - s.top + 20 }] });
  paperTexture(ctx, all, 0.04);
};

// ---------------------------------------------------------------------------------------------
// 畢業: navy and gold
// ---------------------------------------------------------------------------------------------

/** Square academic cap; origin at the middle of the board, `s` its width. */
export function mortarboard(c: Card, x: number, y: number, s: number, a = 0, color = "#22375C"): void {
  const { ctx } = c;
  at(ctx, x, y, { rotate: a, scale: s / 200 }, () => {
    const metal = linear(ctx, -100, -40, 100, 60, GOLD_SOFT);
    scoped(ctx, () => {
      shadow(ctx, "rgba(0,8,25,0.5)", 22, 0, 12);
      ctx.fillStyle = linear(ctx, -56, 0, 56, 0, [[0, lighten(color, 0.1)], [0.5, color], [1, darken(color, 0.3)]]);
      ctx.beginPath();
      ctx.moveTo(-56, 4);
      ctx.lineTo(-54, 50);
      ctx.quadraticCurveTo(0, 76, 54, 50);
      ctx.lineTo(56, 4);
      ctx.closePath();
      ctx.fill();
    });
    ctx.strokeStyle = metal;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-54, 42);
    ctx.quadraticCurveTo(0, 68, 54, 42);
    ctx.stroke();
    const board = new Path2D("M0 -46 L104 0 L0 46 L-104 0 Z");
    scoped(ctx, () => {
      shadow(ctx, "rgba(0,8,25,0.45)", 16, 0, 9);
      ctx.fillStyle = darken(color, 0.35);
      ctx.fill(new Path2D("M-104 0 L0 46 L104 0 L104 7 L0 53 L-104 7 Z"));
    });
    ctx.fillStyle = linear(ctx, -80, -40, 80, 40, [[0, lighten(color, 0.24)], [0.55, lighten(color, 0.06)], [1, color]]);
    ctx.fill(board);
    ctx.strokeStyle = alpha("#FFFFFF", 0.22);
    ctx.lineWidth = 1.6;
    ctx.stroke(board);
    // Cord and tassel
    ctx.strokeStyle = metal;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.quadraticCurveTo(50, -6, 78, 10);
    ctx.quadraticCurveTo(86, 20, 84, 50);
    ctx.stroke();
    ctx.fillStyle = metal;
    ctx.beginPath();
    ctx.ellipse(0, -3, 8, 4.6, 0, 0, TAU);
    ctx.fill();
    disc(ctx, 84, 52, 6, metal);
    ctx.beginPath();
    ctx.moveTo(79, 56);
    ctx.lineTo(89, 56);
    ctx.lineTo(94, 98);
    ctx.quadraticCurveTo(84, 102, 74, 98);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(120,70,10,0.35)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const q of [-0.6, -0.2, 0.2, 0.6]) {
      ctx.moveTo(84 + q * 5, 58);
      ctx.lineTo(84 + q * 10, 98);
    }
    ctx.stroke();
  });
}

/** Half a laurel wreath, growing up on the left side of (`x`, `y`). */
export function laurel(c: Card, x: number, y: number, r: number, color: string, flip = false, from = 0.52, to = 1.32): void {
  const { ctx } = c;
  at(ctx, x, y, { flip }, () => {
    const n = 11;
    ctx.strokeStyle = color;
    ctx.lineWidth = r * 0.016;
    ctx.beginPath();
    ctx.arc(0, 0, r, Math.PI * from, Math.PI * to);
    ctx.stroke();
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const a = Math.PI * (from + (to - from) * u);
      const l = r * (0.27 - u * 0.09);
      for (const s of [-1, 1]) leaf(ctx, Math.cos(a) * r, Math.sin(a) * r, l, l * 0.36, a + Math.PI / 2 + s * 0.5, { color, shade: darken(color, 0.16), vein: "rgba(255,255,255,0.35)" });
    }
    const e = Math.PI * to;
    leaf(ctx, Math.cos(e) * r, Math.sin(e) * r, r * 0.18, r * 0.065, e + Math.PI / 2, { color, shade: darken(color, 0.16), vein: "rgba(255,255,255,0.35)" });
  });
}

export const graduation: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  const g = by(c, { x: 500, y: 430 }, { x: 292, y: 440 }, { x: 500, y: 590 });
  fillBox(ctx, all, radial(ctx, g.x, g.y, 0, Math.hypot(w, h) * 0.66, [[0, "#2A4C80"], [0.5, "#182F57"], [1, "#0D1C38"]]));
  rays(ctx, g.x, g.y, 40, h * 0.95, 28, "rgba(255,226,160,0.13)", 0.5);
  const year = momentOf(c)?.year ?? Number(t.year || 0);
  if (year && !c.square) {
    const b = typeFit(String(year), { face: "sans", size: 400, weight: 900, lang: "en", maxWidth: 960, maxLines: 1, tracking: -0.03 });
    put(ctx, b, 500, by(c, 612, 0, 900), "rgba(255,255,255,0.045)", { anchor: "center" });
  }
  const metal = gold(ctx, all, GOLD_SOFT);
  const colors = ["#F3D58F", "#FFFFFF", "#D9A24A", "#7FB2E8"];
  const text = by(c, { x: 110, y: 850, w: 780, h: 400 }, { x: 624, y: 170, w: 326, h: 660 }, { x: 100, y: 1130, w: 800, h: 530 });
  const pic = by(c, { x: 268, y: 150, w: 464, h: 556 }, { x: 104, y: 202, w: 376, h: 474 }, { x: 226, y: 270, w: 548, h: 670 });
  confetti(ctx, all, by(c, 74, 60, 100), colors, 21, { size: 17, streamers: 7, free: [{ x: text.x, y: text.y, w: text.w, h: text.h }, { x: pic.x - 60, y: pic.y - 60, w: pic.w + 120, h: pic.h + 120 }] });
  const cx = pic.x + pic.w / 2;
  const cy = pic.y + pic.h / 2;
  if (c.photo) {
    const r = pic.h * 0.6;
    laurel(c, cx, cy + pic.h * 0.05, r, "#D9A84E");
    laurel(c, cx, cy + pic.h * 0.05, r, "#D9A84E", true);
    sheet(ctx, pathOf({ x: pic.x - 14, y: pic.y - 14, w: pic.w + 28, h: pic.h + 28 }, 30), metal, { shade: "rgba(0,8,25,0.55)", blur: 44, dy: 16 });
    const pane = pathOf(pic, 20);
    photoIn(c, pane, pic);
    innerShadow(ctx, pane, "rgba(0,8,25,0.4)", 14, 0, 4);
    mortarboard(c, pic.x + pic.w * 0.1, pic.y + pic.h * 0.02, pic.w * 0.56, -0.24, "#1B2E50");
  } else {
    const r = by(c, 300, 224, 356);
    disc(ctx, cx, cy, r * 1.5, radial(ctx, cx, cy, 0, r * 1.5, [[0, "rgba(255,222,150,0.36)"], [1, "rgba(255,222,150,0)"]]));
    laurel(c, cx, cy, r, "#E0B45C");
    laurel(c, cx, cy, r, "#E0B45C", true);
    // Diploma behind the cap
    at(ctx, cx, cy + r * 0.46, { rotate: -0.16, scale: r / 300 }, () => {
      const roll = { x: -210, y: -34, w: 420, h: 68 };
      sheet(ctx, pathOf(roll, 12), linear(ctx, 0, -34, 0, 34, [[0, "#FFF9EA"], [0.5, "#FBEBCB"], [1, "#D9BE8C"]]), { shade: "rgba(0,8,25,0.5)", blur: 24, dy: 12 });
      for (const s of [-1, 1]) {
        ctx.fillStyle = "#EFD9AE";
        ctx.beginPath();
        ctx.ellipse(s * 206, 0, 15, 34, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = "#B98F4E";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.ellipse(s * 206, 0, 9, 22, 0, 0, TAU);
        ctx.ellipse(s * 206, 0, 4, 11, 0, 0, TAU);
        ctx.stroke();
      }
      fillBox(ctx, { x: -22, y: -36, w: 44, h: 72 }, linear(ctx, 0, -36, 0, 36, [[0, "#E2584D"], [1, "#A9262A"]]));
    });
    bow(ctx, cx, cy + r * 0.46, r * 0.62, "#D23B38");
    mortarboard(c, cx, cy - r * 0.2, r * 1.42, -0.06, "#203A66");
  }
  for (const [dx, dy, s] of [[-0.86, -0.62, 24], [0.9, -0.5, 30], [0.78, 0.5, 18], [-0.92, 0.42, 16]] as const) glint(ctx, cx + dx * pic.w * 0.78, cy + dy * pic.h * 0.62, s, "#FFEFC4");
  stack(
    c,
    text,
    [
      { text: t.title, size: by(c, c.en ? 86 : 122, c.en ? 60 : 128, c.en ? 98 : 150), face: "serif", weight: 900, color: goldFill(), tracking: c.en ? 0 : 0.1, maxLines: c.square ? 3 : c.en ? 2 : 1, lineHeight: 1.18, foil: "rgba(4,12,30,0.8)", min: 0.45 },
      { text: t.name, size: by(c, 54, 46, 66), face: "serif", weight: 700, color: "#FFFFFF", gap: 30, tracking: c.en ? 0.01 : 0.14, maxLines: 2 },
      { text: t.message, size: by(c, 34, 30, 41), face: "serif", weight: 500, color: "#DCE6F7", gap: 28, maxLines: 6, lineHeight: 1.68, tracking: c.en ? 0 : 0.03 },
      { text: [t.from, dateOf(c, "plain")].filter(Boolean).join("　"), size: by(c, 27, 24, 32), face: "serif", color: "#E8C98C", gap: 28, maxLines: 2 },
    ],
    { valign: "middle" },
  );
  paperTexture(ctx, all, 0.035);
};

// ---------------------------------------------------------------------------------------------
// 感謝: a letter leaves its envelope
// ---------------------------------------------------------------------------------------------

export const thankYou: Draw = (c) => {
  const { ctx, w, h, t } = c;
  const all = { x: 0, y: 0, w, h };
  fillBox(ctx, all, linear(ctx, 0, 0, w, h, [[0, "#F3EBDF"], [1, "#E9DDCB"]]));
  wash(c, w * 0.1, h * 0.12, 380, "#F6D3C0", 0.6);
  wash(c, w * 0.95, h * 0.3, 420, "#D5E0D2", 0.7);
  const env = "#557C91";
  const E = by(c, { x: 110, y: 800, w: 780, h: 426 }, { x: 70, y: 560, w: 860, h: 372 }, { x: 80, y: 1090, w: 840, h: 480 });
  const card = by(c, { x: 176, y: 92, w: 648, h: 900 }, { x: 130, y: 60, w: 740, h: 700 }, { x: 150, y: 150, w: 700, h: 1160 });
  // Flowers behind the letter
  const f = by(c, 1, 0.84, 1.16);
  for (const s of [-1, 1]) {
    const x = s < 0 ? card.x + 20 : card.x + card.w - 20;
    const y = E.y + 10;
    eucalyptus(ctx, { x0: x, y0: y, cx: x + s * 70 * f, cy: y - 170 * f, x1: x + s * 96 * f, y1: y - 340 * f }, { pairs: 10, size: 27 * f, color: "#93AE9C", stem: "#71876F", seed: s < 0 ? 4 : 7 });
    sprig(ctx, { x0: x, y0: y, cx: x + s * 90 * f, cy: y - 90 * f, x1: x + s * 128 * f, y1: y - 190 * f }, { leaves: 9, length: 66 * f, width: 23 * f, look: { color: "#6F9173" }, stem: "#5C7858", seed: 3 });
    spray(ctx, x, y - 20 * f, -Math.PI / 2 + s * 0.42, 250 * f, { color: "#F0B8A0", stem: "#A9B596", dots: 9, dot: 9 * f, seed: 6 });
  }
  // Back of the envelope with its open flap
  const back = new Path2D();
  back.moveTo(E.x, E.y);
  back.lineTo(E.x + E.w / 2 - 24, E.y - E.h * 0.62);
  back.quadraticCurveTo(E.x + E.w / 2, E.y - E.h * 0.68, E.x + E.w / 2 + 24, E.y - E.h * 0.62);
  back.lineTo(E.x + E.w, E.y);
  back.lineTo(E.x + E.w, E.y + E.h);
  back.lineTo(E.x, E.y + E.h);
  back.closePath();
  sheet(ctx, back, darken(env, 0.2), { shade: "rgba(50,60,70,0.32)", blur: 40, dy: 16 });
  scoped(ctx, () => {
    ctx.clip(back);
    ctx.translate(0, 20);
    // Patterned lining
    ctx.fillStyle = "#F4E3D3";
    ctx.fill(back);
    const rnd = seeded(3);
    for (let y = E.y - E.h; y < E.y + 60; y += 46) for (let x = E.x + (Math.round(y / 46) % 2 ? 23 : 0); x < E.x + E.w; x += 46) {
      const col = ["#E59A7E", "#93AE9C", "#EDC27A"][Math.floor(rnd() * 3)] as string;
      for (let i = 0; i < 5; i++) disc(ctx, x + Math.cos((i * TAU) / 5) * 6.5, y + Math.sin((i * TAU) / 5) * 6.5, 5, col);
      disc(ctx, x, y, 3.6, "#FFF8EC");
    }
  });
  // The letter
  sheet(ctx, pathOf(card, 8), "#FFFDF8", { shade: "rgba(60,50,40,0.34)", blur: 34, dy: 8 });
  const m = 26;
  const pic: Box = { x: card.x + m, y: card.y + m, w: card.w - m * 2, h: by(c, 440, 300, 620) };
  const script = c.en ? "script" : "kai";
  const show = Boolean(c.photo);
  if (show) {
    const p = pathOf(pic, 4);
    photoIn(c, p, pic);
    ctx.strokeStyle = "rgba(60,50,40,0.12)";
    ctx.lineWidth = 1;
    ctx.stroke(p);
  } else {
    ctx.strokeStyle = "#D8A98F";
    ctx.lineWidth = 2;
    ctx.stroke(pathOf({ x: card.x + 20, y: card.y + 20, w: card.w - 40, h: card.h }, 4));
    const x = card.x + card.w / 2;
    const y = card.y + by(c, 250, 150, 420);
    const k = by(c, 1.16, 0.72, 1.6);
    for (const [a, l] of [[-2.7, 160], [-2.35, 190], [-0.78, 190], [-0.44, 160], [2.75, 150], [0.4, 150]] as const) eucalyptus(ctx, { x0: x, y0: y, cx: x + Math.cos(a) * l * 0.6 * k, cy: y + Math.sin(a) * l * 0.4 * k, x1: x + Math.cos(a) * l * 1.35 * k, y1: y + Math.sin(a) * l * k }, { pairs: 7, size: 24 * k, color: "#93AE9C", stem: "#71876F", seed: Math.round(l + a * 10) });
    for (const [dx, dy, r, col] of [[-96, 14, 52, "#F3C4AE"], [94, 18, 50, "#FBEBDC"], [-46, -52, 46, "#FBEBDC"], [52, -50, 48, "#EE9F86"], [0, 22, 70, "#E9836C"]] as const) rose(ctx, x + dx * k, y + dy * k, r * k, col);
  }
  const ty = show ? pic.y + pic.h : card.y + by(c, 400, 250, 660);
  stack(c, { x: card.x + 40, y: ty + by(c, 26, 14, 40), w: card.w - 80, h: E.y - by(c, 30, 26, 40) - ty - by(c, 26, 14, 40) }, [{ text: t.title, size: by(c, c.en ? 118 : 138, c.en ? 90 : 104, c.en ? 138 : 164), face: script, weight: 700, color: "#C9644B", tracking: c.en ? 0 : 0.12, maxLines: 2, lineHeight: 1.16, min: 0.4 }], { valign: "middle" });
  // Front of the envelope
  const front = new Path2D();
  front.moveTo(E.x, E.y);
  front.lineTo(E.x + E.w * 0.42, E.y + E.h * 0.24);
  front.quadraticCurveTo(E.x + E.w / 2, E.y + E.h * 0.3, E.x + E.w * 0.58, E.y + E.h * 0.24);
  front.lineTo(E.x + E.w, E.y);
  front.lineTo(E.x + E.w, E.y + E.h - 14);
  front.quadraticCurveTo(E.x + E.w, E.y + E.h, E.x + E.w - 14, E.y + E.h);
  front.lineTo(E.x + 14, E.y + E.h);
  front.quadraticCurveTo(E.x, E.y + E.h, E.x, E.y + E.h - 14);
  front.closePath();
  sheet(ctx, front, linear(ctx, 0, E.y, 0, E.y + E.h, [[0, lighten(env, 0.12)], [1, env]]), { shade: "rgba(40,55,65,0.35)", blur: 22, dy: -4 });
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 2;
  ctx.stroke(new Path2D(`M${E.x + 10} ${E.y + E.h - 8} L${E.x + E.w * 0.4} ${E.y + E.h * 0.52} M${E.x + E.w - 10} ${E.y + E.h - 8} L${E.x + E.w * 0.6} ${E.y + E.h * 0.52}`));
  // Wax seal
  const wx = E.x + E.w / 2;
  const wy = E.y + E.h * 0.265;
  const wr = by(c, 38, 32, 44);
  const wax = new Path2D();
  for (let i = 0; i <= 40; i++) {
    const a = (i * TAU) / 40;
    const r = wr * (1 + 0.05 * Math.sin(a * 5 + 0.6) + 0.035 * Math.sin(a * 9));
    if (i) wax.lineTo(wx + Math.cos(a) * r, wy + Math.sin(a) * r);
    else wax.moveTo(wx + Math.cos(a) * r, wy + Math.sin(a) * r);
  }
  wax.closePath();
  sheet(ctx, wax, radial(ctx, wx - wr * 0.3, wy - wr * 0.3, 2, wr * 1.3, [[0, "#E58A6E"], [1, "#B9482F"]]), { shade: "rgba(60,20,10,0.45)", blur: 12, dy: 5 });
  ring(ctx, wx, wy, wr * 0.72, "rgba(110,30,15,0.5)", 2.4);
  ctx.fillStyle = "rgba(110,30,15,0.55)";
  ctx.fill(heartPath(wx, wy + 1, wr * 0.74));
  stack(
    c,
    { x: E.x + 60, y: E.y + E.h * 0.265 + wr + by(c, 24, 16, 28), w: E.w - 120, h: E.h * 0.735 - wr - by(c, 52, 34, 62) },
    [
      { text: t.to, size: by(c, 34, 30, 40), face: "serif", weight: 700, color: "#FFFFFF" },
      { text: t.message, size: by(c, 32, 29, 38), face: "serif", weight: 500, color: "#FFFFFF", gap: 14, maxLines: 5, lineHeight: 1.56 },
      { text: [t.from, dateOf(c, "dots")].filter(Boolean).join("　"), size: by(c, 26, 23, 30), face: "serif", weight: 600, color: "#FBE4CF", gap: 18, maxLines: 2 },
    ],
    { valign: "middle" },
  );
  paperTexture(ctx, all, 0.05);
};
