import type { DateUnit } from "@freedomscan/core";
import type { Box } from "./ink.ts";

export interface DraftPart extends Box {
  /** Where the letters stand. */
  base: number;
  cells?: number;
  unit?: DateUnit;
}

/** A blank while the page is looked at, in the pixels of its picture. */
export interface Draft extends Box {
  kind: "text" | "checkbox" | "signature" | "dropdown";
  look: "line" | "cell" | "cells" | "room" | "tick";
  label: string;
  section?: string;
  hint?: string;
  question?: string;
  group?: string;
  units?: DateUnit[];
  multiline?: boolean;
  /** So many small cells. */
  count?: number;
  parts: DraftPart[];
  /** It is a field of a PDF: its number in the list, which place of it, and what its file says about it. */
  field?: { index: number; place: number; name: string; label?: string; options?: readonly string[]; option?: string; maxLength?: number; again?: true };
}
