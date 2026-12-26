/**
 * Values of a form as things on its page: words on the line, one character per cell, the parts of a date
 * before 「年」 「月」 「日」, a tick in its box. Pure; everything in page units (1000 = the width of the page).
 *
 * The layers are all there is: what a blank holds is read from them again (`valueOf`), so undo, a later
 * visit and a finger that moved something need nothing else.
 */
import type { ImageLayer, Layer, ShapeLayer, TextLayer } from "./types.ts";

type Box = [number, number, number, number];
interface BlankPart {
  box: Box;
  /** Where the letters stand. */
  base: number;
  /** So many small cells side by side, one character in each. */
  cells?: number;
  unit?: "era" | "year" | "month" | "day";
}
/**
 * A blank as it is drawn and filled: found on paper, or a field of a PDF. This is the part of `FoundBlank`
 * (@freedomscan/ocr/blanks) that matters here; all numbers are shares of the page (0..1).
 */
export interface Blank {
  /** `p1f3`: the page, then its own name. */
  name: string;
  kind: "text" | "checkbox" | "radio" | "dropdown" | "signature" | "button";
  page: number;
  box: Box;
  /** One for each line, group of cells or part of a date, in the order of writing. */
  parts: BlankPart[];
  look: "line" | "cell" | "cells" | "room" | "tick";
  units?: readonly NonNullable<BlankPart["unit"]>[];
  cells?: boolean;
  maxLength?: number;
  multiline?: boolean;
  /** Boxes that answer one question. */
  group?: string;
}

export interface FormPage {
  /** Height of the page in page units. */
  high: number;
  /** Letter height of what is filled in, the same all over the page. */
  size: number;
}

/** Smallest type that can still be read on paper: about 7 pt on A4. */
const SMALLEST = 12;

/** The size of what is filled in: a little larger than the print, as with a pen. */
export const formPage = (width: number, height: number, textSize: number): FormPage => {
  const high = (1000 * height) / Math.max(1, width);
  return { high, size: Math.round(Math.min(30, Math.max(17, 1.12 * textSize * high)) * 10) / 10 };
};

const PREFIX = "form:";
/** Layers of a blank: `form:f3`, and `form:f3:1` for the parts of a date. Pages can change places: the number of the page is not in it. */
export const layerId = (b: Pick<Blank, "name">, part?: number): string => `${PREFIX}${b.name.replace(/^p\d+/, "")}${part === undefined ? "" : `:${part}`}`;
export const isFormLayer = (id: string): boolean => id.startsWith(PREFIX);
/** Whether a layer is what stands in a blank. */
export const holds = (b: Pick<Blank, "name">, id: string): boolean => id === layerId(b) || id.startsWith(`${layerId(b)}:`);

const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;
/** Letters are not equally wide; near enough to see whether a value fits, and rather too wide than out of the blank. */
export function widthOf(text: string): number {
  let w = 0;
  let before = "";
  for (const c of text) {
    w += WIDE.test(c) ? 1 : /[ijlI.,:;'’|!()[\]\s]/.test(c) ? 0.29 : /[frt/-]/.test(c) ? 0.36 : /[mwMW@%]/.test(c) ? 0.87 : /[A-Z]/.test(c) ? 0.66 : /\d/.test(c) ? 0.6 : 0.565;
    // Browsers and Apple's fonts leave a little room between characters and figures: 民國 115 年.
    if (before && /[A-Za-z\d]/.test(WIDE.test(c) ? before : c) && WIDE.test(before) !== WIDE.test(c)) w += 0.125;
    before = c;
  }
  return w;
}

interface Room {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  base: number;
}
const roomOf = (p: BlankPart, high: number): Room => ({ x0: p.box[0] * 1000, y0: p.box[1] * high, x1: p.box[2] * 1000, y1: p.box[3] * high, base: p.base * high });

const LINE = 1.35;
/** Where the letters stand in a line of text: the painter's own measure (`paint/text.ts`). */
const FOOT = 0.38;
const round = (v: number): number => Math.round(v * 100) / 100;

interface Words {
  id: string;
  text: string;
  color: string;
  size: number;
}
const line = ({ id, text, color, size }: Words, x: number, base: number, align: TextLayer["align"] = "left", more: Partial<TextLayer> = {}): TextLayer => {
  const w = Math.max(0.5, widthOf(text)) * size;
  return { id, kind: "text", role: "text", text, font: "sans", color, size: round(size), weight: 400, align, rotation: 0, cx: round(align === "left" ? x + w / 2 : x), cy: round(base - FOOT * size), w: round(w), h: round(size * LINE), ...more };
};

/** One character in each cell, from the first or, for a day or a month, from the last. */
function inCells(words: Words, r: Room, count: number, right: boolean): TextLayer {
  const pitch = (r.x1 - r.x0) / count;
  const size = Math.min(words.size * 1.1, pitch * 0.86, (r.y1 - r.y0) * 0.8);
  const n = Array.from(words.text).length;
  const x = r.x0 + (right ? Math.max(0, count - n) * pitch : 0);
  const base = (r.y0 + r.y1) / 2 + FOOT * size;
  return { ...line({ ...words, size }, x, base), role: "cell", weight: 500, letterSpacing: Math.round((pitch / size - 1) * 1e4) / 1e4, w: round(n * pitch), cx: round(x + (n * pitch) / 2) };
}

/** On one line, smaller where it has to be; what does not fit even then takes a second row where the blank is high enough. */
function onLine(words: Words, r: Room, p: FormPage, centred = false): TextLayer {
  const pad = Math.min(8, 0.02 * (r.x1 - r.x0) + 2);
  const wide = r.x1 - r.x0 - 2 * pad;
  const size = Math.min(words.size, Math.max(SMALLEST, 0.86 * (r.y1 - r.y0)));
  const need = widthOf(words.text) * size;
  const fits = need <= wide ? size : Math.max(SMALLEST, (size * wide) / need);
  if (need > wide && fits < 0.72 * size && r.y1 - r.y0 > 2 * SMALLEST * 1.25) return inBox({ ...words, size: Math.max(SMALLEST, Math.min(size, 0.72 * size)) }, r, pad);
  // At the edge of the page it goes on to the left rather than off the paper.
  if (centred || need < 0) return line({ ...words, size: fits }, (r.x0 + r.x1) / 2, r.base, "center");
  return line({ ...words, size: fits }, Math.min(r.x0 + pad, Math.max(4, 996 - widthOf(words.text) * fits)), Math.min(r.base, p.high - 4));
}

/** Text that wraps in a box, from its top. */
function inBox(words: Words, r: Room, pad = 8): TextLayer {
  const w = r.x1 - r.x0 - 2 * pad;
  let { size } = words;
  const rows = (s: number) => words.text.split("\n").reduce((n, t) => n + Math.max(1, Math.ceil((widthOf(t) * s) / w)), 0);
  while (size > SMALLEST && rows(size) * size * 1.25 > r.y1 - r.y0 - 6) size = Math.max(SMALLEST, size * 0.94);
  const h = rows(size) * size * 1.25;
  const y = Math.max(r.y0 + 4, h > 0.8 * (r.y1 - r.y0) ? (r.y0 + r.y1 - h) / 2 : r.y0 + 6);
  return { ...line({ ...words, size }, r.x0 + pad, 0), wrap: true, lineHeight: 1.25, w: round(w), h: round(h), cx: round((r.x0 + r.x1) / 2), cy: round(y + h / 2) };
}

/** On the lines the form has, one row on each. The first may start further in, behind its label. */
function onLines(words: Words, rooms: readonly Room[]): TextLayer {
  const [a, b] = [rooms[0]!, rooms[1]!];
  const x0 = Math.min(...rooms.map((r) => r.x0)), x1 = Math.max(...rooms.map((r) => r.x1));
  const pitch = (rooms[rooms.length - 1]!.base - a.base) / (rooms.length - 1);
  const size = Math.min(words.size, pitch * 0.78);
  // Room for the label is spaces as wide as a character; they are taken off again when it is read.
  const lead = "\u3000".repeat(Math.max(0, Math.round((a.x0 - b.x0) / size)));
  const w = x1 - x0 - 8;
  const text = lead + words.text;
  const rows = text.split("\n").reduce((n, t) => n + Math.max(1, Math.ceil((widthOf(t) * size) / w)), 0);
  const h = rows * pitch;
  // The first row stands on the first line.
  const top = a.base - pitch / 2 - FOOT * size;
  return { ...line({ ...words, text, size }, x0 + 4, 0), wrap: true, lineHeight: round(pitch / size), w: round(w), h: round(h), cx: round((x0 + x1) / 2), cy: round(top + h / 2) };
}

/** What stands in a blank: words (a date as its parts), or a tick. */
export type BlankValue = string | readonly string[] | boolean;

/** The layers of a value. An empty one has none. */
export function layersFor(b: Blank, value: BlankValue, look: { color: string }, p: FormPage): Layer[] {
  if (value === false || value === "" || (Array.isArray(value) && value.every((v) => !v))) return [];
  const rooms = b.parts.map((x) => roomOf(x, p.high));
  if (value === true) {
    const r = rooms[0]!;
    const side = Math.max(14, 1.25 * Math.min(r.x1 - r.x0, r.y1 - r.y0));
    const mark: ShapeLayer = { id: layerId(b), kind: "shape", shape: "check", cx: round((r.x0 + r.x1) / 2 + 0.06 * side), cy: round((r.y0 + r.y1) / 2 - 0.08 * side), w: round(side), h: round(side), rotation: 0, stroke: look.color, strokeWidth: round(Math.max(2.4, side * 0.13)), fill: null };
    return [mark];
  }
  const words = (text: string, part?: number): Words => ({ id: layerId(b, part), text, color: look.color, size: p.size });
  if (typeof value !== "string") {
    // The parts of a date: in the middle of their room, or in their cells.
    return (value as readonly string[]).flatMap((text, i) => {
      const [part, r] = [b.parts[i], rooms[i]];
      if (!part || !r || !text) return [];
      if (part.cells) return [inCells(words(Array.from(text).length < part.cells && part.unit !== "year" && /^\d+$/.test(text) ? text.padStart(part.cells, "0") : text, i), r, part.cells, true)];
      return [onLine(words(text, i), r, p, true)];
    });
  }
  if (b.cells) {
    // Several groups of cells take the characters one after the other: 106－01.
    const chars = Array.from(value.replace(/\s/g, ""));
    const bare = chars.length > (b.maxLength ?? Infinity) ? chars.filter((c) => /[\p{L}\d]/u.test(c)) : chars;
    let at = 0;
    return b.parts.flatMap((part, i) => {
      const n = part.cells ?? bare.length;
      const text = bare.slice(at, i === b.parts.length - 1 ? undefined : at + n).join("");
      at += n;
      return text ? [inCells(words(text, b.parts.length > 1 ? i : undefined), rooms[i]!, n, false)] : [];
    });
  }
  if (rooms.length > 1) return [onLines(words(value), rooms)];
  const r = rooms[0]!;
  return [b.multiline || value.includes("\n") || r.y1 - r.y0 > 4.2 * p.size ? inBox(words(value), r) : onLine(words(value), r, p)];
}

/** What the layers of the page say about a blank. */
export function valueOf(b: Blank, layers: readonly Layer[]): BlankValue {
  const mine = layers.filter((l) => holds(b, l.id));
  if (mine.some((l) => l.kind === "image" || l.kind === "shape")) return true;
  const texts = mine.filter((l): l is TextLayer => l.kind === "text");
  if (texts.length === 0) return b.kind === "checkbox" || b.kind === "signature" ? false : "";
  if (b.units) return b.parts.map((_, i) => texts.find((l) => l.id === layerId(b, i))?.text ?? "");
  return texts.sort((x, y) => x.id.localeCompare(y.id, "en", { numeric: true })).map((l) => l.text).join("").replace(/^\u3000+/, "");
}

/** The page's layers with another value in a blank. Of boxes that answer one question only one stays ticked. */
export function withValue(layers: readonly Layer[], b: Blank, value: BlankValue, look: { color: string }, p: FormPage, group: readonly Blank[] = []): Layer[] {
  const others = value === true && b.kind === "checkbox" && b.group ? group.filter((o) => o.name !== b.name && o.group === b.group) : [];
  const had = layers.filter((l) => holds(b, l.id));
  const placed = had.length > 0 ? layersFor(b, valueOf(b, had), look, p) : [];
  const next = layersFor(b, value, look, p).map((l) => kept(l, had.find((h) => h.id === l.id), placed.find((h) => h.id === l.id)));
  if (next.length === 0 && had.length === 0) return layers as Layer[];
  const rest = layers.filter((l) => !holds(b, l.id) && !others.some((o) => holds(o, l.id)));
  return [...rest, ...next];
}

/** Words that a finger moved or resized stay as they are while their text changes; their colour stays in any case. */
function kept(next: Layer, old: Layer | undefined, placed: Layer | undefined): Layer {
  if (next.kind !== "text" || old?.kind !== "text") return next;
  if (placed?.kind !== "text") return { ...next, color: old.color };
  // Widths are guesses until the page is painted; the corner a text starts from is not.
  const start = (l: TextLayer) => (l.align === "left" ? l.cx - l.w / 2 : l.cx);
  const same = Math.abs(start(old) - start(placed)) < 1 && Math.abs(old.cy - old.h / 2 - (placed.cy - placed.h / 2)) < 1 && Math.abs(old.size - placed.size) < 0.1 && old.font === placed.font && old.rotation === 0;
  return same ? { ...next, color: old.color } : { ...old, text: next.text };
}

/** A signature in its place: on the line, as wide as the line lets it be, a little larger than the print. */
export function signatureFor(b: Blank, ink: { id: string; width: number; height: number }, tint: string, p: FormPage): ImageLayer {
  const r = roomOf(b.parts[0]!, p.high);
  const k = Math.min((0.94 * (r.x1 - r.x0)) / ink.width, Math.max(62, Math.min(100, 1.5 * (r.y1 - r.y0))) / ink.height);
  const [w, h] = [ink.width * k, ink.height * k];
  return { id: layerId(b), kind: "image", role: "signature", asset: ink.id, tint, rotation: 0, w: round(w), h: round(h), cx: round(r.x0 + 6 + w / 2), cy: round(Math.max(h / 2, r.base - 0.36 * h)) };
}

/** Layers that are answers in fields of a PDF: they go into the file, while everything else (a signature, too) lies on the page. */
export const isAnswer = (l: Pick<Layer, "id" | "kind">): boolean => /^form:x\d/.test(l.id) && l.kind !== "image";

/** The blank under a finger: the smallest one it is on, or the nearest within reach. */
export function blankAt<B extends Blank>(blanks: readonly B[], x: number, y: number, high: number, reach = 14): B | null {
  let best: { b: B; far: number; area: number } | null = null;
  for (const b of blanks) {
    const [x0, y0, x1, y1] = [b.box[0] * 1000, b.box[1] * high, b.box[2] * 1000, b.box[3] * high];
    const far = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
    const area = (x1 - x0) * (y1 - y0);
    if (far > (b.kind === "checkbox" ? 1.6 * reach : reach)) continue;
    if (!best || far < best.far - 0.5 || (Math.abs(far - best.far) <= 0.5 && area < best.area)) best = { b, far, area };
  }
  return best?.b ?? null;
}

/** Where nothing was found a blank of its own begins at the finger and goes on to the edge of the page. */
export function freeBlank(id: string, x: number, y: number, page: number, p: FormPage): Blank {
  const base = Math.min(p.high - 4, y + FOOT * p.size);
  const x0 = Math.max(4, Math.min(x, 1000 - 2 * p.size));
  const box: Blank["box"] = [x0 / 1000, (base - 1.5 * p.size) / p.high, 0.99, (base + 4) / p.high];
  return { name: `p${page}t${id}`, kind: "text", page, box, parts: [{ box, base: base / p.high }], look: "line" };
}

/** The blank of words that were put on the page earlier, where none is known: what a tap on them opens. */
export function blankOfLayer(l: TextLayer, page: number, p: FormPage): Blank | null {
  if (!isFormLayer(l.id)) return null;
  const name = l.id.slice(PREFIX.length).replace(/:\d+$/, "");
  const free = freeBlank("", l.cx - l.w / 2 - 2, l.cy, page, { ...p, size: l.size });
  return { ...free, name: `p${page}${name}` };
}
