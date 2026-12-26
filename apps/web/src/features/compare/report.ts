/**
 * The comparison as a paper to hand on: which two files, what differs, and for every difference the piece of both
 * pages it stands on. The pages are pictures with their text behind them, because the file would otherwise need a
 * font for every script a document can be in.
 */
import type { Change, ChangeSide } from "@freedomscan/core/compare";
import type { TextLayerWord } from "@freedomscan/pdf";
import type { Box } from "@freedomscan/schema";
import type { I18nValue } from "../../i18n/index.tsx";
import { blobToBytes, canvasToBlob } from "../../lib/codec.ts";
import { badge, CAPTION_FONT, DIM, INK, wrapped, writing } from "../tools/caption.ts";
import type { DataChange } from "./data.ts";
import { around, type Sheets } from "./sheets.ts";
import { type Listed, oneLine, pageOf } from "./told.ts";
import { type Paper, spotsOf } from "./work.ts";

interface Report {
  names: { a: string; b: string };
  papers: { a: Paper; b: Paper };
  sheets: { a: Sheets; b: Sheets };
  list: Listed;
  /** "2 amounts, 1 date" */
  summary: string;
  /** All clauses that only got another number, in one line. */
  numbers: string;
  data: readonly DataChange[];
  /** What was not compared. */
  notes: readonly string[];
  t: I18nValue["t"];
  locale: string;
  day: string;
}

/** A4, in pixels. */
const DPI = 160;
const PAGE = { width: 1323, height: 1871 };
const EDGE = 96;
const WIDTH = PAGE.width - 2 * EDGE;
/** Pictures of both pages stand beside each other. */
const PIECE = { gap: 24, height: 96, line: 30 };

const RULE = "#e4e7ec";
/** On white, dark enough to read. Marks and list of the app have the same ones. */
const TONE = { changed: "#b45309", added: "#047857", removed: "#c2410c", moved: "#6d28d9", doubt: "#475467" } as const;
const WASH = { changed: "#fef3c7", added: "#d1fae5", removed: "#ffe4d9", moved: "#ede9fe", doubt: "#eef1f5" } as const;
const toneOf = (c: Change): keyof typeof TONE => (c.doubt ? "doubt" : c.kind);

class Writer {
  readonly pages: { canvas: HTMLCanvasElement; words: TextLayerWord[] }[] = [];
  g!: CanvasRenderingContext2D;
  y = 0;
  private words: TextLayerWord[] = [];

  constructor() {
    this.turn();
  }

  turn(): void {
    this.g = writing(PAGE.width, PAGE.height);
    this.g.fillStyle = "#fff";
    this.g.fillRect(0, 0, PAGE.width, PAGE.height);
    this.words = [];
    this.pages.push({ canvas: this.g.canvas, words: this.words });
    this.y = EDGE;
  }

  /** So much has to fit on this page; otherwise it goes on the next. */
  need(height: number): void {
    if (this.y + height > PAGE.height - EDGE - 40) this.turn();
  }

  font(size: number, weight = 400): void {
    this.g.font = `${weight} ${size}px ${CAPTION_FONT}`;
  }

  /** One line; `y` is its upper edge. */
  text(text: string, x: number, y: number, size: number, o: { color?: string; weight?: number } = {}): number {
    const { g } = this;
    this.font(size, o.weight);
    g.fillStyle = o.color ?? INK;
    g.textBaseline = "alphabetic";
    g.fillText(text, x, y + size * 0.9);
    const width = g.measureText(text).width;
    if (text.trim()) this.words.push({ text, box: [x / PAGE.width, y / PAGE.height, Math.min(1, (x + width) / PAGE.width), Math.min(1, (y + size * 1.15) / PAGE.height)] });
    return width;
  }

  /** As many lines as it takes, at the place that is reached. */
  lines(text: string, x: number, width: number, size: number, o: { color?: string; weight?: number; most?: number } = {}): void {
    this.font(size, o.weight);
    const all = wrapped(this.g, text, width);
    const shown = all.slice(0, o.most ?? all.length);
    if (shown.length < all.length) shown[shown.length - 1] = `${shown.at(-1)!.slice(0, -1)}…`;
    for (const line of shown) {
      this.need(size * 1.5);
      this.text(line, x, this.y, size, o);
      this.y += size * 1.45;
    }
  }
}

export async function reportOf(r: Report): Promise<Uint8Array> {
  const { t, names, list } = r;
  const w = new Writer();
  w.text(t("compare.report.title"), EDGE, w.y, 46, { weight: 700 });
  w.y += 74;
  w.text(t("compare.report.made", { date: r.day }), EDGE, w.y, 22, { color: DIM });
  w.y += 58;
  for (const which of ["a", "b"] as const) {
    const top = w.y;
    w.text(t(which === "a" ? "compare.before" : "compare.after"), EDGE, top, 22, { color: DIM, weight: 600 });
    w.lines(`${names[which]}（${t("docs.pages", { count: r.papers[which].pages.length })}）`.replace(/（(.+)）$/, /^(zh|ja)/.test(r.locale) ? "（$1）" : " ($1)"), EDGE + 130, WIDTH - 130, 24, { weight: 600, most: 2 });
    w.y = Math.max(w.y, top + 38);
  }
  w.y += 18;
  rule(w);
  w.y += 30;
  const { sure, doubtful } = list;
  const none = !sure.length;
  w.lines(none ? t(doubtful.length ? "compare.none.sure" : "compare.none") : t("compare.found", { count: sure.length }), EDGE, WIDTH, 34, { weight: 700, color: none ? TONE.added : INK });
  if (!none) w.lines(r.summary, EDGE, WIDTH, 24, { color: DIM });
  w.y += 22;
  for (const [i, c] of sure.entries()) await entry(w, r, c, i + 1);
  if (doubtful.length) {
    w.need(300);
    w.y += 10;
    w.lines(t("compare.doubt", { count: doubtful.length }), EDGE, WIDTH, 28, { weight: 700 });
    w.y += 14;
    for (const [i, c] of doubtful.entries()) await entry(w, r, c, sure.length + i + 1);
  }
  if (r.numbers) {
    w.need(60);
    w.lines(r.numbers, EDGE, WIDTH, 22, { color: DIM });
    w.y += 26;
  }
  if (r.data.length) {
    w.need(120);
    w.y += 10;
    w.lines(t("compare.data"), EDGE, WIDTH, 28, { weight: 700 });
    w.y += 10;
    const empty = t("compare.data.none");
    for (const d of r.data) w.lines(`${d.label}${t("compare.colon")}${d.a ?? empty} → ${d.b ?? empty}`, EDGE, WIDTH, 22, { most: 3 });
    w.y += 26;
  }
  w.need(80);
  for (const note of r.notes) w.lines(note, EDGE, WIDTH, 20, { color: DIM });

  const total = w.pages.length;
  const pages = await Promise.all(
    w.pages.map(async ({ canvas, words }, i) => {
      foot(canvas, words, t("compare.report.foot", { app: t("app.name") }), `${i + 1} / ${total}`);
      const bytes = await blobToBytes(await canvasToBlob(canvas, "image/jpeg", 0.86));
      return { image: () => ({ bytes }), width: PAGE.width, height: PAGE.height, dpi: DPI, words: () => words };
    }),
  );
  const { composePdfBytes } = await import("@freedomscan/pdf/compose");
  return composePdfBytes({ title: t("compare.report.file", { name: names.b }), language: r.locale, pages });
}

function rule(w: Writer): void {
  w.g.fillStyle = RULE;
  w.g.fillRect(EDGE, w.y, WIDTH, 2);
}

function foot(canvas: HTMLCanvasElement, words: TextLayerWord[], text: string, page: string): void {
  const g = canvas.getContext("2d")!;
  g.fillStyle = DIM;
  g.font = `400 18px ${CAPTION_FONT}`;
  const y = PAGE.height - EDGE + 12;
  const put = (s: string, x: number) => {
    g.fillText(s, x, y);
    words.push({ text: s, box: [x / PAGE.width, (y - 16) / PAGE.height, (x + g.measureText(s).width) / PAGE.width, (y + 5) / PAGE.height] });
  };
  put(text, EDGE);
  put(page, PAGE.width - EDGE - g.measureText(page).width);
}

/** One difference: what it is, the words before and after, and both places as pictures. */
async function entry(w: Writer, r: Report, c: Change, n: number): Promise<void> {
  const { t } = r;
  const tone = toneOf(c);
  const { a, b } = pageOf(c);
  w.need(PIECE.height + 150);
  const top = w.y;
  badge(w.g, n, EDGE + 16, top + 15, 15, TONE[tone]);
  const x = EDGE + 48;
  const where = a === b ? t("compare.onPage", { page: b }) : t("compare.onPages", { a, b });
  w.text([t(`compare.kind.${c.kind}`), t(`compare.of.${c.of}`), where].join(t("compare.sep")), x, top + 2, 20, { color: DIM });
  w.y = top + 36;
  const size = 24;
  w.font(size, 600);
  const [old, now] = [oneLine(c.a.text), oneLine(c.b.text)];
  const short = w.g.measureText(`${old} → ${now}`).width <= WIDTH - 48;
  if (c.kind === "changed" && short) {
    let at = x + w.text(old, x, w.y, size, { color: TONE.removed, weight: 600 });
    at += w.text(" → ", at, w.y, size, { color: DIM });
    w.text(now, at, w.y, size, { color: TONE.added, weight: 600 });
    w.y += size * 1.5;
  } else {
    if (old && c.kind !== "moved") w.lines(old, x, WIDTH - 48, size, { color: TONE.removed, weight: 600, most: 4 });
    // On a black and white print, too, the arrow says which of the two is the new one.
    if (now) w.lines(c.kind === "changed" ? `→ ${now}` : now, x, WIDTH - 48, size, { color: c.kind === "moved" ? TONE.moved : TONE.added, weight: 600, most: 4 });
  }
  w.y += 8;
  w.need(PIECE.height + 20);
  const width = (WIDTH - 48 - PIECE.gap) / 2;
  const [y, page] = [w.y, w.g];
  const boxes = around(spotsOf(c, r.papers), { width, height: PIECE.height }, PIECE.line);
  await piece(page, r.sheets.a, c.a, boxes.a, tone, x, y, width);
  await piece(page, r.sheets.b, c.b, boxes.b, tone, x + width + PIECE.gap, y, width);
  w.y = y + PIECE.height + 34;
}

async function piece(g: CanvasRenderingContext2D, sheets: Sheets, side: ChangeSide, box: Box | null, tone: keyof typeof TONE, x: number, y: number, width: number): Promise<void> {
  const place = side.places[0];
  if (!place || !box) return;
  const picture = await sheets.piece(place.page, box, width);
  g.drawImage(picture, x, y, width, PIECE.height);
  picture.width = picture.height = 0;
  const at = (v: number, k: 0 | 1, long: number) => Math.min(long, Math.max(0, ((v - box[k]) / (box[k + 2]! - box[k]!)) * long));
  const [x0, x1] = [at(place.box[0], 0, width), at(place.box[2], 0, width)];
  const [y0, y1] = [at(place.box[1], 1, PIECE.height), at(place.box[3], 1, PIECE.height)];
  g.save();
  g.globalCompositeOperation = "multiply";
  g.fillStyle = WASH[tone];
  g.fillRect(x + x0 - 2, y + y0 - 2, Math.max(4, x1 - x0) + 4, y1 - y0 + 4);
  g.restore();
  g.fillStyle = TONE[tone];
  if (side.text) g.fillRect(x + x0 - 2, y + y1 + 2, Math.max(4, x1 - x0) + 4, 3);
  else g.fillRect(x + x0 - 1, y + y0 - 6, 3, y1 - y0 + 12);
  g.strokeStyle = RULE;
  g.lineWidth = 2;
  g.strokeRect(x, y, width, PIECE.height);
}
