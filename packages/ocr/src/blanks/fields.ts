/**
 * The fields of a fillable PDF as blanks of its page (§8.14). The file says where they are and what may stand
 * in them; what they ask for often stands on the page only ("f1_02[0]"). So their labels come from the blank
 * found in the same place, from the print around them, and from the file where that says more.
 */
import { type FormBlank, readForm } from "@freedomscan/core";
import type { TextLine } from "../types.ts";
import type { Draft } from "./draft.ts";
import type { Box } from "./ink.ts";
import { above, below, firstSentence, holds, middle, type Piece, runningOn, textAfter, textBefore } from "./pieces.ts";

/** A field as `listFormFields` of @freedomscan/pdf describes it. */
export interface PdfField {
  name: string;
  /** What the file calls it for people. */
  label?: string;
  kind: FormBlank["kind"];
  options?: readonly string[];
  multiline?: boolean;
  maxLength?: number;
  cells?: boolean;
  readOnly?: boolean;
  /** What stands in it. */
  value?: string | boolean;
  /** Shares of the page, which counts from 1. */
  places?: readonly { page: number; box: readonly [number, number, number, number]; option?: string }[];
}

interface Spot extends Box {
  field: PdfField;
  index: number;
  place: number;
  option?: string;
}

export interface Around {
  /** What was found on the page without knowing about the fields. */
  drafts: readonly Draft[];
  pieces: readonly Piece[];
  /** From the smallest to the largest. */
  cells: readonly Box[];
  em: number;
  /** Lines of sentences that go on in the next one. */
  running: ReadonlySet<Piece>;
  /** Whether a label is one of those that forms ask for. */
  known(label: string): boolean;
  /** A label without its number, colon and dots. */
  clean(label: string): string;
}

const size = (b: Box): number => Math.max(1, b.x1 - b.x0) * Math.max(1, b.y1 - b.y0);
const shared = (a: Box, b: Box): number => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const covers = (a: Box, b: Box): number => shared(a, b) / Math.min(size(a), size(b));
const isTick = (s: Spot): boolean => s.field.kind === "checkbox" || s.field.kind === "radio";

/** The places of all fields on a page. `to`: from shares of the page to the pixels the drafts are in. */
export function spotsOn(fields: readonly PdfField[], page: number, to: (box: readonly [number, number, number, number]) => Box): Spot[] {
  return fields.flatMap((field, index) =>
    field.kind === "button" ? [] : (field.places ?? []).flatMap((p, place) => (p.page === page ? [{ ...to(p.box), field, index, place, ...(p.option !== undefined ? { option: p.option } : {}) }] : [])),
  );
}

/** The print of a page without the answers that stand in its fields: they say nothing about what the form asks. */
export function withoutAnswers(lines: readonly TextLine[], fields: readonly PdfField[], page: number, width: number, height: number): TextLine[] {
  const boxes = fields.filter((f) => typeof f.value === "string" && f.value.trim() !== "").flatMap((f) => (f.places ?? []).flatMap((p) => (p.page === page ? [p.box] : [])));
  if (!boxes.length) return [...lines];
  return lines.flatMap((l) => {
    const [x0, y0, x1, y1] = l.bounds;
    const y = (y0 + y1) / 2 / height;
    const near = boxes.filter((b) => y > b[1] && y < b[3]);
    const chars = Array.from(l.text);
    const stays = chars.map((_, i) => {
      const x = (x0 + (((l.spans[2 * i] ?? 0) + (l.spans[2 * i + 1] ?? 1)) / 2) * (x1 - x0)) / width;
      return !near.some((b) => x > b[0] && x < b[2]);
    });
    if (l.vertical || stays.every(Boolean)) return [l];
    const kept = <T>(list: readonly T[]) => list.filter((_, i) => stays[i]);
    const text = kept(chars).join("");
    return text.trim() ? [{ ...l, text, spans: l.spans.filter((_, i) => stays[i >> 1]), scores: kept(l.scores) }] : [];
  });
}

/** The blanks of the page: its fields, and what was found where the file has none (often the line for the signature). */
export function withFields(spots: readonly Spot[], page: Omit<Around, "running">): Draft[] {
  const around: Around = { ...page, running: runningOn(page.pieces) };
  const { drafts, em } = around;
  const taken = new Set(drafts.filter((d) => spots.some((s) => covers(s, d) > 0.1 || (d.kind === "checkbox" && near(s, d) < 1.1 * em))));
  const open = spots.filter((s) => !s.field.readOnly && !(s.field.kind === "radio" && s.option === undefined));
  // One blank on paper can have several fields on it: the parts of a date, area code and number.
  const homes = new Map(open.map((s) => [s, home(s, drafts, em)]));
  const mates = (d: Draft) => open.filter((s) => homes.get(s) === d).sort((a, b) => a.x0 - b.x0);
  const own = open.map((s) => draftOf(s, homes.get(s) ?? null, mates, spots, around));
  sayMore(own, around);
  return [...drafts.filter((d) => !taken.has(d)), ...own];
}

const near = (a: Box, b: Box): number => Math.hypot(middle(a)[0] - middle(b)[0], middle(a)[1] - middle(b)[1]);

/** The blank found in the place of a field. */
function home(s: Spot, drafts: readonly Draft[], em: number): Draft | null {
  if (isTick(s)) return drafts.filter((d) => d.kind === "checkbox" && near(s, d) < 1.1 * em).sort((a, b) => near(s, a) - near(s, b))[0] ?? null;
  return drafts.filter((d) => d.kind !== "checkbox" && covers(s, d) > 0.4).sort((a, b) => shared(s, b) - shared(s, a) || size(a) - size(b))[0] ?? null;
}

const UNIT_WORDS = { era: ["年號", "era"], year: ["年", "year"], month: ["月", "month"], day: ["日", "day"] } as const;
const CJK = /[\u2e80-\u9fff\uac00-\ud7a3]/;

function draftOf(s: Spot, found: Draft | null, mates: (d: Draft) => Spot[], spots: readonly Spot[], a: Around): Draft {
  const { field } = s;
  const box: Box = { x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1 };
  const own: Draft["field"] = { index: s.index, place: s.place, name: field.name, ...(field.label ? { label: field.label } : {}), ...(field.options ? { options: field.options } : {}), ...(s.option !== undefined ? { option: s.option } : {}), ...(field.maxLength !== undefined ? { maxLength: field.maxLength } : {}), ...(s.place > 0 && field.kind !== "radio" ? { again: true as const } : {}) };
  if (isTick(s)) {
    const beside = found?.label || besideTick(s, spots, a);
    const question = found?.question ?? (field.kind === "radio" ? field.label : undefined);
    const group = field.kind === "radio" ? `x${s.index + 1}` : found?.group;
    return { kind: "checkbox", look: "tick", label: beside || (field.kind === "radio" ? s.option! : ""), ...(question ? { question } : {}), ...(found?.section ? { section: found.section } : {}), ...(group ? { group } : {}), ...box, parts: [{ ...box, base: s.y1 }], field: own };
  }
  const tall = s.y1 - s.y0;
  const base = field.multiline && tall > 2.4 * a.em ? s.y0 + 1.35 * a.em : (s.y0 + s.y1) / 2 + 0.36 * Math.min(1.12 * a.em, 0.86 * tall);
  const kind = field.kind === "dropdown" ? "dropdown" : field.kind === "signature" ? "signature" : "text";
  const count = field.cells ? field.maxLength : undefined;
  return { kind, look: count ? "cells" : "cell", ...printAt(s, found, mates, spots, a), ...(field.multiline ? { multiline: true } : {}), ...(count ? { count } : {}), ...box, parts: [{ ...box, base, ...(count ? { cells: count } : {}) }], field: own };
}

/** What the page says a field is for. */
function printAt(s: Spot, found: Draft | null, mates: (d: Draft) => Spot[], spots: readonly Spot[], a: Around): Pick<Draft, "label" | "section" | "hint"> {
  const more = { ...(found?.section ? { section: found.section } : {}), ...(found?.hint ? { hint: found.hint } : {}) };
  if (found) {
    const all = mates(found);
    const part = found.units && found.parts.filter((p) => p.unit).sort((p, q) => shared(s, q) - shared(s, p))[0];
    // The day, the month and the year in a field each.
    if (part?.unit && all.length > 1) return { label: `${a.clean(found.label)} ${UNIT_WORDS[part.unit][CJK.test(found.label) ? 0 : 1]}`.trim(), ...more };
    if (found.label && (all.length === 1 || all[0] === s)) return { label: found.label, ...more };
  }
  const walls = spots.filter((o) => o !== s);
  const y = s.y1 - s.y0 > 2.4 * a.em ? s.y0 + 0.9 * a.em : (s.y0 + s.y1) / 2;
  // Its own cell first, then the one at its left. One as high as several rows is about all of them.
  const single = (c: Box | null) => !c || c.y1 - c.y0 < Math.max(2.6 * (s.y1 - s.y0), 4 * a.em);
  const print = a.pieces.filter((p) => !a.running.has(p));
  const row = print.filter((p) => Math.abs(p.cy - y) < 0.72 * a.em && p.x0 < s.x0 && single(p.cell)).sort((p, q) => q.x1 - p.x1);
  const cells = [...new Set([a.cells.find((c) => holds(c, ...middle(s))) ?? null, ...row.map((p) => p.cell)])];
  const before = cells.map((c) => textBefore(print, s.x0 + 0.15 * a.em, y, c, walls, a.em, 2.6)?.text).find((t) => t !== undefined && says(t));
  const over = above(a.pieces.filter((p) => !walls.some((w) => w.y0 > p.cy && w.y1 < s.y0 + 0.5 * a.em && w.x0 < p.x1 && w.x1 > p.x0)), s, a.em, 1.3)?.text;
  const under = below(a.pieces, s, a.em) ?? undefined;
  // What was printed below the line above it is said of that line.
  const theirs = over !== undefined && a.drafts.some((d) => d !== found && d.y1 < s.y0 && s.y0 - d.y1 < 2.6 * a.em && d.look === "line" && d.label !== "" && d.label === over);
  const all = [before, over && !theirs ? firstSentence(over) : undefined, under].filter((t): t is string => t !== undefined && says(t));
  // "Sign / Here" at the left of the name, the title and the date of who signs is said of the first of them only, which often is no field.
  const labels = all.length > 1 ? all.filter((t) => !HERE.test(t)) : all;
  return { label: labels.find((t) => a.known(t)) ?? labels[0] ?? "", ...more };
}

const HERE = /^(?:please\s+)?sign(?:\s+here)?$/i;
/** More than the number of a line. */
const says = (text: string): boolean => /\p{L}{2}|[\u2e80-\u9fff]/u.test(text);

function besideTick(s: Spot, spots: readonly Spot[], a: Around): string {
  const [x, y] = middle(s);
  const cell = a.cells.find((c) => c.x1 - c.x0 > 2 * (s.x1 - s.x0) && holds(c, x, y)) ?? null;
  const walls = spots.filter((o) => o !== s);
  const after = textAfter(a.pieces, s.x1 - 0.1 * a.em, y, cell, walls, a.em, 1.8)?.text;
  return after ?? textBefore(a.pieces, s.x0 + 0.1 * a.em, y, cell, walls, a.em, 1)?.text ?? "";
}

/** "Text12", "undefined_3", "f1_02": names a program gave. */
const GIVEN = /^(?:text|text ?field|text ?box|field|check ?box|undefined|untitled|fill|feld|champ|campo|f|c|t)?[\s_.\-\d[\]]*$/i;
/** "Sign Here. Phone number of taxpayer": first the part of the form, then what is asked. */
const PART = /^sign here[.:,]?\s+(?=\S)/i;
const told = (d: Draft): string | undefined => {
  const l = d.field?.label?.replace(/\s+/g, " ").trim().replace(PART, "");
  return l && l !== d.field!.name && !GIVEN.test(l) && says(l) ? l : undefined;
};

/** "form.given_name[0]", "txtFirstName": without print beside it and without words for people the name itself has to speak. */
const named = (d: Draft): string | undefined => {
  const last = d.field?.name.replace(/\[\d+\]/g, "").split(".").pop() ?? "";
  const words = last.replace(/^(?:txt|tf|fld|cb|chk|dd|sig)(?=[A-Z_])/, "").replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").replace(/[_\-\d\s]+/g, " ").trim();
  return !GIVEN.test(words) && /\p{L}{3}|[\u2e80-\u9fff]/u.test(words) ? words : undefined;
};

/**
 * Where both the page and the file have words for a field they are read both ways. The one that makes it
 * somebody else's counts ("Name" on the page, "Name of your employer" in the file), then the one that is
 * understood, then the longer one.
 */
function sayMore(own: readonly Draft[], a: Around): void {
  const texts = own.filter((d) => d.kind !== "checkbox");
  for (const d of own) if (!d.label || HERE.test(d.label)) d.label = told(d) ?? (d.label || named(d) || "");
  const both = texts.filter((d) => told(d) !== undefined && a.clean(d.label) !== a.clean(told(d)!));
  if (!both.length) return;
  const ask = (label: (d: Draft) => string) => readForm(texts.map((d, i): FormBlank => ({ name: `x${i}`, kind: "text", label: label(d), ...(d.section ? { section: d.section } : {}), ...(d.hint ? { hint: d.hint } : {}) })));
  const printed = ask((d) => a.clean(d.label));
  const inFile = ask((d) => told(d) ?? a.clean(d.label));
  const strange = (w: string) => w === "other" || w === "office";
  texts.forEach((d, i) => {
    if (!both.includes(d)) return;
    const [p, f] = [printed[i]!, inFile[i]!];
    const file = strange(p.whose) !== strange(f.whose) ? strange(f.whose) : (p.asks === null) !== (f.asks === null) ? p.asks === null : p.asks !== f.asks && told(d)!.length > d.label.length;
    if (file) d.label = told(d)!;
  });
}
