/** What was filled in: the words of every blank, blanks of one's own, signatures, and what was moved. Pure; every step can be taken back. */
import { type BlankValue, isFilled, twinsOf } from "@freedomscan/core/sheet";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import { type FormPage, layersFor, signatureFor } from "@freedomscan/studio/forms";
import type { Layer } from "@freedomscan/studio/types";

/** A signature as a picture, cut to its ink. */
export interface Ink {
  id: string;
  url: string;
  width: number;
  height: number;
}

/** How far something was moved, in shares of the page, and how much larger it was made. */
export interface Shift {
  x: number;
  y: number;
  size: number;
}
export const UNMOVED: Shift = { x: 0, y: 0, size: 1 };

export interface Answers {
  values: ReadonlyMap<string, BlankValue>;
  /** Where the form has no blank and somebody wrote all the same. */
  free: readonly FoundBlank[];
  shifts: ReadonlyMap<string, Shift>;
  signed: ReadonlyMap<string, Ink>;
}
export const NOTHING: Answers = { values: new Map(), free: [], shifts: new Map(), signed: new Map() };

const same = (a: BlankValue | undefined, b: BlankValue): boolean => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : (a || "") === (b || ""));

/** `value` in a blank, and in every other place of the file that shows it. Of boxes that answer one question only one stays ticked. */
export function withAnswer(a: Answers, blanks: readonly FoundBlank[], b: FoundBlank, value: BlankValue): Answers {
  if (same(a.values.get(b.name), value) && !a.signed.has(b.name)) return a;
  const values = new Map(a.values);
  const put = (x: FoundBlank, v: BlankValue) => {
    for (const y of [x, ...twinsOf(x, blanks)]) values.set(y.name, v);
  };
  if (value === true && b.kind === "checkbox" && b.group) for (const o of blanks) if (o.group === b.group && o.name !== b.name && a.values.get(o.name) === true) put(o, false);
  put(b, value);
  if (!a.signed.has(b.name)) return { ...a, values };
  const signed = new Map(a.signed);
  signed.delete(b.name);
  return { ...a, values, signed };
}

export function withSignature(a: Answers, b: FoundBlank, ink: Ink): Answers {
  return { ...a, values: new Map(a.values).set(b.name, true), signed: new Map(a.signed).set(b.name, ink) };
}

export const withBlank = (a: Answers, b: FoundBlank): Answers => ({ ...a, free: [...a.free, b] });

/** A blank of one's own, gone with everything about it. */
export function withoutBlank(a: Answers, name: string): Answers {
  const without = <V>(m: ReadonlyMap<string, V>) => new Map([...m].filter(([k]) => k !== name));
  return { ...a, free: a.free.filter((b) => b.name !== name), values: without(a.values), shifts: without(a.shifts) };
}

export const shiftOf = (a: Answers, b: Pick<FoundBlank, "name">): Shift => a.shifts.get(b.name) ?? UNMOVED;
export function withShift(a: Answers, b: FoundBlank, s: Shift): Answers {
  const [x0, y0, x1, y1] = b.box;
  // Enough of it stays on the paper to take hold of it again.
  const x = Math.min(0.96 - x0, Math.max(0.04 - x1, s.x));
  const y = Math.min(0.99 - y1, Math.max(0.01 - y0, s.y));
  return { ...a, shifts: new Map(a.shifts).set(b.name, { x, y, size: Math.min(3, Math.max(0.5, s.size)) }) };
}

/** The blank where it is now. */
export function placed(b: FoundBlank, s: Shift): FoundBlank {
  if (s.x === 0 && s.y === 0) return b;
  const move = ([x0, y0, x1, y1]: FoundBlank["box"]): FoundBlank["box"] => [x0 + s.x, y0 + s.y, x1 + s.x, y1 + s.y];
  return { ...b, box: move(b.box), parts: b.parts.map((p) => ({ ...p, box: move(p.box), base: p.base + s.y })) };
}

/** Answers in the fields of a PDF get their look from the file, mostly this one. */
const FIELD_INK = "#16181d";

/** A blank with what stands in it, as it lies on its page. */
export function layersIn(a: Answers, b: FoundBlank, page: FormPage, color: string): Layer[] {
  const s = shiftOf(a, b);
  const at = placed(b, s);
  const ink = a.signed.get(b.name);
  if (ink) {
    const l = signatureFor(at, ink, color, page);
    // Larger from its left end, like writing.
    return s.size === 1 ? [l] : [{ ...l, w: l.w * s.size, h: l.h * s.size, cx: l.cx + ((s.size - 1) * l.w) / 2 }];
  }
  if (b.kind === "signature") return [];
  return layersFor(at, a.values.get(b.name) ?? "", { color: b.field === undefined ? color : FIELD_INK }, { ...page, size: page.size * s.size });
}

// ------------------------------------------------------------------------------------- steps
export interface Steps {
  past: readonly Answers[];
  now: Answers;
  future: readonly Answers[];
  /** What the last step was about: more of the same is one step. */
  about: string | null;
}
export const firstStep = (now: Answers): Steps => ({ past: [], now, future: [], about: null });
export function step(s: Steps, now: Answers, about: string | null = null): Steps {
  if (now === s.now) return s;
  return about !== null && about === s.about ? { ...s, now, future: [] } : { past: [...s.past, s.now], now, future: [], about };
}
/** A blank of one's own goes away again. Left empty, it was never there: nothing to take back. */
export function dropStep(s: Steps, name: string): Steps {
  if (!s.now.free.some((b) => b.name === name)) return s;
  const before = s.past.at(-1);
  return before && !before.free.some((b) => b.name === name) && !isFilled(s.now.values.get(name) ?? "") ? { past: s.past.slice(0, -1), now: before, future: [], about: null } : step(s, withoutBlank(s.now, name));
}
export const stepBack = (s: Steps): Steps => (s.past.length ? { past: s.past.slice(0, -1), now: s.past.at(-1)!, future: [s.now, ...s.future], about: null } : s);
export const stepForward = (s: Steps): Steps => (s.future.length ? { past: [...s.past, s.now], now: s.future[0]!, future: s.future.slice(1), about: null } : s);
