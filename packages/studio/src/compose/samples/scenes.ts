/** Drawn scenes that stand in for photos: soft gouache landscapes, a room, a shop, a bowl of noodles… */
import { alpha, darken, lighten, mix } from "../kit/color.ts";
import { at, disc, fillBox, linear, paperTexture, radial, roundRect, scoped, shadow, svg, vignette } from "../kit/draw.ts";
import { clamp, lerp, seeded, TAU } from "../kit/math.ts";
import type { Ctx } from "../types.ts";
import { family } from "./people.ts";

type Scene = (ctx: Ctx, w: number, h: number) => void;

/** Outline of a mountain range: sum of a few waves plus roughness, y down. */
function ridge(ctx: Ctx, w: number, h: number, base: number, height: number, seed: number, peaks: number, rough: number): void {
  const rnd = seeded(seed);
  const waves = Array.from({ length: 5 }, (_, i) => ({ f: peaks * (0.6 + i * 0.75) * rnd.range(0.85, 1.15), p: rnd() * TAU, a: 1 / (1 + i * 1.3) }));
  const sum = waves.reduce((s, v) => s + v.a, 0);
  ctx.beginPath();
  ctx.moveTo(-4, h + 4);
  const n = 160;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    let v = 0;
    for (const s of waves) v += s.a * (1 - Math.abs(Math.sin(t * s.f * Math.PI + s.p)) ** 0.9 * 2 + 0.6);
    const y = base - (v / sum) * height + (rnd() - 0.5) * rough;
    ctx.lineTo(-4 + t * (w + 8), y);
  }
  ctx.lineTo(w + 4, h + 4);
  ctx.closePath();
}

function pine(ctx: Ctx, x: number, y: number, s: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const top = y - s * (1 - i * 0.2);
    const half = s * (0.1 + i * 0.065);
    ctx.moveTo(x, top);
    ctx.quadraticCurveTo(x + half * 0.3, top + s * 0.22, x + half, top + s * 0.34);
    ctx.lineTo(x - half, top + s * 0.34);
    ctx.quadraticCurveTo(x - half * 0.3, top + s * 0.22, x, top);
  }
  ctx.rect(x - s * 0.02, y - s * 0.1, s * 0.04, s * 0.12);
  ctx.fill();
}

const mountains =
  (o: { sky: readonly [number, string][]; sun: string; near: string; far: string; seed: number; sunAt: readonly [number, number] }): Scene =>
  (ctx, w, h) => {
    fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, 0, h * 0.72, o.sky));
    const m = Math.min(w, h);
    const sx = w * o.sunAt[0];
    const sy = h * o.sunAt[1];
    fillBox(ctx, { x: 0, y: 0, w, h }, radial(ctx, sx, sy, 0, m * 0.62, [[0, alpha(o.sun, 0.75)], [0.3, alpha(o.sun, 0.28)], [1, alpha(o.sun, 0)]]));
    disc(ctx, sx, sy, m * 0.062, lighten(o.sun, 0.55));
    const layers = 5;
    for (let i = 0; i < layers; i++) {
      const t = i / (layers - 1);
      const base = h * lerp(0.6, 0.93, t);
      const c = mix(o.far, o.near, t ** 1.15);
      ridge(ctx, w, h, base, h * lerp(0.17, 0.13, t), o.seed + i * 7, lerp(2.4, 1.5, t) * clamp(w / h, 0.7, 1.6), h * 0.004);
      ctx.fillStyle = linear(ctx, 0, base - h * 0.2, 0, base + h * 0.12, [[0, c], [1, mix(c, o.sky[o.sky.length - 1]![1], 0.55 * (1 - t))]]);
      ctx.fill();
      if (i < layers - 1) fillBox(ctx, { x: 0, y: base - h * 0.02, w, h: h * 0.14 }, linear(ctx, 0, base - h * 0.02, 0, base + h * 0.12, [[0, "rgba(255,246,236,0)"], [0.6, `rgba(255,246,236,${0.42 - t * 0.2})`], [1, "rgba(255,246,236,0)"]]));
    }
    const rnd = seeded(o.seed + 99);
    for (let i = 0; i < 26; i++) {
      const x = rnd() * w;
      const s = h * rnd.range(0.05, 0.13);
      pine(ctx, x, h * rnd.range(0.95, 1.02), s, mix(darken(o.near, 0.35), o.near, rnd() * 0.4));
    }
    paperTexture(ctx, { x: 0, y: 0, w, h }, 0.028, 1.5);
  };

export const sunrise = mountains({ sky: [[0, "#5E7FB1"], [0.35, "#A9B9D3"], [0.68, "#F4C9A6"], [1, "#FBE3C4"]], sun: "#FFD59A", near: "#22394A", far: "#93A9C4", seed: 11, sunAt: [0.66, 0.4] });
export const dusk = mountains({ sky: [[0, "#26315E"], [0.4, "#6B5C93"], [0.75, "#E79A8A"], [1, "#F9CFA0"]], sun: "#FFC27E", near: "#1E2141", far: "#7E719F", seed: 31, sunAt: [0.32, 0.46] });
export const lake: Scene = (ctx, w, h) => {
  mountains({ sky: [[0, "#79ACC9"], [0.5, "#BFDCE4"], [1, "#F3F1E0"]], sun: "#FFF1CF", near: "#2F5D55", far: "#9FC3C9", seed: 57, sunAt: [0.24, 0.22] })(ctx, w, h);
  const top = h * 0.76;
  fillBox(ctx, { x: 0, y: top, w, h: h - top }, linear(ctx, 0, top, 0, h, [[0, "#CFE4E4"], [0.35, "#8FBDC4"], [1, "#3F7A86"]]));
  const rnd = seeded(5);
  for (let i = 0; i < 70; i++) {
    const y = lerp(top + 2, h, rnd() ** 1.3);
    const len = w * rnd.range(0.03, 0.16) * (0.4 + (y - top) / (h - top));
    fillBox(ctx, { x: rnd() * w, y, w: len, h: Math.max(1, h * 0.0026) }, `rgba(255,255,255,${rnd.range(0.12, 0.45).toFixed(2)})`, h * 0.0013);
  }
  // Jetty
  ctx.fillStyle = "#6A4B3A";
  ctx.beginPath();
  ctx.moveTo(w * 0.4, h);
  ctx.lineTo(w * 0.485, top + h * 0.05);
  ctx.lineTo(w * 0.545, top + h * 0.05);
  ctx.lineTo(w * 0.7, h);
  ctx.fill();
  ctx.strokeStyle = "rgba(40,24,18,0.45)";
  ctx.lineWidth = h * 0.002;
  for (let i = 0; i < 14; i++) {
    const t = (i / 14) ** 1.6;
    const y = lerp(top + h * 0.055, h, t);
    ctx.beginPath();
    ctx.moveTo(lerp(w * 0.485, w * 0.4, t), y);
    ctx.lineTo(lerp(w * 0.545, w * 0.7, t), y);
    ctx.stroke();
  }
};

/** A couple from behind, looking at the evening sun. */
export const couple: Scene = (ctx, w, h) => {
  fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, 0, h * 0.75, [[0, "#F0B9A6"], [0.45, "#F9D8B8"], [1, "#FFF1D8"]]));
  const m = Math.min(w, h);
  const sx = w * 0.5;
  const sy = h * 0.5;
  fillBox(ctx, { x: 0, y: 0, w, h }, radial(ctx, sx, sy, 0, m * 0.75, [[0, "rgba(255,252,236,0.95)"], [0.25, "rgba(255,240,206,0.7)"], [1, "rgba(255,240,206,0)"]]));
  const rnd = seeded(8);
  // Distant trees, meadow
  ctx.fillStyle = "#E3B69B";
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let i = 0; i <= 40; i++) ctx.lineTo((i / 40) * w, h * 0.62 - Math.abs(Math.sin(i * 1.7)) * h * 0.035 - rnd() * h * 0.018);
  ctx.lineTo(w, h);
  ctx.fill();
  fillBox(ctx, { x: 0, y: h * 0.63, w, h: h * 0.37 }, linear(ctx, 0, h * 0.63, 0, h, [[0, "#DDBE8E"], [0.4, "#B69F6A"], [1, "#77703F"]]));
  const k = m / 1000;
  at(ctx, w / 2, h * 0.93, { scale: k * 1.06 }, () => {
    // Long shadows towards us
    ctx.fillStyle = "rgba(70,60,30,0.2)";
    ctx.fill(svg("M-150 0C-120-16 170-16 190 0C230 50 250 120 260 200L-240 200C-230 120-190 50-150 0Z"));
    // Groom
    ctx.fillStyle = "#2F3B52";
    ctx.fill(svg("M-148 0L-154-210L-60-210L-56 0L-98 0L-104-150L-108 0Z"));
    ctx.fill(svg("M-166-196C-176-300-170-388-134-404C-116-412-92-412-76-404C-44-392-38-300-44-196Z"));
    ctx.fillStyle = "#26304A";
    ctx.fill(svg("M-160-392C-196-370-196-280-182-212L-158-206C-164-280-160-330-146-376Z"));
    ctx.fill(svg("M-58-392C-28-366-14-300-6-232L-28-222C-44-290-54-330-70-376Z"));
    ctx.fillStyle = "#EBBE99";
    ctx.fill(svg("M-122-404L-122-440L-88-440L-88-404C-96-396-114-396-122-404Z"));
    disc(ctx, -105, -466, 40, "#EBBE99");
    ctx.fillStyle = "#2B2229";
    ctx.fill(svg("M-147-458C-152-512-120-520-104-520C-82-520-58-508-63-458C-68-440-80-430-104-430C-130-430-142-440-147-458Z"));
    // Bride
    ctx.fillStyle = linear(ctx, 20, -380, 220, 0, [[0, "#FFFFFF"], [1, "#F0E2D6"]]);
    ctx.fill(svg("M58-374C74-384 116-384 132-374C146-330 140-290 134-262C170-160 214-70 236 0C160 20 20 20-40 0C-10-80 34-170 56-262C50-290 44-330 58-374Z"));
    ctx.fillStyle = "#F4CDAF";
    ctx.fill(svg("M56-368C34-340 18-290-4-236L10-224C38-268 56-300 66-330Z"));
    ctx.fill(svg("M134-368C156-340 164-300 160-250L144-250C142-290 134-310 126-332Z"));
    ctx.fill(svg("M80-376L80-408L110-408L110-376C104-366 86-366 80-376Z"));
    disc(ctx, 95, -432, 36, "#F4CDAF");
    ctx.fillStyle = "#4A332F";
    ctx.fill(svg("M58-428C54-474 80-484 96-484C114-484 138-472 132-428C126-408 112-398 96-398C78-398 64-408 58-428Z"));
    disc(ctx, 95, -474, 20, "#4A332F");
    // Veil
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.fill(svg("M76-482C100-494 118-486 126-470C150-370 200-200 232-60C180-20 60-20 10-70C50-200 70-380 66-460C68-472 70-478 76-482Z"));
    for (const [x, y, c] of [[78, -482, "#F2A7A0"], [92, -490, "#FFF6EE"], [106, -487, "#F2A7A0"], [117, -478, "#FFF6EE"]] as const) disc(ctx, x, y, 9, c);
  });
  // Grass and flowers in front
  for (let i = 0; i < 260; i++) {
    const x = rnd() * w;
    const y = h * rnd.range(0.86, 1.02);
    const s = m * rnd.range(0.02, 0.055);
    ctx.strokeStyle = mix("#5F6A35", "#D8C27E", rnd());
    ctx.lineWidth = m * 0.0024;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + s * 0.1, y - s * 0.6, x + s * rnd.range(-0.4, 0.4), y - s);
    ctx.stroke();
    if (i % 7 === 0) disc(ctx, x, y - s, m * rnd.range(0.004, 0.009), rnd.pick(["#FFF8EC", "#F4B7A8", "#F0D9A2"]));
  }
  paperTexture(ctx, { x: 0, y: 0, w, h }, 0.028, 1.5);
};

/** A sleeping baby in a bear hat. */
export const baby: Scene = (ctx, w, h) => {
  fillBox(ctx, { x: 0, y: 0, w, h }, radial(ctx, w * 0.45, h * 0.3, 0, Math.hypot(w, h) * 0.75, [[0, "#FFF7EC"], [1, "#F0DCC8"]]));
  const k = Math.min(w / 640, h / 700);
  const rnd = seeded(3);
  for (let i = 0; i < 26; i++) disc(ctx, rnd() * w, rnd() * h, rnd.range(3, 7) * k, "rgba(222,180,140,0.35)");
  at(ctx, w / 2, h / 2 + 10 * k, { scale: k * 1.08 }, () => {
    // Blanket
    scoped(ctx, () => {
      shadow(ctx, "rgba(120,80,50,0.28)", 40, 0, 18);
      ctx.fillStyle = linear(ctx, -200, 40, 220, 330, [[0, "#BFD5DA"], [1, "#8FB4BF"]]);
      ctx.fill(svg("M-190 60C-230 190-190 330 0 338C190 330 230 190 190 60C120 130-120 130-190 60Z"));
    });
    for (const s of [-1, 1]) {
      disc(ctx, s * 118, -186, 46, "#C99B73");
      disc(ctx, s * 118, -182, 24, "#F0CDB0");
    }
    ctx.fillStyle = radial(ctx, -40, -130, 10, 320, [[0, "#DBB38E"], [1, "#BE8D64"]]);
    ctx.fill(svg("M-172-30C-184-170-90-232 0-232C90-232 184-170 172-30C176 80 100 142 0 142C-100 142-176 80-172-30Z"));
    ctx.fillStyle = radial(ctx, -30, -40, 10, 200, [[0, "#FFE7D4"], [0.7, "#F8D3B8"], [1, "#EDB999"]]);
    ctx.fill(svg("M-128-14C-134-104-70-138 0-138C70-138 134-104 128-14C130 66 74 106 0 106C-74 106-130 66-128-14Z"));
    ctx.strokeStyle = "#5B3E36";
    ctx.lineCap = "round";
    ctx.lineWidth = 6;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(s * 52, -16, 21, 0.25 * Math.PI, 0.75 * Math.PI);
      ctx.stroke();
      ctx.fillStyle = radial(ctx, s * 78, 26, 2, 34, [[0, "rgba(240,120,110,0.45)"], [1, "rgba(240,120,110,0)"]]);
      ctx.fillRect(s * 78 - 36, -12, 72, 76);
    }
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#B65B52";
    ctx.stroke(svg("M-14 46Q0 58 14 46"));
    ctx.strokeStyle = "#D79C80";
    ctx.stroke(svg("M-6 20Q0 25 6 20"));
    // Fold of the blanket
    ctx.fillStyle = "#D9E7EA";
    ctx.fill(svg("M-198 66C-120 150 120 150 198 66C206 92 206 112 202 128C120 204-120 204-202 128C-206 112-206 92-198 66Z"));
    for (const [x, y, s] of [[-116, 226, 1], [-30, 268, 0.8], [66, 226, 1], [132, 276, 0.7], [-84, 306, 0.6], [150, 200, 0.6]] as const) {
      at(ctx, x, y, { scale: s, rotate: 0.2 }, () => {
        ctx.fillStyle = "#FFF6DC";
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const r = i % 2 ? 7 : 16;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.fill();
      });
    }
  });
  paperTexture(ctx, { x: 0, y: 0, w, h }, 0.028, 1.5);
};

/** A child's wax-crayon drawing on white paper. */
export const crayon: Scene = (ctx, w, h) => {
  fillBox(ctx, { x: 0, y: 0, w, h }, "#FCFAF4");
  const k = Math.min(w, h) / 1000;
  const rnd = seeded(12);
  const ox = (w - 1000 * k) / 2;
  const oy = (h - 1000 * k) / 2;
  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(k, k);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const left = -ox / k;
  const right = (w - ox) / k;
  const top = -oy / k;
  const bottom = (h - oy) / k;
  /** A wobbly line, drawn twice like a child would. */
  const stroke = (points: readonly (readonly [number, number])[], color: string, width = 12) => {
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = alpha(color, pass ? 0.55 : 0.85);
      ctx.lineWidth = width * (pass ? 0.6 : 1);
      ctx.beginPath();
      points.forEach(([x, y], i) => {
        const jx = x + (rnd() - 0.5) * 7;
        const jy = y + (rnd() - 0.5) * 7;
        if (i === 0) ctx.moveTo(jx, jy);
        else {
          const [px, py] = points[i - 1] as readonly [number, number];
          ctx.quadraticCurveTo((px + x) / 2 + (rnd() - 0.5) * 10, (py + y) / 2 + (rnd() - 0.5) * 10, jx, jy);
        }
      });
      ctx.stroke();
    }
  };
  /** Zigzag filling inside a shape. */
  const scribble = (path: Path2D, box: readonly [number, number, number, number], color: string, step = 17, width = 13, slant = 0.35) => {
    scoped(ctx, () => {
      ctx.clip(path);
      ctx.strokeStyle = alpha(color, 0.78);
      ctx.lineWidth = width;
      ctx.beginPath();
      const [x, y, bw, bh] = box;
      let up = false;
      for (let t = -bh * slant - 20; t < bw + bh * slant + 20; t += step) {
        const a = [x + t + bh * slant + rnd() * 6, y - 10 + rnd() * 6] as const;
        const b = [x + t - rnd() * 6, y + bh + 10 - rnd() * 6] as const;
        const [p, q] = up ? [b, a] : [a, b];
        ctx.lineTo(...p);
        ctx.lineTo(...q);
        up = !up;
      }
      ctx.stroke();
    });
  };
  // Sky band
  for (let i = 0; i < 9; i++) {
    const y = top + 30 + i * 24;
    const pts: [number, number][] = [];
    for (let x = left + 10; x < right; x += 60) pts.push([x, y + Math.sin(x / 90 + i) * 9]);
    stroke(pts, i % 2 ? "#8CC4EE" : "#6FB1E6", 13);
  }
  // Sun
  const sun = new Path2D();
  sun.arc(812, 208, 74, 0, TAU);
  scribble(sun, [730, 130, 164, 160], "#FFC629", 13, 14, 0.2);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    stroke([[812 + Math.cos(a) * 92, 208 + Math.sin(a) * 92], [812 + Math.cos(a) * 138, 208 + Math.sin(a) * 138]], "#FFB21A", 12);
  }
  // Grass
  const grass = new Path2D();
  grass.rect(left, 800, right - left, bottom - 800);
  scribble(grass, [left, 800, right - left, bottom - 800], "#67B84C", 20, 17, 0.12);
  // House
  const wall = svg("M170 520L520 512L526 812L176 816Z");
  scribble(wall, [160, 510, 370, 310], "#F6D26B", 18, 15, 0.3);
  stroke([[170, 520], [520, 512], [526, 812], [176, 816], [170, 520]], "#7A4A2B", 11);
  const roof = svg("M118 526L346 316L580 520Z");
  scribble(roof, [110, 310, 480, 220], "#E4533F", 17, 15, 0.5);
  stroke([[118, 526], [346, 316], [580, 520], [118, 526]], "#9C2B22", 12);
  const door = svg("M296 648L396 646L398 812L298 814Z");
  scribble(door, [290, 640, 112, 180], "#9A5B32", 13, 12, 0.2);
  stroke([[296, 814], [296, 648], [396, 646], [398, 812]], "#5E3319", 9);
  for (const x of [204, 432]) stroke([[x, 580], [x + 60, 578], [x + 62, 636], [x + 2, 638], [x, 580]], "#3C78C8", 9);
  // Family
  const figure = (x: number, y: number, s: number, dress: string, hair: string) => {
    at(ctx, x, y, { scale: s }, () => {
      stroke([[0, 60], [0, 150]], dress, 13);
      const body = svg("M-6 56L46 178L-46 178Z");
      scribble(body, [-50, 50, 100, 134], dress, 13, 13, 0.2);
      stroke([[-22, 178], [-24, 240]], "#4B3A35", 10);
      stroke([[20, 178], [24, 240]], "#4B3A35", 10);
      stroke([[-10, 88], [-66, 124]], "#E8A583", 10);
      stroke([[10, 88], [66, 118]], "#E8A583", 10);
      const head = new Path2D();
      head.arc(0, 14, 46, 0, TAU);
      ctx.fillStyle = "#FFE1C8";
      ctx.fill(head);
      stroke(Array.from({ length: 13 }, (_, i) => [Math.cos((i / 12) * TAU) * 46, 14 + Math.sin((i / 12) * TAU) * 46] as [number, number]), "#C98662", 8);
      for (let i = 0; i < 7; i++) stroke([[-44 + i * 15, -12 - Math.sin((i / 6) * Math.PI) * 18], [-40 + i * 13, -42 - Math.sin((i / 6) * Math.PI) * 14]], hair, 11);
      disc(ctx, -15, 10, 5.4, "#3A2B2B");
      disc(ctx, 15, 10, 5.4, "#3A2B2B");
      stroke([[-16, 30], [0, 40], [16, 29]], "#D34A42", 6);
    });
  };
  figure(638, 618, 0.95, "#EB6AA0", "#4A2F27");
  figure(772, 678, 0.72, "#F29A2E", "#2E2320");
  figure(892, 602, 1, "#3F86D8", "#2E2320");
  // Flowers and a heart
  for (const [x, y, c] of [[92, 862, "#E8478A"], [560, 902, "#8B5AD0"], [300, 914, "#F0673C"], [946, 900, "#E8478A"], [700, 930, "#F6B521"]] as const) {
    stroke([[x, y + 60], [x + 3, y + 14]], "#2F8F3E", 9);
    for (let i = 0; i < 5; i++) disc(ctx, x + Math.cos((i / 5) * TAU) * 17, y + Math.sin((i / 5) * TAU) * 17, 12, alpha(c, 0.88));
    disc(ctx, x, y, 9, "#FFD84D");
  }
  const heart = svg("M640 420C600 372 540 402 560 452C574 486 616 508 640 530C664 508 708 486 720 452C740 402 680 372 640 420Z");
  scribble(heart, [540, 380, 200, 160], "#F0506E", 14, 13, 0.3);
  ctx.restore();
  paperTexture(ctx, { x: 0, y: 0, w, h }, 0.1, 2.2);
};

/** Noodles from above. */
export const noodles: Scene = (ctx, w, h) => {
  fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, w, h, [[0, "#B98556"], [1, "#8C5C36"]]));
  const m = Math.min(w, h);
  const rnd = seeded(41);
  for (let i = 0; i < 90; i++) {
    ctx.strokeStyle = `rgba(${rnd() < 0.5 ? "60,30,10" : "255,225,180"},${rnd.range(0.05, 0.16).toFixed(3)})`;
    ctx.lineWidth = m * rnd.range(0.001, 0.005);
    const y = rnd() * h;
    ctx.beginPath();
    ctx.moveTo(-10, y);
    ctx.bezierCurveTo(w * 0.3, y + rnd.range(-14, 14), w * 0.7, y + rnd.range(-14, 14), w + 10, y + rnd.range(-8, 8));
    ctx.stroke();
  }
  for (const y of [0.31, 0.68]) fillBox(ctx, { x: 0, y: h * y, w, h: m * 0.004 }, "rgba(50,26,10,0.4)");
  const cx = w * 0.5;
  const cy = h * 0.53;
  const r = m * 0.39;
  scoped(ctx, () => {
    shadow(ctx, "rgba(40,18,6,0.55)", m * 0.08, m * 0.012, m * 0.03);
    disc(ctx, cx, cy, r, "#F6F1E7");
  });
  disc(ctx, cx, cy, r, linear(ctx, cx - r, cy - r, cx + r, cy + r, [[0, "#FFFFFF"], [1, "#D9D0C0"]]));
  ctx.strokeStyle = "#3E6D8E";
  ctx.lineWidth = r * 0.022;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.93, 0, TAU);
  ctx.stroke();
  const s = r * 0.86;
  disc(ctx, cx, cy, s, radial(ctx, cx - s * 0.2, cy - s * 0.2, 0, s * 1.2, [[0, "#E98A3C"], [0.75, "#C4561F"], [1, "#8F3813"]]));
  scoped(ctx, () => {
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.98, 0, TAU);
    ctx.clip();
    // Noodles
    ctx.lineCap = "round";
    for (let i = 0; i < 46; i++) {
      const y = cy + lerp(-s * 0.5, s * 0.86, i / 45) + rnd.range(-6, 6);
      ctx.strokeStyle = mix("#F7DFA0", "#E3B45F", rnd());
      ctx.lineWidth = s * 0.036;
      ctx.beginPath();
      ctx.moveTo(cx - s, y + rnd.range(-20, 20) * (m / 1000));
      const a = s * 0.14;
      ctx.bezierCurveTo(cx - s * 0.4, y - a * rnd.range(0.4, 1.4), cx + s * 0.2, y + a * rnd.range(0.4, 1.4), cx + s, y + rnd.range(-30, 30) * (m / 1000));
      ctx.stroke();
    }
    for (let i = 0; i < 16; i++) disc(ctx, cx + rnd.range(-s, s) * 0.8, cy + rnd.range(-s, s) * 0.8, s * rnd.range(0.012, 0.03), "rgba(255,190,90,0.7)");
    // Beef
    for (const [x, y, a, z] of [[-0.42, -0.28, 0.4, 1], [-0.12, -0.44, -0.2, 1.1], [-0.28, 0.02, 0.9, 0.95], [0.12, -0.16, 0.1, 1.05]] as const) {
      at(ctx, cx + x * s, cy + y * s, { rotate: a, scale: (z * s) / 100 }, () => {
        scoped(ctx, () => {
          shadow(ctx, "rgba(60,20,5,0.5)", 8, 0, 4);
          ctx.fillStyle = linear(ctx, -26, -20, 26, 20, [[0, "#9A5433"], [1, "#6A321B"]]);
          ctx.fill(svg("M-26-12C-16-24 12-24 24-14C34-4 28 16 16 20C-2 26-24 20-29 8C-32 0-30-6-26-12Z"));
        });
        ctx.strokeStyle = "rgba(240,190,150,0.5)";
        ctx.lineWidth = 2.6;
        ctx.stroke(svg("M-18-6C-6-12 8-10 18-4M-20 4C-6-2 10 0 20 6"));
      });
    }
    // Egg, tomato
    at(ctx, cx + s * 0.44, cy - s * 0.36, { scale: s / 100, rotate: 0.3 }, () => {
      scoped(ctx, () => {
        shadow(ctx, "rgba(60,20,5,0.45)", 8, 0, 4);
        ctx.fillStyle = "#FFFDF6";
        ctx.beginPath();
        ctx.ellipse(0, 0, 29, 24, 0, 0, TAU);
        ctx.fill();
      });
      disc(ctx, 2, 0, 14, radial(ctx, -2, -4, 1, 16, [[0, "#FFCB55"], [1, "#F19A22"]]));
    });
    for (const [x, y, a] of [[-0.58, 0.3, 0.3], [-0.3, 0.44, -0.5], [0.5, 0.12, 1.2]] as const) {
      at(ctx, cx + x * s, cy + y * s, { rotate: a, scale: s / 100 }, () => {
        ctx.fillStyle = "#D93A24";
        ctx.fill(svg("M-22 4C-20-18 18-20 24 0C22 16-16 20-22 4Z"));
        ctx.fillStyle = "rgba(255,170,120,0.6)";
        ctx.fill(svg("M-14 2C-10-8 10-10 16 0C10 8-10 8-14 2Z"));
      });
    }
    // Spring onion and coriander
    for (let i = 0; i < 44; i++) {
      const a = rnd() * TAU;
      const q = Math.sqrt(rnd()) * s * 0.62;
      at(ctx, cx + Math.cos(a) * q + s * 0.06, cy + Math.sin(a) * q + s * 0.08, { rotate: rnd() * TAU, scale: s / 100 }, () => {
        ctx.strokeStyle = rnd() < 0.5 ? "#4C9A3A" : "#8CC860";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(0, 0, 4.4, 3.4, 0, 0, TAU);
        ctx.stroke();
      });
    }
    for (const [x, y, a] of [[0.24, 0.36, 0.3], [0.36, 0.44, 1.2], [0.14, 0.46, -0.6]] as const) {
      at(ctx, cx + x * s, cy + y * s, { rotate: a, scale: s / 100 }, () => {
        ctx.fillStyle = "#3F8A34";
        for (let i = 0; i < 3; i++) at(ctx, 0, 0, { rotate: (i - 1) * 0.9 }, () => ctx.fill(svg("M0 0C-10-8-10-22 0-28C10-22 10-8 0 0Z")));
      });
    }
  });
  // Chopsticks
  at(ctx, w * 0.86, h * 0.5, { rotate: 0.24 }, () => {
    scoped(ctx, () => {
      shadow(ctx, "rgba(40,18,6,0.5)", m * 0.02, m * 0.006, m * 0.01);
      for (const dx of [-0.018, 0.018]) fillBox(ctx, { x: dx * m - m * 0.007, y: -m * 0.6, w: m * 0.014, h: m * 1.1 }, linear(ctx, 0, -m * 0.6, 0, m * 0.5, [[0, "#6B2A1B"], [0.3, "#8E3B22"], [1, "#D8B27A"]]), m * 0.006);
    });
  });
  vignette(ctx, { x: 0, y: 0, w, h }, "#2A1206", 0.4);
};

/** Flat-bottomed cloud as one shape. */
function cloud(ctx: Ctx, x: number, y: number, s: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [dx, dy, r] of [[-1.9, 0.1, 0.62], [-0.9, -0.35, 1], [0.35, -0.6, 1.2], [1.5, -0.1, 0.86], [2.3, 0.2, 0.5]] as const) {
    ctx.moveTo(x + dx * s + r * s, y + dy * s);
    ctx.arc(x + dx * s, y + dy * s, r * s, 0, TAU);
  }
  ctx.rect(x - 1.9 * s, y + 0.1 * s, 4.2 * s, 0.6 * s);
  ctx.save();
  ctx.clip();
  ctx.fillRect(x - 4 * s, y - 3 * s, 8 * s, 3.62 * s);
  ctx.restore();
}

/** A concrete frame going up, crane and evening clouds. */
export const site: Scene = (ctx, w, h) => {
  fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, 0, h * 0.7, [[0, "#6D93B8"], [0.6, "#B9CFDF"], [1, "#E9E6DC"]]));
  const rnd = seeded(17);
  const m = Math.min(w, h);
  for (const [x, y, s, a] of [[0.2, 0.12, 0.05, 0.75], [0.62, 0.3, 0.062, 0.6], [0.95, 0.2, 0.045, 0.7], [0.05, 0.38, 0.05, 0.5]] as const) cloud(ctx, w * x, h * y, m * s, `rgba(255,255,255,${a})`);
  // Neighbouring houses
  for (let i = 0; i < 9; i++) {
    const bw = w * rnd.range(0.08, 0.16);
    const x = (i / 9) * w - w * 0.03;
    const bh = h * rnd.range(0.12, 0.26);
    fillBox(ctx, { x, y: h * 0.72 - bh, w: bw, h: bh }, mix("#A9BACB", "#8EA2B7", rnd()));
  }
  // Crane
  ctx.strokeStyle = "#E5A42B";
  const cx = w * 0.76;
  const top = h * 0.12;
  ctx.lineWidth = m * 0.007;
  const lattice = (x0: number, y0: number, x1: number, y1: number, t: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.round(len / (t * 1.15));
    const [ux, uy] = [(x1 - x0) / len, (y1 - y0) / len];
    const [nx, ny] = [-uy * t, ux * t];
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.moveTo(x0 + nx, y0 + ny);
    ctx.lineTo(x1 + nx, y1 + ny);
    for (let i = 0; i < n; i++) {
      const [a, b] = [(i / n) * len, ((i + 1) / n) * len];
      ctx.moveTo(x0 + ux * a + (i % 2 ? nx : 0), y0 + uy * a + (i % 2 ? ny : 0));
      ctx.lineTo(x0 + ux * b + (i % 2 ? 0 : nx), y0 + uy * b + (i % 2 ? 0 : ny));
    }
    ctx.stroke();
  };
  ctx.lineWidth = m * 0.0045;
  lattice(cx, h * 0.8, cx, top, -m * 0.032);
  lattice(cx + w * 0.17, top + m * 0.03, cx - w * 0.56, top + m * 0.03, m * 0.026);
  ctx.beginPath();
  ctx.moveTo(cx + m * 0.016, top - m * 0.075);
  ctx.lineTo(cx - w * 0.4, top + m * 0.004);
  ctx.moveTo(cx + m * 0.016, top - m * 0.075);
  ctx.lineTo(cx + w * 0.15, top + m * 0.004);
  ctx.moveTo(cx + m * 0.016, top - m * 0.075);
  ctx.lineTo(cx + m * 0.016, top);
  ctx.stroke();
  ctx.strokeStyle = "rgba(40,46,58,0.8)";
  ctx.lineWidth = m * 0.002;
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.34, top + m * 0.03);
  ctx.lineTo(cx - w * 0.34, h * 0.36);
  ctx.stroke();
  fillBox(ctx, { x: cx - w * 0.34 - m * 0.05, y: h * 0.36, w: m * 0.1, h: m * 0.016 }, "#8E4A2E");
  // Building
  const x0 = w * 0.06;
  const x1 = w * 0.7;
  const floors = 4;
  const fh = h * 0.115;
  const ground = h * 0.86;
  for (let f = 0; f < floors; f++) {
    const y = ground - (f + 1) * fh;
    fillBox(ctx, { x: x0, y, w: x1 - x0, h: fh }, linear(ctx, 0, y, 0, y + fh, [[0, "#4C5563"], [1, "#6E7784"]]));
    for (let c = 0; c <= 5; c++) {
      const x = lerp(x0, x1 - m * 0.03, c / 5);
      fillBox(ctx, { x, y, w: m * 0.03, h: fh }, linear(ctx, x, 0, x + m * 0.03, 0, [[0, "#D3D2CB"], [1, "#A5A69F"]]));
    }
    fillBox(ctx, { x: x0 - m * 0.012, y: y - m * 0.012, w: x1 - x0 + m * 0.024, h: m * 0.026 }, linear(ctx, 0, y - m * 0.012, 0, y + m * 0.014, [[0, "#E4E2DA"], [1, "#B5B4AC"]]));
  }
  // Rebar on the top slab
  ctx.strokeStyle = "#A4532F";
  ctx.lineWidth = m * 0.0036;
  for (let i = 0; i < 44; i++) {
    const x = lerp(x0, x1, i / 43);
    ctx.beginPath();
    ctx.moveTo(x, ground - floors * fh);
    ctx.lineTo(x + rnd.range(-2, 2), ground - floors * fh - h * (i % 9 < 2 ? 0.065 : 0.03));
    ctx.stroke();
  }
  // Scaffold and green net
  ctx.strokeStyle = "rgba(70,80,96,0.75)";
  ctx.lineWidth = m * 0.003;
  for (let i = 0; i <= 8; i++) {
    const x = lerp(x0, x0 + (x1 - x0) * 0.42, i / 8);
    ctx.beginPath();
    ctx.moveTo(x, ground);
    ctx.lineTo(x, ground - 3.4 * fh);
    ctx.stroke();
  }
  fillBox(ctx, { x: x0 - m * 0.01, y: ground - 3.2 * fh, w: (x1 - x0) * 0.44, h: 3.2 * fh }, "rgba(62,140,92,0.5)");
  for (let i = 0; i < 7; i++) fillBox(ctx, { x: x0 - m * 0.01, y: ground - (i * 3.2 * fh) / 6.4, w: (x1 - x0) * 0.44, h: m * 0.003 }, "rgba(240,250,240,0.35)");
  // Ground
  fillBox(ctx, { x: 0, y: ground, w, h: h - ground }, linear(ctx, 0, ground, 0, h, [[0, "#C1A27C"], [1, "#8D704F"]]));
  for (let i = 0; i < 90; i++) disc(ctx, rnd() * w, lerp(ground + 4, h, rnd()), m * rnd.range(0.002, 0.007), `rgba(${rnd() < 0.5 ? "80,58,38" : "228,208,178"},0.5)`);
  for (let i = 0; i < 6; i++) {
    const x = w * (0.52 + i * 0.075);
    fillBox(ctx, { x, y: ground - h * 0.045, w: m * 0.055, h: h * 0.05 }, i % 2 ? "#F4F2EC" : "#E8622C");
  }
  paperTexture(ctx, { x: 0, y: 0, w, h }, 0.028, 1.5);
};

/** Cardboard box on a doorstep. */
export const parcel: Scene = (ctx, w, h) => {
  const m = Math.min(w, h);
  fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, w, 0, [[0, "#E7E1D6"], [1, "#D2CABB"]]));
  const floor = h * 0.72;
  const dx = w * 0.5 - m * 0.34;
  fillBox(ctx, { x: dx - m * 0.03, y: h * 0.02, w: m * 0.74, h: floor - h * 0.02 }, "#F5F2EB");
  fillBox(ctx, { x: dx, y: h * 0.02 + m * 0.03, w: m * 0.68, h: floor - h * 0.02 - m * 0.03 }, linear(ctx, dx, 0, dx + m * 0.68, 0, [[0, "#3E6B63"], [1, "#2F544E"]]));
  for (const [py, ph] of [[0.09, 0.24], [0.38, 0.27]] as const) {
    for (const px of [0.07, 0.37]) {
      const b = { x: dx + m * px, y: h * 0.02 + (floor - h * 0.02) * py + m * 0.03, w: m * 0.25, h: (floor - h * 0.02) * ph };
      fillBox(ctx, b, "rgba(0,0,0,0.13)");
      fillBox(ctx, { x: b.x + m * 0.008, y: b.y + m * 0.01, w: b.w - m * 0.008, h: b.h - m * 0.01 }, "rgba(255,255,255,0.07)");
    }
  }
  disc(ctx, dx + m * 0.62, floor * 0.6, m * 0.02, "#E2BE6B");
  fillBox(ctx, { x: 0, y: floor, w, h: h - floor }, linear(ctx, 0, floor, 0, h, [[0, "#B9AFA0"], [1, "#93887A"]]));
  ctx.strokeStyle = "rgba(70,62,54,0.25)";
  ctx.lineWidth = m * 0.003;
  for (let i = -6; i < 8; i++) {
    ctx.beginPath();
    ctx.moveTo(w / 2 + i * m * 0.12, floor);
    ctx.lineTo(w / 2 + i * m * 0.3, h);
    ctx.stroke();
  }
  // Mat
  ctx.fillStyle = "#5C5248";
  ctx.beginPath();
  ctx.moveTo(w / 2 - m * 0.34, floor + h * 0.03);
  ctx.lineTo(w / 2 + m * 0.34, floor + h * 0.03);
  ctx.lineTo(w / 2 + m * 0.42, floor + h * 0.16);
  ctx.lineTo(w / 2 - m * 0.42, floor + h * 0.16);
  ctx.fill();
  // Box
  const bx = w / 2 - m * 0.05;
  const by = floor + h * 0.095;
  scoped(ctx, () => {
    shadow(ctx, "rgba(30,22,14,0.5)", m * 0.05, m * 0.01, m * 0.02);
    ctx.fillStyle = "#B9874F";
    ctx.fillRect(bx - m * 0.24, by - m * 0.27, m * 0.36, m * 0.27);
  });
  ctx.fillStyle = linear(ctx, bx - m * 0.24, 0, bx + m * 0.12, 0, [[0, "#CB9A62"], [1, "#BB8A52"]]);
  ctx.fillRect(bx - m * 0.24, by - m * 0.27, m * 0.36, m * 0.27);
  ctx.fillStyle = "#A07240";
  ctx.beginPath();
  ctx.moveTo(bx + m * 0.12, by - m * 0.27);
  ctx.lineTo(bx + m * 0.26, by - m * 0.33);
  ctx.lineTo(bx + m * 0.26, by - m * 0.07);
  ctx.lineTo(bx + m * 0.12, by);
  ctx.fill();
  ctx.fillStyle = "#DDB27C";
  ctx.beginPath();
  ctx.moveTo(bx - m * 0.24, by - m * 0.27);
  ctx.lineTo(bx - m * 0.1, by - m * 0.33);
  ctx.lineTo(bx + m * 0.26, by - m * 0.33);
  ctx.lineTo(bx + m * 0.12, by - m * 0.27);
  ctx.fill();
  ctx.fillStyle = "rgba(240,228,200,0.75)";
  ctx.beginPath();
  ctx.moveTo(bx - m * 0.09, by - m * 0.27);
  ctx.lineTo(bx + m * 0.05, by - m * 0.33);
  ctx.lineTo(bx + m * 0.1, by - m * 0.33);
  ctx.lineTo(bx - m * 0.04, by - m * 0.27);
  ctx.lineTo(bx - m * 0.04, by - m * 0.18);
  ctx.lineTo(bx - m * 0.09, by - m * 0.18);
  ctx.fill();
  const lb = { x: bx - m * 0.015, y: by - m * 0.155, w: m * 0.115, h: m * 0.12 };
  fillBox(ctx, lb, "#FFFFFF", m * 0.004);
  for (let i = 0; i < 14; i++) fillBox(ctx, { x: lb.x + m * 0.012 + i * m * 0.0066, y: lb.y + m * 0.012, w: m * (i % 3 ? 0.002 : 0.004), h: m * 0.034 }, "#1c1c1c");
  for (let i = 0; i < 4; i++) fillBox(ctx, { x: lb.x + m * 0.012, y: lb.y + m * (0.058 + i * 0.014), w: m * (i === 3 ? 0.05 : 0.088), h: m * 0.005 }, "#8b8f98");
  // Plant
  at(ctx, w / 2 + m * 0.4, floor + h * 0.05, { scale: m / 1000 }, () => {
    for (let i = 0; i < 13; i++) {
      at(ctx, 0, -110, { rotate: (i - 6) * 0.23 }, () => {
        ctx.fillStyle = i % 2 ? "#4F8A55" : "#3B7046";
        ctx.fill(svg("M0 0C-26-60-22-150 0-210C22-150 26-60 0 0Z"));
      });
    }
    ctx.fillStyle = linear(ctx, -60, 0, 60, 0, [[0, "#D9734B"], [1, "#B4552F"]]);
    ctx.fill(svg("M-64-120L64-120L46 26L-46 26Z"));
    ctx.fillRect(-72, -136, 144, 26);
  });
  paperTexture(ctx, { x: 0, y: 0, w, h }, 0.028, 1.5);
};

/** Bright living room with a tall window. */
export const room: Scene = (ctx, w, h) => {
  const m = Math.min(w, h);
  fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, w, h * 0.7, [[0, "#F3EDE1"], [1, "#E2D6C2"]]));
  const floor = h * 0.76;
  // Window
  const win = { x: w * 0.09, y: h * 0.12, w: w * 0.42, h: floor - h * 0.24 };
  scoped(ctx, () => {
    ctx.beginPath();
    ctx.rect(win.x, win.y, win.w, win.h);
    ctx.clip();
    ctx.translate(win.x, win.y);
    lake(ctx, win.w, win.h);
  });
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = m * 0.022;
  ctx.strokeRect(win.x, win.y, win.w, win.h);
  ctx.lineWidth = m * 0.011;
  ctx.beginPath();
  ctx.moveTo(win.x + win.w / 2, win.y);
  ctx.lineTo(win.x + win.w / 2, win.y + win.h);
  ctx.moveTo(win.x, win.y + win.h * 0.34);
  ctx.lineTo(win.x + win.w, win.y + win.h * 0.34);
  ctx.stroke();
  // Curtains
  for (const s of [-1, 1]) {
    const x = s < 0 ? win.x - m * 0.05 : win.x + win.w - m * 0.045;
    for (let i = 0; i < 5; i++) fillBox(ctx, { x: x + i * m * 0.02, y: win.y - m * 0.04, w: m * 0.021, h: win.h + m * 0.16 }, i % 2 ? "rgba(250,244,232,0.95)" : "rgba(226,214,194,0.95)");
  }
  fillBox(ctx, { x: 0, y: floor, w, h: h - floor }, linear(ctx, 0, floor, 0, h, [[0, "#C9A57B"], [1, "#A87F55"]]));
  // Light on the floor
  ctx.fillStyle = "rgba(255,244,214,0.34)";
  ctx.beginPath();
  ctx.moveTo(win.x + win.w * 0.2, floor);
  ctx.lineTo(win.x + win.w * 1.1, floor);
  ctx.lineTo(win.x + win.w * 1.7, h);
  ctx.lineTo(win.x + win.w * 0.55, h);
  ctx.fill();
  // Pictures on the wall
  for (const [x, y, a, b, c] of [[0.66, 0.2, 0.13, 0.17, "#D98E6A"], [0.81, 0.17, 0.1, 0.13, "#7FA294"], [0.81, 0.32, 0.1, 0.08, "#E3BC66"]] as const) {
    const f = { x: w * x, y: h * y, w: m * a, h: m * b };
    fillBox(ctx, f, "#FFFFFF");
    fillBox(ctx, { x: f.x + m * 0.012, y: f.y + m * 0.012, w: f.w - m * 0.024, h: f.h - m * 0.024 }, c);
    disc(ctx, f.x + f.w * 0.5, f.y + f.h * 0.46, f.w * 0.2, "rgba(255,255,255,0.55)");
  }
  // Sofa
  at(ctx, w * 0.67, floor + h * 0.06, { scale: m / 1000 }, () => {
    ctx.fillStyle = "rgba(60,40,20,0.2)";
    ctx.beginPath();
    ctx.ellipse(0, 8, 330, 22, 0, 0, TAU);
    ctx.fill();
    fillBox(ctx, { x: -250, y: -250, w: 500, h: 170 }, linear(ctx, 0, -250, 0, -80, [[0, "#6E8F86"], [1, "#587A71"]]), 40);
    for (const x of [-240, 6]) fillBox(ctx, { x, y: -140, w: 234, h: 76 }, linear(ctx, 0, -140, 0, -64, [[0, "#86A79D"], [1, "#6C8D83"]]), 22);
    for (const x of [-306, 236]) fillBox(ctx, { x, y: -190, w: 70, h: 176 }, "#63857B", 30);
    fillBox(ctx, { x: -250, y: -74, w: 500, h: 60 }, "#547369", 16);
    for (const x of [-250, 232]) fillBox(ctx, { x, y: -18, w: 18, h: 30 }, "#6B4A30");
    at(ctx, -168, -164, { rotate: -0.12 }, () => fillBox(ctx, { x: -54, y: -52, w: 108, h: 104 }, "#E9B95F", 22));
    at(ctx, 158, -160, { rotate: 0.14 }, () => fillBox(ctx, { x: -50, y: -48, w: 100, h: 96 }, "#F2E8D8", 22));
  });
  // Plant and lamp
  at(ctx, w * 0.55, floor + h * 0.02, { scale: (m / 1000) * 1.1 }, () => {
    for (let i = 0; i < 9; i++) {
      at(ctx, 0, -86, { rotate: (i - 4) * 0.3 }, () => {
        ctx.fillStyle = i % 2 ? "#5C8F5A" : "#477A4B";
        ctx.fill(svg("M0 0C-34-50-34-130 0-184C34-130 34-50 0 0Z"));
      });
    }
    ctx.fillStyle = "#F5EFE4";
    ctx.fill(svg("M-46-94L46-94L34 8L-34 8Z"));
  });
  paperTexture(ctx, { x: 0, y: 0, w, h }, 0.028, 1.5);
};

/** A café front in the morning sun. */
export const shop: Scene = (ctx, w, h) => {
  const m = Math.min(w, h);
  fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, w, h, [[0, "#F0D9C0"], [1, "#DDBB99"]]));
  const rnd = seeded(23);
  for (let y = 0; y < h * 0.86; y += m * 0.034) {
    for (let x = ((y / (m * 0.034)) % 2) * m * 0.05 - m * 0.06; x < w; x += m * 0.1) fillBox(ctx, { x, y, w: m * 0.094, h: m * 0.029 }, `rgba(${rnd() < 0.5 ? "190,130,90" : "255,240,220"},${rnd.range(0.05, 0.2).toFixed(3)})`);
  }
  const ground = h * 0.87;
  const f = { x: w * 0.09, y: h * 0.2, w: w * 0.82, h: ground - h * 0.2 };
  fillBox(ctx, f, linear(ctx, 0, f.y, 0, ground, [[0, "#2F5A4E"], [1, "#24473E"]]));
  // Sign
  const sign = { x: f.x, y: f.y, w: f.w, h: h * 0.105 };
  fillBox(ctx, sign, "#24473E");
  fillBox(ctx, { x: sign.x + m * 0.02, y: sign.y + m * 0.016, w: sign.w - m * 0.04, h: sign.h - m * 0.032 }, "rgba(255,255,255,0.05)");
  at(ctx, sign.x + sign.w / 2, sign.y + sign.h / 2, { scale: m / 1000 }, () => {
    // A cup instead of a name
    ctx.fillStyle = "#F3DFB8";
    ctx.fill(svg("M-34-16L34-16C34 20 18 34 0 34C-18 34-34 20-34-16Z"));
    ctx.strokeStyle = "#F3DFB8";
    ctx.lineWidth = 6;
    ctx.stroke(svg("M34-8C56-10 56 18 28 18"));
    ctx.lineWidth = 4;
    ctx.stroke(svg("M-14-26C-20-34-8-40-14-48M6-26C0-34 12-40 6-48"));
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) fillBox(ctx, { x: s * (90 + i * 34) - 10, y: 4, w: 20, h: 5 }, "#F3DFB8", 2);
  });
  // Window and door
  const wy = f.y + sign.h + h * 0.1;
  const glass = { x: f.x + m * 0.04, y: wy, w: f.w * 0.58, h: ground - wy - m * 0.12 };
  const door = { x: f.x + f.w * 0.69, y: wy, w: f.w * 0.26, h: ground - wy };
  for (const g of [glass, door]) {
    fillBox(ctx, g, linear(ctx, g.x, g.y, g.x + g.w, g.y + g.h, [[0, "#FCE9BE"], [0.5, "#EDBE79"], [1, "#B9793F"]]));
    ctx.strokeStyle = "#F4E8D2";
    ctx.lineWidth = m * 0.014;
    ctx.strokeRect(g.x, g.y, g.w, g.h);
  }
  // Inside: lamps, shelf
  scoped(ctx, () => {
    ctx.beginPath();
    ctx.rect(glass.x, glass.y, glass.w, glass.h);
    ctx.clip();
    for (const t of [0.2, 0.5, 0.8]) {
      const x = glass.x + glass.w * t;
      fillBox(ctx, { x: x - m * 0.002, y: glass.y, w: m * 0.004, h: glass.h * 0.2 }, "#5B3B22");
      disc(ctx, x, glass.y + glass.h * 0.24, m * 0.09, "rgba(255,244,200,0.4)");
      ctx.fillStyle = "#4A2F1C";
      ctx.beginPath();
      ctx.arc(x, glass.y + glass.h * 0.24, m * 0.03, Math.PI, 0);
      ctx.fill();
    }
    fillBox(ctx, { x: glass.x, y: glass.y + glass.h * 0.7, w: glass.w, h: glass.h * 0.3 }, "#6B4326");
    for (let i = 0; i < 9; i++) {
      const x = glass.x + glass.w * (0.08 + i * 0.105);
      fillBox(ctx, { x, y: glass.y + glass.h * 0.6, w: m * 0.022, h: glass.h * 0.1 }, rnd.pick(["#F5E6CC", "#D9734B", "#7FA294", "#FFFFFF"]), m * 0.004);
    }
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.beginPath();
    ctx.moveTo(glass.x + glass.w * 0.1, glass.y);
    ctx.lineTo(glass.x + glass.w * 0.34, glass.y);
    ctx.lineTo(glass.x + glass.w * 0.1, glass.y + glass.h);
    ctx.lineTo(glass.x - glass.w * 0.1, glass.y + glass.h);
    ctx.fill();
  });
  disc(ctx, door.x + door.w * 0.16, door.y + door.h * 0.54, m * 0.012, "#F4E8D2");
  // Awning
  const ay = f.y + sign.h;
  const n = 11;
  const aw = (f.w + m * 0.06) / n;
  scoped(ctx, () => {
    shadow(ctx, "rgba(30,20,10,0.4)", m * 0.03, 0, m * 0.02);
    for (let i = 0; i < n; i++) {
      const x = f.x - m * 0.03 + i * aw;
      ctx.fillStyle = i % 2 ? "#FBF3E4" : "#D9643F";
      ctx.beginPath();
      ctx.moveTo(x + aw * 0.06, ay);
      ctx.lineTo(x + aw * 0.94, ay);
      ctx.lineTo(x + aw, ay + h * 0.085);
      ctx.arc(x + aw / 2, ay + h * 0.085, aw / 2, 0, Math.PI);
      ctx.closePath();
      ctx.fill();
      noShadowOnce(ctx);
    }
  });
  fillBox(ctx, { x: 0, y: ground, w, h: h - ground }, linear(ctx, 0, ground, 0, h, [[0, "#BFB4A6"], [1, "#998D7E"]]));
  // Chairs, plants, board
  for (const [x, s] of [[w * 0.05, 1.15], [w * 0.95, 1.05]] as const) {
    at(ctx, x, ground + h * 0.035, { scale: (m / 1000) * s }, () => {
      for (let i = 0; i < 30; i++) disc(ctx, Math.cos(i * 2.4) * 11 * Math.sqrt(i), -190 + Math.sin(i * 2.4) * 10 * Math.sqrt(i), 24, i % 3 ? "#4B7D47" : "#6BA05C");
      fillBox(ctx, { x: -7, y: -140, w: 14, h: 60 }, "#6B4A30");
      ctx.fillStyle = "#EDE3D2";
      ctx.fill(svg("M-48-86L48-86L38 6L-38 6Z"));
    });
  }
  at(ctx, w * 0.5, ground + h * 0.055, { scale: m / 1000 }, () => {
    fillBox(ctx, { x: -62, y: -170, w: 124, h: 160 }, "#6B4326", 6);
    fillBox(ctx, { x: -52, y: -160, w: 104, h: 134 }, "#2C332F", 3);
    for (const [y, l] of [[-138, 60], [-116, 78], [-98, 70], [-80, 78], [-58, 44]] as const) fillBox(ctx, { x: -l / 2, y, w: l, h: 5 }, "rgba(255,255,255,0.75)", 2);
    for (const x of [-56, 42]) fillBox(ctx, { x, y: -12, w: 14, h: 22 }, "#6B4326");
  });
  paperTexture(ctx, { x: 0, y: 0, w, h }, 0.028, 1.5);
};
function noShadowOnce(ctx: Ctx): void {
  // The first strip has thrown the shadow of the whole awning often enough.
  ctx.shadowColor = "transparent";
}

/** A cake with candles. */
export const cake: Scene = (ctx, w, h) => {
  const m = Math.min(w, h);
  fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, 0, h, [[0, "#F9D9D0"], [1, "#F5C3B8"]]));
  const rnd = seeded(77);
  for (let i = 0; i < 24; i++) disc(ctx, rnd() * w, rnd() * h * 0.6, m * rnd.range(0.012, 0.05), `rgba(255,${rnd() < 0.5 ? "248,232" : "226,170"},${rnd.range(0.2, 0.5).toFixed(2)})`);
  fillBox(ctx, { x: 0, y: h * 0.8, w, h: h * 0.2 }, linear(ctx, 0, h * 0.8, 0, h, [[0, "#FFF8F0"], [1, "#EFD9CB"]]));
  at(ctx, w / 2, h * 0.86, { scale: m / 1000 }, () => {
    ctx.fillStyle = "rgba(150,80,60,0.2)";
    ctx.beginPath();
    ctx.ellipse(0, 14, 360, 40, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.ellipse(0, 0, 340, 40, 0, 0, TAU);
    ctx.fill();
    const tier = (y: number, half: number, th: number, body: string, cream: string) => {
      ctx.fillStyle = linear(ctx, -half, 0, half, 0, [[0, lighten(body, 0.25)], [0.6, body], [1, darken(body, 0.1)]]);
      ctx.beginPath();
      roundRect(ctx, { x: -half, y: y - th, w: half * 2, h: th }, [26, 26, 12, 12]);
      ctx.fill();
      ctx.fillStyle = cream;
      ctx.beginPath();
      ctx.moveTo(-half, y - th + 8);
      ctx.lineTo(-half, y - th + 40);
      const n = Math.round(half / 27);
      const step = (half * 2) / n;
      for (let i = 0; i < n; i++) {
        const drop = [54, 30, 70, 38, 60, 26][i % 6] as number;
        ctx.bezierCurveTo(-half + i * step + step * 0.1, y - th + 34 + drop, -half + (i + 1) * step - step * 0.1, y - th + 34 + drop, -half + (i + 1) * step, y - th + 34);
      }
      ctx.lineTo(half, y - th + 8);
      ctx.quadraticCurveTo(half, y - th - 12, half - 26, y - th - 12);
      ctx.lineTo(-half + 26, y - th - 12);
      ctx.quadraticCurveTo(-half, y - th - 12, -half, y - th + 8);
      ctx.fill();
    };
    tier(-8, 268, 210, "#F29C9C", "#FFF6EC");
    tier(-216, 178, 170, "#F8D7A6", "#FFFFFF");
    for (let i = 0; i < 7; i++) {
      const x = -204 + i * 68;
      disc(ctx, x, -30, 17, "#FFF6EC");
    }
    for (let i = 0; i < 5; i++) {
      const x = -112 + i * 56;
      disc(ctx, x, -400, 25, "#D9364A");
      disc(ctx, x - 8, -408, 6, "rgba(255,255,255,0.6)");
    }
    for (const [x, c] of [[-84, "#7FB7D8"], [-28, "#F6C445"], [28, "#8BC7A2"], [84, "#C79BD8"]] as const) {
      fillBox(ctx, { x: x - 7, y: -520, w: 14, h: 112 }, c, 5);
      fillBox(ctx, { x: x - 7, y: -494, w: 14, h: 10 }, "rgba(255,255,255,0.6)");
      fillBox(ctx, { x: x - 7, y: -462, w: 14, h: 10 }, "rgba(255,255,255,0.6)");
      disc(ctx, x, -552, 80, radial(ctx, x, -548, 4, 80, [[0, "rgba(255,226,140,0.6)"], [1, "rgba(255,226,140,0)"]]));
      ctx.fillStyle = "#FFB62E";
      at(ctx, x, -522, {}, () => ctx.fill(svg("M0 0C-14-10-14-28 0-48C14-28 14-10 0 0Z")));
      ctx.fillStyle = "#FFF3C4";
      at(ctx, x, -522, { scale: 0.5 }, () => ctx.fill(svg("M0-4C-14-12-14-28 0-44C14-28 14-12 0-4Z")));
    }
  });
  paperTexture(ctx, { x: 0, y: 0, w, h }, 0.028, 1.5);
};

/** Corridor with water dripping from the ceiling, for photo records. */
export const leak: Scene = (ctx, w, h) => {
  const m = Math.min(w, h);
  fillBox(ctx, { x: 0, y: 0, w, h }, "#D9DBD4");
  const vx = w * 0.54;
  const vy = h * 0.4;
  const far = { x: vx - w * 0.13, y: vy - h * 0.1, w: w * 0.26, h: h * 0.27 };
  const quad = (p: readonly (readonly [number, number])[], fill: string | CanvasGradient) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    p.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.closePath();
    ctx.fill();
  };
  quad([[0, 0], [w, 0], [far.x + far.w, far.y], [far.x, far.y]], linear(ctx, 0, 0, 0, far.y, [[0, "#ECEDE8"], [1, "#C9CBC4"]]));
  quad([[0, 0], [far.x, far.y], [far.x, far.y + far.h], [0, h]], linear(ctx, 0, 0, far.x, 0, [[0, "#C5CDC8"], [1, "#AEB8B2"]]));
  quad([[w, 0], [far.x + far.w, far.y], [far.x + far.w, far.y + far.h], [w, h]], linear(ctx, far.x + far.w, 0, w, 0, [[0, "#B9C1BB"], [1, "#D8DED9"]]));
  quad([[0, h], [w, h], [far.x + far.w, far.y + far.h], [far.x, far.y + far.h]], linear(ctx, 0, far.y + far.h, 0, h, [[0, "#8C8F8C"], [1, "#A8AAA5"]]));
  fillBox(ctx, far, linear(ctx, 0, far.y, 0, far.y + far.h, [[0, "#E9EEF0"], [1, "#C7D0D3"]]));
  fillBox(ctx, { x: far.x + far.w * 0.3, y: far.y + far.h * 0.22, w: far.w * 0.4, h: far.h * 0.78 }, "#7C8C93");
  // Doors along the walls
  for (const t of [0.24, 0.6]) {
    const x = lerp(0, far.x, t);
    const x2 = lerp(0, far.x, t + 0.17);
    const y = (v: number, at: number) => lerp(v * h, far.y + far.h * v, at);
    quad([[x, y(0.24, t)], [x2, y(0.24, t + 0.17)], [x2, y(1, t + 0.17)], [x, y(1, t)]], "#7E6B58");
    const r = lerp(w, far.x + far.w, t);
    const r2 = lerp(w, far.x + far.w, t + 0.17);
    quad([[r, y(0.24, t)], [r2, y(0.24, t + 0.17)], [r2, y(1, t + 0.17)], [r, y(1, t)]], "#8B7764");
  }
  // Ceiling lights
  for (const t of [0.15, 0.55, 0.82]) {
    const y0 = lerp(0, far.y, t);
    const y1 = lerp(0, far.y, t + 0.09);
    const a = lerp(w * 0.44, far.x + far.w * 0.44, t);
    const b = lerp(w * 0.6, far.x + far.w * 0.6, t);
    quad([[a, y0], [b, y0], [b, y1], [a, y1]], "#FFFFFF");
  }
  // Stain, drips, puddle
  for (const [r, a] of [[0.13, 0.22], [0.1, 0.28], [0.06, 0.34]] as const) {
    ctx.fillStyle = `rgba(150,122,70,${a})`;
    ctx.beginPath();
    ctx.ellipse(w * 0.3, h * 0.11, m * r * 1.5, m * r * 0.55, -0.08, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = linear(ctx, 0, h * 0.8, 0, h, [[0, "rgba(210,228,236,0.95)"], [1, "rgba(120,146,160,0.9)"]]);
  ctx.beginPath();
  ctx.ellipse(w * 0.4, h * 0.87, w * 0.34, h * 0.062, -0.03, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.lineWidth = m * 0.003;
  for (const [x, r] of [[0.3, 0.06], [0.3, 0.1], [0.5, 0.05]] as const) {
    ctx.beginPath();
    ctx.ellipse(w * x, h * 0.865, w * r, h * r * 0.17, 0, 0, TAU);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(235,244,248,0.9)";
  for (const [x, a, b] of [[0.3, 0.16, 0.3], [0.32, 0.4, 0.5], [0.27, 0.56, 0.68], [0.34, 0.68, 0.76]] as const) {
    ctx.lineWidth = m * 0.005;
    ctx.beginPath();
    ctx.moveTo(w * x, h * a);
    ctx.lineTo(w * x, h * b);
    ctx.stroke();
  }
  paperTexture(ctx, { x: 0, y: 0, w, h }, 0.07, 1.6);
  vignette(ctx, { x: 0, y: 0, w, h }, "#20262a", 0.28);
};

export const familyRed: Scene = (ctx, w, h) => family(ctx, w, h, { sky: ["#F6D9B4", "#E9A47C"], clothes: ["#A6262A", "#2F4A5E", "#D8574A", "#E9B14C"] });
export const familyMoon: Scene = (ctx, w, h) => family(ctx, w, h, { sky: ["#F8E7C0", "#E7BD7C"], clothes: ["#5B4B7A", "#33506B", "#C4664C", "#E3A73E"], lift: 0.09 });
export const familyGreen: Scene = (ctx, w, h) => family(ctx, w, h, { sky: ["#E4EEDB", "#B7CFAE"], clothes: ["#4B6B54", "#3B5468", "#D9825B", "#F0C05A"], lift: 0.13 });
