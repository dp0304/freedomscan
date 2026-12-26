/** Leaves, branches and flowers. Everything is drawn around an origin and turned, so it can grow in any direction. */
import { alpha, darken, lighten, mix } from "../kit/color.ts";
import { at, disc, linear, radial, scoped, shadow } from "../kit/draw.ts";
import { lerp, seeded, TAU } from "../kit/math.ts";
import type { Ctx } from "../types.ts";

export interface LeafLook {
  color: string;
  /** Half that lies in the shade; default a little darker. */
  shade?: string;
  vein?: string;
  /** Curves the leaf to one side, -1…1. */
  bend?: number;
}
/** A leaf from (`x`, `y`) in direction `a`. */
export function leaf(ctx: Ctx, x: number, y: number, length: number, width: number, a: number, o: LeafLook): void {
  at(ctx, x, y, { rotate: a }, () => {
    const L = length;
    const W = width / 2;
    const b = (o.bend ?? 0) * L * 0.18;
    const mid = (p: Path2D | Ctx, back: boolean): void => {
      if (back) p.bezierCurveTo(L * 0.7, b * 1.1, L * 0.3, b * 0.9, 0, 0);
      else p.bezierCurveTo(L * 0.3, b * 0.9, L * 0.7, b * 1.1, L, b * 0.2);
    };
    ctx.fillStyle = linear(ctx, 0, 0, L, 0, [[0, darken(o.color, 0.1)], [0.5, o.color], [1, lighten(o.color, 0.12)]]);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(L * 0.18, b - W * 1.18, L * 0.66, b - W * 1.22, L, b * 0.2);
    ctx.bezierCurveTo(L * 0.66, b + W * 1.22, L * 0.18, b + W * 1.18, 0, 0);
    ctx.fill();
    ctx.fillStyle = o.shade ?? darken(o.color, 0.12);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    mid(ctx, false);
    ctx.bezierCurveTo(L * 0.66, b + W * 1.22, L * 0.18, b + W * 1.18, 0, 0);
    ctx.fill();
    ctx.strokeStyle = o.vein ?? alpha(lighten(o.color, 0.45), 0.7);
    ctx.lineWidth = Math.max(0.6, width * 0.045);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-L * 0.04, 0);
    mid(ctx, false);
    ctx.stroke();
  });
}

export interface Curve {
  x0: number;
  y0: number;
  /** Control point. */
  cx: number;
  cy: number;
  x1: number;
  y1: number;
}
export function along(c: Curve, t: number): { x: number; y: number; a: number } {
  const u = 1 - t;
  return {
    x: u * u * c.x0 + 2 * u * t * c.cx + t * t * c.x1,
    y: u * u * c.y0 + 2 * u * t * c.cy + t * t * c.y1,
    a: Math.atan2(u * (c.cy - c.y0) + t * (c.y1 - c.cy), u * (c.cx - c.x0) + t * (c.x1 - c.cx)),
  };
}
/** A stem that gets thinner towards its end. */
export function stem(ctx: Ctx, c: Curve, from: number, to: number, color: string): void {
  const n = 18;
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const p = along(c, i / n);
    const r = lerp(from, to, i / n) / 2;
    left.push([p.x + Math.sin(p.a) * r, p.y - Math.cos(p.a) * r]);
    right.push([p.x - Math.sin(p.a) * r, p.y + Math.cos(p.a) * r]);
  }
  ctx.fillStyle = color;
  ctx.beginPath();
  [...left, ...right.reverse()].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fill();
}

/** Leaves on both sides of a stem. */
export function sprig(ctx: Ctx, c: Curve, o: { leaves: number; length: number; width: number; look: LeafLook; stem: string; thick?: number; spread?: number; tip?: boolean; from?: number; seed?: number; pairs?: boolean; taper?: number }): void {
  const rnd = seeded(o.seed ?? 5);
  stem(ctx, c, o.thick ?? 4, 1.2, o.stem);
  const n = o.leaves;
  for (let i = 0; i < n; i++) {
    const t = lerp(o.from ?? 0.12, 0.97, i / Math.max(1, n - 1));
    const p = along(c, t);
    const k = lerp(1, o.taper ?? 0.6, t) * rnd.range(0.88, 1.1);
    const sides = o.pairs ? [1, -1] : [i % 2 ? 1 : -1];
    for (const s of sides) leaf(ctx, p.x, p.y, o.length * k, o.width * k, p.a + s * (o.spread ?? 0.75) * rnd.range(0.85, 1.15), { ...o.look, bend: s * -0.5, color: mix(o.look.color, i % 3 ? lighten(o.look.color, 0.1) : darken(o.look.color, 0.08), 0.6) });
  }
  if (o.tip !== false) {
    const p = along(c, 1);
    leaf(ctx, p.x, p.y, o.length * (o.taper ?? 0.6), o.width * (o.taper ?? 0.6), p.a, o.look);
  }
}

/** Round grey-green leaves in pairs. */
export function eucalyptus(ctx: Ctx, c: Curve, o: { pairs: number; size: number; color: string; stem: string; seed?: number }): void {
  const rnd = seeded(o.seed ?? 9);
  stem(ctx, c, 3.4, 1.2, o.stem);
  for (let i = 0; i < o.pairs; i++) {
    const t = lerp(0.1, 1, i / Math.max(1, o.pairs - 1));
    const p = along(c, t);
    const r = o.size * lerp(1, 0.5, t);
    for (const s of [1, -1]) {
      const a = p.a + s * rnd.range(0.8, 1.15);
      const col = mix(o.color, rnd() < 0.5 ? "#FFFFFF" : "#2F4A44", rnd.range(0.04, 0.2));
      at(ctx, p.x, p.y, { rotate: a }, () => {
        ctx.fillStyle = radial(ctx, r * 0.7, -r * 0.2, 0, r * 1.2, [[0, lighten(col, 0.22)], [1, col]]);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(r * 0.2, -r * 0.85, r * 1.5, -r * 0.8, r * 1.45, 0);
        ctx.bezierCurveTo(r * 1.5, r * 0.8, r * 0.2, r * 0.85, 0, 0);
        ctx.fill();
        ctx.strokeStyle = alpha("#FFFFFF", 0.4);
        ctx.lineWidth = r * 0.05;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(r * 1.2, 0);
        ctx.stroke();
      });
    }
  }
}

/** Plum or peach blossom with stamens. */
export function blossom(ctx: Ctx, x: number, y: number, r: number, a: number, o: { petal: string; heart: string; stamen?: string; shade?: boolean }): void {
  at(ctx, x, y, { rotate: a }, () => {
    if (o.shade !== false) shadow(ctx, "rgba(60,0,10,0.22)", r * 0.22, 0, r * 0.08);
    const petal = (i: number): void => {
      at(ctx, 0, 0, { rotate: (i * TAU) / 5 }, () => {
        ctx.fillStyle = radial(ctx, 0, -r * 0.1, 0, r * 1.02, [[0, o.heart], [0.42, mix(o.petal, o.heart, 0.28)], [1, o.petal]]);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(-r * 0.62, -r * 0.24, -r * 0.6, -r * 1.02, -r * 0.06, -r * 0.98);
        ctx.bezierCurveTo(0, -r * 0.95, 0, -r * 0.95, r * 0.06, -r * 0.98);
        ctx.bezierCurveTo(r * 0.6, -r * 1.02, r * 0.62, -r * 0.24, 0, 0);
        ctx.fill();
      });
    };
    for (let i = 0; i < 5; i++) petal(i);
    ctx.shadowColor = "transparent";
    const s = o.stamen ?? "#F6D98A";
    ctx.strokeStyle = alpha(s, 0.95);
    ctx.lineWidth = Math.max(0.7, r * 0.032);
    for (let i = 0; i < 13; i++) {
      const b = (i * TAU) / 13 + 0.2;
      const l = r * (i % 2 ? 0.5 : 0.38);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(Math.cos(b + 0.12) * l * 0.5, Math.sin(b + 0.12) * l * 0.5, Math.cos(b) * l, Math.sin(b) * l);
      ctx.stroke();
      disc(ctx, Math.cos(b) * l, Math.sin(b) * l, r * 0.045, s);
    }
    disc(ctx, 0, 0, r * 0.08, s);
  });
}
export function bud(ctx: Ctx, x: number, y: number, r: number, a: number, petal: string, cup: string): void {
  at(ctx, x, y, { rotate: a }, () => {
    ctx.fillStyle = radial(ctx, -r * 0.2, -r * 1.1, 0, r * 1.5, [[0, lighten(petal, 0.25)], [1, darken(petal, 0.06)]]);
    ctx.beginPath();
    ctx.arc(0, -r * 0.9, r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = cup;
    ctx.beginPath();
    ctx.moveTo(-r * 0.8, -r * 0.5);
    ctx.quadraticCurveTo(-r * 0.35, -r * 0.75, 0, -r * 0.35);
    ctx.quadraticCurveTo(r * 0.35, -r * 0.75, r * 0.8, -r * 0.5);
    ctx.quadraticCurveTo(r * 0.35, r * 0.25, 0, r * 0.28);
    ctx.quadraticCurveTo(-r * 0.35, r * 0.25, -r * 0.8, -r * 0.5);
    ctx.fill();
  });
}

export interface BranchPart {
  curve: Curve;
  from: number;
  to: number;
}
/** Knotty branch with blossoms at given places (`t` on part `p`). */
export function plum(ctx: Ctx, parts: readonly BranchPart[], flowers: readonly { p: number; t: number; r: number; dx?: number; dy?: number; bud?: boolean; a?: number }[], look: { wood: string; petal: string; heart: string; stamen?: string; cup?: string }): void {
  for (const b of parts) {
    stem(ctx, b.curve, b.from, b.to, look.wood);
    // Light along the upper edge and a few knots.
    scoped(ctx, () => {
      ctx.strokeStyle = alpha(lighten(look.wood, 0.3), 0.55);
      ctx.lineWidth = Math.max(0.8, b.from * 0.12);
      ctx.beginPath();
      for (let i = 0; i <= 12; i++) {
        const p = along(b.curve, i / 12);
        const r = lerp(b.from, b.to, i / 12) * 0.28;
        const x = p.x + Math.sin(p.a) * r;
        const y = p.y - Math.cos(p.a) * r;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    });
  }
  const spot = (f: { p: number; t: number; dx?: number; dy?: number }): { x: number; y: number; a: number } => {
    const p = along((parts[f.p] as BranchPart).curve, f.t);
    return { x: p.x + (f.dx ?? 0), y: p.y + (f.dy ?? 0), a: p.a };
  };
  flowers.forEach((f, i) => {
    const s = spot(f);
    if (f.dx || f.dy) {
      const p = along((parts[f.p] as BranchPart).curve, f.t);
      stem(ctx, { x0: p.x, y0: p.y, cx: (p.x + s.x) / 2, cy: (p.y + s.y) / 2, x1: s.x, y1: s.y }, 4, 2.4, look.wood);
    }
    if (f.bud) bud(ctx, s.x, s.y, f.r, f.a ?? s.a + Math.PI / 2 + (i % 2 ? 0.5 : -0.4), look.petal, look.cup ?? darken(look.wood, 0.1));
  });
  flowers.forEach((f, i) => {
    if (f.bud) return;
    const s = spot(f);
    blossom(ctx, s.x, s.y, f.r, f.a ?? i * 1.7, { petal: look.petal, heart: look.heart, ...(look.stamen ? { stamen: look.stamen } : {}) });
  });
}

/** A full flower of many petals seen from above: rose, peony or ranunculus, by colour. */
export function rose(ctx: Ctx, x: number, y: number, r: number, color: string, o: { a?: number; heart?: string; rings?: number; shade?: string } = {}): void {
  const rings = o.rings ?? 6;
  const heart = o.heart ?? darken(color, 0.24);
  at(ctx, x, y, { rotate: o.a ?? 0.3 }, () => {
    scoped(ctx, () => {
      shadow(ctx, o.shade ?? "rgba(60,20,30,0.25)", r * 0.24, 0, r * 0.08);
      disc(ctx, 0, 0, r * 0.86, color);
    });
    for (let k = 0; k < rings; k++) {
      const t = k / (rings - 1);
      const R = r * lerp(1, 0.2, t ** 0.92);
      const n = Math.max(3, Math.round(lerp(7, 3, t)));
      const inner = mix(color, heart, t * 0.85);
      for (let i = 0; i < n; i++) {
        at(ctx, 0, 0, { rotate: (i * TAU) / n + k * 0.62 }, () => {
          const half = (Math.PI / n) * 1.28;
          const reach = R * (i % 2 ? 1 : 0.95);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(-half) * reach * 0.8, Math.sin(-half) * reach * 0.8);
          ctx.bezierCurveTo(Math.cos(-half * 0.8) * reach * 1.08, Math.sin(-half * 0.8) * reach * 1.08, Math.cos(-half * 0.3) * reach * 1.06, Math.sin(-half * 0.3) * reach * 1.06, reach, 0);
          ctx.bezierCurveTo(Math.cos(half * 0.3) * reach * 1.06, Math.sin(half * 0.3) * reach * 1.06, Math.cos(half * 0.8) * reach * 1.08, Math.sin(half * 0.8) * reach * 1.08, Math.cos(half) * reach * 0.8, Math.sin(half) * reach * 0.8);
          ctx.closePath();
          ctx.fillStyle = radial(ctx, 0, 0, reach * 0.25, reach * 1.04, [[0, darken(inner, 0.16)], [0.62, inner], [0.93, lighten(inner, 0.2)], [1, lighten(inner, 0.42)]]);
          ctx.fill();
        });
      }
    }
    disc(ctx, 0, 0, r * 0.07, darken(heart, 0.12));
  });
}

/** Carnation from the side, slightly from above: ruffled petals over a green cup. */
export function carnation(ctx: Ctx, x: number, y: number, r: number, a: number, color: string, o: { cup?: string } = {}): void {
  const rnd = seeded(Math.round(x * 7 + y * 13 + r));
  at(ctx, x, y, { rotate: a }, () => {
    const green = o.cup ?? "#7F9A74";
    ctx.fillStyle = linear(ctx, -r * 0.3, 0, r * 0.3, 0, [[0, lighten(green, 0.12)], [1, darken(green, 0.16)]]);
    ctx.beginPath();
    ctx.moveTo(-r * 0.34, r * 0.32);
    ctx.quadraticCurveTo(-r * 0.26, r * 1.02, -r * 0.09, r * 1.08);
    ctx.lineTo(r * 0.09, r * 1.08);
    ctx.quadraticCurveTo(r * 0.26, r * 1.02, r * 0.34, r * 0.32);
    ctx.closePath();
    ctx.fill();
    // Fans of ruffled petals, the ones behind first.
    const fan = (cx: number, cy: number, R: number, from: number, to: number, base: string): void => {
      const teeth = Math.max(5, Math.round(((to - from) * R) / (r * 0.17)));
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let i = 0; i <= teeth * 2; i++) {
        const b = lerp(from, to, i / (teeth * 2));
        const d = R * (i % 2 ? 1 : 0.9) * rnd.range(0.965, 1.035);
        ctx.lineTo(cx + Math.cos(b) * d, cy + Math.sin(b) * d);
      }
      ctx.closePath();
      ctx.fillStyle = radial(ctx, cx, cy, R * 0.12, R, [[0, darken(base, 0.24)], [0.6, base], [0.9, lighten(base, 0.18)], [1, lighten(base, 0.36)]]);
      ctx.fill();
      ctx.strokeStyle = alpha(darken(base, 0.3), 0.18);
      ctx.lineWidth = r * 0.02;
      ctx.beginPath();
      for (let i = 1; i < teeth; i++) {
        const b = lerp(from, to, i / teeth);
        ctx.moveTo(cx + Math.cos(b) * R * 0.45, cy + Math.sin(b) * R * 0.45);
        ctx.lineTo(cx + Math.cos(b) * R * 0.86, cy + Math.sin(b) * R * 0.86);
      }
      ctx.stroke();
    };
    scoped(ctx, () => {
      shadow(ctx, "rgba(70,20,30,0.24)", r * 0.2, 0, r * 0.07);
      fan(0, r * 0.42, r * 1.32, -Math.PI * 0.94, -Math.PI * 0.06, darken(color, 0.05));
    });
    fan(-r * 0.3, r * 0.42, r * 1.06, -Math.PI * 1.02, -Math.PI * 0.4, color);
    fan(r * 0.3, r * 0.42, r * 1.06, -Math.PI * 0.6, Math.PI * 0.02, color);
    fan(0, r * 0.44, r * 1.02, -Math.PI * 0.84, -Math.PI * 0.16, lighten(color, 0.05));
    fan(-r * 0.2, r * 0.46, r * 0.74, -Math.PI * 0.98, -Math.PI * 0.3, lighten(color, 0.02));
    fan(r * 0.2, r * 0.46, r * 0.74, -Math.PI * 0.7, -Math.PI * 0.02, lighten(color, 0.02));
    fan(0, r * 0.48, r * 0.6, -Math.PI * 0.9, -Math.PI * 0.1, lighten(color, 0.1));
  });
}

/** Osmanthus: small four-petalled flowers in a cluster. */
export function osmanthus(ctx: Ctx, x: number, y: number, s: number, seed: number, color = "#F4C04E"): void {
  const rnd = seeded(seed);
  for (let i = 0; i < 9; i++) {
    const a = rnd() * TAU;
    const d = s * Math.sqrt(rnd()) * 1.05;
    const r = s * rnd.range(0.26, 0.4);
    at(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8, { rotate: rnd() * TAU }, () => {
      const c = mix(color, rnd() < 0.5 ? "#FFE9A8" : "#E08A2C", rnd.range(0.05, 0.45));
      for (let p = 0; p < 4; p++) {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.ellipse(Math.cos((p * TAU) / 4) * r * 0.55, Math.sin((p * TAU) / 4) * r * 0.55, r * 0.5, r * 0.4, (p * TAU) / 4, 0, TAU);
        ctx.fill();
      }
      disc(ctx, 0, 0, r * 0.2, "#D8761E");
    });
  }
}

/** Sprays of tiny flowers or berries on thin stems. */
export function spray(ctx: Ctx, x: number, y: number, a: number, length: number, o: { color: string; stem: string; dots?: number; dot?: number; seed?: number }): void {
  const rnd = seeded(o.seed ?? 3);
  at(ctx, x, y, { rotate: a }, () => {
    ctx.strokeStyle = o.stem;
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1, length * 0.011);
    const tips: [number, number][] = [];
    const n = o.dots ?? 9;
    for (let i = 0; i < n; i++) {
      const from = length * rnd.range(0.25, 0.6);
      const ang = (i / (n - 1) - 0.5) * 1.25 + rnd.range(-0.08, 0.08);
      const l = length * rnd.range(0.72, 1.02);
      const tx = Math.cos(ang) * l;
      const ty = Math.sin(ang) * l * 0.8;
      ctx.beginPath();
      ctx.moveTo(from * 0.6, 0);
      ctx.quadraticCurveTo(from, ty * 0.25, tx, ty);
      ctx.stroke();
      tips.push([tx, ty]);
    }
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(length * 0.4, 0);
    ctx.stroke();
    const d = o.dot ?? length * 0.05;
    for (const [tx, ty] of tips) {
      const s = d * rnd.range(0.7, 1.15);
      disc(ctx, tx, ty, s, o.color);
      disc(ctx, tx - s * 0.25, ty - s * 0.3, s * 0.35, alpha("#FFFFFF", 0.55));
    }
  });
}
