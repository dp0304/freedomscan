import type { OcrPage } from "../../types.ts";

/** An OCR page: one line per string, tabs make separate lines side by side (label and amount columns). */
export function page(rows: string[], n = 1): OcrPage {
  const lines: OcrPage["lines"] = [];
  rows.forEach((row, r) => {
    row.split("\t").forEach((text, c) => {
      const box: [number, number, number, number] = [0.1 + c * 0.4, 0.1 + r * 0.05, 0.1 + c * 0.4 + 0.012 * text.length, 0.13 + r * 0.05];
      lines.push({ text, box, words: [] });
    });
  });
  return { page: n, text: lines.map((l) => l.text).join("\n"), lines };
}

/** "before→after" for each edit, "before→?[options]" when the user has to decide. */
export const brief = (edits: readonly { before: string; after: string | null; options?: string[] }[]): string[] =>
  edits.map((e) => `${e.before}→${e.after ?? `?${e.options ? `[${e.options.join("|")}]` : ""}`}`);
