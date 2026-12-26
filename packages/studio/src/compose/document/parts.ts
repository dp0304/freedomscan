/** What a document consists of, before any design: drawn by `layout.ts`, exported by `model.ts`. */
import type { Span } from "../kit/rich.ts";

export interface Cell {
  /** Printed on tinted ground in front of the value. */
  label?: string;
  spans?: readonly Span[];
  /** Tick boxes instead of a value. */
  ticks?: readonly { text: string; on: boolean }[];
  /** Columns taken by the value, default 1. */
  span?: number;
  /** Lines of space even when empty: room to write by hand. */
  lines?: number;
}

export interface Signer {
  role: string;
  /** Printed small under the line. */
  name?: string;
  picture?: "signature" | "seal";
}

export type Part =
  | { kind: "title"; text: string; sub?: string }
  /** Small line, left and right. */
  | { kind: "meta"; left?: string; right?: string }
  | { kind: "heading"; text: string }
  | { kind: "text"; spans: readonly Span[]; indent?: boolean; align?: "left" | "center" | "right"; soft?: boolean; keep?: boolean }
  | { kind: "points"; items: readonly (readonly Span[])[]; mark: "han" | "number" | "dot" | "check" }
  /** Form with tinted labels. `pairs`: label/value pairs per row. */
  | { kind: "form"; pairs: number; rows: readonly (readonly Cell[])[]; /** Higher rows, to write in by hand. */ roomy?: boolean }
  | { kind: "table"; widths: readonly number[]; head: readonly string[]; rows: readonly (readonly string[])[]; align?: readonly ("left" | "center")[]; /** Last column: an empty box to tick. */ tick?: string }
  /** Boxes side by side to sign in. */
  | { kind: "boxes"; people: readonly Signer[] }
  /** Lines to sign on, one per person, with details above. */
  | { kind: "sign"; people: readonly (Signer & { details?: readonly { label: string; value: string }[] })[] }
  /** Who issued it and when, on the right, with the seal over both. */
  | { kind: "issuer"; name: string; date: string }
  /** Address and contact at the foot of the last page. */
  | { kind: "foot"; lines: readonly string[] }
  | { kind: "date"; text: string; align: "right" | "center" }
  | { kind: "amount"; words: string; figures: string; label: string };
