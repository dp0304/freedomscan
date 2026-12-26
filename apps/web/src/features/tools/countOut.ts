/** What leaves the counting tool: the photo with its numbered dots and the sums below it, a table, and one line for a message. */
import type { Mark, Place } from "../../lib/scan/count.ts";
import { CAPTION_FONT, DIM, INK, withFoot, writing } from "./caption.ts";
import { dotSize, numberSize } from "./countMarks.tsx";
import { colorOf, marksOf, shapeOf, shapePath, type Tally } from "./tally.ts";

export interface Counted {
  name: string;
  look: number;
  marks: readonly Mark[];
}

/** The kinds of a photo that there are any of. A single one that nobody has named needs no name. */
export function countedKinds(t: Tally, kindName: (n: number) => string): Counted[] {
  const kinds = t.kinds.map((k, i) => ({ given: k.name.trim(), n: i + 1, look: k.look, marks: marksOf(t, k.id) })).filter((k) => k.marks.length);
  return kinds.map(({ given, n, look, marks }) => ({ name: given || (t.kinds.length > 1 ? kindName(n) : ""), look, marks }));
}

export function countedPhoto(photo: HTMLCanvasElement, kinds: readonly Counted[], area: readonly Place[] | null, words: { total: string; foot: readonly string[] }): HTMLCanvasElement {
  const { width: W, height: H } = photo;
  const u = Math.min(W, H) / 100;
  const pad = u * 4;
  const [big, small] = [u * 5.4, u * 3.1];
  // The kinds side by side, in as many rows as they need.
  const m = writing();
  m.font = `600 ${small}px ${CAPTION_FONT}`;
  const chips = kinds.length > 1 || kinds[0]?.name ? kinds.map((k) => ({ ...k, text: `${k.name}  ${k.marks.length}` })) : [];
  let [x, row] = [pad, 0];
  const placed = chips.map((k) => {
    const w = m.measureText(k.text).width + small * 2.4;
    if (x > pad && x + w > W - pad) [x, row] = [pad, row + 1];
    const at = { ...k, x, row };
    x += w;
    return at;
  });
  const chipH = small * 1.75;
  const chipsH = chips.length ? (row + 1) * chipH : 0;
  const g = withFoot(photo, pad * 0.9 + big * 1.45 + chipsH + words.foot.length * small * 1.5 + pad * 0.7);

  if (area) {
    const line = new Path2D(`M${area.map((p) => `${p.x * W} ${p.y * W}`).join("L")}z`);
    const rest = new Path2D(`M0 0H${W}V${H}H0z`);
    rest.addPath(line);
    g.fillStyle = "rgba(16,24,40,0.45)";
    g.fill(rest, "evenodd");
    g.setLineDash([u * 1.6, u * 1.2]);
    g.lineWidth = u * 0.4;
    g.strokeStyle = "#fff";
    g.stroke(line);
    g.setLineDash([]);
  }
  for (const k of kinds) {
    const color = colorOf(k.look);
    k.marks.forEach((mark, i) => {
      const [mx, my, r] = [mark.x * W, mark.y * W, mark.r * W];
      const text = String(i + 1);
      const size = numberSize(r, text.length, u * 3);
      const line = Math.max(1.5, Math.min(u * 0.4, r * 0.16));
      const ring = new Path2D(shapePath(shapeOf(k.look), mx, my, r * 0.94));
      g.strokeStyle = "rgba(255,255,255,0.75)";
      g.lineWidth = line * 1.8;
      g.stroke(ring);
      g.strokeStyle = color;
      g.lineWidth = line;
      g.stroke(ring);
      g.fillStyle = color;
      g.globalAlpha = 0.9;
      g.fill(new Path2D(shapePath("circle", mx, my, dotSize(size, text.length))));
      g.globalAlpha = 1;
      if (size < 6) return;
      g.font = `700 ${size}px ${CAPTION_FONT}`;
      g.textAlign = "center";
      g.fillStyle = "#fff";
      g.fillText(text, mx, my + size * 0.36);
    });
  }

  g.textAlign = "left";
  let y = H + pad * 0.9;
  const write = (text: string, at: number, base: number, size: number, weight: number, color: string) => {
    g.font = `${weight} ${size}px ${CAPTION_FONT}`;
    g.fillStyle = color;
    g.fillText(text, at, base, W - pad - at);
  };
  write(words.total, pad, y + big, big, 700, INK);
  y += big * 1.45;
  for (const k of placed) {
    const middle = y + k.row * chipH + chipH / 2;
    g.fillStyle = colorOf(k.look);
    g.fill(new Path2D(shapePath(shapeOf(k.look), k.x + small * 0.45, middle, small * 0.42)));
    write(k.text, k.x + small * 1.2, middle + small * 0.36, small, 600, INK);
  }
  y += chipsH;
  for (const line of words.foot) {
    write(line, pad, y + small * 1.05, small * 0.92, 400, DIM);
    y += small * 1.5;
  }
  return g.canvas;
}

export interface CountRow {
  photo: string;
  name: string;
  count: number;
}

/** One row for each kind in each photo, the sum below. */
export async function countBook(rows: readonly CountRow[], w: { sheet: string; photo: string; name: string; count: string; total: string; locale: string }): Promise<Uint8Array> {
  const { writeWorkbook, displayWidth, cellRef } = await import("@freedomscan/pdf/workbook");
  // A column of nothing helps nobody.
  const names = rows.some((r) => r.name);
  const columns = [w.photo, ...(names ? [w.name] : []), w.count];
  const last = columns.length - 1;
  const bold = (value: string) => ({ value, style: { bold: true } });
  const wide = (texts: string[], most: number) => Math.min(most, Math.max(10, ...texts.map((s) => displayWidth(s) + 2)));
  const sum = rows.reduce((n, r) => n + r.count, 0);
  return writeWorkbook(
    [
      {
        name: w.sheet,
        rows: [
          columns.map((c, i) => ({ value: c, style: { bold: true, ...(i === last ? { align: "right" as const } : {}) } })),
          ...rows.map((r) => [{ value: r.photo }, ...(names ? [{ value: r.name }] : []), { value: r.count }]),
          [bold(w.total), ...(names ? [undefined] : []), { value: sum, formula: `SUM(${cellRef(1, last)}:${cellRef(rows.length, last)})`, style: { bold: true } }],
        ],
        widths: [wide([w.photo, w.total, ...rows.map((r) => r.photo)], 48), ...(names ? [wide([w.name, ...rows.map((r) => r.name)], 32)] : []), 12],
        freeze: { rows: 1 },
      },
    ],
    { title: w.sheet, font: w.locale === "zh-Hant" ? "Microsoft JhengHei" : w.locale === "zh-Hans" ? "Microsoft YaHei" : "Calibri" },
  );
}

/** For a message: one line for each photo, the sum below. */
export function countText(photos: readonly { photo: string; kinds: readonly { name: string; count: number }[] }[], total: (n: number) => string): string {
  const all = (kinds: readonly { count: number }[]) => kinds.reduce((n, k) => n + k.count, 0);
  const lines = photos.map(({ photo, kinds }) => `${photos.length > 1 ? `${photo}  ` : ""}${kinds.map((k) => `${k.name} ${k.count}`.trim()).join(", ")}${kinds.length > 1 ? `  = ${all(kinds)}` : ""}`);
  return [...lines, ...(photos.length > 1 ? [total(all(photos.flatMap((p) => p.kinds)))] : [])].join("\n");
}
