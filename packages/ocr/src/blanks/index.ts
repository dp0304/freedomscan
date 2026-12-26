/**
 * Finds what a printed form leaves open (§8.14): ruled and dotted lines, empty cells, rows of small cells,
 * boxes to tick, room between brackets and between 年, 月 and 日, each with the print that says what belongs
 * there. Works on the picture of the page and its recognized lines, so a scan, a photo and a page of a PDF
 * are the same to it. What it returns goes straight into `fillFromCard` of @freedomscan/core.
 */
import { type DateUnit, type FormBlank, readForm } from "@freedomscan/core";
import { frameOf, isVerticalPage, skewOf } from "../layout/frame.ts";
import { analyse } from "../layout/pixels.ts";
import { findRules, type Line } from "../layout/rules.ts";
import type { Bounds, RgbaImage, TextLine } from "../types.ts";
import { type CellName, type Slot, slotsOf, Table, UNREAD } from "./cells.ts";
import type { Draft } from "./draft.ts";
import { type PdfField, spotsOn, withFields, withoutAnswers } from "./fields.ts";
import { type Box, calm, freeRuns, type Ink, inkIn, inkOf, without } from "./ink.ts";
import { above, below, firstSentence, holds, inCells, isFiller, linesOf, middle, nextLine, pageEm, type Piece, printBoxes, textAfter, textBefore } from "./pieces.ts";
import { neighbours, type Run, runsInText, runsOnLines, writingLines } from "./runs.ts";
import { type Comb, shapesOf, type Tick } from "./shapes.ts";

export type BlankBox = [number, number, number, number];

/** A place to write. All numbers are shares of the page (0..1). */
export interface BlankPart {
  box: BlankBox;
  /** Where the letters stand. */
  base: number;
  /** So many small cells side by side, one character in each. */
  cells?: number;
  unit?: DateUnit;
}

export interface FoundBlank extends FormBlank {
  page: number;
  box: BlankBox;
  /** One for each line, group of cells or part of a date, in the order of writing. */
  parts: BlankPart[];
  look: "line" | "cell" | "cells" | "room" | "tick";
  /** It is a field of the PDF with this name, not only a place on paper. */
  field?: string;
  /** What that field is set to when this box is ticked. */
  option?: string;
  /** Another place of a field that shows the same as its first one. */
  again?: true;
}
export type { PdfField };

export interface PageBlanks {
  /** In reading order. */
  blanks: FoundBlank[];
  /** Size of the page's type, share of its height. */
  textSize: number;
}

export interface FindBlanksInput {
  page?: number;
  width: number;
  height: number;
  lines: readonly TextLine[];
  /** The upright picture of the page, any size. */
  pixels: RgbaImage;
  /** The fields of a fillable PDF, of all its pages, where they are on the page as it is shown. */
  fields?: readonly PdfField[];
}

export interface FindBlanksOptions {
  /** Country or region of the user: whether __/__/____ starts with the month. */
  region?: string;
}

const UNIT: Record<string, DateUnit> = { 年: "year", 月: "month", 日: "day", 년: "year", 월: "month", 일: "day" };
/** 「日期」 and 「年級」 begin like a unit and are words of their own. */
const UNIT_WORD = /^(?:年[齡龄級级度班薪組组資资]|月[租薪費费刊會会]|日[期間间本圓圆用常程記记語语])/;
const COUNTED = /^[時时點点分天歲岁人份元名張张件間间班組组號号週周樓楼室个個枚円명원세]/;
/** Which calendar, and from when to when: no label by themselves. */
const ERA = /^(?:中華民國|民國|民国|西元|西暦|西曆|西历|公元|令和|平成|昭和|서기)$/;
const ERA_END = /(?:中\s*華\s*)?民\s*國$|民国$|西元$|西暦$|公元$/;
const ADDRESS = /地址|住址|住所|戶籍|户籍|주소|address|anschrift|adresse|direcci|indirizzo|endere/i;
/** How many characters a postal code has where it gets cells of its own, and what forms call it there. */
const POSTAL: Record<number, string> = { 3: "郵遞區號", 5: "郵遞區號", 6: "邮政编码", 7: "〒" };
const CODE = /^(?:〒|郵便番号|郵遞區號|郵政編碼|邮政编码|邮编|우편번호)$/;
const SPAN = /^(?:自|至|從|从|到|起|迄|由|from|to|until|von|vom|bis|du|au|del|al|dal|de|até)$/i;
const COLON = /[:：]\s*$/;
const CJK = /[\u2e80-\u9fff\uac00-\ud7a3]/;
const PART = /^(?:part|section|step|schedule|teil|abschnitt|partie|parte|sezione|sección)\s+(?:[ivx]+|\d{1,2}|[a-z])\b/i;
const SIGN = /簽名|簽章|簽字|签名|签字|签章|蓋章|盖章|署名|서명|날인|\bsign(?:ature|ed)?\b|unterschrift|\bsignature\b|\bfirma\b|assinatura/i;

export function findBlanks(input: FindBlanksInput, opts: FindBlanksOptions = {}): PageBlanks {
  const page = input.page ?? 1;
  const fields = input.fields ?? [];
  const printed = withoutAnswers(input.lines, fields, page, input.width, input.height).filter((l) => l.text.trim());
  const isForm = fields.some((f) => f.places?.some((p) => p.page === page));
  /** One or two fields may be somebody's place to sign on a paper that is filled in by hand. */
  const fillable = fields.filter((f) => f.kind !== "button" && f.kind !== "signature").length > 2;
  if (!printed.length && !isForm) return { blanks: [], textSize: 0.012 };
  const vertical = isVerticalPage(printed);
  const start = frameOf(input.width, input.height, vertical, skewOf(printed, vertical));
  const { frame, analysis: raw } = analyse(input.pixels, input, vertical, start.angle);
  const analysis = calm(raw);
  const k = analysis.k;
  const lines = linesOf(printed, frame, k);
  const em = pageEm(lines);
  const ink = inkOf(analysis);
  const shapes = shapesOf(ink, em);
  const known = asksCache(opts.region);
  const pieces = inCells(lines, shapes.cells);
  const ticks = realTicks(shapes.ticks, lines, em);
  const print = printBoxes(lines);
  // Heads and feet of letters look out of a box that lies a little off, as in the text layer of a PDF, and are in line like a rule. The rest of the letters hangs right on them.
  const inLetters = (l: Line): boolean => {
    const edge = l.width / 2 + 1;
    const touched = Math.max(inkIn(ink, l.from, l.at + edge, l.to, l.at + edge + 2), inkIn(ink, l.from, l.at - edge - 2, l.to, l.at - edge));
    return touched > 0.16 * (l.to - l.from) && print.some((b) => l.from > b.x0 - 0.3 * em && l.to < b.x1 + 0.3 * em && l.at > b.y0 - 0.3 * em && l.at < b.y1 + 0.3 * em);
  };
  const { h: across, v: down } = findRules(without(analysis, print), 20, []);
  const scaled = (l: Line): Line => ({ ...l, at: l.at * k, from: l.from * k, to: l.to * k, width: l.width * k });
  const rules = across.map(scaled).filter((l) => !inLetters(l));
  const writing = writingLines(rules, { ...shapes, ticks });
  const ruled = runsOnLines(writing, ink, shapes.cells, em);
  const right = Math.max(...pieces.map((p) => p.x1), ...shapes.cells.map((c) => c.x1), ...rules.map((r) => r.to));
  const gaps = runsInText(pieces, ink, [...ruled, ...shapes.combs, ...ticks], em, right, known);
  const drafts: Draft[] = [];
  const used = new Set<Run | Comb>();
  const stops = (): Box[] => [...ticks, ...drafts, ...shapes.combs];

  // 「　年　月　日」, with or without lines or small cells.
  for (const chain of dateChains([...ruled, ...gaps], shapes.combs, pieces, ink, em)) {
    const [first, last] = [chain[0]!, chain[chain.length - 1]!];
    for (const c of chain) used.add(c.at);
    const label = textBefore(pieces, first.at.x0 + 0.2 * em, first.y, first.cell, [...stops()], em, 2.2);
    drafts.push({
      kind: "text", look: "cells" in first.at ? "cells" : first.at.ruled ? "line" : "room", label: label?.text ?? "", units: chain.map((c) => c.unit),
      x0: first.at.x0, y0: Math.min(...chain.map((c) => c.at.y0)), x1: last.end, y1: Math.max(...chain.map((c) => c.at.y1)),
      parts: chain.map((c) => ({ x0: c.at.x0, y0: c.at.y0, x1: c.at.x1, y1: c.at.y1, base: "cells" in c.at ? combBase(c.at) : c.at.base, unit: c.unit, ...("cells" in c.at ? { cells: c.at.cells.length } : {}) })),
      ...(chain.some((c) => "cells" in c.at) ? { count: chain.reduce((n, c) => n + ("cells" in c.at ? c.at.cells.length : 0), 0) } : {}),
    });
  }
  // __/__/____
  for (const [a, b, c] of slashDates(ruled.filter((r) => !used.has(r)), ink, em)) {
    // Between the feet of the letters of an underlined heading there is room as well.
    if (pieces.some((p) => Math.abs(p.cy + 0.36 * em - a.base) < 0.8 * em && p.glyphs.some((g) => /[^\s\d_./-]/.test(g.c) && g.x0 > a.x0 && g.x1 < c.x1))) continue;
    for (const r of [a, b, c]) used.add(r);
    const label = textBefore(pieces, a.x0 + 0.2 * em, a.base - 0.3 * em, a.cell, stops(), em)?.text ?? "";
    const monthFirst = /mm\s*[/.-]\s*dd/i.test(label) || (/^(?:US|intl-us)$/.test(opts.region ?? "") && !/dd\s*[/.-]\s*mm/i.test(label));
    const units: DateUnit[] = a.x1 - a.x0 > 1.3 * (c.x1 - c.x0) ? ["year", "month", "day"] : monthFirst ? ["month", "day", "year"] : ["day", "month", "year"];
    drafts.push({ kind: "text", look: "line", label, units, x0: a.x0, y0: a.y0, x1: c.x1, y1: a.y1, parts: [a, b, c].map((r, i) => ({ ...boxOf(r), base: r.base, unit: units[i]! })) });
  }
  // Rows of small cells, also in groups: □□□－□□
  for (const group of combGroups(shapes.combs.filter((c) => !used.has(c)), em)) {
    const a = group[0]!;
    const cell = shapes.cells.find((c) => holds(c, (a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2)) ?? null;
    const label = textBefore(pieces, a.x0 + 2, (a.y0 + a.y1) / 2, cell, stops().filter((s) => !group.includes(s as Comb)), em, 3)?.text ?? "";
    drafts.push({
      kind: "text", look: "cells", label, count: group.reduce((n, c) => n + c.cells.length, 0), x0: a.x0, y0: Math.min(...group.map((c) => c.y0)), x1: group[group.length - 1]!.x1, y1: Math.max(...group.map((c) => c.y1)),
      parts: group.map((c) => ({ ...boxOf(c), base: combBase(c), cells: c.cells.length })),
    });
  }

  for (const d of linesToFill(ruled.filter((r) => !used.has(r)), writing, pieces, ink, em, right, stops, known)) drafts.push(d);
  for (const d of signRows(writing, pieces, ink, em, drafts)) drafts.push(d);
  for (const d of roomToFill(gaps.filter((r) => !used.has(r) && !leadsTo(ticks, r, em)), pieces, em, stops, drafts, known)) drafts.push(d);

  // Cells: what stands in them, then the empty ones.
  const inked = (s: Box) => inkIn(ink, s.x0 + 4, s.y0 + 4, s.x1 - 4, s.y1 - 4) > 0.004 * (s.x1 - s.x0) * (s.y1 - s.y0) + 6;
  const slots = slotsOf(shapes.cells, pieces, ticks, shapes.combs, drafts, inked);
  const table = new Table(slots, em);
  const slotAt = (b: Box): Slot | undefined => slots.find((s) => holds(s, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2));
  for (const d of drafts) {
    const s = slotAt(d);
    if (!s) continue;
    const name = table.named(s) ?? topLine(s, d, em);
    if (!name) continue;
    if (name.section) d.section = name.section;
    // The cell says what it is about: 「出生日期」 beside 「民國　年　月　日」, 「請假期間」 beside 「自　年　月　日」, 「合計」 beside 「　天」.
    if (!d.label || ERA.test(clean(d.label))) Object.assign(d, { ...(d.label ? { hint: clean(d.label) } : {}), label: name.label });
    else if (SPAN.test(clean(d.label)) || d.label === d.hint) d.label = `${clean(name.label)} ${clean(d.label)}`;
    else d.section ??= name.label;
  }
  for (const s of slots) {
    // The narrow room between two columns of a list is a cell as well.
    if (s.open || (s.y1 - s.y0 > 8 * (s.x1 - s.x0) && s.x1 - s.x0 < 4 * em)) continue;
    if (!s.text) {
      const name = table.name(s) ?? lonely(s, slots, pieces, em);
      if (name) drafts.push(cellDraft(s, s.y0, name, em));
    } else if (s.pieces.length) {
      const label = labelInBox(s, em);
      if (label) drafts.push(cellDraft(s, Math.max(...s.pieces.map((p) => p.y1)) - 0.15 * em, { label, ...table.beyond(s) }, em));
    }
  }

  for (const d of openRows(rules, down.map(scaled), pieces, ink, em, drafts, known)) drafts.push(d);

  // The few cells in front of an address are for the postal code, the address goes behind them or below.
  for (const d of [...drafts]) {
    if (d.look !== "cells" || d.units || !d.count) continue;
    // 「〒□□□-□□□□」 beside 「ご住所」: they have their name already, and the cell at the left says what the rest is.
    const own = CODE.test(clean(d.label)) && d.section && ADDRESS.test(clean(d.section));
    const code = own ? d.label : ADDRESS.test(clean(d.label)) ? POSTAL[d.count] : undefined;
    const s = code && slotAt(d);
    if (!code || !s) continue;
    const label = own ? d.section! : d.label;
    d.label = code;
    const free = (b: Box) => inkIn(ink, b.x0 + 4, b.y0 + 4, b.x1 - 4, b.y1 - 4) < 0.004 * (b.x1 - b.x0) * (b.y1 - b.y0) + 6 && !drafts.some((o) => o !== d && holds(b, (o.x0 + o.x1) / 2, (o.y0 + o.y1) / 2));
    const under: Box = { x0: s.x0, y0: d.y1 + 1, x1: s.x1, y1: s.y1 };
    const beside: Box = { x0: d.x1 + 0.3 * em, y0: s.y0, x1: s.x1, y1: s.y1 };
    const room = [under, beside].find((b) => b.y1 - b.y0 > 1.3 * em && b.x1 - b.x0 > 8 * em && free(b));
    if (room) drafts.push(cellDraft({ ...s, ...room }, room.y0, { label, ...(d.section ? { section: d.section } : {}) }, em));
  }
  // 「申請日期：中華民國　年　月　日」: which years are counted is a hint, the question is what stands before it.
  for (const d of drafts) {
    const era = d.units && ERA_END.exec(clean(d.label));
    if (era && era.index > 0) Object.assign(d, { hint: era[0], label: clean(d.label).slice(0, era.index) });
  }
  for (const d of tickDrafts(ticks, pieces, drafts, slotAt, table, em)) drafts.push(d);
  const found = drafts.filter((d) => d.kind === "checkbox" || (d.label ? !PART.test(d.label) || COLON.test(d.label) : d.look === "line"));
  for (const d of found) d.label = d.label.replaceAll(UNREAD, "");
  const place = ([x0, y0, x1, y1]: readonly [number, number, number, number]): Box => {
    const [a, b] = [frame.to({ x: x0 * input.width, y: y0 * input.height }), frame.to({ x: x1 * input.width, y: y1 * input.height })];
    return { x0: Math.min(a.x, b.x) * k, y0: Math.min(a.y, b.y) * k, x1: Math.max(a.x, b.x) * k, y1: Math.max(a.y, b.y) * k };
  };
  const all = isForm ? withFields(spotsOn(fields, page, place), { drafts: printed.length ? found : [], pieces, cells: shapes.cells, em, known, clean }) : found;
  const alive = fillable ? leftOut(all, em, opts.region) : all;
  nameSections(alive, pieces, em);

  const share = ([x0, y0, x1, y1]: Bounds): BlankBox => [clamp(x0 / input.width), clamp(y0 / input.height), clamp(x1 / input.width), clamp(y1 / input.height)];
  const out = (b: Box): BlankBox => share(frame.bounds([b.x0 / k, b.y0 / k, b.x1 / k, b.y1 / k]));
  const ordered = inReadingOrder(alive, em);
  return {
    textSize: em / k / input.height,
    blanks: ordered.map((d, i): FoundBlank => ({
      name: d.field ? `p${page}x${d.field.index + 1}${d.field.place ? `-${d.field.place}` : ""}` : `p${page}f${i + 1}`,
      page,
      kind: d.kind === "text" && signs(d) ? "signature" : d.kind,
      look: d.look,
      ...(named(d) ? { label: named(d) } : {}),
      ...(d.section ? { section: clean(d.section) } : {}),
      ...(d.hint ? { hint: d.hint } : {}),
      ...(d.question ? { question: clean(d.question) } : {}),
      ...(d.group ? { group: `p${page}${d.group}` } : {}),
      ...(d.units ? { units: d.units } : {}),
      ...(d.count ? { cells: true, maxLength: d.count } : d.field?.maxLength !== undefined ? { maxLength: d.field.maxLength } : {}),
      ...(d.multiline ? { multiline: true } : {}),
      ...(d.field ? { field: d.field.name, ...(d.kind === "dropdown" ? { options: d.field.options ?? [] } : {}), ...(d.field.option !== undefined ? { option: d.field.option } : {}), ...(d.field.again ? { again: true as const } : {}) } : {}),
      box: out(d),
      parts: d.parts.map((p): BlankPart => ({ box: out(p), base: out({ ...p, y0: p.base, y1: p.base })[1], ...(p.cells ? { cells: p.cells } : {}), ...(p.unit ? { unit: p.unit } : {}) })),
    })),
  };
}

const DAY = /日期|日付|날짜|\b(?:date|datum|fecha|data)\b/i;
/** 「簽名日期」 and "Date signed" ask for the day. */
const signs = (d: Draft): boolean => SIGN.test(d.label) && !d.units && !d.count && !(DAY.test(d.label) && !/[/,&、／]|及|和|與|与|\band\b/i.test(d.label));

/**
 * Whoever made a file with fields gave one to every blank; what looks like one beside them is a table or a
 * line in the instructions. Only the place to sign is left to the pen, with its date. A page of another form
 * that was put behind it has no fields at all and asks for enough by itself.
 */
function leftOut(drafts: readonly Draft[], em: number, region: string | undefined): Draft[] {
  const extra = drafts.filter((d) => !d.field);
  const asked = readForm(extra.filter((d) => d.kind === "text" && d.label.length <= 40).map((d, i): FormBlank => ({ name: `x${i}`, kind: "text", label: clean(d.label) })), region ? { region } : {});
  if (new Set(asked.flatMap((r) => r.asks ?? [])).size > 3) return [...drafts];
  const base = (d: Draft) => d.parts[0]?.base ?? d.y1;
  // "The form can be signed by" and the declaration above the line are sentences about it.
  const place = (label: string) => label.replace(/\s*[(（][^)）]*[)）]?/g, "").length <= 60 && !/\bbe (?:\w+ )?signed\b/i.test(label);
  const toSign = drafts.filter((d) => d.kind === "signature" || (d.kind === "text" && signs(d) && (d.field || place(clean(d.label)))));
  return drafts.filter((d) => d.field || toSign.includes(d) || (d.kind === "text" && (d.units || DAY.test(d.label)) && toSign.some((s) => Math.abs(base(s) - base(d)) < 1.2 * em)));
}

/** Row by row, from left to right. A box to tick is lower than the cell beside it, and a big cell begins where its row does. */
function inReadingOrder(drafts: readonly Draft[], em: number): Draft[] {
  const end = (d: Draft) => Math.min(d.y1, d.y0 + 3.2 * em);
  const rows: Draft[][] = [];
  for (const d of drafts.slice().sort((a, b) => a.y0 + end(a) - b.y0 - end(b))) {
    const row = rows.at(-1);
    if (row?.some((o) => overlap(o.y0, end(o), d.y0, end(d)) > 0.55 * Math.min(end(o) - o.y0, end(d) - d.y0) && overlap(o.x0, o.x1, d.x0, d.x1) < 0.5 * Math.min(o.x1 - o.x0, d.x1 - d.x0))) row.push(d);
    else rows.push([d]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x0 - b.x0));
}

/** The words of a box stay as they are; of what stands before a line only the question is left. */
const named = (d: Draft): string => (d.kind === "checkbox" ? d.label.replace(/\s+/g, " ").trim() : clean(d.label));

const clamp = (v: number): number => Math.min(1, Math.max(0, v));
const boxOf = ({ x0, y0, x1, y1 }: Box): Box => ({ x0, y0, x1, y1 });
const combBase = (c: Comb): number => c.y1 - 0.24 * (c.y1 - c.y0);
const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);

/** A label without its colon, number and the dots behind it. Of a sentence the clause before the blank. */
function clean(text: string): string {
  let s = text.replace(/\s+/g, " ").trim();
  while (s && (isFiller(s[s.length - 1]!) || /[:：*＊(（[【]/.test(s[s.length - 1]!))) s = s.slice(0, -1);
  if (CJK.test(s)) s = s.slice(Math.max(...["，", "。", "；", ",", ";"].map((c) => s.lastIndexOf(c, s.length - 2))) + 1);
  else if (s.length > 60) s = s.slice(Math.max(s.lastIndexOf(". ", s.length - 3) + 1, s.lastIndexOf("; ") + 1, 0));
  return s.replace(/^[\s)\]）】、.．·•*＊:：]+/, "").replace(/^[起止迄](?=.)/, "").replace(/^(?:\(?\d{1,2}(?:[a-z](?=[.)\s]))?[.)．、]?|[①-⑳])\s*(?=[^\d\s])/, "").trim();
}

/** Whether a label is one of those that forms ask for. */
function asksCache(region: string | undefined): (label: string) => boolean {
  const seen = new Map<string, boolean>();
  return (label) => {
    const l = clean(label);
    let known = seen.get(l);
    if (known === undefined) seen.set(l, (known = l !== "" && readForm([{ name: "x", label: l, kind: "text" }], region ? { region } : {})[0]!.asks !== null));
    return known;
  };
}

/** Rings that are letters ("O", the 口 of 「戶口」) or parts of them are none. */
function realTicks(ticks: readonly Tick[], lines: readonly Piece[], em: number): Tick[] {
  const size = (t: Tick) => (t.x1 - t.x0 + t.y1 - t.y0) / 2;
  const alike = (a: Tick, b: Tick) => a !== b && a.round === b.round && Math.abs(size(a) - size(b)) < 0.14 * size(a) + 1 && (Math.abs(a.y0 - b.y0) < 0.4 * em || Math.abs(a.x0 - b.x0) < 0.4 * em);
  /** The hole in a printed letter. */
  const inLetter = (t: Tick) => lines.some((l) => l.y0 < t.y1 && l.y1 > t.y0 && l.glyphs.some((g) => /[OoQD0〇abdegpq4689ABPR@&CGcœø]/.test(g.c) && g.x0 < t.x1 && g.x1 > t.x0 && Math.abs((g.x0 + g.x1 - t.x0 - t.x1) / 2) < 0.4 * em));
  /** Letters on both sides and one in its place: "Autorisation". */
  const inWord = (t: Tick) => lines.some((l) => l.y0 < t.y1 && l.y1 > t.y0 && l.glyphs.some((g, i) => /[A-Za-zÀ-ɏ\d]/.test(g.c) && Math.abs((g.x0 + g.x1 - t.x0 - t.x1) / 2) < 0.4 * em && [l.glyphs[i - 1], l.glyphs[i + 1]].every((n) => n !== undefined && /[A-Za-zÀ-ɏ\d]/.test(n.c))));
  const doubt: Tick[] = [];
  const sure = ticks.filter((t) => {
    if (inWord(t)) return false;
    const [x, y] = [(t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2];
    const line = lines.find((l) => holds({ ...l, y0: l.y0 - 2, y1: l.y1 + 2 }, x, y));
    if (!line) return size(t) > 0.55 * em;
    if (size(t) < 0.4 * line.em) return false;
    const i = line.glyphs.findIndex((g) => x >= g.x0 && x <= g.x1);
    const [c, before, after] = [line.glyphs[i]?.c ?? "", line.glyphs[i - 1]?.c ?? " ", line.glyphs[i + 1]?.c ?? " "];
    if (c === "口" && (/[人戶户出入進进門门窗路港海傷伤胃開开缺藉借接虎]/.test(before) || /[頭头罩腔袋味岸服譯译號号語语徑径碑渴紅红]/.test(after))) return false;
    const letter = /[OoQD0〇CGc]/.test(c);
    // A letter among letters, or a ring no larger than one: only more of the same kind make it a box.
    if ((letter && (/[A-Za-z\d]/.test(before) || /[A-Za-z\d]/.test(after))) || (!letter && !/[□☐▢◻○◯◦口ロ]/.test(c) && size(t) < 0.62 * em)) {
      doubt.push(t);
      return false;
    }
    return true;
  });
  const more = doubt.filter((t) => sure.some((s) => alike(s, t)) || (!inLetter(t) && doubt.some((o) => alike(o, t) && !inLetter(o))));
  return [...sure, ...more].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

interface ChainLink {
  at: Run | Comb;
  /** null: a character stands there that the recognizer missed, as it does with single ones. */
  unit: DateUnit | null;
  y: number;
  cell: Box | null;
  /** Right edge of the printed unit. */
  end: number;
}
type DatePart = ChainLink & { unit: DateUnit };

const ORDER: readonly DateUnit[] = ["year", "month", "day"];

function dateChains(runs: readonly Run[], combs: readonly Comb[], pieces: readonly Piece[], ink: Ink, em: number): DatePart[][] {
  const links: ChainLink[] = [];
  const add = (at: Run | Comb, run: Run) => {
    const { after } = neighbours(run, pieces, em);
    const link = { at, y: run.base - 0.36 * em, cell: run.cell };
    if (after && after.x0 - run.x1 < 0.8 * em) {
      if (UNIT[after.c] && !UNIT_WORD.test(after.c + after.next)) links.push({ ...link, unit: UNIT[after.c]!, end: after.x1 });
      return;
    }
    // One character of print and then room again.
    const [y0, y1] = [run.base - 0.75 * em, run.base];
    const end = freeRuns(ink, run.x1, run.x1 + 2.2 * em, y0, y1, 0.3 * em).find(([x]) => x > run.x1 + 0.4 * em)?.[0];
    if (end !== undefined && end - run.x1 < 1.35 * em && inkIn(ink, run.x1, y0, end, y1) > 0.06 * em * em) links.push({ ...link, unit: null, end });
  };
  for (const r of runs) add(r, r);
  for (const c of combs) {
    const y = (c.y0 + c.y1) / 2;
    add(c, { ...boxOf(c), base: y + 0.36 * em, ruled: false, cell: pieces.find((p) => Math.abs(p.cy - y) < 0.8 * em && Math.abs(p.x0 - c.x1) < 1.5 * em)?.cell ?? null });
  }
  links.sort((p, q) => p.at.x0 - q.at.x0);
  const rows: ChainLink[][] = [];
  for (const l of links) {
    const row = rows.find((r) => {
      const last = r[r.length - 1]!;
      return Math.abs(l.y - last.y) < 0.6 * em && l.at.x0 - last.end < 1.3 * em && l.at.x0 > last.at.x1 + 0.3 * em && l.cell === last.cell;
    });
    if (row) row.push(l);
    else rows.push([l]);
  }
  const out: DatePart[][] = [];
  const width = (l: ChainLink) => l.at.x1 - l.at.x0;
  for (const row of rows) for (let i = 0; i < row.length; ) {
    const part = [3, 2].flatMap((n) => [0, 1].filter((from) => from + n <= 3).map((from) => ({ own: row.slice(i, i + n), units: ORDER.slice(from, from + n) }))).find(({ own, units }) => {
      if (own.length < units.length || !own.every((l, j) => l.unit === null || l.unit === units[j])) return false;
      const known = own.filter((l) => l.unit !== null).length;
      const even = Math.max(...own.map(width)) < 1.6 * Math.min(...own.slice(1).map(width));
      return known === own.length || (own.length === 3 && (known === 2 || (known === 1 && even)));
    });
    if (part) out.push(part.own.map((l, j) => ({ ...l, unit: part.units[j]! })));
    i += part?.own.length ?? 1;
  }
  return out;
}

/** Three short lines with a slash, dot or dash between them. */
function slashDates(runs: readonly Run[], ink: Ink, em: number): [Run, Run, Run][] {
  const out: [Run, Run, Run][] = [];
  const left = runs.slice().sort((a, b) => a.x0 - b.x0);
  const joined = (a: Run, b: Run) => Math.abs(a.base - b.base) < 0.3 * em && b.x0 - a.x1 > 0 && b.x0 - a.x1 < 1.1 * em && a.x1 - a.x0 < 6 * em && b.x1 - b.x0 < 6 * em && inkIn(ink, a.x1, a.y1 - 1.1 * em, b.x0, a.y1) > 3;
  for (const a of left) {
    const b = left.find((r) => r !== a && joined(a, r));
    const c = b && left.find((r) => r !== b && joined(b, r));
    if (b && c && !out.some((o) => o.includes(a) || o.includes(b))) out.push([a, b, c]);
  }
  return out;
}

function combGroups(combs: readonly Comb[], em: number): Comb[][] {
  const out: Comb[][] = [];
  for (const c of combs.slice().sort((a, b) => a.x0 - b.x0)) {
    const g = out.find((o) => {
      const last = o[o.length - 1]!;
      return Math.abs(last.y0 - c.y0) < 5 && Math.abs(last.y1 - c.y1) < 5 && c.x0 - last.x1 > 0 && c.x0 - last.x1 < 1.7 * em && Math.abs(last.x1 - last.x0) / last.cells.length < 1.3 * ((c.x1 - c.x0) / c.cells.length);
    });
    if (g) g.push(c);
    else out.push([c]);
  }
  return out;
}

function linesToFill(runs: readonly Run[], writing: readonly Line[], pieces: readonly Piece[], ink: Ink, em: number, right: number, stops: () => Box[], known: (l: string) => boolean): Draft[] {
  const out: Draft[] = [];
  const left = Math.min(...pieces.map((p) => p.x0));
  const done = new Set<Run>();
  const make = (r: Run, label: string, more: Partial<Draft> = {}): Draft => ({ kind: "text", look: "line", label, ...boxOf(r), parts: [{ ...boxOf(r), base: r.base }], ...more });

  // Lines below each other at the same distance: room for a longer text. The first may start behind its label.
  const whole = runs.filter((r) => r.rule && r.x1 - r.x0 > 0.92 * (r.rule.to - r.rule.from)).sort((a, b) => a.base - b.base);
  for (const r of whole) {
    if (done.has(r)) continue;
    const stack = [r];
    for (const n of whole) {
      const last = stack[stack.length - 1]!;
      const step = n.base - last.base;
      if (n === r || done.has(n) || step < 1.2 * em || step > 3.4 * em || Math.abs(n.x1 - last.x1) > 0.8 * em || (stack.length > 1 && Math.abs(step - (last.base - stack[stack.length - 2]!.base)) > 0.35 * em)) continue;
      if (Math.abs(n.x0 - last.x0) > 0.8 * em && !(stack.length === 1 && n.x0 < last.x0)) continue;
      // A line with a label of its own is another question.
      if (textBefore(pieces, n.x0 + 0.2 * em, n.base - 0.36 * em, n.cell, stops(), em)) continue;
      if (pieces.some((p) => p.cy > last.base && p.cy < n.base + 0.3 * em && overlap(p.x0, p.x1, n.x0, n.x1) > 0.6 * em) || inkIn(ink, n.x0 + 4, last.y1 + 4, n.x1 - 4, n.y1 - 4) > 0.01 * (n.x1 - n.x0) * step) continue;
      stack.push(n);
    }
    if (stack.length < 2) continue;
    const label = textBefore(pieces, r.x0 + 0.2 * em, r.base - 0.36 * em, r.cell, stops(), em) ?? above(pieces, r, em, 5);
    if (!label) continue;
    for (const s of stack) done.add(s);
    out.push({ ...make(r, label.text), x0: Math.min(...stack.map((s) => s.x0)), y1: stack[stack.length - 1]!.y1, multiline: true, parts: stack.map((s) => ({ ...boxOf(s), base: s.base })) });
  }

  // Lines with their label below in small print stand side by side or ask for something known.
  const under = new Map<Run, string>();
  for (const r of runs) {
    if (done.has(r)) continue;
    const l = below(pieces, r, em);
    if (l) under.set(r, l);
  }
  for (const r of runs.slice().sort((a, b) => a.base - b.base || a.x0 - b.x0)) {
    if (done.has(r)) continue;
    const width = r.x1 - r.x0;
    const y = r.base - 0.36 * em;
    const { after } = neighbours(r, pieces, em);
    const next = textAfter(pieces, r.x1 - 0.2 * em, y, r.cell, stops(), em);
    // Between the letters of a heading that reach down to the rule under it there is room as well, but not to write.
    const walls = [...stops(), ...out, ...runs.filter((o) => o !== r && o.x1 <= r.x0 + 2 && o.x1 - o.x0 > 2 * em)];
    const label = textBefore(pieces, r.x0 + 0.25 * em, y, r.cell, walls, em) ?? wrapped(pieces, r, em, left, right, next !== null);
    if (width < 1.7 * em && !(after && COUNTED.test(after.c)) && !(label && width > 1.35 * em)) continue;
    if (label && !/^[\d\s.,]+$/.test(label.text)) {
      // A dotted leader takes the eye from a dish to its price.
      if (next && /^[€$£¥]?\s*\d[\d.,\s]*(?:€|\$|元|円)?$/.test(next.text) && !COLON.test(label.text)) continue;
      // The rule under a heading runs below its words as well and all the way across.
      const over = label.x0 < r.x0 - 1 && (r.rule!.from < label.x0 + 0.6 * em || underlined(ink, label.x0, r.x0, r.y1, em));
      // "Part I  Taxpayer Identification Number": the title of a part, with a rule below it.
      if (over && !COLON.test(label.text) && PART.test(textBefore(pieces, label.x0, y, r.cell, stops(), em, 40, 40)?.text ?? "")) continue;
      const alone = r.x1 > r.rule!.to - 0.5 * em && !textBefore(pieces, label.x0, y, r.cell, stops(), em, 40);
      if (over && !COLON.test(label.text) && !known(label.text) && !(alone && series(r, writing, em))) continue;
      out.push(make(r, label.text, next && !COLON.test(next.text) && next.text.length <= 14 ? { hint: next.text } : {}));
      continue;
    }
    const own = under.get(r);
    if (own && (known(own) || SIGN.test(own) || [...under.keys()].some((o) => o !== r && Math.abs(o.base - r.base) < 0.5 * em))) {
      out.push(make(r, own));
      continue;
    }
    // The recognizer missed the short word before it: a line in a row with others is there to be filled in like them.
    if (out.some((o) => o.look === "line" && Math.abs(o.parts[0]!.base - r.base) < 0.35 * em) && r.rule && r.rule.to - r.rule.from < 0.75 * (right - left)) {
      out.push(make(r, ""));
      continue;
    }
    // Nothing beside it: only a question right above makes it more than a rule across the page.
    const over = above(pieces, r, em, 2.6);
    if (over && /[:：?？]\s*$/.test(over.text) && r.rule && r.rule.from < left + 3 * em && r.rule.to > right - 3 * em) out.push(make(r, over.text));
  }
  return out;
}

/** "Signature of / U.S. person           Date" over one line across the page: the room behind the words is there to sign, and that behind the date for the day. */
function signRows(lines: readonly Line[], pieces: readonly Piece[], ink: Ink, em: number, drafts: readonly Draft[]): Draft[] {
  const out: Draft[] = [];
  for (const l of lines) {
    const base = l.at - Math.max(2, l.width);
    const row = pieces.filter((p) => Math.abs(p.cy - base + 0.36 * em) < 0.72 * em && p.x0 > l.from - em && p.x1 < l.to + em).sort((a, b) => a.x0 - b.x0);
    let signed = false;
    row.forEach((p, i) => {
      // Of words in two rows the upper one says what they are about.
      const up = pieces.find((q) => nextLine(q, p));
      const label = SIGN.test(p.text) ? p.text : up && SIGN.test(up.text) ? `${up.text} ${p.text}` : signed && DAY.test(p.text) ? p.text : null;
      const box: Box = { x0: p.x1 + 0.5 * em, y0: l.at - 1.5 * em, x1: (row[i + 1]?.x0 ?? l.to) - 0.5 * em, y1: l.at };
      // The words may belong to the line above them.
      if (!label || label.length > 40 || drafts.some((d) => d.label === p.text && Math.abs(d.y1 - p.y0) < 1.5 * em) || box.x1 - box.x0 < 8 * em || inkIn(ink, box.x0, box.y0, box.x1, l.at - l.width / 2 - 2) > 6) return;
      if (drafts.some((d) => overlap(d.x0, d.x1, box.x0, box.x1) > 0 && overlap(d.y0, d.y1, box.y0, box.y1) > 0)) return;
      signed = true;
      out.push({ kind: "text", look: "line", label, ...box, parts: [{ ...box, base }] });
    });
  }
  return out;
}

/** Whether a line runs along below the words from x0 to x1, a little up or down as on a page that lies askew. The feet of letters are dark in places, not all the way. */
function underlined(ink: Ink, x0: number, x1: number, y: number, em: number): boolean {
  const n = Math.max(3, Math.round((x1 - x0) / (0.6 * em)));
  const step = (x1 - x0) / n;
  let hits = 0;
  for (let i = 0; i < n; i++) if ([-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].some((d) => inkIn(ink, x0 + i * step, y + d, x0 + (i + 1) * step, y + d + 1) > 0.9 * step)) hits++;
  return hits > 0.8 * n;
}

/** The words before a line that begins a row stand at the end of the row above, when the text runs on behind it. */
function wrapped(pieces: readonly Piece[], r: Run, em: number, left: number, right: number, goesOn: boolean): { text: string; x0: number } | null {
  if (!goesOn || r.x0 > left + em) return null;
  const last = pieces.filter((p) => p.cell === r.cell && p.x1 > right - 5 * em && r.base - p.cy > 1.2 * em && r.base - p.cy < 4 * em).sort((a, b) => b.cy - a.cy)[0];
  const text = last && textBefore(pieces, last.x1 + 1, last.cy, last.cell, [], em);
  return text ? { text: text.text, x0: r.x0 } : null;
}

/** Lines of the same length above or below at the distance of rows: a form that underlines its rows. */
const series = (r: Run, lines: readonly Line[], em: number): boolean => {
  const at = lines.filter((l) => Math.abs(l.from - r.rule!.from) < 0.6 * em && Math.abs(l.to - r.rule!.to) < 0.6 * em && Math.abs(l.at - r.rule!.at) < 9 * em).map((l) => l.at - r.rule!.at).filter((d) => Math.abs(d) > 1.2 * em);
  // One heading above another has a line at some distance as well: only three at the same one are a row of questions.
  return at.some((d) => Math.abs(d) < 4.2 * em && at.some((o) => Math.abs(o - 2 * d) < 0.5 * em || Math.abs(o + d) < 0.5 * em));
};

/** The gap between a question and its first box is no room to write. */
const leadsTo = (ticks: readonly Tick[], r: Run, em: number): boolean => r.x1 - r.x0 < 6 * em && ticks.some((t) => Math.abs(t.x0 - r.x1) < 0.6 * em && t.y0 < r.base && t.y1 > r.base - 0.8 * em);

function roomToFill(gaps: readonly Run[], pieces: readonly Piece[], em: number, stops: () => Box[], drafts: readonly Draft[], known: (l: string) => boolean): Draft[] {
  const out: Draft[] = [];
  const waiting: { d: Draft; x: number; row: boolean }[] = [];
  const make = (r: Run, label: string, more: Partial<Draft> = {}): Draft => ({ kind: "text", look: "room", label, ...boxOf(r), parts: [{ ...boxOf(r), base: r.base }], ...more });
  for (const r of gaps.slice().sort((a, b) => a.base - b.base || a.x0 - b.x0)) {
    const width = r.x1 - r.x0;
    const { before, after, end } = neighbours(r, pieces, em);
    const y = r.base - 0.36 * em;
    const label = () => textBefore(pieces, r.x0 + 0.3 * em, y, r.cell, [...stops(), ...out], em, 1.6)?.text ?? "";
    if (before && after && /[（([【〔［]/.test(before.c) && /[）)\]】〕］]/.test(after.c) && r.x0 - before.x1 < 0.7 * em && after.x0 - r.x1 < 0.7 * em) {
      if (width < 1.1 * em) continue;
      const own = label().replace(/[（([【〔［]\s*$/, "");
      const next = textAfter(pieces, after.x1, y, r.cell, stops(), em);
      out.push(own || !next || width > 2.4 * em ? make(r, own || (next?.text ?? ""), next && next.text.length <= 4 && own ? { hint: next.text } : {}) : make(r, next.text, { kind: "checkbox", look: "tick" }));
      continue;
    }
    // 「　天　時」, but not the room before a word in the middle of its cell.
    const twin = gaps.some((g) => g !== r && g.cell === r.cell && Math.abs(g.base - r.base) < 0.4 * em && COUNTED.test(neighbours(g, pieces, em).after?.c ?? ""));
    const row = pieces.filter((p) => p.cell === r.cell && Math.abs(p.cy - y) < 0.6 * em).flatMap((p) => p.glyphs.filter((g) => g.c.trim()));
    const spaced = !twin && row.length < 5 && width < 3.5 * em && row.every((g) => /[\u3400-\u9fff]/.test(g.c));
    const counts = after && COUNTED.test(after.c) && !spaced && (!after.tight || /[起止迄整內内到至]/.test(after.next)) && (before || twin || !r.cell || r.cell.x1 - end < 0.5 * width);
    if (after && counts && width > 1.3 * em && after.x0 - r.x1 < 0.6 * em && !UNIT_WORD.test(after.c + after.next) && (r.cell || (before && (/[（(：:]/.test(before.c) || [...drafts, ...out].some((d) => Math.abs(d.x1 - r.x0) < 1.6 * em && Math.abs(d.y1 - r.y1) < em))))) {
      const own = label();
      out.push(make(r, COLON.test(own) || !own ? own || after.c : `${own} ${after.c}`, { hint: after.c }));
      continue;
    }
    if (before && /[:：]/.test(before.c) && r.x0 - before.x1 < 1.1 * em && width > 2.4 * em) {
      const own = label();
      if (!own || /^[\d\s:：]+$/.test(own)) continue;
      waiting.push({ d: make(r, own), x: r.x0, row: after !== null || known(own) });
    }
  }
  // Room behind a colon is open when the form knows the question, when something else follows in the row, or when the rows around it are open as well.
  const open = waiting.filter((w) => w.row);
  for (const w of waiting) if (w.row || open.some((o) => Math.abs(o.d.y1 - w.d.y1) < 4 * em && Math.abs(o.x - w.x) < 1.2 * em)) out.push(w.d);
  return out;
}

const cellDraft = (s: Box, top: number, name: CellName, em: number): Draft => {
  const tall = s.y1 - top;
  // Letters stand in the middle of a cell of one row, as the print beside it does, and at the top of a high one.
  const base = tall < 3.6 * em ? (top + s.y1) / 2 + 0.36 * em : top + 1.35 * em;
  const box: Box = { x0: s.x0 + 0.2 * em, y0: top, x1: s.x1 - 0.2 * em, y1: s.y1 };
  return { kind: "text", look: "cell", label: name.label, ...(name.section ? { section: name.section } : {}), ...box, ...(tall > 3.6 * em && s.x1 - s.x0 > 8 * em ? { multiline: true } : {}), parts: [{ ...box, base }] };
};

/** Rows between two long lines without a side: only what forms ask for makes one of them a place to write, as tables in reports look the same. */
function openRows(across: readonly Line[], down: readonly Line[], pieces: readonly Piece[], ink: Ink, em: number, drafts: readonly Draft[], known: (l: string) => boolean): Draft[] {
  const [left, right] = [Math.min(...pieces.map((p) => p.x0)), Math.max(...pieces.map((p) => p.x1))];
  const long = across.filter((l) => l.to - l.from > 0.45 * (right - left)).sort((a, b) => a.at - b.at);
  const out: Draft[] = [];
  for (const b of long) {
    const a = long.filter((l) => l.at < b.at - 0.5 * em && overlap(l.from, l.to, b.from, b.to) > 0.9 * Math.min(l.to - l.from, b.to - b.from)).at(-1);
    if (!a || b.at - a.at < 1.9 * em || b.at - a.at > 7.5 * em) continue;
    const [x0, x1] = [Math.max(a.from, b.from), Math.min(a.to, b.to)];
    const walls = down.filter((l) => l.at > x0 + em && l.at < x1 - em && l.from < a.at + 0.5 * em && l.to > b.at - 0.5 * em).map((l) => l.at).sort((p, q) => p - q);
    const edges = [x0, ...walls, x1];
    for (let i = 1; i < edges.length; i++) {
      const box: Box = { x0: edges[i - 1]!, y0: a.at, x1: edges[i]!, y1: b.at };
      const own = pieces.filter((p) => holds(box, ...middle(p))).sort((p, q) => (Math.abs(p.cy - q.cy) < 0.5 * em ? p.x0 - q.x0 : p.cy - q.cy));
      // What has a side is a cell and was read as one.
      if (box.x1 - box.x0 < 6 * em || !own.length || own.some((p) => p.cell) || drafts.some((d) => holds(box, ...middle(d)))) continue;
      const label = labelInBox({ ...box, pieces: own, text: own.map((p) => p.text).join(" "), open: false }, em, 150);
      if (!label || !(known(label) || SIGN.test(label))) continue;
      const top = Math.max(...own.map((p) => p.y1)) - 0.15 * em;
      if (inkIn(ink, box.x0 + 4, top + 0.3 * em, box.x1 - 4, box.y1 - 4) < 0.004 * (box.x1 - box.x0) * (box.y1 - top) + 6) out.push(cellDraft({ ...box, y1: b.at - b.width / 2 }, top, { label }, em));
    }
  }
  return out;
}

/** A label in small print at the top of a box with room below it. */
function labelInBox(s: Slot, em: number, most = 110): string | null {
  const [top, bottom] = [Math.min(...s.pieces.map((p) => p.y0)), Math.max(...s.pieces.map((p) => p.y1))];
  const [over, under] = [top - s.y0, s.y1 - bottom];
  if (under < 0.95 * em || under < 2.4 * Math.max(over, 0.2 * em) || s.x1 - s.x0 < 2.5 * em) return null;
  const first = s.pieces[0]!;
  const label = firstSentence(s.text);
  if (first.x0 - s.x0 > (s.x1 - s.x0 > 20 * em ? 2.2 : 1.2) * em || label.length > (CJK.test(s.text) ? 40 : most) || new Set(s.pieces.map((p) => Math.round(p.cy / em))).size > 2) return null;
  return label;
}

/** The label at the top of the box something else stands in: "Date of birth" over a row of small cells. */
function topLine(s: Slot, d: Box, em: number): CellName | null {
  const own = s.pieces.filter((p) => p.y1 < d.y0 + 0.5 * em && p.cy < d.y0 && p.x0 - s.x0 < 1.5 * em);
  return own.length ? { label: own.map((p) => p.text).join(" ") } : null;
}

/** A box that stands alone, with its question above it or at its left. */
function lonely(s: Slot, slots: readonly Slot[], pieces: readonly Piece[], em: number): CellName | null {
  if (slots.some((o) => o !== s && (Math.abs(o.x0 - s.x1) < 0.5 * em || Math.abs(o.x1 - s.x0) < 0.5 * em || Math.abs(o.y0 - s.y1) < 0.5 * em || Math.abs(o.y1 - s.y0) < 0.5 * em) && overlap(o.x0, o.x1, s.x0, s.x1) > -0.5 * em && overlap(o.y0, o.y1, s.y0, s.y1) > -0.5 * em)) return null;
  const free = pieces.filter((p) => !p.cell || holds(p.cell, (s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2));
  const y = s.y1 - s.y0 < 3 * em ? (s.y0 + s.y1) / 2 : s.y0 + em;
  const label = free.length ? (textBefore(free, s.x0, y, free[0]!.cell, [], em, 2) ?? above(free, s, em, 1.4)) : null;
  return label && label.text.length < 60 ? { label: label.text } : null;
}

/** 「有，藥名：」: the word for the box, without what the line behind it asks. */
const option = (text: string): string => (/[:：]\s*$/.test(text) && /[，,]/.test(text) ? text.slice(0, text.search(/[，,]/)) : text.replace(/[:：]\s*$/, ""));

function tickDrafts(ticks: readonly Tick[], pieces: readonly Piece[], drafts: readonly Draft[], slotAt: (b: Box) => Slot | undefined, table: Table, em: number): Draft[] {
  const rows: Tick[][] = [];
  const slotOf = new Map(ticks.map((t) => [t, slotAt(t)]));
  const cy = (t: Box) => (t.y0 + t.y1) / 2;
  for (const t of ticks) {
    const row = rows.find((r) => Math.abs(cy(r[0]!) - cy(t)) < 0.6 * em && slotOf.get(r[0]!) === slotOf.get(t));
    if (row) row.push(t);
    else rows.push([t]);
  }
  const out: Draft[] = [];
  let group = 0;
  let before: { slot: Slot | undefined; y: number; question: string; group: string } | null = null;
  for (const row of rows.sort((a, b) => cy(a[0]!) - cy(b[0]!))) {
    row.sort((a, b) => a.x0 - b.x0);
    const slot = slotOf.get(row[0]!);
    const cell = slot ? (pieces.find((p) => slot.pieces.includes(p))?.cell ?? null) : null;
    const y = cy(row[0]!);
    const walls = [...row, ...drafts.filter((d) => d.look !== "cell")];
    const right = row.map((t) => textAfter(pieces, t.x1 - 0.1 * em, y, cell, walls.filter((w) => w !== t), em, 1.3));
    const left = row.map((t) => textBefore(pieces, t.x0 + 0.1 * em, y, cell, walls.filter((w) => w !== t), em, 0.7));
    // "Yes □  No □": the words stand before the boxes when nothing follows the last one.
    const leading = !right[row.length - 1] && left.every(Boolean);
    const cross = slot && slot.text.length < 2 ? table.crossing(slot) : {};
    const words = (reach: number) => textBefore(pieces, row[0]!.x0 + 0.1 * em, y, cell, walls.filter((w) => w !== row[0]), em, reach)?.text;
    // Behind a colon the boxes may stand further off, below those of the other questions.
    const close = words(2.2);
    const far = close ?? words(9);
    const lead = close !== undefined || (far !== undefined && COLON.test(far)) ? far : undefined;
    const named = slot && (table.named(slot) ?? topLine(slot, row[0]!, em));
    // Boxes that go on in the next row answer the same question.
    const goesOn = before && before.slot === slot && !lead && y - before.y < 2.6 * em ? before : null;
    const question: string = cross.row ?? (leading ? undefined : lead) ?? named?.label ?? goesOn?.question ?? (lead === undefined ? asked(pieces, row[0]!, cell, em) : undefined) ?? "";
    const id: string = goesOn && !lead ? goesOn.group : `g${++group}`;
    row.forEach((t, i) => {
      const label = (leading ? left[i]?.text : right[i]?.text) ?? cross.column ?? "";
      out.push({ kind: "checkbox", look: "tick", label: option(label), ...(question ? { question } : {}), ...(named?.section ? { section: named.section } : {}), group: cross.row ? `r${Math.round(y)}` : id, ...boxOf(t), parts: [{ ...boxOf(t), base: t.y1 }] });
    });
    before = { slot, y, question, group: id };
  }
  return out;
}

/** The question in the row above the first box. */
function asked(pieces: readonly Piece[], t: Tick, cell: Box | null, em: number): string | undefined {
  const own = pieces.filter((p) => p.cell === cell && p.cy < t.y0 && t.y0 - p.y1 < 1.6 * em && p.x0 < t.x0 + 2 * em).sort((a, b) => b.cy - a.cy)[0];
  return own && (/[:：?？]\s*$/.test(own.text) || own.glyphs.length < 50) ? own.text : undefined;
}

/** The heading a blank stands under: a line for itself, no sentence, nothing to fill in beside it. */
function nameSections(drafts: Draft[], pieces: readonly Piece[], em: number): void {
  const busy = (p: Piece) => drafts.some((d) => d.look !== "cell" && Math.abs((d.parts[0]?.base ?? d.y1) - 0.36 * em - p.cy) < 0.8 * em) || drafts.some((d) => d.look === "cell" && holds(d, d.x0 + 1, p.cy));
  const alone = pieces.filter((p) => !pieces.some((o) => o !== p && Math.abs(o.cy - p.cy) < 0.6 * em));
  // The title of the page says what the form is, not whom a part of it is about; nor does the office it goes to.
  const top = Math.min(...pieces.map((p) => p.cy));
  const [left, right] = [Math.min(...pieces.map((p) => p.x0)), Math.max(...pieces.map((p) => p.x1), ...drafts.map((d) => d.x1))];
  // In a table only a cell across all of it is a title; the narrow ones name what stands beside them. A sentence that ends in a colon leads on to what follows.
  const across = (p: Piece) => !p.cell || p.cell.x1 - p.cell.x0 > 0.75 * (right - left);
  const led = (p: Piece) => /[:：]$/.test(p.text) && p.glyphs.length > (CJK.test(p.text) ? 10 : 30);
  /** A remark in brackets, a small word between two blanks, the middle of a sentence. */
  const aside = (p: Piece) => /^[(（\[\p{Ll}]/u.test(p.text);
  const titles = alone.filter((p) => p.cy > top + 0.5 * em && p.em < 1.45 * em && across(p) && !led(p) && !aside(p) && !busy(p) && !/(?:[。.!！，,；;]|殿|様|御中|台鑒|收)$/.test(p.text) && p.glyphs.length <= (CJK.test(p.text) ? 26 : 76) && !drafts.some((d) => d.question === p.text || d.label === p.text));
  for (const d of drafts) {
    if (d.section) continue;
    const t = titles.filter((p) => p.cy < d.y0).sort((a, b) => b.cy - a.cy)[0];
    if (t) d.section = t.text;
  }
}
