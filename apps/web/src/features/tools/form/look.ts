/** How the words of a blank lie on the page while somebody writes them: as they will be painted (@freedomscan/studio/forms), told in CSS. */
import type { CSSProperties } from "react";
import type { DocPage } from "@freedomscan/ocr";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import { type FormPage, layersFor } from "@freedomscan/studio/forms";
import type { TextLayer } from "@freedomscan/studio/types";

/** Page units (the page is 1000 wide) in the width of the sheet they are on. */
export const units = (v: number): string => `${Math.round(v * 100) / 1000}cqw`;

export type Edges = readonly [number, number, number, number];
/** Shares of the page → a place on its sheet. */
export const placeStyle = ([x0, y0, x1, y1]: Edges): CSSProperties => ({ left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` });

const textIn = (b: FoundBlank, value: string | string[], page: FormPage): TextLayer | undefined => layersFor(b, value, { color: "#000000" }, page).find((l): l is TextLayer => l.kind === "text");

/** The field of one row: its words stand where they will be painted, also when the box around them is higher or lower than a row. */
function rowStyle(l: TextLayer, box: Edges, high: number): CSSProperties {
  const [x0, x1] = [box[0] * 1000, box[2] * 1000];
  // No row is lower than its letters.
  const [y0, y1] = [Math.min(box[1] * high, l.cy - 0.72 * l.size), Math.max(box[3] * high, l.cy + 0.72 * l.size)];
  const off = 2 * l.cy - y0 - y1;
  return {
    ...placeStyle([x0 / 1000, y0 / high, x1 / 1000, y1 / high]),
    fontSize: units(l.size),
    paddingTop: units(Math.max(0, off)),
    paddingBottom: units(Math.max(0, -off)),
    ...(l.align === "center" ? { textAlign: "center" } : { paddingLeft: units(Math.max(0, l.cx - l.w / 2 - x0)) }),
  };
}

/** Rows below each other: on the lines the form has, or in a box from its top. */
function rowsStyle(l: TextLayer, box: Edges, high: number): CSSProperties {
  const [x0, x1] = [box[0] * 1000, box[2] * 1000];
  const [left, top] = [l.cx - l.w / 2, l.cy - l.h / 2];
  const y0 = Math.min(box[1] * high, top);
  // The label stands on the first line of the form: writing begins behind it.
  const lead = /^\u3000*/.exec(l.text)![0].length;
  return {
    ...placeStyle([x0 / 1000, y0 / high, x1 / 1000, Math.max(box[3], (top + (l.lineHeight ?? 1.35) * l.size) / high)]),
    fontSize: units(l.size),
    lineHeight: units((l.lineHeight ?? 1.35) * l.size),
    paddingTop: units(Math.max(0, top - y0)),
    paddingLeft: units(Math.max(0, left - x0)),
    paddingRight: units(Math.max(0, x1 - left - l.w)),
    ...(lead ? { textIndent: units(lead * l.size) } : {}),
  };
}

export interface FieldLook {
  style: CSSProperties;
  rows: boolean;
}

/** `b`: where it is now. */
export function fieldLook(b: FoundBlank, text: string, page: FormPage): FieldLook {
  const l = textIn(b, text || "0", page);
  const rows = Boolean(b.multiline || b.parts.length > 1 || text.includes("\n")) && !b.cells;
  if (!l || b.cells) return { style: placeStyle(b.box), rows };
  return { style: rows && l.wrap ? rowsStyle(l, b.box, page.high) : rowStyle(l.wrap ? { ...l, h: 1.35 * l.size, cy: l.cy - l.h / 2 + (l.lineHeight ?? 1.35) * l.size * 0.5 } : l, b.box, page.high), rows };
}

/** One of the places of a date. */
export function partLook(b: FoundBlank, i: number, text: string, page: FormPage): CSSProperties {
  const part = b.parts[i]!;
  if (part.cells) return placeStyle(part.box);
  const l = textIn(b, b.parts.map((_, j) => (j === i ? text || "0" : "")), page);
  return l ? rowStyle(l, part.box, page.high) : placeStyle(part.box);
}

/**
 * Where the words of a box to tick are printed: behind it, or in front of it ("Yes □  No □"). They belong to it, as in
 * every form. A long one is taken as far as its first line goes.
 */
export function tickWords(blanks: readonly FoundBlank[], page: Pick<DocPage, "lines" | "width" | "height">): ReadonlyMap<string, Edges> {
  const found = new Map<string, Edges>();
  for (const b of blanks) {
    const label = b.kind === "checkbox" ? Array.from((b.label ?? "").replace(/\s/g, "")) : [];
    if (!label.length) continue;
    const middle = ((b.box[1] + b.box[3]) / 2) * page.height;
    const signs = page.lines
      .filter((l) => !l.vertical && l.bounds[1] < middle && l.bounds[3] > middle)
      .flatMap((l) => {
        const [x0, y0, x1, y1] = l.bounds;
        const at = (share = 0) => (x0 + share * (x1 - x0)) / page.width;
        return Array.from(l.text, (sign, i) => ({ sign, box: [at(l.spans[2 * i]), y0 / page.height, at(l.spans[2 * i + 1]), y1 / page.height] as Edges }));
      })
      .filter((s) => s.sign.trim())
      .sort((p, q) => p.box[0] - q.box[0]);
    const center = (s: { box: Edges }) => (s.box[0] + s.box[2]) / 2;
    const behind = signs.filter((s) => center(s) > b.box[2]).slice(0, label.length);
    const other = behind.findIndex((s, i) => s.sign !== label[i]);
    const same = other < 0 ? behind : behind.slice(0, other);
    const before = signs.filter((s) => center(s) < b.box[0]).slice(-label.length);
    const words = same.length === label.length || same.length > 5 ? same : before.length === label.length && before.every((s, i) => s.sign === label[i]) ? before : [];
    if (words.length) found.set(b.name, [words[0]!.box[0], Math.min(...words.map((s) => s.box[1])), words.at(-1)!.box[2], Math.max(...words.map((s) => s.box[3]))]);
  }
  return found;
}

/** A blank with every place that means it, and how far beside them a pointer may come down, in pixels. */
export interface Target {
  b: FoundBlank;
  boxes: readonly Edges[];
  reach: number;
}
/** The blank somebody meant who came down at `x`, `y` on a page of this size: the nearest one within reach. */
export function meantAt(targets: readonly Target[], x: number, y: number, page: { width: number; height: number }): FoundBlank | undefined {
  let found: { b: FoundBlank; far: number } | undefined;
  for (const { b, boxes, reach } of targets) {
    for (const [x0, y0, x1, y1] of boxes) {
      const far = Math.hypot(Math.max(x0 * page.width - x, 0, x - x1 * page.width), Math.max(y0 * page.height - y, 0, y - y1 * page.height));
      if (far <= reach && far < (found?.far ?? Infinity)) found = { b, far };
    }
  }
  return found?.b;
}

/** The small cell the next character goes into; null when all are full. */
export function nextCell(b: FoundBlank, typed: number): Edges | null {
  let at = typed;
  for (const p of b.parts) {
    const n = p.cells ?? 1;
    if (at < n) {
      const wide = (p.box[2] - p.box[0]) / n;
      return [p.box[0] + at * wide, p.box[1], p.box[0] + (at + 1) * wide, p.box[3]];
    }
    at -= n;
  }
  return null;
}
