/**
 * A comma read as a full stop turns 88,318 into 88.3. One number alone does not tell, but the column
 * it stands in does: the other numbers there show which mark divides thousands and which decimals.
 */
import type { TableCell } from "../types.ts";

type Mark = "," | ".";
const other = (m: Mark): Mark => (m === "," ? "." : ",");

interface Amount {
  before: string;
  /** Digits between the marks: ["1", "234", "50"]. */
  groups: string[];
  marks: Mark[];
  after: string;
  /** Digits behind the last mark: 3 for thousands, 2 for cents. */
  last: number;
}

function amountOf(text: string): Amount | null {
  const m = /^([^\d\n]*)(\d+(?:[.,]\d+)+)([^\d\n]*)$/.exec(text);
  if (!m) return null;
  const groups = m[2]!.split(/[.,]/);
  const last = groups[groups.length - 1]!.length;
  // Dates (2026.05.28), versions and measures (0.125) are something else.
  const whole = groups.slice(0, last === 3 ? undefined : -1);
  if ((last !== 2 && last !== 3) || whole.slice(1).some((g) => g.length !== 3) || (whole.length > 1 && !/^[1-9]\d{0,2}$/.test(whole[0]!))) return null;
  return { before: m[1]!, groups, marks: m[2]!.match(/[.,]/g) as Mark[], after: m[3]!, last };
}

/** At least three numbers say so, and three times as many as say the opposite. */
const clear = (yes: number, no: number): boolean => yes >= 3 && yes >= 3 * no;

/** Puts marks right that contradict the rest of their column. Cells read from a file are exact and stay. */
export function mendMarks(cells: readonly TableCell[], headerRows: number, exact: (c: TableCell) => boolean): void {
  const columns = new Map<number, { c: TableCell; a: Amount }[]>();
  for (const c of cells) {
    if (c.row < headerRows || c.columnSpan > 1 || !c.text) continue;
    const a = amountOf(c.text);
    if (a) columns.set(c.column, [...(columns.get(c.column) ?? []), { c, a }]);
  }
  for (const list of columns.values()) {
    const votes = { thousands: { ",": 0, ".": 0 }, decimal: { ",": 0, ".": 0 } };
    for (const { a } of list) {
      const end = a.marks[a.marks.length - 1]!;
      if (a.last === 2) votes.decimal[end]++;
      for (const m of a.last === 2 ? a.marks.slice(0, -1) : a.marks) votes.thousands[m]++;
    }
    const cents = ([",", "."] as const).find((m) => clear(votes.decimal[m], votes.decimal[other(m)]));
    // Without cents in the column a mark before three digits divides thousands.
    const whole = votes.decimal[","] + votes.decimal["."] === 0 ? ([",", "."] as const).find((m) => clear(votes.thousands[m], votes.thousands[other(m)])) : undefined;
    const decimal = cents ?? (whole && other(whole));
    if (!decimal) continue;
    for (const { c, a } of list) {
      // Three digits behind the mark of the cents: thousands, or a third decimal? The print has to say.
      if (exact(c) || (cents && a.last === 3)) continue;
      const text = a.before + a.groups.map((g, i) => g + (i === a.marks.length ? "" : a.last === 2 && i === a.marks.length - 1 ? decimal : other(decimal))).join("") + a.after;
      if (text === c.text) continue;
      c.text = text;
      c.confidence = Math.min(c.confidence, 0.75);
    }
  }
}
