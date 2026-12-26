/** Formulas as a Word file, where they can be edited like any other of Word's own. */
import { wordParts } from "@freedomscan/ocr/formula";
import { mathMl } from "../../lib/math.ts";
import { createZip } from "../../lib/zip.ts";

export const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** (One that isn't finished can't be set, and is left out.) */
export function formulasDocx(tex: readonly string[], paper: "a4" | "letter"): Uint8Array {
  const text = new TextEncoder();
  const ready = tex.map(mathMl).filter((ml) => ml !== null);
  return createZip(wordParts(ready, paper).map(([name, content]) => ({ name, bytes: text.encode(content) })));
}
