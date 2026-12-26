/** Balloons, confetti, fireworks, hearts, snow. */
import { alpha, darken, lighten, mix } from "../kit/color.ts";
import { at, disc, linear, radial, scoped, shadow, type Paint } from "../kit/draw.ts";
import { lerp, seeded, TAU } from "../kit/math.ts";
import type { Box, Ctx } from "../types.ts";

export function balloon(ctx: Ctx, x: number, y: number, r: number, color: string, o: { string?: { x: number; y: number } | null; a?: number } = {}): void {
  if (o.string !== null) {
    const e = o.string ?? { x: x + r * 0.2, y: y + r * 4 };
    ctx.strokeStyle = alpha(darken(color, 0.25), 0.55);
    ctx.lineWidth = Math.max(1.4, r * 0.022);
    ctx.beginPath();
    ctx.moveTo(x, y + r * 1.26);
    ctx.bezierCurveTo(x - r * 0.4, lerp(y + r, e.y, 0.35), x + r * 0.5, lerp(y + r, e.y, 0.6), e.x, e.y);
    ctx.stroke();
  }
  at(ctx, x, y, { rotate: o.a ?? 0 }, () => {
    const body = new Path2D();
    body.moveTo(0, r * 1.16);
    body.bezierCurveTo(-r * 0.42, r * 1.0, -r, r * 0.52, -r, -r * 0.08);
    body.bezierCurveTo(-r, -r * 0.72, -r * 0.55, -r * 1.12, 0, -r * 1.12);
    body.bezierCurveTo(r * 0.55, -r * 1.12, r, -r * 0.72, r, -r * 0.08);
    body.bezierCurveTo(r, r * 0.52, r * 0.42, r * 1.0, 0, r * 1.16);
    body.closePath();
    scoped(ctx, () => {
      shadow(ctx, "rgba(60,30,50,0.2)", r * 0.28, 0, r * 0.1);
      ctx.fillStyle = color;
      ctx.fill(body);
    });
    ctx.fillStyle = radial(ctx, -r * 0.34, -r * 0.46, r * 0.06, r * 1.75, [[0, lighten(color, 0.5)], [0.22, lighten(color, 0.2)], [0.55, color], [1, darken(color, 0.24)]]);
    ctx.fill(body);
    ctx.fillStyle = darken(color, 0.14);
    ctx.beginPath();
    ctx.moveTo(-r * 0.1, r * 1.27);
    ctx.lineTo(0, r * 1.12);
    ctx.lineTo(r * 0.1, r * 1.27);
    ctx.quadraticCurveTo(0, r * 1.21, -r * 0.1, r * 1.27);
    ctx.fill();
    at(ctx, -r * 0.46, -r * 0.5, { rotate: -0.62 }, () => {
      ctx.fillStyle = "rgba(255,255,255,0.55)";
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.1, r * 0.25, 0, 0, TAU);
      ctx.fill();
    });
  });
}

/** Paper scraps, streamers and dots. Boxes in `free` stay empty. */
export function confetti(ctx: Ctx, b: Box, n: number, colors: readonly string[], seed: number, o: { size?: number; free?: readonly Box[]; streamers?: number } = {}): void {
  const rnd = seeded(seed);
  const s = o.size ?? 13;
  const clear = (x: number, y: number): boolean => (o.free ?? []).every((f) => x < f.x - s || x > f.x + f.w + s || y < f.y - s || y > f.y + f.h + s);
  const spots: [number, number][] = [];
  let guard = 0;
  while (spots.length < n && guard++ < n * 30) {
    const x = b.x + rnd() * b.w;
    const y = b.y + rnd() * b.h;
    // Scattered evenly: no two scraps on top of each other.
    if (clear(x, y) && spots.every(([px, py]) => Math.hypot(px - x, py - y) > s * 1.9)) spots.push([x, y]);
  }
  spots.forEach(([x, y], i) => {
    const color = colors[i % colors.length] as string;
    const k = s * rnd.range(0.65, 1.15);
    at(ctx, x, y, { rotate: rnd() * TAU }, () => {
      const kind = rnd();
      ctx.fillStyle = color;
      if (i < (o.streamers ?? 0)) {
        ctx.strokeStyle = color;
        ctx.lineWidth = k * 0.42;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-k * 2, 0);
        for (let q = 0; q < 3; q++) ctx.quadraticCurveTo(-k * 2 + k * (q * 1.4 + 0.7), (q % 2 ? 1 : -1) * k * 1.5, -k * 2 + k * (q + 1) * 1.4, 0);
        ctx.stroke();
      } else if (kind < 0.42) {
        ctx.fillRect(-k * 0.5, -k * 0.26, k, k * 0.52);
        ctx.fillStyle = "rgba(255,255,255,0.28)";
        ctx.fillRect(-k * 0.5, -k * 0.26, k * 0.5, k * 0.52);
      } else if (kind < 0.7) disc(ctx, 0, 0, k * 0.33, color);
      else if (kind < 0.86) {
        ctx.beginPath();
        ctx.moveTo(0, -k * 0.45);
        ctx.lineTo(k * 0.45, k * 0.36);
        ctx.lineTo(-k * 0.45, k * 0.36);
        ctx.fill();
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = k * 0.24;
        ctx.beginPath();
        ctx.arc(0, 0, k * 0.46, 0.3, Math.PI * 1.25);
        ctx.stroke();
      }
    });
  });
}

/** A burst of light with bending trails. */
export function firework(ctx: Ctx, x: number, y: number, r: number, colors: readonly [string, string], seed: number, o: { rays?: number } = {}): void {
  const rnd = seeded(seed);
  disc(ctx, x, y, r * 1.05, radial(ctx, x, y, 0, r * 1.05, [[0, alpha(colors[0], 0.28)], [0.5, alpha(colors[1], 0.1)], [1, alpha(colors[1], 0)]]));
  const n = o.rays ?? 40;
  ctx.lineCap = "round";
  for (const [q, shift, w] of [[1, 0, 0.011], [0.62, 0.5, 0.01], [0.32, 0.2, 0.009]] as const) {
    const m = Math.round(n * (0.45 + q * 0.55));
    for (let i = 0; i < m; i++) {
      const a = ((i + shift) * TAU) / m + rnd.range(-0.03, 0.03);
      const l = r * q * rnd.range(0.86, 1.04);
      const sag = l * 0.09;
      const x1 = x + Math.cos(a) * l;
      const y1 = y + Math.sin(a) * l + sag;
      const c = q === 0.62 ? colors[1] : colors[0];
      ctx.strokeStyle = linear(ctx, x + Math.cos(a) * l * 0.25, y + Math.sin(a) * l * 0.25, x1, y1, [[0, alpha(c, 0)], [0.55, alpha(c, 0.7)], [1, lighten(c, 0.4)]]);
      ctx.lineWidth = r * w;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * l * 0.22, y + Math.sin(a) * l * 0.22);
      ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.7, y + Math.sin(a) * l * 0.7, x1, y1);
      ctx.stroke();
      disc(ctx, x1, y1, r * w * 1.25, lighten(c, 0.55));
    }
  }
  for (let i = 0; i < 16; i++) {
    const a = rnd() * TAU;
    const d = r * rnd.range(0.3, 1.12);
    disc(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d, r * 0.008, alpha("#FFFFFF", 0.85));
  }
}

export function heartPath(x: number, y: number, s: number): Path2D {
  // Unit heart: 2 wide, middle at the origin.
  const p = new Path2D();
  const k = s / 2;
  p.moveTo(x, y + 0.92 * k);
  p.bezierCurveTo(x - 0.42 * k, y + 0.56 * k, x - k, y + 0.2 * k, x - k, y - 0.32 * k);
  p.bezierCurveTo(x - k, y - 0.7 * k, x - 0.74 * k, y - 0.88 * k, x - 0.48 * k, y - 0.88 * k);
  p.bezierCurveTo(x - 0.24 * k, y - 0.88 * k, x - 0.08 * k, y - 0.74 * k, x, y - 0.54 * k);
  p.bezierCurveTo(x + 0.08 * k, y - 0.74 * k, x + 0.24 * k, y - 0.88 * k, x + 0.48 * k, y - 0.88 * k);
  p.bezierCurveTo(x + 0.74 * k, y - 0.88 * k, x + k, y - 0.7 * k, x + k, y - 0.32 * k);
  p.bezierCurveTo(x + k, y + 0.2 * k, x + 0.42 * k, y + 0.56 * k, x, y + 0.92 * k);
  p.closePath();
  return p;
}
export function heart(ctx: Ctx, x: number, y: number, s: number, fill: Paint, a = 0): void {
  at(ctx, x, y, { rotate: a }, () => {
    ctx.fillStyle = fill;
    ctx.fill(heartPath(0, 0, s));
  });
}

/** Six-armed snow crystal. */
export function flake(ctx: Ctx, x: number, y: number, r: number, color: string, width: number, a = 0): void {
  at(ctx, x, y, { rotate: a }, () => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const t = (i * TAU) / 6;
      const p = (d: number, o: number): [number, number] => [Math.cos(t) * d - Math.sin(t) * o, Math.sin(t) * d + Math.cos(t) * o];
      ctx.moveTo(0, 0);
      ctx.lineTo(...p(r, 0));
      for (const [d, l] of [[0.42, 0.2], [0.68, 0.24]] as const) {
        ctx.moveTo(...p(r * (d + l * 0.8), r * l));
        ctx.lineTo(...p(r * d, 0));
        ctx.lineTo(...p(r * (d + l * 0.8), -r * l));
      }
    }
    ctx.stroke();
  });
}
export function snow(ctx: Ctx, b: Box, n: number, seed: number, color = "#FFFFFF", o: { flakes?: number; free?: readonly Box[] } = {}): void {
  const rnd = seeded(seed);
  for (let i = 0; i < n; i++) {
    const x = b.x + rnd() * b.w;
    const y = b.y + rnd() * b.h;
    if ((o.free ?? []).some((f) => x > f.x && x < f.x + f.w && y > f.y && y < f.y + f.h)) continue;
    if (i < (o.flakes ?? 0)) flake(ctx, x, y, rnd.range(12, 24), alpha(color, 0.8), 1.8, rnd());
    else disc(ctx, x, y, rnd() ** 2 * 5 + 1.4, alpha(color, rnd.range(0.35, 0.9)));
  }
}

/** Triangular flags on a string between two points. */
export function bunting(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, sag: number, colors: readonly string[], size: number): void {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2 + sag * 2;
  const at2 = (t: number): { x: number; y: number; a: number } => {
    const u = 1 - t;
    return { x: u * u * x0 + 2 * u * t * cx + t * t * x1, y: u * u * y0 + 2 * u * t * cy + t * t * y1, a: Math.atan2(u * (cy - y0) + t * (y1 - cy), u * (cx - x0) + t * (x1 - cx)) };
  };
  const length = Math.hypot(x1 - x0, y1 - y0) * 1.04;
  const n = Math.max(2, Math.floor(length / (size * 1.24)));
  for (let i = 0; i < n; i++) {
    const p = at2((i + 0.5) / n);
    const color = colors[i % colors.length] as string;
    at(ctx, p.x, p.y, { rotate: p.a * 0.7 }, () => {
      scoped(ctx, () => {
        shadow(ctx, "rgba(60,40,40,0.2)", size * 0.14, 0, size * 0.05);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(-size * 0.48, 0);
        ctx.lineTo(size * 0.48, 0);
        ctx.lineTo(0, size * 1.02);
        ctx.closePath();
        ctx.fill();
      });
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.beginPath();
      ctx.moveTo(-size * 0.48, 0);
      ctx.lineTo(0, 0);
      ctx.lineTo(0, size * 1.02);
      ctx.closePath();
      ctx.fill();
    });
  }
  ctx.strokeStyle = mix(colors[0] as string, "#4A3B3B", 0.6);
  ctx.lineWidth = Math.max(1.6, size * 0.04);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(cx, cy, x1, y1);
  ctx.stroke();
}

/** Present with ribbon and bow. */
export function gift(ctx: Ctx, x: number, y: number, w: number, h: number, color: string, ribbon: string, bow: (x: number, y: number, w: number) => void): void {
  scoped(ctx, () => {
    shadow(ctx, "rgba(50,20,40,0.22)", w * 0.12, 0, w * 0.04);
    ctx.fillStyle = linear(ctx, x, 0, x + w, 0, [[0, lighten(color, 0.08)], [1, darken(color, 0.1)]]);
    ctx.fillRect(x, y - h, w, h);
  });
  ctx.fillStyle = "rgba(0,0,0,0.08)";
  ctx.fillRect(x, y - h * 0.8, w, h * 0.05);
  ctx.fillStyle = linear(ctx, x + w * 0.4, 0, x + w * 0.6, 0, [[0, lighten(ribbon, 0.1)], [1, darken(ribbon, 0.08)]]);
  ctx.fillRect(x + w * 0.41, y - h, w * 0.18, h);
  ctx.fillStyle = lighten(color, 0.05);
  ctx.fillRect(x - w * 0.04, y - h, w * 1.08, h * 0.2);
  ctx.fillStyle = ribbon;
  ctx.fillRect(x + w * 0.41, y - h, w * 0.18, h * 0.2);
  bow(x + w / 2, y - h, w * 0.62);
}
