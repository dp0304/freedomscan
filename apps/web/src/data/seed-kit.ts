import type { MiniFont, MiniPaint, MiniPathStep, MiniShape, MiniTextLine, MiniTextPage } from "../lib/miniPdf.ts";
import { addDays } from "../lib/dates.ts";
import { textWidth } from "../lib/miniPdf.ts";

// ------------------------------------------------------------------------------ page layout
// Sample pages are drawn like the real thing (bands, tables, rules, stamps, handwriting) so their
// thumbnails read as a receipt, a lease or a passport at a glance. Coordinates are points from
// the page's top-left; Letter is 612 × 792.

export type LineOpts = Pick<MiniTextLine, "size" | "bold" | "mono" | "hand" | "color" | "align" | "right" | "tracking" | "id" | "rightEdge"> & {
  /** Extra space above the line (`line` only). */
  gap?: number;
  /** Left indent (`line` only). */
  indent?: number;
  /** Line height as a multiple of the size (`line` only, default 1.45). */
  leading?: number;
  /** Anchor x instead of the margin (`line` only). */
  x?: number;
};

/** Lays out one sample page: a cursor for flowing text, plus text and shapes at fixed spots. */
export class Sheet {
  readonly lines: MiniTextLine[] = [];
  readonly shapes: MiniShape[] = [];
  readonly width: number;
  readonly height: number;
  readonly margin: number;
  /** Baseline of the last line written with `line`, from the top. */
  y: number;
  /** What the text is drawn with when it isn't one of the standard fonts. */
  readonly font: MiniFont | undefined;

  constructor(width: number, height: number, margin: number, top = margin, font?: MiniFont) {
    this.width = width;
    this.height = height;
    this.margin = margin;
    this.y = top;
    this.font = font;
  }

  get left(): number {
    return this.margin;
  }

  get right(): number {
    return this.width - this.margin;
  }

  /** Writes the next line below the cursor, moving it down by `gap` plus the line height. */
  line(text: string, o: LineOpts = {}): this {
    const size = o.size ?? 10;
    this.y += (o.gap ?? 0) + size * (o.leading ?? 1.45);
    const x = o.x ?? (o.align === "right" ? this.right : o.align === "center" ? this.width / 2 : this.left + (o.indent ?? 0));
    return this.text(x, this.y, text, o);
  }

  /** Word-wrapped lines below the cursor. */
  paragraph(text: string, o: LineOpts & { width?: number } = {}): this {
    const size = o.size ?? 10;
    const width = o.width ?? this.right - (o.x ?? this.left + (o.indent ?? 0));
    wrap(text, width, size, o.bold, this.font).forEach((t, i) => this.line(t, { ...o, gap: i === 0 ? (o.gap ?? 0) : 0 }));
    return this;
  }

  /** Text with its baseline at `y`; the cursor does not move. */
  text(x: number, y: number, text: string, o: LineOpts = {}): this {
    this.lines.push({
      text,
      size: o.size ?? 10,
      at: { x, y },
      ...(o.bold ? { bold: true } : {}),
      ...(o.mono ? { mono: true } : {}),
      ...(o.hand ? { hand: true } : {}),
      ...(o.color ? { color: o.color } : {}),
      ...(o.align ? { align: o.align } : {}),
      ...(o.tracking ? { tracking: o.tracking } : {}),
      ...(o.right !== undefined ? { right: o.right, rightEdge: o.rightEdge ?? this.right } : {}),
      ...(o.id ? { id: o.id } : {}),
    });
    return this;
  }

  space(points: number): this {
    this.y += points;
    return this;
  }

  draw(...shapes: MiniShape[]): this {
    this.shapes.push(...shapes);
    return this;
  }

  /** A horizontal rule across the margins (or from x1 to x2) at `y`. */
  rule(y: number, paint: MiniPaint = {}, x1 = this.left, x2 = this.right): this {
    return this.draw({ kind: "line", x1, y1: y, x2, y2: y, stroke: INK.rule, lineWidth: 0.6, ...paint });
  }

  page(extra: Pick<MiniTextPage, "background"> & { height?: number } = {}): MiniTextPage {
    return {
      lines: this.lines,
      shapes: this.shapes,
      widthPt: this.width,
      heightPt: extra.height ?? this.height,
      ...(extra.background ? { background: extra.background } : {}),
    };
  }
}

export const INK = {
  text: "#1C1F24",
  muted: "#5B6470",
  faint: "#8A929C",
  rule: "#C9CED6",
  pen: "#1E3F8F",
  red: "#D0342C",
};

/** These don't begin a line, and those don't end one. */
const NOT_FIRST = /^[、，。；：！？）」』》〉％·]/;
const NOT_LAST = /[（「『《〈]$/;

/** Greedy line breaks with the PDF font's metrics: between words, and in Chinese between characters. */
export function wrap(text: string, width: number, size: number, bold = false, font?: MiniFont): string[] {
  const out: string[] = [];
  let line = "";
  const pieces = font ? (text.match(/[\u0021-\u024f]+|\s+|[^\u0021-\u024f\s]/g) ?? []) : text.split(/(\s+)/);
  // A piece that must not begin a line belongs to the one before it.
  const parts = pieces.reduce<string[]>((all, p) => {
    const last = all.at(-1);
    if (last !== undefined && font && (NOT_FIRST.test(p) || NOT_LAST.test(last))) all[all.length - 1] = last + p;
    else all.push(p);
    return all;
  }, []);
  for (const part of parts) {
    const space = /^\s+$/.test(part);
    const next = line + (space ? " " : part);
    if (line && !space && textWidth(next.trimEnd(), size, bold, false, font) > width) {
      out.push(line.trimEnd());
      line = part;
    } else if (line || !space) line = next;
  }
  if (line.trim()) out.push(line.trimEnd());
  return out;
}

/** Deterministic 0..1 sequence (layouts must not change between runs). */
export function random(seed: number): () => number {
  let s = seed % 233280;
  return () => (s = (s * 9301 + 49297) % 233280) / 233280;
}

/** A handwritten signature along the baseline `y`: a tall capital, a run of letters, a flourish. */
export function signature(x: number, y: number, w: number, seed: number, color: string = INK.pen): MiniShape {
  const r = random(seed);
  const cap = w * 0.16;
  const d: MiniPathStep[] = [
    ["M", x, y - 2],
    ["C", x + cap * 0.15, y - 24, x + cap * 0.95, y - 26, x + cap * 0.55, y - 9],
    ["C", x + cap * 0.3, y + 1, x + cap * 0.05, y - 7, x + cap, y - 3],
  ];
  let cx = x + cap;
  const letters = 6 + Math.floor(r() * 3);
  const seg = (w * 0.7) / letters;
  for (let i = 0; i < letters; i++) {
    const h = 4 + r() * 10;
    const nx = cx + seg;
    if (r() > 0.45) d.push(["C", cx + seg * 1.25, y - h, cx - seg * 0.25, y - h, nx, y - 1]);
    else d.push(["C", cx + seg * 0.25, y - h, cx + seg * 0.75, y - h * 0.9, nx, y - 1]);
    cx = nx;
  }
  d.push(["C", cx + 10, y + 3, x + w * 0.45, y + 9, x + w * 0.08, y + 5]);
  return { kind: "path", d, stroke: color, lineWidth: 1.1, round: true, over: true };
}

export function checkMark(x: number, y: number, color: string = INK.red): MiniShape {
  return { kind: "path", d: [["M", x, y], ["L", x + 6, y + 7], ["L", x + 19, y - 10]], stroke: color, lineWidth: 2.2, round: true, over: true };
}

export function cross(x: number, y: number, color: string = INK.red): MiniShape[] {
  return [
    { kind: "line", x1: x, y1: y - 8, x2: x + 14, y2: y + 6, stroke: color, lineWidth: 2.2, round: true, over: true },
    { kind: "line", x1: x + 14, y1: y - 8, x2: x, y2: y + 6, stroke: color, lineWidth: 2.2, round: true, over: true },
  ];
}

export function diamond(cx: number, cy: number, r: number, fill: string): MiniShape {
  return { kind: "path", d: [["M", cx, cy - r], ["L", cx + r, cy], ["L", cx, cy + r], ["L", cx - r, cy], ["Z"]], fill };
}

/** Bars of a (decorative) barcode, centred on `cx`. */
export function barcode(cx: number, y: number, width: number, height: number, seed: number, color: string): MiniShape[] {
  const r = random(seed);
  const bars: { x: number; w: number }[] = [];
  let x = 0;
  while (x < width) {
    const w = [0.8, 1.4, 2.2][Math.floor(r() * 3)]!;
    if (x + w > width) break;
    bars.push({ x, w });
    x += w + [0.9, 1.5][Math.floor(r() * 2)]!;
  }
  const start = cx - x / 2;
  return bars.map((b) => ({ kind: "rect", x: start + b.x, y, w: b.w, h: height, fill: color }));
}

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** ICAO 9303 check digit. */
function mrzCheck(s: string): string {
  const weights = [7, 3, 1];
  let sum = 0;
  [...s].forEach((ch, i) => {
    const v = ch === "<" ? 0 : /\d/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 55;
    sum += v * weights[i % 3]!;
  });
  return String(sum % 10);
}

/** The data page of a passport: tinted security background, photo, fields, machine-readable zone. */
export interface PassportWords {
  title: string;
  /** Three letters, as in the machine-readable zone. */
  code: string;
  country: string;
  nationality: string;
  surname: string;
  given: string;
  birthPlace: string;
  authority: string;
  /** Type, code, number, surname, given names, nationality, birth, sex, place of birth, issue, authority, expiry, signature. */
  labels: readonly string[];
}
/** The day a passport was issued that ends in `expiresIn` days: the same one ten years before, as days from now. */
export function issuedTenYearsBefore(now: Date, expiresIn: number): number {
  const end = addDays(now, expiresIn);
  return Math.round((new Date(end.getFullYear() - 10, end.getMonth(), end.getDate(), 12).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime()) / 86_400_000);
}

export function passportPage(o: { issued: Date; expires: Date; words: PassportWords; font?: MiniFont }): MiniTextPage {
  const s = new Sheet(354, 249, 16, 16, o.font);
  const w = o.words;
  /** "14 MAR 2017" */
  const dmy = (x: Date) => `${String(x.getDate()).padStart(2, "0")} ${MONTHS[x.getMonth()]!.slice(0, 3).toUpperCase()} ${x.getFullYear()}`;
  const yymmdd = (x: Date) => `${String(x.getFullYear()).slice(2)}${String(x.getMonth() + 1).padStart(2, "0")}${String(x.getDate()).padStart(2, "0")}`;
  const navy = "#22324F";
  for (let i = 0; i < 7; i++) {
    const rx = 46 + i * 22;
    s.draw({ kind: "ellipse", cx: 236, cy: 118, rx, ry: rx * 0.58, stroke: "#CFDAEA", lineWidth: 0.6 });
  }
  for (let i = 0; i < 4; i++) {
    const y = 58 + i * 38;
    s.draw({
      kind: "path",
      d: [["M", 0, y], ["C", 60, y - 14, 120, y + 14, 177, y], ["C", 234, y - 14, 294, y + 14, 354, y]],
      stroke: "#D9E2EF",
      lineWidth: 0.6,
    });
  }
  s.draw({ kind: "rect", x: 0, y: 202, w: 354, h: 47, fill: "#F2F5FA" });
  s.text(16, 22, w.title, { size: 12, bold: true, color: navy, tracking: 1.6 });
  s.text(338, 22, w.country, { size: 8, bold: true, color: navy, align: "right", tracking: 0.5 });
  s.rule(29, { stroke: "#B7C4D8", lineWidth: 0.5 }, 16, 338);
  // Photo.
  s.draw(
    { kind: "rect", x: 16, y: 40, w: 80, h: 102, radius: 3, fill: "#C3CDDA" },
    { kind: "ellipse", cx: 56, cy: 80, rx: 17, ry: 21, fill: "#8796AB" },
    { kind: "path", d: [["M", 22, 142], ["C", 24, 112, 88, 112, 90, 142], ["Z"]], fill: "#8796AB" },
  );
  // Ghost image.
  s.draw(
    { kind: "ellipse", cx: 318, cy: 176, rx: 8, ry: 10, fill: "#D3DCE9" },
    { kind: "path", d: [["M", 304, 200], ["C", 305, 184, 331, 184, 332, 200], ["Z"]], fill: "#D3DCE9" },
  );
  const label = { size: 5.6, color: "#5A6B85" } as const;
  const value = { size: 8.2, bold: true, color: "#141C2B" } as const;
  const field = (x: number, y: number, name: string, text: string, id?: string, size?: number) => {
    s.text(x, y, name, label);
    s.text(x, y + 10, text, { ...value, ...(size ? { size } : {}), ...(id ? { id } : {}) });
  };
  field(108, 44, w.labels[0]!, "P");
  field(140, 44, w.labels[1]!, w.code, "code");
  field(200, 44, w.labels[2]!, "X12345678", "number");
  field(108, 67, w.labels[3]!, w.surname, "surname");
  field(108, 90, w.labels[4]!, w.given);
  field(108, 113, w.labels[5]!, w.nationality, "nationality");
  field(108, 136, w.labels[6]!, "14 MAR 1990", "birth");
  field(200, 136, w.labels[7]!, "M", "sex");
  field(226, 136, w.labels[8]!, w.birthPlace);
  field(108, 159, w.labels[9]!, dmy(o.issued), "issued");
  field(200, 159, w.labels[10]!, w.authority, undefined, 6.6);
  field(108, 182, w.labels[11]!, dmy(o.expires), "expires");
  s.text(200, 182, w.labels[12]!, label);
  s.draw(signature(Math.max(234, 206 + textWidth(w.labels[12]!, label.size, false, false, o.font)), 198, 60, 7, "#1B2A4A"));
  const number = "X12345678";
  const birth = "900314";
  const expiry = yymmdd(o.expires);
  const personal = "<".repeat(14);
  const line1 = `P<${w.code}${w.surname}<<${w.given.replace(/ /g, "<")}`.padEnd(44, "<");
  const parts = `${number}${mrzCheck(number)}${w.code}${birth}${mrzCheck(birth)}M${expiry}${mrzCheck(expiry)}${personal}0`;
  const composite = mrzCheck(`${number}${mrzCheck(number)}${birth}${mrzCheck(birth)}${expiry}${mrzCheck(expiry)}${personal}0`);
  const mrz = { mono: true, bold: true, size: 10.4, color: "#141C2B", tracking: 0.45 } as const;
  s.text(24, 222, line1, mrz);
  s.text(24, 239, `${parts}${composite}`, mrz);
  return s.page({ background: "#E6EDF6" });
}
