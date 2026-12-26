/**
 * Fingers that hold a page, told from everything else at its edge that has the colour of skin: a tab printed
 * in salmon, a portrait, wood beside the page.
 *
 *  - Colours are judged against the paper beside them (internal/paper.ts): as if it were white under a coloured
 *    lamp, and as if the lamp were white and the paper coloured. The paper itself never passes for skin.
 *  - A finger comes in from the edge of the page and is small against it. It lies on paper: beyond its tip there
 *    is paper, not hair or a picture. Pages with pictures or coloured fields are left alone altogether.
 *  - A finger is round: there is light and dark on it that is no straight fade, which is what light does to print.
 *    There are no letters, eyes or other small things on it.
 *
 * In doubt it is none. A portrait wiped off a page is worse than a finger left on it.
 */
import type { RgbaImage } from "../types.ts";
import { boxBlur, maxFilter, minFilter } from "./channel.ts";
import { isSkin } from "./color.ts";
import { labelComponents } from "./components.ts";
import type { PaperModel } from "./paper.ts";
import { median } from "./util.ts";

export interface SkinRegion {
  label: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Share of the page that it covers. */
  area: number;
  /** Half its thickness, in pixels. */
  half: number;
  /** (Red − blue) ÷ brightness. */
  warmth: number;
  /** How far its brightness spreads, less a straight fade: 0 for print, also in light that falls off. */
  relief: number;
  /** Brightness of its rim ÷ that of its middle; 1 when there is too little of either to tell. */
  rim: number;
  /** Share of its inside taken up by small things that are lighter or darker than what is around them. */
  detail: number;
  /** Share of its outline that lies on the sides of the box around it. */
  straight: number;
  /** Share of the outline of its inner part (the tip) with paper beyond it. */
  onPaper: number;
}

/** A page with more of it covered by solid things that are neither paper nor skin has pictures or coloured fields. */
const PICTURES = 0.05;
/** So many pixels a region is opened by: takes off strips along the edge and parts fingers that touch. */
const APART = 4;
/** So many pixels from the outline on: clear of the mixed colours there. */
const OFF_EDGE = 2;
/** Paper is looked for this far beyond the outline: past the soft edge, often in the finger's shadow. */
const BEYOND = 4;

/**
 * Whether a region is a finger; `beside`: it touches one, and the next finger of a hand hides its paper. Measured on receipts and cards that were held in a hand, on pages with drawn fingers
 * (any skin, light and paper, painted nails), and on what must stay: tabs, charts, magazine pages, portraits cut by the edge.
 */
export function isFinger(r: SkinRegion, beside = false): boolean {
  if (r.area > 0.05 || r.relief < 0.095) return false;
  // Skin is no warmer than yellow or pink paper. There it has to be round and clean.
  if (r.warmth < 0.27) return r.rim < 0.9 && r.relief <= 0.3 && r.onPaper >= 0.87 && r.detail <= 0.05 && r.straight < 0.8;
  if (r.detail > 0.1 && !(r.onPaper >= 0.95 && r.rim < 0.8)) return false; // letters, or eyes and a mouth; or a very dark rim
  if (r.straight >= 0.8 && r.rim >= 0.94) return false; // a field of the page in uneven light
  // Where its tip meets print or ends in a painted nail, it has to be plainly round.
  return r.onPaper >= (beside ? 0.7 : 0.9) || (r.onPaper >= 0.5 && r.rim < 0.92 && r.relief <= 0.3);
}

/** Those that are fingers, and what touches one and is likely to be the next. */
export function fingersAmong(regions: SkinRegion[]): SkinRegion[] {
  const sure = regions.filter((r) => isFinger(r));
  const touch = (a: SkinRegion, b: SkinRegion): boolean => Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) <= 2 * APART && Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1) <= 2 * APART;
  return regions.filter((r) => isFinger(r, sure.some((f) => touch(f, r))));
}

/** The fingers on a page (255), or null when there are none. `small`: the page reduced to a few hundred pixels. */
export function fingersOn(small: RgbaImage, page: PaperModel): Uint8Array | null {
  const { width: w, height: h } = small;
  const { seen, labels, regions } = skinAtEdge(small, page);
  if (seen.pictures > PICTURES) return null;
  const fingers = fingersAmong(regions);
  if (!fingers.length) return null;
  for (const r of fingers) {
    // Back to the full outline: what the opening took off, as far as it has the colour of skin.
    const whole = grown(labels, r, seen.skin, w, h);
    const nail = withNails(labels, whole, r.half, seen.luma, seen.tint, w, h);
    if (nail) grown(labels, nail, seen.skin, w, h);
  }
  const on = new Set(fingers.map((r) => r.label));
  const mask = new Uint8Array(labels.length);
  for (let i = 0; i < labels.length; i++) if (on.has(labels[i])) mask[i] = 255;
  return minFilter(maxFilter(mask, w, h, APART), w, h, APART); // with the narrow gaps between and in them
}

/** Whether a colour at a place of the page (which is `w` × `h` pixels large) is that of its paper there, in a shadow or not. */
export function paperOn(page: PaperModel, w: number, h: number): (x: number, y: number, r: number, g: number, b: number) => boolean {
  const paper = paperAround(page, w, h);
  const white = [0, 0, 0];
  return (x, y, r, g, b) => {
    paper(x, y, white);
    const wr = r / white[0];
    const wg = g / white[1];
    const wb = b / white[2];
    const l = 0.299 * wr + 0.587 * wg + 0.114 * wb;
    return l > 0.35 && Math.abs(wr - l) + Math.abs(wb - l) < 0.12 * l;
  };
}

/**
 * The paper at a place of the page (which is `w` × `h` pixels large): as bright as the model says, and of the colour
 * that it has all around. (Under a pale finger the model leans towards the finger, above all on a coloured page.)
 */
function paperAround(page: PaperModel, w: number, h: number): (x: number, y: number, out: number[]) => void {
  const { gw, gh } = page;
  const cell = Math.ceil(Math.max(gw, gh) / 80);
  const cw = Math.ceil(gw / cell);
  const ch = Math.ceil(gh / cell);
  const planes = [page.r, page.g, page.b];
  const luma = new Float32Array(gw * gh);
  for (let i = 0; i < luma.length; i++) luma[i] = Math.max(1, 0.299 * page.r[i] + 0.587 * page.g[i] + 0.114 * page.b[i]);
  const colour = planes.map((plane) => {
    const sum = new Float32Array(cw * ch);
    const count = new Float32Array(cw * ch);
    for (let i = 0; i < luma.length; i++) {
      const j = Math.floor(((i / gw) | 0) / cell) * cw + Math.floor((i % gw) / cell);
      sum[j] += plane[i] / luma[i];
      count[j]++;
    }
    return boxBlur(sum.map((v, j) => v / count[j]), cw, ch, 20);
  });
  return (x, y, out) => {
    const gx = Math.min(gw - 1, Math.floor(((x + 0.5) * gw) / w));
    const gy = Math.min(gh - 1, Math.floor(((y + 0.5) * gh) / h));
    const j = Math.floor(gy / cell) * cw + Math.floor(gx / cell);
    const l = luma[gy * gw + gx];
    for (let c = 0; c < 3; c++) out[c] = Math.max(1, l * colour[c][j]);
  };
}

/** (Skin can be brighter than the paper: a light hand on a grey page. Red is its brightest part.) */
function skinOnWhite(r: number, g: number, b: number): boolean {
  const k = Math.min(1, 255 / Math.max(1, r));
  return isSkin(k * r, k * g, k * b);
}

/** What every pixel looks like against the paper there. */
interface Seen {
  /** 255: as bright as the paper. */
  luma: Uint16Array;
  /** How far it is from the colour of the paper, in percent. */
  tint: Uint8Array;
  warmth: Float32Array;
  skin: Uint8Array;
  /** How much a small thing here stands out from what is around it, in percent. */
  detail: Uint8Array;
  /** Share of the page (less its skin) that solid things cover which are neither paper nor skin. Letters are too thin to count. */
  pictures: number;
}

/** Opening by a square; beyond the border there is nothing, so that strips along it go as well. */
export function opened(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const W = w + 2 * r;
  const H = h + 2 * r;
  const wide = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) wide.set(mask.subarray(y * w, (y + 1) * w), (y + r) * W + r);
  const open = maxFilter(minFilter(wide, W, H, r), W, H, r);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) out.set(open.subarray((y + r) * W + r, (y + r) * W + r + w), y * w);
  return out;
}

/** Regions with the colour of skin that come in from the border of a page and are no larger than a finger can be. */
export function skinAtEdge(small: RgbaImage, page: PaperModel): { seen: Seen; labels: Int32Array; regions: SkinRegion[] } {
  const { width: w, height: h, data: d } = small;
  const n = w * h;
  const luma = new Uint16Array(n);
  const tint = new Uint8Array(n);
  const warmth = new Float32Array(n);
  const skin = new Uint8Array(n);
  const paper = paperAround(page, w, h);
  const white = [0, 0, 0];
  for (let y = 0, i = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++, p += 4) {
      paper(x, y, white);
      const r = (255 * d[p]) / white[0];
      const g = (255 * d[p + 1]) / white[1];
      const b = (255 * d[p + 2]) / white[2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      luma[i] = Math.min(1020, l);
      tint[i] = Math.min(255, (100 * (Math.abs(r - l) + Math.abs(b - l))) / Math.max(1, l));
      warmth[i] = (r - b) / Math.max(1, l);
      if (skinOnWhite(r, g, b)) skin[i] = 1;
      else if (luma[i] < 128 || tint[i] > 12) {
        // On a coloured form under white light that is not the colour of skin: there it is the plain colour.
        const k = 255 / Math.max(white[0], white[1], white[2]);
        if (skinOnWhite(k * d[p], k * d[p + 1], k * d[p + 2])) skin[i] = 1;
      }
    }
  }
  const open = opened(skin, w, h, APART);
  const seen: Seen = { luma, tint, warmth, skin, detail: detailOf(luma, w, h), pictures: picturesOn(luma, tint, open, w, h) };
  const comps = labelComponents(open, w, h, true);
  const most = 0.42 * Math.max(w, h);
  const regions: SkinRegion[] = [];
  for (let label = 1; label <= comps.count; label++) {
    const area = comps.area[label] / n;
    const box = { label, x0: comps.minX[label], y0: comps.minY[label], x1: comps.maxX[label], y1: comps.maxY[label] };
    if (area < 0.001 || area > 0.2) continue;
    if (box.x0 > 0 && box.y0 > 0 && box.x1 < w - 1 && box.y1 < h - 1) continue;
    if (box.x1 - box.x0 >= most || box.y1 - box.y0 >= most) continue;
    regions.push({ ...box, area, ...measure(comps.labels, box, seen, w, h) });
  }
  return { seen, labels: comps.labels, regions };
}

const onPaperColour = (luma: number, tint: number): boolean => luma > 90 && tint < 12;

function picturesOn(luma: Uint16Array, tint: Uint8Array, skin: Uint8Array, w: number, h: number): number {
  const other = new Uint8Array(luma.length);
  let rest = 0;
  for (let i = 0; i < other.length; i++) {
    if (skin[i]) continue;
    rest++;
    if (!onPaperColour(luma[i], tint[i])) other[i] = 1;
  }
  let solid = 0;
  for (const v of opened(other, w, h, 2)) solid += v;
  return solid / Math.max(1, rest);
}

/** Against the closing (dark things on light) and the opening (light things on dark), whichever is more. */
function detailOf(luma: Uint16Array, w: number, h: number): Uint8Array {
  const l = Uint8Array.from(luma, (v) => Math.min(255, v));
  const closed = minFilter(maxFilter(l, w, h, 4), w, h, 4);
  const open = maxFilter(minFilter(l, w, h, 4), w, h, 4);
  return l.map((v, i) => Math.max((100 * (closed[i] - v)) / Math.max(1, closed[i]), (100 * (v - open[i])) / Math.max(1, v)));
}

type Box = Pick<SkinRegion, "label" | "x0" | "y0" | "x1" | "y1">;

/** Takes the skin right beside a region into it, a few pixels on all sides. */
function grown(labels: Int32Array, box: Box, skin: Uint8Array, w: number, h: number): Box {
  const { label } = box;
  let { x0, y0, x1, y1 } = box;
  for (let k = 0; k < 2 * APART; k++) {
    [x0, y0, x1, y1] = [Math.max(0, x0 - 1), Math.max(0, y0 - 1), Math.min(w - 1, x1 + 1), Math.min(h - 1, y1 + 1)];
    const more: number[] = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        if (labels[i] === label || !skin[i]) continue;
        const [l, r, u, d] = [x > 0 ? 1 : 0, x < w - 1 ? 1 : 0, y > 0 ? w : 0, y < h - 1 ? w : 0];
        if ([i - l, i + r, i - u, i + d, i - u - l, i - u + r, i + d - l, i + d + r].some((j) => labels[j] === label)) more.push(i);
      }
    }
    for (const i of more) labels[i] = label;
  }
  return { label, x0, y0, x1, y1 };
}

/**
 * Takes what lies on a finger into its region: light on a nail (skin all around it), and painted nails, which can
 * have any colour — a solid patch at the finger, hardly longer than the finger is thick. (Letters are too thin to
 * count, a coloured field of the page is too large.) Where they are, or null when there are none.
 */
function withNails(labels: Int32Array, box: Box, half: number, luma: Uint16Array, tint: Uint8Array, w: number, h: number): Box | null {
  const { label } = box;
  const near = Math.ceil(3 * half); // beside a wide nail there is so little skin that the region ends where the nail begins
  const x0 = Math.max(0, box.x0 - near);
  const y0 = Math.max(0, box.y0 - near);
  const W = Math.min(w - 1, box.x1 + near) - x0 + 1;
  const H = Math.min(h - 1, box.y1 + near) - y0 + 1;
  const beside = new Uint8Array(W * H);
  const solid = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y + y0) * w + x + x0;
      if (labels[i] === label) continue;
      beside[y * W + x] = 1;
      if (tint[i] > 25 || luma[i] < 130) solid[y * W + x] = 1;
    }
  }
  const around = labelComponents(beside, W, H, false);
  const within = (l: number): boolean => l > 0 && around.minX[l] > 0 && around.minY[l] > 0 && around.maxX[l] < W - 1 && around.maxY[l] < H - 1;
  const r = Math.max(1, Math.round(0.25 * half));
  const patches = maxFilter(minFilter(solid, W, H, r), W, H, r);
  for (let k = 0; k < patches.length; k++) if (within(around.labels[k])) patches[k] = 1;
  const comps = labelComponents(patches, W, H, true);
  const on = new Uint8Array(comps.count + 1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const l = comps.labels[y * W + x];
      if (!l || on[l]) continue;
      for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
        const px = x + x0 + dx;
        const py = y + y0 + dy;
        if (px >= 0 && py >= 0 && px < w && py < h && labels[py * w + px] === label) on[l] = 1;
      }
    }
  }
  for (let l = 1; l <= comps.count; l++) {
    const [ax, ay, bx, by] = [comps.minX[l], comps.minY[l], comps.maxX[l], comps.maxY[l]];
    const goesOn = ax === 0 || ay === 0 || bx === W - 1 || by === H - 1; // beyond where a nail can be
    if (goesOn || Math.max(bx - ax, by - ay) >= 4 * half || comps.area[l] > 6 * half * half) on[l] = 0;
  }
  if (!on.includes(1)) return null;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (on[comps.labels[y * W + x]]) labels[(y + y0) * w + x + x0] = label;
  return { label, x0, y0, x1: x0 + W - 1, y1: y0 + H - 1 };
}

/** The value below which a share `q` of the values lies. */
function quantile(values: number[], q: number): number {
  const v = Float64Array.from(values).sort();
  return v[Math.min(v.length - 1, Math.floor(q * v.length))];
}

/** How far values spread from a plane through them: 0 when they are even or rise steadily in some direction. */
function offPlane(xs: number[], ys: number[], vs: number[]): number {
  const n = vs.length;
  if (n < 12) return 0;
  const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / n;
  const [mx, my, mv] = [mean(xs), mean(ys), mean(vs)];
  let [xx, yy, xy, xv, yv] = [0, 0, 0, 0, 0];
  for (let k = 0; k < n; k++) {
    const x = xs[k] - mx;
    const y = ys[k] - my;
    xx += x * x;
    yy += y * y;
    xy += x * y;
    xv += x * (vs[k] - mv);
    yv += y * (vs[k] - mv);
  }
  const det = xx * yy - xy * xy;
  const a = det > 1e-6 ? (xv * yy - yv * xy) / det : 0;
  const b = det > 1e-6 ? (yv * xx - xv * xy) / det : 0;
  const rest = vs.map((v, k) => v - mv - a * (xs[k] - mx) - b * (ys[k] - my));
  return quantile(rest, 0.9) - quantile(rest, 0.1);
}

function measure(labels: Int32Array, { label, x0, y0, x1, y1 }: Box, { luma, tint, warmth, detail }: Seen, w: number, h: number): Omit<SkinRegion, keyof Box | "area"> {
  // Distance to the outline; the border of the page is none.
  const W = x1 - x0 + 3;
  const H = y1 - y0 + 3;
  const FAR = 1e6;
  const dist = new Float32Array(W * H).fill(FAR);
  const inside = (x: number, y: number): boolean => x < 0 || y < 0 || x >= w || y >= h || labels[y * w + x] === label;
  let deepest = 0; // how far in from the sides it touches
  const depth = (x: number, y: number): number => Math.min(x0 === 0 ? x : FAR, x1 === w - 1 ? w - 1 - x : FAR, y0 === 0 ? y : FAR, y1 === h - 1 ? h - 1 - y : FAR);
  // The sides of the box around it that are not the border of the page.
  const toSide = (x: number, y: number): number => Math.min(x0 === 0 ? FAR : x - x0, x1 === w - 1 ? FAR : x1 - x, y0 === 0 ? FAR : y - y0, y1 === h - 1 ? FAR : y1 - y);
  let outline = 0;
  let straight = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (labels[y * w + x] !== label) continue;
      deepest = Math.max(deepest, depth(x, y));
      if (inside(x - 1, y) && inside(x + 1, y) && inside(x, y - 1) && inside(x, y + 1)) continue;
      dist[(y - y0 + 1) * W + x - x0 + 1] = 1;
      outline++;
      if (toSide(x, y) <= 1) straight++;
    }
  }
  let half = 0; // half its thickness
  for (const way of [1, -1]) {
    for (let k = 0; k < (H - 2) * (W - 2); k++) {
      const q = way > 0 ? k : (H - 2) * (W - 2) - 1 - k;
      const x = q % (W - 2);
      const y = (q / (W - 2)) | 0;
      if (labels[(y + y0) * w + x + x0] !== label) continue;
      const i = (y + 1) * W + x + 1;
      const v = Math.min(dist[i], dist[i - way] + 1, dist[i - way * W] + 1, dist[i - way * (W + 1)] + 1.414, dist[i - way * (W - 1)] + 1.414);
      dist[i] = v;
      if (way < 0 && v < FAR) half = Math.max(half, v);
    }
  }

  // Three bands from the outline inwards. (Two fingers side by side are darkest where they meet, in the middle.)
  // They are compared at the same depth: light that fades from the tip to the edge of the page is no roundness.
  const bands = [0, 1, 2].map(() => Array.from({ length: deepest + 1 }, (): number[] => []));
  const xs: number[] = [];
  const ys: number[] = [];
  const lights: number[] = [];
  const warm: number[] = [];
  let [deep, small, tip, paper] = [0, 0, 0, 0];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (labels[i] !== label) continue;
      const v = dist[(y - y0 + 1) * W + x - x0 + 1];
      const z = depth(x, y);
      if (v > OFF_EDGE) {
        bands[v > 0.6 * half ? 2 : v > Math.max(OFF_EDGE + 1.5, 0.35 * half) ? 1 : 0][z].push(luma[i]);
        xs.push(x);
        ys.push(y);
        lights.push(luma[i]);
        warm.push(warmth[i]);
      }
      if (v > 5) {
        deep++;
        if (detail[i] > 20) small++;
      }
      if (z < 0.4 * deepest) continue;
      for (let q = 0; q < 4; q++) {
        const dx = q === 0 ? 1 : q === 1 ? -1 : 0;
        const dy = q === 2 ? 1 : q === 3 ? -1 : 0;
        if (inside(x + dx, y + dy)) continue;
        const ox = x + BEYOND * dx;
        const oy = y + BEYOND * dy;
        if (ox < 0 || oy < 0 || ox >= w || oy >= h || labels[oy * w + ox] === label) continue;
        tip++;
        if (onPaperColour(luma[oy * w + ox], tint[oy * w + ox])) paper++;
      }
    }
  }
  const against = (band: number): number => {
    let [outer, inner, n] = [0, 0, 0];
    for (let z = 0; z <= deepest; z++) {
      const k = Math.min(bands[0][z].length, bands[band][z].length);
      if (!k) continue;
      outer += k * median(bands[0][z]);
      inner += k * median(bands[band][z]);
      n += k;
    }
    return n >= 6 ? outer / inner : 1;
  };
  const middle = lights.length ? Math.max(1, median(lights)) : 1;
  return {
    half,
    warmth: warm.length ? median(warm) : 0,
    relief: offPlane(xs, ys, lights) / middle,
    rim: Math.min(against(1), against(2)),
    detail: deep ? small / deep : 0,
    straight: outline ? straight / outline : 0,
    onPaper: tip ? paper / tip : 0,
  };
}
