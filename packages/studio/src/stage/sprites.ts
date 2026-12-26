/**
 * Pictures of single layers. While the page is zoomed or a layer dragged, frames are put together
 * from these instead of painting text and ink again and again.
 */
import { context, dropCanvas, makeCanvas, type Canvas } from "../paint/canvas.ts";
import { intersect, type Rect } from "../paint/geometry.ts";
import { layerBounds, planesOf, type PaintEnv, type Plane } from "../paint/layers.ts";
import type { Layer, LayerId, MarginLayer } from "../types.ts";

export interface Sprite {
  /** Device px per page unit it was painted at. */
  k: number;
  /** Top left corner in its own pixels, from the page's corner. */
  x: number;
  y: number;
  w: number;
  h: number;
  planes: { c: Canvas; op: Plane["op"] }[];
}
interface Entry extends Sprite {
  layer: Layer;
  /** What else it depends on: the picture of an image, the values of a page title. */
  with: unknown;
  used: number;
}

const FAR: Rect = { x: -1e5, y: -1e5, w: 2e5, h: 2e5 };

/** Paint a layer's planes on canvases of their own; `area` cuts them to a part of the page. */
export function makeSprite(l: Layer, k: number, env: PaintEnv, area: Rect | null = null): Sprite | null {
  const all = layerBounds(l, env);
  const b = all && area ? intersect(all, area) : all;
  if (!b) return null;
  const x = Math.floor(b.x * k);
  const y = Math.floor(b.y * k);
  const w = Math.ceil((b.x + b.w) * k) - x;
  const h = Math.ceil((b.y + b.h) * k) - y;
  const planes = planesOf(l, { ...env, scale: k, visible: area ?? FAR }).map((p) => {
    const c = makeCanvas(w, h);
    const g = context(c);
    g.setTransform(k, 0, 0, k, -x, -y);
    p.paint(g);
    return { c, op: p.op };
  });
  return { k, x, y, w, h, planes };
}

export function dropSprite(s: Sprite | null | undefined): void {
  for (const p of s?.planes ?? []) dropCanvas(p.c);
}

export class Sprites {
  private readonly map = new Map<LayerId, Entry>();
  private clock = 0;
  /** Largest sprite and all together, in pixels. */
  cap = 3e6;
  budget = 12e6;

  private static depends(l: Layer, env: PaintEnv): unknown {
    if (l.kind === "image") return env.assets[l.asset];
    if (l.kind === "margin") return `${env.onEdge(l as MarginLayer)} ${JSON.stringify(env.page)}`;
    return null;
  }

  /** Does the whole layer fit into a sprite at this scale? */
  fits(l: Layer, k: number, env: PaintEnv): boolean {
    const b = layerBounds(l, env);
    return b === null || b.w * b.h * k * k <= this.cap;
  }

  /** The sprite if there is one for exactly this layer; at any scale unless `k` is given. */
  peek(l: Layer, env: PaintEnv, k?: number): Sprite | null {
    const e = this.map.get(l.id);
    if (!e || e.layer !== l || e.with !== Sprites.depends(l, env) || (k !== undefined && Math.abs(e.k / k - 1) > 1e-9)) return null;
    e.used = ++this.clock;
    return e;
  }

  /** The sprite at scale `k`, smaller when it would be too large. */
  get(l: Layer, k: number, env: PaintEnv): Sprite | null {
    const b = layerBounds(l, env);
    if (!b) return null;
    const fit = Math.min(k, Math.sqrt(this.cap / Math.max(1, b.w * b.h)));
    const old = this.peek(l, env, fit);
    if (old) return old;
    dropSprite(this.map.get(l.id));
    this.map.delete(l.id);
    const s = makeSprite(l, fit, env);
    if (!s) return null;
    const e: Entry = { ...s, layer: l, with: Sprites.depends(l, env), used: ++this.clock };
    this.map.set(l.id, e);
    this.trim();
    return e;
  }

  private trim(): void {
    let sum = 0;
    const by = [...this.map.entries()].sort((a, b) => b[1].used - a[1].used);
    for (const [id, e] of by) {
      sum += e.w * e.h * Math.max(1, e.planes.length);
      // Never the one just made.
      if (sum > this.budget && e.used !== this.clock) {
        dropSprite(e);
        this.map.delete(id);
      }
    }
  }

  /** Forget layers that are gone. */
  keep(ids: ReadonlySet<LayerId>): void {
    for (const [id, e] of this.map) {
      if (ids.has(id)) continue;
      dropSprite(e);
      this.map.delete(id);
    }
  }

  clear(): void {
    for (const e of this.map.values()) dropSprite(e);
    this.map.clear();
  }
}
