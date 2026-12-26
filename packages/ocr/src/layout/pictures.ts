/** Stamps (coloured rings and frames) and figures (ink that no text and no printed line explains). */
import type { Bounds, FigureBlock, Rgb, StampBlock } from "../types.ts";
import type { Item } from "./items.ts";
import { type Analysis, paperAt } from "./pixels.ts";
import type { Rules } from "./rules.ts";

export interface Stamp {
  box: Bounds;
  color: Rgb;
  shape: StampBlock["shape"];
}

export interface Figure {
  box: Bounds;
  kind: FigureBlock["kind"];
}

interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  tiles: number;
}

/** Groups of set tiles; tiles up to `gap` apart belong together. `seen`: gets the number of the group of each tile, from 1. */
function regions(on: Uint8Array, w: number, h: number, gap: number, seen = new Uint16Array(on.length)): Region[] {
  const out: Region[] = [];
  const stack: number[] = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || seen[i]) continue;
    const r: Region = { x0: w, y0: h, x1: 0, y1: 0, tiles: 0 };
    const n = Math.min(out.length + 1, 0xffff);
    seen[i] = n;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      r.x0 = Math.min(r.x0, x);
      r.x1 = Math.max(r.x1, x + 1);
      r.y0 = Math.min(r.y0, y);
      r.y1 = Math.max(r.y1, y + 1);
      r.tiles++;
      for (let v = Math.max(0, y - gap); v <= Math.min(h - 1, y + gap); v++) for (let u = Math.max(0, x - gap); u <= Math.min(w - 1, x + gap); u++) {
        const q = v * w + u;
        if (on[q] && !seen[q]) {
          seen[q] = n;
          stack.push(q);
        }
      }
    }
    out.push(r);
  }
  return out;
}

/** 1 = red to purple, 2 = blue: the colours of stamp ink. 3 = any other colour. `least`: from which difference of the channels on it is a colour. */
function inkClass(r: number, g: number, b: number, least: number): number {
  const max = r > g ? (r > b ? r : b) : g > b ? g : b;
  const min = r < g ? (r < b ? r : b) : g < b ? g : b;
  const c = max - min;
  if (c < least || c < 0.0048 * least * max) return 0;
  if (max === r && g - min < 0.42 * c && b - min < 0.75 * c) return 1;
  if (max === b && g - min < 0.75 * c) return 2;
  return 3;
}

const T = 4;
/** The palest ink that a stamp leaves where it was hardly pressed on. */
const FAINT = 24;

/** Finds stamps and wipes them from the grey picture, so that their outline is not taken for table borders. `em` in frame px. */
export function takeStamps(a: Analysis, em: number): Stamp[] {
  const { rgba, colorWidth: cw, colorHeight: ch } = a;
  const classes = new Uint8Array(cw * ch);
  const bright = new Uint8Array(cw * ch);
  const faint = new Uint8Array(cw * ch);
  let any = 0;
  for (let i = 0, p = 0; i < classes.length; i++, p += 4) {
    const r = rgba[p]!;
    const g = rgba[p + 1]!;
    const b = rgba[p + 2]!;
    if (!(faint[i] = inkClass(r, g, b, FAINT))) continue;
    const c = inkClass(r, g, b, 42);
    if (!c) continue;
    any++;
    classes[i] = c;
    const max = Math.max(r, g, b);
    if (max > 158 && max - Math.min(r, g, b) > 84) bright[i] = c;
  }
  if (any < 60) return [];
  const out: Stamp[] = [];
  // Forms are often printed in dark red themselves: then only the brighter ink shows the seal. And a seal
  // that was not pressed evenly is a ring with gaps, of which some parts are hardly there.
  for (const [map, gap] of [[classes, 1], [bright, 1], [faint, 3]] as const) for (const kind of [1, 2]) {
    for (const s of stampsOf(a, map, classes, kind, em, gap)) {
      out.push(s);
      const [x0, y0, x1, y1] = s.box.map((v) => Math.round((v * a.k) / 2)) as Bounds;
      for (let y = y0; y < Math.min(ch, y1); y++) for (let x = x0, i = y * cw + x; x < Math.min(cw, x1); x++, i++) {
        if (map[i] === kind) bright[i] = 0;
        if (faint[i] === kind) faint[i] = 0;
      }
    }
  }
  return out;
}

function stampsOf(a: Analysis, map: Uint8Array, classes: Uint8Array, kind: number, em: number, gap: number): Stamp[] {
  const { rgba, colorWidth: cw, colorHeight: ch } = a;
  const tw = Math.ceil(cw / T);
  const th = Math.ceil(ch / T);
  const size = (em * a.k) / 2 / T; // em in tiles
  const out: Stamp[] = [];
  const count = new Uint8Array(tw * th);
  for (let y = 0; y < ch; y++) for (let x = 0, o = y * cw, t = Math.floor(y / T) * tw; x < cw; x++) if (map[o + x] === kind) count[t + Math.floor(x / T)]!++;
  const on = count.map((v) => (v >= 2 ? 1 : 0));
  for (const r of regions(on, tw, th, gap)) {
    const w = r.x1 - r.x0;
    const h = r.y1 - r.y0;
    if (Math.min(w, h) < 1.6 * size || Math.max(w, h) < 3.2 * size || w * h > 0.2 * tw * th) continue;
    const b = tight(map, cw, ch, kind, r);
    // The stamp before it may have taken all of its ink.
    if (b[2] - b[0] < 3 * T || b[3] - b[1] < 3 * T) continue;
    const shape = shapeOf(map, cw, kind, b);
    if (!shape || (Math.min(w, h) < 3 * size && shape !== "rect")) continue;
    // Photos have many colours, a stamp has one.
    let own = 0;
    let other = 0;
    let strong = 0;
    const sum = [0, 0, 0];
    for (let y = b[1]; y < b[3]; y++) for (let x = b[0]; x < b[2]; x++) {
      const i = y * cw + x;
      if (map[i] === kind) {
        own++;
        const [R, G, B] = [rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!];
        if (Math.max(R, G, B) - Math.min(R, G, B) > 80) {
          strong++;
          sum[0]! += R;
          sum[1]! += G;
          sum[2]! += B;
        }
      } else if (classes[i] && classes[i] !== kind) other++;
    }
    const area = (b[2] - b[0]) * (b[3] - b[1]);
    // Only the square seals of persons may be a block of ink with white letters in it: a finger is an oval, the bars of a chart are blocks.
    if (other > 0.35 * own || own < 0.02 * area || own > (shape === "rect" && gap === 1 ? 0.75 : 0.5) * area) continue;
    const color = (strong ? sum.map((v) => Math.round(v / strong)) : kind === 1 ? [200, 40, 40] : [40, 60, 180]) as Rgb;
    const f = 2 / a.k;
    out.push({ box: [b[0] * f, b[1] * f, b[2] * f, b[3] * f], color, shape });
    wipe(a, map, kind, b);
  }
  return out;
}

function tight(classes: Uint8Array, cw: number, ch: number, kind: number, r: Region): Bounds {
  const [X0, Y0, X1, Y1] = [r.x0 * T, r.y0 * T, Math.min(cw, r.x1 * T), Math.min(ch, r.y1 * T)];
  let [x0, y0, x1, y1] = [X1, Y1, X0, Y0];
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) if (classes[y * cw + x] === kind) {
    if (x < x0) x0 = x;
    if (x >= x1) x1 = x + 1;
    if (y < y0) y0 = y;
    if (y >= y1) y1 = y + 1;
  }
  return [x0, y0, x1, y1];
}

/** Ink along the edge: around an ellipse, or along the four sides. */
function shapeOf(classes: Uint8Array, cw: number, kind: number, [x0, y0, x1, y1]: Bounds): Stamp["shape"] | null {
  const w = x1 - x0;
  const h = y1 - y0;
  const aspect = w / h;
  if (aspect > 0.45 && aspect < 2.4) {
    const N = 72;
    let hits = 0;
    for (let i = 0; i < N; i++) {
      const c = Math.cos((2 * Math.PI * i) / N);
      const s = Math.sin((2 * Math.PI * i) / N);
      for (let f = 1; f > 0.84; f -= 0.6 / Math.min(w, h)) {
        const x = Math.min(x1 - 1, Math.max(x0, Math.floor((x0 + x1) / 2 + (c * f * w) / 2)));
        const y = Math.min(y1 - 1, Math.max(y0, Math.floor((y0 + y1) / 2 + (s * f * h) / 2)));
        if (classes[y * cw + x] === kind) {
          hits++;
          break;
        }
      }
    }
    if (hits > 0.72 * N && !corners()) return aspect > 1.18 || aspect < 0.85 ? "oval" : "round";
  }
  const depth = Math.max(2, Math.round(0.1 * Math.min(w, h)));
  /** Share of a side that has ink within `depth` of the edge. */
  const side = (length: number, at: (i: number, d: number) => number): number => {
    let hits = 0;
    for (let i = 0; i < length; i++) for (let d = 0; d < depth; d++) if (classes[at(i, d)] === kind) {
      hits++;
      break;
    }
    return hits / length;
  };
  const sides = [
    side(w, (i, d) => (y0 + d) * cw + x0 + i),
    side(w, (i, d) => (y1 - 1 - d) * cw + x0 + i),
    side(h, (i, d) => (y0 + i) * cw + x0 + d),
    side(h, (i, d) => (y0 + i) * cw + x1 - 1 - d),
  ];
  // The end of a table row has three sides as well; a worn stamp still shows something of the fourth.
  return sides.filter((v) => v > 0.7).length >= 3 && Math.min(...sides) > 0.3 && aspect < 6 && aspect > 0.16 ? "rect" : null;

  /** A frame has ink in its corners, a ring does not. */
  function corners(): boolean {
    const n = Math.max(2, Math.round(0.07 * Math.min(w, h)));
    let hits = 0;
    for (const [cx, cy] of [[x0, y0], [x1 - n, y0], [x0, y1 - n], [x1 - n, y1 - n]] as const) {
      let on = 0;
      for (let y = cy; y < cy + n; y++) for (let x = cx; x < cx + n; x++) if (classes[y * cw + x] === kind) on++;
      if (on > 0.15 * n * n) hits++;
    }
    return hits >= 3;
  }
}

function wipe(a: Analysis, classes: Uint8Array, kind: number, [x0, y0, x1, y1]: Bounds): void {
  const { gray, width, height, colorWidth: cw } = a;
  const pad = 2;
  for (let y = Math.max(0, (y0 - pad) * 2); y < Math.min(height, (y1 + pad) * 2); y++) {
    for (let x = Math.max(0, (x0 - pad) * 2); x < Math.min(width, (x1 + pad) * 2); x++) {
      const c = (y >> 1) * cw + (x >> 1);
      // Soft edges of the ink are lighter than the threshold; dark print next to it stays.
      if (classes[c] === kind || ((classes[c - 1] === kind || classes[c + 1] === kind || classes[c - cw] === kind || classes[c + cw] === kind) && gray[y * width + x]! > 110)) gray[y * width + x] = paperAt(a, x, y);
    }
  }
}

const F = 8;

/** Pictures, charts, codes and signatures. `lines`: borders of tables, `unread`: text nobody reads, which are explained already. */
export function findFigures(a: Analysis, items: readonly Item[], lines: Rules, em: number, unread: readonly Bounds[] = []): Figure[] {
  const { gray, width: w, height: h, k } = a;
  const known = new Uint8Array(w * h);
  const paint = (x0: number, y0: number, x1: number, y1: number) => {
    const a0 = Math.max(0, Math.floor(x0));
    const a1 = Math.min(w, Math.ceil(x1));
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++) known.fill(1, y * w + a0, y * w + Math.max(a0, a1));
  };
  for (const i of items) {
    const m = 0.12 * i.size;
    paint((Math.min(i.left, i.x0) - m) * k, (Math.min(i.top, i.y0) - m) * k, (Math.max(i.right, i.x1) + m) * k, (Math.max(i.bottom, i.y1) + m) * k);
  }
  for (const [x0, y0, x1, y1] of unread) paint(x0 * k - 3, y0 * k - 3, x1 * k + 3, y1 * k + 3);
  for (const l of lines.h) paint(l.from * k - 3, l.at * k - l.width * k - 3, l.to * k + 3, l.at * k + l.width * k + 3);
  for (const l of lines.v) paint(l.at * k - l.width * k - 3, l.from * k - 3, l.at * k + l.width * k + 3, l.to * k + 3);
  const tw = Math.ceil(w / F);
  const th = Math.ceil(h / F);
  // Under a dark picture the paper around it counts, not the brightest spot inside.
  const sorted = Uint8Array.from(a.paper).sort();
  const page = sorted[sorted.length >> 1]!;
  const on = new Uint8Array(tw * th);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    const limit = 0.8 * Math.max(paperAt(a, tx * F + F / 2, ty * F + F / 2), 0.88 * page);
    let dark = 0;
    const y1 = Math.min(h, (ty + 1) * F);
    const x1 = Math.min(w, (tx + 1) * F);
    for (let y = ty * F; y < y1; y++) for (let x = tx * F, o = y * w + x; x < x1; x++, o++) if (!known[o] && gray[o]! < limit) dark++;
    if (dark >= 5) on[ty * tw + tx] = 1;
  }
  const size = (em * k) / F;
  const group = new Uint16Array(on.length);
  /** The table under the paper, on a photo that was not cut out: around most of the text, but no text stands on it. */
  const isAround = (r: Region, n: number): boolean => {
    let [within, on] = [0, 0];
    for (const i of items) {
      const [x0, y0, x1, y1] = [i.x0, i.y0, i.x1, i.y1].map((v) => (v * k) / F) as Bounds;
      const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
      if (cx < r.x0 || cx > r.x1 || cy < r.y0 || cy > r.y1) continue;
      within++;
      const beside = [[x0 - size / 2 - 1, cy], [x1 + size / 2 + 1, cy], [cx, y0 - size / 2 - 1], [cx, y1 + size / 2 + 1]] as const;
      if (beside.filter(([x, y]) => x >= 0 && y >= 0 && x < tw && y < th && group[Math.floor(y) * tw + Math.floor(x)] === n).length > 1) on++;
    }
    return within > 0.5 * items.length && on < 0.2 * within;
  };
  let boxes = regions(on, tw, th, 2, group).filter((r, i) => {
    const rw = r.x1 - r.x0;
    const rh = r.y1 - r.y0;
    // Shadows and the edge of the paper run along the border of the page.
    const border = r.x0 === 0 || r.y0 === 0 || r.x1 === tw || r.y1 === th;
    if (border && (Math.min(rw, rh) < 3 * size || r.tiles < 0.35 * rw * rh || isAround(r, i + 1))) return false;
    return Math.min(rw, rh) >= 1.9 * size && rw * rh >= 9 * size * size && r.tiles >= Math.max(4, 0.06 * rw * rh);
  });
  // Parts of one picture.
  for (let again = true; again; ) {
    again = false;
    boxes = boxes.reduce<Region[]>((list, r) => {
      const m = list.find((o) => r.x0 <= o.x1 + size && r.x1 >= o.x0 - size && r.y0 <= o.y1 + size && r.y1 >= o.y0 - size);
      if (!m) return [...list, { ...r }];
      Object.assign(m, { x0: Math.min(m.x0, r.x0), y0: Math.min(m.y0, r.y0), x1: Math.max(m.x1, r.x1), y1: Math.max(m.y1, r.y1), tiles: m.tiles + r.tiles });
      again = true;
      return list;
    }, []);
  }
  return boxes.flatMap((r): Figure[] => {
    const box: Bounds = [(r.x0 * F) / k, (r.y0 * F) / k, (Math.min(w, r.x1 * F)) / k, (Math.min(h, r.y1 * F)) / k];
    const area = (box[2] - box[0]) * (box[3] - box[1]);
    let text = 0;
    for (const i of items) text += Math.max(0, Math.min(box[2], i.x1) - Math.max(box[0], i.x0)) * Math.max(0, Math.min(box[3], i.y1) - Math.max(box[1], i.y0));
    // A frame around text, or marks between its lines.
    if (text > 0.4 * area || isBand(a, r, known)) return [];
    return [{ box, kind: isCode(a, r) ? "code" : isSignature(items, box, em) ? "signature" : "picture" }];
  });
}

/** One even colour behind text: a title row or a coloured box. */
function isBand(a: Analysis, r: Region, known: Uint8Array): boolean {
  const { gray, width: w } = a;
  const bins = new Uint32Array(34);
  let n = 0;
  let dark = 0;
  for (let y = r.y0 * F; y < Math.min(a.height, r.y1 * F); y += 2) for (let x = r.x0 * F, o = y * w + x; x < Math.min(w, r.x1 * F); x += 2, o += 2) {
    if (known[o]) continue;
    n++;
    // The region is a little larger than the band: the paper around it does not count.
    if (gray[o]! > 0.85 * paperAt(a, r.x0 * F, r.y0 * F)) continue;
    bins[gray[o]! >> 3]!++;
    dark++;
  }
  let most = 0;
  for (let k = 1; k < 33; k++) most = Math.max(most, bins[k - 1]! + bins[k]! + bins[k + 1]!);
  return dark > 0.5 * n && most > 0.72 * dark;
}

/** QR and bar codes: evenly spread black and white with many edges. */
function isCode(a: Analysis, r: Region): boolean {
  const { gray, width: w } = a;
  const [x0, y0, x1, y1] = [r.x0 * F, r.y0 * F, Math.min(w, r.x1 * F), Math.min(a.height, r.y1 * F)];
  let dark = 0;
  let edges = 0;
  let mid = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 2) {
    let last = false;
    for (let x = x0; x < x1; x++) {
      const v = gray[y * w + x]!;
      const d = v < 128;
      n++;
      if (d) dark++;
      if (v > 70 && v < 190) mid++;
      if (d !== last) edges++;
      last = d;
    }
  }
  const aspect = (x1 - x0) / (y1 - y0);
  const share = dark / n;
  return share > 0.3 && share < 0.65 && mid < 0.45 * n && edges / n > 0.07 && ((aspect > 0.8 && aspect < 1.25) || aspect > 1.8);
}

const SIGN = /签字|签名|签章|簽名|簽章|簽字|署名|サイン|signature|signed|unterschrift|firma\b/i;
const isSignature = (items: readonly Item[], b: Bounds, em: number): boolean =>
  b[3] - b[1] < 7 * em && items.some((i) => SIGN.test(i.text) && i.x0 < b[2] + 2 * em && i.x1 > b[0] - 12 * em && i.y0 < b[3] + 3 * em && i.y1 > b[1] - 5 * em);
