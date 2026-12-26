/** Traditional and printed ornament: clouds, waves, frets, lanterns, seals, ribbons, light. */
import { alpha, darken, lighten, mix } from "../kit/color.ts";
import { at, disc, GOLD_SOFT, linear, radial, ring, roundRect, scoped, shadow, type Paint } from "../kit/draw.ts";
import { lerp, seeded, TAU } from "../kit/math.ts";
import { inkOf, put, type } from "../kit/type.ts";
import type { Box, Ctx, Lang } from "../types.ts";

// ---------------------------------------------------------------------------------------------
// Clouds and water
// ---------------------------------------------------------------------------------------------

export interface Bump {
  x: number;
  y: number;
  r: number;
  /** Direction of the curl inside. */
  turn?: 1 | -1;
}
/** Union of round heads standing on a flat base; `pill`: the base has round ends, for clouds that float. */
export function cloudPath(bumps: readonly Bump[], base: number, pill = 0): Path2D {
  const p = new Path2D();
  if (pill) {
    const x0 = Math.min(...bumps.map((b) => b.x - b.r));
    const x1 = Math.max(...bumps.map((b) => b.x + b.r));
    roundRect(p, { x: x0 - pill * 0.4, y: base - pill * 2, w: x1 - x0 + pill * 0.8, h: pill * 2 }, pill);
    for (const b of bumps) {
      p.moveTo(b.x + b.r, b.y);
      p.arc(b.x, b.y, b.r, 0, TAU);
    }
    return p;
  }
  const left = Math.min(...bumps.map((b) => b.x - b.r));
  const right = Math.max(...bumps.map((b) => b.x + b.r));
  for (const b of bumps) {
    p.moveTo(b.x + b.r, b.y);
    p.arc(b.x, b.y, b.r, 0, TAU);
    p.rect(b.x - b.r, b.y, b.r * 2, Math.max(0, base - b.y));
  }
  p.rect(left, base - 1, right - left, 1);
  return p;
}
/** A layer of cut paper clouds with curls, as in 祥雲 patterns. */
export function clouds(ctx: Ctx, bumps: readonly Bump[], base: number, fill: Paint, o: { line?: Paint; width?: number; shade?: string; blur?: number; rings?: number; pill?: number } = {}): void {
  scoped(ctx, () => {
    shadow(ctx, o.shade ?? "rgba(10,10,30,0.3)", o.blur ?? 28, 0, o.pill ? 6 : -4);
    ctx.fillStyle = fill;
    ctx.fill(cloudPath(bumps, base, o.pill));
  });
  if (!o.line) return;
  ctx.strokeStyle = o.line;
  ctx.lineWidth = o.width ?? 2.4;
  ctx.lineCap = "round";
  // Later heads cover earlier ones: clip the curls of each to what is visible of it.
  bumps.forEach((b, i) => {
    scoped(ctx, () => {
      const hide = new Path2D();
      hide.rect(-2000, -2000, 6000, 8000);
      for (const n of bumps.slice(i + 1)) {
        hide.moveTo(n.x + n.r, n.y);
        hide.arc(n.x, n.y, n.r, 0, TAU);
      }
      ctx.clip(hide, "evenodd");
      const t = b.turn ?? (i % 2 ? -1 : 1);
      const w = (o.width ?? 2.4) * 2.6;
      ctx.beginPath();
      // Outer edge…
      ctx.arc(b.x, b.y, b.r - w * 0.2, Math.PI, 0);
      ctx.stroke();
      // …and a spiral that ends in a dot.
      ctx.beginPath();
      const turns = o.rings ?? 1.6;
      const n = 60;
      for (let k = 0; k <= n; k++) {
        const u = k / n;
        const a = -Math.PI / 2 + t * (u * turns * TAU - Math.PI * 0.62);
        const r = b.r * lerp(0.78, 0.14, u ** 0.85);
        const x = b.x + Math.cos(a) * r;
        const y = b.y + Math.sin(a) * r;
        if (k) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    });
  });
}

/** Small floating cloud: three heads and a long tail to one side. */
export function floatCloud(ctx: Ctx, x: number, y: number, s: number, fill: Paint, line?: Paint, flip = false): void {
  at(ctx, x, y, { scale: s / 100, flip }, () => {
    const p = new Path2D("M-96 18 C-70 18 -62 6 -44 6 C-52 -22 -14 -44 6 -22 C18 -48 62 -40 58 -6 C78 -10 90 4 84 18 C120 18 118 30 150 30 C110 36 60 34 0 34 C-40 34 -74 32 -96 18 Z");
    ctx.fillStyle = fill;
    ctx.fill(p);
    if (!line) return;
    ctx.strokeStyle = line;
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.stroke(new Path2D("M-44 6 C-52 -22 -14 -44 6 -22 C16 -10 6 8 -10 4 C-22 0 -18 -16 -6 -14 M6 -22 C18 -48 62 -40 58 -6 C54 14 28 14 26 -4 C26 -18 42 -18 42 -6 M58 -6 C78 -10 90 4 84 18 C80 26 66 24 68 14 M-96 18 C-70 18 -62 6 -44 6 M84 18 C120 18 118 30 150 30"));
  });
}

/** Overlapping rings (青海波) over a box. */
export function seigaiha(ctx: Ctx, b: Box, r: number, color: Paint, width: number, rings = 3): void {
  scoped(ctx, () => {
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    const dy = r / 2;
    const rows = Math.ceil(b.h / dy) + 2;
    const cols = Math.ceil(b.w / (r * 2)) + 2;
    ctx.beginPath();
    for (let row = 0; row < rows; row++) {
      for (let c = 0; c < cols; c++) {
        const x = b.x + c * r * 2 + (row % 2 ? r : 0) - r;
        const y = b.y + row * dy;
        for (let k = 0; k < rings; k++) {
          const q = r * (1 - k * (0.8 / rings));
          ctx.moveTo(x - q, y);
          ctx.arc(x, y, q, Math.PI, TAU);
        }
      }
    }
    ctx.stroke();
  });
}

/** Rows of round waves, each row a sheet of paper over the one behind. */
export function waves(ctx: Ctx, x0: number, x1: number, y: number, bottom: number, o: { r: number; colors: readonly string[]; line?: Paint; width?: number; shift?: number }): void {
  const step = (bottom - y) / o.colors.length;
  o.colors.forEach((color, row) => {
    const cy = y + row * step + o.r * 0.55;
    const off = (row % 2 ? o.r : 0) + (o.shift ?? 0);
    scoped(ctx, () => {
      shadow(ctx, "rgba(8,20,40,0.28)", o.r * 0.32, 0, -o.r * 0.06);
      ctx.fillStyle = color;
      const p = new Path2D();
      for (let x = x0 - o.r * 2 + off; x < x1 + o.r * 2; x += o.r * 2) {
        p.moveTo(x + o.r, cy);
        p.arc(x, cy, o.r, 0, TAU);
      }
      p.rect(x0 - 10, cy, x1 - x0 + 20, bottom - cy + 40);
      ctx.fill(p);
    });
    if (!o.line) return;
    ctx.strokeStyle = o.line;
    ctx.lineWidth = o.width ?? 2;
    ctx.beginPath();
    for (let x = x0 - o.r * 2 + off; x < x1 + o.r * 2; x += o.r * 2)
      for (const q of [0.97, 0.72, 0.47, 0.22]) {
        ctx.moveTo(x - o.r * q, cy);
        ctx.arc(x, cy, o.r * q, Math.PI, 0);
      }
    ctx.stroke();
  });
}

// ---------------------------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------------------------

/** Double line with stepped (回紋-like) corners. */
export function fretFrame(ctx: Ctx, b: Box, s: number, stroke: Paint, width: number): void {
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.lineJoin = "miter";
  ctx.lineCap = "butt";
  const g = s * 0.26;
  const corner = (x: number, y: number, fx: 1 | -1, fy: 1 | -1): void => {
    const p = (dx: number, dy: number): [number, number] => [x + dx * fx, y + dy * fy];
    // Squared spiral in the corner.
    ctx.beginPath();
    ctx.moveTo(...p(s + g * 1.2, 0));
    ctx.lineTo(...p(g * 0 + 0, 0));
    ctx.lineTo(...p(0, s + g * 1.2));
    ctx.moveTo(...p(s + g * 1.2, g));
    ctx.lineTo(...p(s, g));
    ctx.lineTo(...p(s, s));
    ctx.lineTo(...p(g, s));
    ctx.lineTo(...p(g, s + g * 1.2));
    ctx.moveTo(...p(g, s - g));
    ctx.lineTo(...p(g, g));
    ctx.lineTo(...p(s - g, g));
    ctx.lineTo(...p(s - g, s - g));
    ctx.lineTo(...p(g * 2, s - g));
    ctx.lineTo(...p(g * 2, g * 2));
    ctx.lineTo(...p(s - g * 2, g * 2));
    ctx.stroke();
  };
  const e = s + g * 1.2;
  corner(b.x, b.y, 1, 1);
  corner(b.x + b.w, b.y, -1, 1);
  corner(b.x, b.y + b.h, 1, -1);
  corner(b.x + b.w, b.y + b.h, -1, -1);
  ctx.beginPath();
  for (const d of [0, g]) {
    ctx.moveTo(b.x + e, b.y + d);
    ctx.lineTo(b.x + b.w - e, b.y + d);
    ctx.moveTo(b.x + e, b.y + b.h - d);
    ctx.lineTo(b.x + b.w - e, b.y + b.h - d);
    ctx.moveTo(b.x + d, b.y + e);
    ctx.lineTo(b.x + d, b.y + b.h - e);
    ctx.moveTo(b.x + b.w - d, b.y + e);
    ctx.lineTo(b.x + b.w - d, b.y + b.h - e);
  }
  ctx.stroke();
}

/** Rectangle whose corners are cut in by quarter circles (海棠角). */
export function notched(b: Box, r: number): Path2D {
  const p = new Path2D();
  p.moveTo(b.x + r, b.y);
  p.lineTo(b.x + b.w - r, b.y);
  p.arc(b.x + b.w, b.y, r, Math.PI, Math.PI / 2, true);
  p.lineTo(b.x + b.w, b.y + b.h - r);
  p.arc(b.x + b.w, b.y + b.h, r, -Math.PI / 2, Math.PI, true);
  p.lineTo(b.x + r, b.y + b.h);
  p.arc(b.x, b.y + b.h, r, 0, -Math.PI / 2, true);
  p.lineTo(b.x, b.y + r);
  p.arc(b.x, b.y, r, Math.PI / 2, 0, true);
  p.closePath();
  return p;
}

// ---------------------------------------------------------------------------------------------
// Lanterns
// ---------------------------------------------------------------------------------------------

export function tassel(ctx: Ctx, x: number, y: number, length: number, color: string, knot: string = "#E9C27A"): void {
  const w = length * 0.17;
  ctx.strokeStyle = knot;
  ctx.lineWidth = length * 0.025;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y + length * 0.2);
  ctx.stroke();
  disc(ctx, x, y + length * 0.13, w * 0.3, knot);
  ctx.fillStyle = knot;
  ctx.fillRect(x - w * 0.36, y + length * 0.2, w * 0.72, length * 0.09);
  ctx.fillStyle = linear(ctx, x - w / 2, 0, x + w / 2, 0, [[0, darken(color, 0.14)], [0.45, lighten(color, 0.1)], [1, darken(color, 0.2)]]);
  ctx.beginPath();
  ctx.moveTo(x - w * 0.36, y + length * 0.29);
  ctx.lineTo(x + w * 0.36, y + length * 0.29);
  ctx.quadraticCurveTo(x + w * 0.46, y + length * 0.7, x + w * 0.54, y + length);
  ctx.quadraticCurveTo(x, y + length * 1.03, x - w * 0.54, y + length);
  ctx.quadraticCurveTo(x - w * 0.46, y + length * 0.7, x - w * 0.36, y + length * 0.29);
  ctx.fill();
  ctx.strokeStyle = alpha(darken(color, 0.4), 0.4);
  ctx.lineWidth = length * 0.007;
  ctx.beginPath();
  for (let i = -3; i <= 3; i++) {
    ctx.moveTo(x + i * w * 0.09, y + length * 0.31);
    ctx.lineTo(x + i * w * 0.145, y + length * 0.99);
  }
  ctx.stroke();
}

export interface LanternLook {
  color: string;
  metal?: Paint;
  glow?: string;
  /** One character on the body. */
  text?: string;
  textColor?: Paint;
  /** Height by width of the body. */
  ratio?: number;
  lang?: Lang;
  cord?: string;
}
/** Hanging lantern; (`x`, `y`) is the middle of its body, `w` the width. */
export function lantern(ctx: Ctx, x: number, y: number, w: number, o: LanternLook & { hang?: number; tail?: number }): void {
  const h = w * (o.ratio ?? 0.82);
  const metal = o.metal ?? linear(ctx, x - w * 0.3, 0, x + w * 0.3, 0, GOLD_SOFT);
  const cord = o.cord ?? "#E2B868";
  if (o.hang) {
    ctx.strokeStyle = cord;
    ctx.lineWidth = Math.max(1.4, w * 0.014);
    ctx.beginPath();
    ctx.moveTo(x, y - h / 2 - o.hang);
    ctx.lineTo(x, y - h / 2 - w * 0.05);
    ctx.stroke();
  }
  if (o.glow) disc(ctx, x, y, w * 1.25, radial(ctx, x, y, w * 0.2, w * 1.25, [[0, alpha(o.glow, 0.55)], [0.45, alpha(o.glow, 0.18)], [1, alpha(o.glow, 0)]]));
  tassel(ctx, x, y + h / 2 + w * 0.06, o.tail ?? w * 0.62, o.color, cord);
  const body = new Path2D();
  body.ellipse(x, y, w / 2, h / 2, 0, 0, TAU);
  scoped(ctx, () => {
    shadow(ctx, "rgba(40,0,0,0.35)", w * 0.12, 0, w * 0.05);
    ctx.fillStyle = o.color;
    ctx.fill(body);
  });
  const lit = o.glow ?? lighten(o.color, 0.3);
  ctx.fillStyle = radial(ctx, x, y + h * 0.08, 0, w * 0.56, [[0, mix(o.color, lit, 0.78)], [0.45, mix(o.color, lit, 0.34)], [0.8, o.color], [1, darken(o.color, 0.26)]]);
  ctx.fill(body);
  // Ribs
  scoped(ctx, () => {
    ctx.clip(body);
    ctx.strokeStyle = alpha(darken(o.color, 0.42), 0.42);
    ctx.lineWidth = Math.max(0.8, w * 0.011);
    ctx.beginPath();
    for (const k of [0.26, 0.54, 0.79]) {
      ctx.moveTo(x + (w / 2) * k, y);
      ctx.ellipse(x, y, (w / 2) * k, h / 2, 0, 0, TAU);
    }
    ctx.moveTo(x, y - h / 2);
    ctx.lineTo(x, y + h / 2);
    ctx.stroke();
  });
  for (const s of [-1, 1]) {
    const cy = y + s * (h / 2 - h * 0.012);
    const cw = w * 0.42;
    const ch = w * 0.1;
    ctx.fillStyle = metal;
    ctx.beginPath();
    ctx.moveTo(x - cw / 2, cy - ch / 2);
    ctx.lineTo(x + cw / 2, cy - ch / 2);
    ctx.lineTo(x + cw * (s < 0 ? 0.56 : 0.44), cy + ch / 2);
    ctx.lineTo(x - cw * (s < 0 ? 0.56 : 0.44), cy + ch / 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(110,60,10,0.35)";
    ctx.lineWidth = w * 0.007;
    ctx.beginPath();
    ctx.moveTo(x - cw * 0.5, cy);
    ctx.lineTo(x + cw * 0.5, cy);
    ctx.stroke();
  }
  if (o.text) glyph(ctx, o.text, x, y, w * 0.4, o.textColor ?? "#FBE7B2", { lang: o.lang ?? "zh-Hant", face: "kai", weight: 700 });
}

/** One character centred by its ink. */
export function glyph(ctx: Ctx, s: string, x: number, y: number, size: number, fill: Paint, o: { lang: Lang; face?: Parameters<typeof type>[1]["face"]; weight?: number }): void {
  const spec = { face: o.face ?? "serif", weight: o.weight ?? 700, lang: o.lang } as const;
  const m = inkOf(s, spec);
  const b = type(s, { ...spec, size, lineHeight: 1 });
  // `put` places letter boxes: move by the difference between box centre and ink centre.
  put(ctx, b, x - ((m.left + m.right) / 2 - m.width / 2) * size, y - size / 2 - ((m.top + m.bottom) / 2 + 0.88 - 0.5) * size, typeof fill === "string" ? fill : () => fill as CanvasGradient, { anchor: "center" });
}

// ---------------------------------------------------------------------------------------------
// Seals, ribbons
// ---------------------------------------------------------------------------------------------

/** Square or tall seal with carved characters (white on red), edges slightly worn. */
export function sealStamp(ctx: Ctx, x: number, y: number, s: number, text: string, lang: Lang, color = "#B8232A"): void {
  const chars = [...text].slice(0, 4);
  const cols = chars.length > 2 ? 2 : 1;
  const rows = Math.ceil(chars.length / cols);
  const w = s * (cols === 1 && rows > 1 ? 0.62 : 1);
  const h = s * (rows === 1 && cols === 1 ? 1 : 1.0);
  const rnd = seeded(chars.join("").length * 91 + Math.round(s));
  scoped(ctx, () => {
    const p = new Path2D();
    const n = 22;
    const edge = (x0: number, y0: number, x1: number, y1: number, first: boolean): void => {
      for (let i = first ? 0 : 1; i <= n; i++) {
        const u = i / n;
        const j = i % n ? s * 0.012 : 0;
        const px = lerp(x0, x1, u) + rnd.range(-j, j);
        const py = lerp(y0, y1, u) + rnd.range(-j, j);
        if (first && i === 0) p.moveTo(px, py);
        else p.lineTo(px, py);
      }
    };
    edge(x, y, x + w, y, true);
    edge(x + w, y, x + w, y + h, false);
    edge(x + w, y + h, x, y + h, false);
    edge(x, y + h, x, y, false);
    p.closePath();
    ctx.fillStyle = color;
    ctx.fill(p);
    ctx.strokeStyle = alpha("#FFF6E8", 0.9);
    ctx.lineWidth = s * 0.022;
    ctx.strokeRect(x + s * 0.07, y + s * 0.07, w - s * 0.14, h - s * 0.14);
    const cw = (w - s * 0.2) / cols;
    const ch = (h - s * 0.2) / rows;
    chars.forEach((c, i) => {
      const col = cols - 1 - Math.floor(i / rows);
      const row = i % rows;
      glyph(ctx, c, x + s * 0.1 + cw * (col + 0.5), y + s * 0.1 + ch * (row + 0.5), Math.min(cw, ch) * 0.94, "#FFF6E8", { lang, face: "kai", weight: 700 });
    });
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 26; i++) disc(ctx, x + rnd() * w, y + rnd() * h, s * rnd.range(0.004, 0.012), color);
  });
}

/** Bow with two loops and two tails; `w` is the width over the loops. */
export function bow(ctx: Ctx, x: number, y: number, w: number, color: string, o: { tails?: boolean; tail?: number } = {}): void {
  const s = w / 200;
  const light = lighten(color, 0.16);
  const dark = darken(color, 0.24);
  at(ctx, x, y, { scale: s }, () => {
    scoped(ctx, () => {
      shadow(ctx, "rgba(40,0,10,0.3)", 12, 0, 5);
      if (o.tails !== false) {
        const t = o.tail ?? 1;
        for (const f of [1, -1]) {
          ctx.save();
          ctx.scale(f, 1);
          ctx.fillStyle = linear(ctx, 0, 0, 60, 110 * t, [[0, dark], [0.3, color], [1, light]]);
          ctx.beginPath();
          ctx.moveTo(4, 6);
          ctx.bezierCurveTo(26, 40 * t, 30, 80 * t, 62, 118 * t);
          ctx.lineTo(44, 116 * t);
          ctx.lineTo(34, 134 * t);
          ctx.bezierCurveTo(6, 92 * t, 4, 50 * t, -8, 10);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
      for (const f of [1, -1]) {
        ctx.save();
        ctx.scale(f, 1);
        ctx.fillStyle = linear(ctx, 0, -50, 100, 40, [[0, dark], [0.35, color], [0.7, light], [1, color]]);
        ctx.beginPath();
        ctx.moveTo(6, -6);
        ctx.bezierCurveTo(30, -58, 88, -66, 100, -36);
        ctx.bezierCurveTo(108, -8, 96, 36, 78, 40);
        ctx.bezierCurveTo(54, 42, 26, 20, 6, 8);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    });
    for (const f of [1, -1]) {
      ctx.save();
      ctx.scale(f, 1);
      // Inside of the loop
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.moveTo(12, -2);
      ctx.bezierCurveTo(38, -34, 78, -44, 88, -28);
      ctx.bezierCurveTo(94, -8, 84, 20, 74, 22);
      ctx.bezierCurveTo(54, 24, 30, 10, 12, 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = linear(ctx, 0, -40, 90, 30, [[0, color], [0.5, light], [1, color]]);
      ctx.beginPath();
      ctx.moveTo(6, -4);
      ctx.bezierCurveTo(34, -22, 72, -26, 92, -46);
      ctx.bezierCurveTo(108, -30, 104, 24, 78, 40);
      ctx.bezierCurveTo(70, 20, 34, 6, 6, 6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = alpha(dark, 0.5);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(14, -3);
      ctx.quadraticCurveTo(44, -8, 62, -4);
      ctx.moveTo(14, 3);
      ctx.quadraticCurveTo(38, 6, 54, 14);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = linear(ctx, -16, -18, 16, 18, [[0, light], [0.5, color], [1, dark]]);
    ctx.beginPath();
    ctx.moveTo(-14, -15);
    ctx.quadraticCurveTo(0, -20, 14, -15);
    ctx.quadraticCurveTo(19, 0, 14, 16);
    ctx.quadraticCurveTo(0, 21, -14, 16);
    ctx.quadraticCurveTo(-19, 0, -14, -15);
    ctx.fill();
  });
}

/** Banner with folded ends; text goes on the flat middle part. */
export function banner(ctx: Ctx, b: Box, color: string, o: { fold?: number; dip?: number } = {}): void {
  const f = o.fold ?? b.h * 0.9;
  const d = o.dip ?? b.h * 0.24;
  const dark = darken(color, 0.3);
  for (const s of [-1, 1]) {
    const x = s < 0 ? b.x : b.x + b.w;
    ctx.fillStyle = linear(ctx, x, 0, x + s * f, 0, [[0, darken(color, 0.2)], [1, darken(color, 0.06)]]);
    ctx.beginPath();
    ctx.moveTo(x - s * f * 0.32, b.y + d);
    ctx.lineTo(x + s * f, b.y + d);
    ctx.lineTo(x + s * f * 0.66, b.y + d + b.h / 2);
    ctx.lineTo(x + s * f, b.y + d + b.h);
    ctx.lineTo(x - s * f * 0.32, b.y + d + b.h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(x, b.y + b.h);
    ctx.lineTo(x - s * f * 0.32, b.y + b.h + d);
    ctx.lineTo(x - s * f * 0.32, b.y + b.h);
    ctx.closePath();
    ctx.fill();
  }
  scoped(ctx, () => {
    shadow(ctx, "rgba(30,0,0,0.25)", b.h * 0.25, 0, b.h * 0.06);
    ctx.fillStyle = linear(ctx, b.x, 0, b.x + b.w, 0, [[0, darken(color, 0.06)], [0.25, lighten(color, 0.05)], [0.75, lighten(color, 0.05)], [1, darken(color, 0.06)]]);
    ctx.fillRect(b.x, b.y, b.w, b.h);
  });
}

// ---------------------------------------------------------------------------------------------
// Light
// ---------------------------------------------------------------------------------------------

export function star(ctx: Ctx, x: number, y: number, r: number, fill: Paint, o: { points?: number; inner?: number; a?: number } = {}): void {
  const n = o.points ?? 5;
  const q = o.inner ?? 0.42;
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = (o.a ?? -Math.PI / 2) + (i * Math.PI) / n;
    const d = i % 2 ? r * q : r;
    ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  ctx.closePath();
  ctx.fill();
}
/** Four-pointed glint with hollow sides. */
export function glint(ctx: Ctx, x: number, y: number, r: number, fill: Paint): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 - Math.PI / 2;
    const n = a + Math.PI / 2;
    if (!i) ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    ctx.quadraticCurveTo(x + Math.cos(a + Math.PI / 4) * r * 0.1, y + Math.sin(a + Math.PI / 4) * r * 0.1, x + Math.cos(n) * r, y + Math.sin(n) * r);
  }
  ctx.fill();
}
export function starfield(ctx: Ctx, b: Box, n: number, color: string, seed: number, big = 0.1, free: readonly Box[] = []): void {
  const rnd = seeded(seed);
  for (let i = 0; i < n; i++) {
    const x = b.x + rnd() * b.w;
    const y = b.y + rnd() * b.h;
    const a = rnd.range(0.35, 0.95);
    const glinting = rnd() < big;
    const r = glinting ? rnd.range(6, 14) : rnd.range(0.9, 2.6);
    if (free.some((f) => x > f.x && x < f.x + f.w && y > f.y && y < f.y + f.h)) continue;
    if (glinting) glint(ctx, x, y, r, alpha(color, a));
    else disc(ctx, x, y, r, alpha(color, a));
  }
}
/** Thin rays around a point. */
export function rays(ctx: Ctx, x: number, y: number, r0: number, r1: number, n: number, color: string, share = 0.5): void {
  ctx.fillStyle = radial(ctx, x, y, r0, r1, [[0, color], [1, alpha(color, 0)]]);
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = (i * TAU) / n;
    const h = (Math.PI / n) * share;
    ctx.moveTo(x + Math.cos(a - h) * r0, y + Math.sin(a - h) * r0);
    ctx.lineTo(x + Math.cos(a - h) * r1, y + Math.sin(a - h) * r1);
    ctx.lineTo(x + Math.cos(a + h) * r1, y + Math.sin(a + h) * r1);
    ctx.lineTo(x + Math.cos(a + h) * r0, y + Math.sin(a + h) * r0);
    ctx.closePath();
  }
  ctx.fill();
}
/** Moon or sun with a halo. */
export function glowDisc(ctx: Ctx, x: number, y: number, r: number, core: readonly [string, string], halo: string, reach = 1.9): void {
  disc(ctx, x, y, r * reach, radial(ctx, x, y, r * 0.8, r * reach, [[0, alpha(halo, 0.5)], [0.35, alpha(halo, 0.2)], [1, alpha(halo, 0)]]));
  disc(ctx, x, y, r, radial(ctx, x - r * 0.25, y - r * 0.3, r * 0.1, r * 1.2, [[0, core[0]], [1, core[1]]]));
}
/** Double thin ring. */
export function doubleRing(ctx: Ctx, x: number, y: number, r: number, stroke: Paint, width: number, gap: number): void {
  ring(ctx, x, y, r, stroke, width);
  ring(ctx, x, y, r + gap, stroke, width * 0.45);
}
