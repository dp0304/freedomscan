/**
 * A form while it is filled in (`@freedomscan/core/sheet`): what a card puts into which blank, what is there
 * already, which blank comes next, and what a fillable PDF has to be told at the end. Pure. Where the words
 * stand on the page is `@freedomscan/studio/forms`.
 */
import { type CardOffer, learnFromForm } from "./card.ts";
import { type CardChoice, fillFromCard, takesDate } from "./fill.ts";
import { readForm } from "./read.ts";
import type { CardKey, Doubt, FilledBlank, FormBlank, FormCard, FormOptions } from "./types.ts";

/** What stands in a blank: words (a date as its parts), or a tick. */
export type BlankValue = string | readonly string[] | boolean;
export const isFilled = (v: BlankValue): boolean => (typeof v === "boolean" ? v : typeof v === "string" ? v.trim() !== "" : v.some(Boolean));

/** What each blank holds, by its name. */
export type Values = ReadonlyMap<string, BlankValue>;

/** A blank of `findBlanks` (@freedomscan/ocr/blanks). */
export interface SheetBlank extends FormBlank {
  /** It is a field of the PDF with this name. */
  field?: string;
  /** What that field is set to when this box is ticked. */
  option?: string;
  /** Another place of a field that shows the same as its first one. */
  again?: true;
}

// ---------------------------------------------------------------------------------------------
// The card on the form
// ---------------------------------------------------------------------------------------------

export interface CardFill<B extends SheetBlank = SheetBlank> {
  blank: B;
  value: BlankValue;
  /** A reason to look at it again; none: it stands. */
  doubt?: Doubt;
}

export interface CardPlan<B extends SheetBlank = SheetBlank> {
  fills: CardFill<B>[];
  /** What the form asks for and the card does not have, each once. */
  missing: CardKey[];
}

/** What the rules put into the blanks that are still empty. What the user wrote or ticked is left alone. */
export function planCard<B extends SheetBlank>(blanks: readonly B[], values: Values, card: FormCard, opts: FormOptions): CardPlan<B> {
  const answered = new Set(blanks.filter((b) => b.group && values.get(b.name) === true).map((b) => b.group));
  const open = (b: B) => !isFilled(values.get(b.name) ?? "") && !(b.group && answered.has(b.group));
  const out: CardPlan<B> = { fills: [], missing: [] };
  fillFromCard(blanks, card, opts).forEach((f, i) => {
    const blank = blanks[i]!;
    if (!open(blank)) return;
    if (f.missing && !out.missing.includes(f.missing)) out.missing.push(f.missing);
    const value = valueFrom(blank, f);
    if (value !== null) out.fills.push({ blank, value, ...(f.sure ? {} : { doubt: f.doubt ?? "label" }) });
  });
  return out;
}

const valueFrom = (b: SheetBlank, f: Pick<FilledBlank, "value" | "parts">): BlankValue | null => (b.units ? (f.parts ?? null) : f.value === false ? null : f.value);
/** A choice of the card as what is put into a blank. */
export const choiceValue = (b: SheetBlank, c: Pick<CardChoice, "value" | "parts">): BlankValue => (b.units ? (c.parts ?? typedValue(b, c.value)) : c.value);

/** Where a day helps: today, and a calendar. */
export function dayBlanks(blanks: readonly SheetBlank[], opts: FormOptions): ReadonlySet<string> {
  const read = readForm(blanks, opts);
  return new Set(blanks.filter((b, i) => takesDate(b, read[i]!.asks)).map((b) => b.name));
}

/** What was typed here and is worth keeping on the card. Values that came from the card are not news. */
export function newsFor(blanks: readonly SheetBlank[], values: Values, card: FormCard, opts: FormOptions): CardOffer[] {
  return learnFromForm(blanks, Object.fromEntries([...values].filter((v): v is [string, string] => typeof v[1] === "string")), card, opts);
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

/** How the parts of a date are typed and shown in one field: 115/12/24. */
export const shownText = (v: BlankValue): string => (typeof v === "string" ? v : typeof v === "boolean" ? "" : v.join("/").replace(/\/+$/, ""));
export function typedValue(b: Pick<SheetBlank, "units">, text: string): BlankValue {
  if (!b.units) return text;
  const words = text.split(/[^\p{L}\d]+/u);
  return b.units.map((_, i) => words[i] ?? "");
}

export interface FormCount {
  /** Blanks to write in or sign; of boxes that answer one question only the question counts. */
  all: number;
  filled: number;
}
export function countBlanks(blanks: readonly SheetBlank[], values: Values): FormCount {
  const seen = new Map<string, boolean>();
  for (const b of blanks) {
    if (b.again) continue;
    const key = b.kind === "checkbox" && b.group ? `g:${b.group}` : b.name;
    seen.set(key, (seen.get(key) ?? false) || isFilled(values.get(b.name) ?? ""));
  }
  return { all: seen.size, filled: [...seen.values()].filter(Boolean).length };
}

/** Where "next" goes: the blank after this one that takes words or a signature. Boxes are ticked on the page. */
export function neighbour<B extends SheetBlank>(blanks: readonly B[], name: string | null, step: 1 | -1): B | null {
  const line = blanks.filter((b) => b.kind !== "checkbox" && (!b.again || b.name === name));
  if (name === null) return line[0] ?? null;
  const at = line.findIndex((b) => b.name === name);
  if (at >= 0) return line[at + step] ?? null;
  // From a box: whatever is around it.
  const i = blanks.findIndex((b) => b.name === name);
  return (step === 1 ? blanks.slice(i + 1) : blanks.slice(0, Math.max(0, i)).reverse()).find((b) => b.kind !== "checkbox" && !b.again) ?? null;
}

/** What a blank is called beside its field and in a list. */
export function titleOf(b: Pick<SheetBlank, "label" | "question" | "kind" | "section">): string {
  const text = (b.label || b.question || b.section || "").replace(/\s+/g, " ").replace(/[:：*＊]+\s*$/, "").trim();
  return b.kind === "checkbox" && b.question && b.label ? `${b.question.replace(/[:：]\s*$/, "")}：${b.label}` : text;
}

// ---------------------------------------------------------------------------------------------
// The fields of a fillable PDF (`FormField` of @freedomscan/pdf)
// ---------------------------------------------------------------------------------------------

export type FieldValues = Record<string, string | boolean>;

/** Something a person can answer. */
const answers = (f: FormBlank): boolean => !f.readOnly && f.kind !== "button" && f.kind !== "signature" && Boolean(f.places?.length);
const isAnswered = (f: FormBlank): boolean => f.value !== undefined && f.value !== "" && f.value !== false;

export const isFillable = (fields: readonly FormBlank[]): boolean => fields.some(answers);
export const hasFields = (fields: readonly FormBlank[], page: number): boolean => fields.some((f) => f.places?.some((p) => p.page === page));
/** Whether something stands in the fields of a page that can be changed. */
export const isStarted = (fields: readonly FormBlank[], page: number): boolean => fields.some((f) => answers(f) && isAnswered(f) && f.places!.some((p) => p.page === page));
/** The same form with nothing in it: its values lie over the page while they are edited, and must not be in its picture as well. */
export const emptyValues = (fields: readonly FormBlank[]): FieldValues => Object.fromEntries(fields.filter((f) => answers(f) && isAnswered(f)).map((f) => [f.name, f.kind === "checkbox" ? false : ""]));
/** Where words on a page stand in one of its fields: they are an answer, no print of the form. */
export const answeredBoxes = (fields: readonly FormBlank[], page: number): (readonly [number, number, number, number])[] => fields.filter(isAnswered).flatMap((f) => (f.places ?? []).filter((p) => p.page === page).map((p) => p.box));

/** What the file says in a blank. */
export function heldBy(b: SheetBlank, fields: readonly FormBlank[]): BlankValue {
  const f = b.field === undefined ? undefined : fields.find((x) => x.name === b.field);
  if (b.kind === "checkbox") return f !== undefined && (b.option !== undefined ? f.value === b.option : f.value === true);
  return typeof f?.value === "string" ? f.value : "";
}

/** The other places that show the same answer. */
export const twinsOf = <B extends SheetBlank>(b: B, blanks: readonly B[]): B[] => (b.field === undefined ? [] : blanks.filter((o) => o !== b && o.field === b.field && o.option === b.option));

/** The fields with another answer than the file has, and the pages of the PDF (from 0) that show one of them. */
export function changedFields<B extends SheetBlank>(fields: readonly FormBlank[], blanks: readonly B[], now: (b: B) => BlankValue): { values: FieldValues; pages: number[] } {
  const values: FieldValues = {};
  const pages = new Set<number>();
  for (const f of fields) {
    // The first place counts; the others follow it.
    const own = blanks.filter((b) => b.field === f.name && !b.again);
    if (own.length === 0 || !answers(f)) continue;
    let value: string | boolean;
    if (f.kind === "radio") value = own.find((b) => isFilled(now(b)))?.option ?? "";
    else if (f.kind === "checkbox") value = now(own[0]!) === true;
    else {
      const v = now(own[0]!);
      // A signature lies on the page, not in the field.
      if (typeof v === "boolean") continue;
      const text = typeof v === "string" ? v : v.join(" ");
      value = f.multiline ? text : text.replace(/\s*\n\s*/g, " ");
    }
    if (value === (f.value ?? (f.kind === "checkbox" ? false : ""))) continue;
    values[f.name] = value;
    for (const p of f.places ?? []) pages.add(p.page - 1);
  }
  return { values, pages: [...pages].sort((a, b) => a - b) };
}
