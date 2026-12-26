/** The copy that is passed on: the page with its numbered places, and below it what they mean and what they don't. */
import type { Box } from "@freedomscan/schema";
import { badge, CAPTION_FONT, DIM, INK, withFoot, wrapped, writing } from "./caption.ts";
import { TONE } from "./tamper.ts";
import type { Spot } from "./tamperReport.ts";

export interface MarkedRow {
  /** With the number of a place. */
  n?: number;
  strong?: boolean;
  text: string;
  more?: string;
}

const tone = (strong: boolean | undefined) => (strong ? TONE.strong : TONE.weak);

export function markedPage(page: HTMLCanvasElement, spots: readonly Pick<Spot, "n" | "box" | "twin" | "strong">[], words: { title: string; rows: readonly MarkedRow[]; foot: readonly string[] }): HTMLCanvasElement {
  const { width: W, height: H } = page;
  const u = Math.min(W, H) / 100;
  const pad = u * 4.5;
  const [big, text, small] = [u * 4.6, u * 2.9, u * 2.4];
  const m = writing();
  const lines = (weight: number, size: number, s: string, width: number) => {
    m.font = `${weight} ${size}px ${CAPTION_FONT}`;
    return wrapped(m, s, width);
  };
  const indent = words.rows.some((r) => r.n !== undefined) ? text * 2 : 0;
  const title = lines(700, big, words.title, W - 2 * pad);
  const rows = words.rows.map((r) => ({ ...r, head: lines(600, text, r.text, W - 2 * pad - indent), body: r.more ? lines(400, small, r.more, W - 2 * pad - indent) : [] }));
  const foot = words.foot.flatMap((f) => lines(400, small, f, W - 2 * pad));
  const high = rows.reduce((sum, r) => sum + r.head.length * text * 1.4 + r.body.length * small * 1.45 + text * 0.75, 0);
  const g = withFoot(page, pad + title.length * big * 1.3 + text * 0.6 + high + (foot.length ? small * 0.6 + foot.length * small * 1.45 : 0) + pad * 0.9);

  const gap = u * 0.7;
  const frame = (b: Box, color: string, dashed: boolean) => {
    const [x, y, w, h] = [b[0] * W - gap, b[1] * H - gap, (b[2] - b[0]) * W + 2 * gap, (b[3] - b[1]) * H + 2 * gap];
    g.beginPath();
    g.roundRect(x, y, w, h, u * 0.8);
    g.strokeStyle = "rgba(255,255,255,0.9)";
    g.lineWidth = u * 0.95;
    g.stroke();
    g.setLineDash(dashed ? [u * 1.3, u * 0.9] : []);
    g.strokeStyle = color;
    g.lineWidth = u * 0.42;
    g.stroke();
    g.setLineDash([]);
    return { x, y };
  };
  const r = u * 1.75;
  const placed = spots.map((s) => {
    if (s.twin) frame(s.twin, tone(s.strong), true);
    return { ...s, at: frame(s.box, tone(s.strong), false) };
  });
  // Numbers last, so that no frame crosses them: beside the corner, where they hide nothing, and always on the page.
  const within = (v: number, all: number) => Math.min(all - r * 1.3, Math.max(r * 1.3, v - r * 0.62));
  for (const s of placed) badge(g, s.n, within(s.at.x, W), within(s.at.y, H), r, tone(s.strong));

  let y = H + pad;
  const write = (list: readonly string[], size: number, step: number, weight: number, color: string, x: number) => {
    g.font = `${weight} ${size}px ${CAPTION_FONT}`;
    g.fillStyle = color;
    for (const l of list) {
      g.fillText(l, x, y + size * 0.98, W - pad - x);
      y += size * step;
    }
  };
  write(title, big, 1.3, 700, INK, pad);
  y += text * 0.6;
  for (const row of rows) {
    if (row.n !== undefined) badge(g, row.n, pad + text * 0.62, y + text * 0.66, text * 0.62, tone(row.strong));
    write(row.head, text, 1.4, 600, INK, pad + indent);
    write(row.body, small, 1.45, 400, DIM, pad + indent);
    y += text * 0.75;
  }
  if (foot.length) {
    y += small * 0.6;
    write(foot, small, 1.45, 400, DIM, pad);
  }
  return g.canvas;
}
