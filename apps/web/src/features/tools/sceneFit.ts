/**
 * Every picture has another empty margin around its drawing, so pictures of one height look like drawings of many
 * sizes that stand anywhere. With the margins known, the drawings on the cards are equally large and stand on one line.
 */
import type { CSSProperties } from "react";
import type { SceneArt } from "../../components/Art.tsx";

/** Of the drawing in `packages/ui/art/scenes/<name>.webp`: width and height (picture height = 1), empty share right and below. */
const DRAWN: Partial<Record<SceneArt, readonly [width: number, height: number, right: number, below: number]>> = {
  book: [1.18, 0.89, 0.00, 0.05],
  carbon: [1.09, 0.89, 0.08, 0.05],
  collage: [0.69, 0.95, 0.21, 0],
  compare: [1.15, 0.86, 0.04, 0.07],
  compress: [1.14, 0.83, 0.02, 0.1],
  count: [0.94, 0.65, 0.11, 0.17],
  erase: [0.85, 0.85, 0.12, 0.05],
  excel: [0.84, 0.91, 0.21, 0],
  formula: [0.99, 0.77, 0.08, 0.1],
  id_card: [0.80, 0.93, 0.21, 0],
  id_photo: [0.83, 0.85, 0.01, 0.08],
  import_files: [0.91, 0.70, 0.12, 0.15],
  invoice: [1.00, 0.65, 0.10, 0.17],
  merge: [1.20, 0.86, 0.02, 0.05],
  mistakes: [0.79, 0.88, 0.15, 0.06],
  no_handwriting: [0.85, 0.90, 0.07, 0.02],
  packet: [1.00, 0.86, 0.11, 0.05],
  passport: [0.82, 0.93, 0.20, 0],
  ppt: [0.90, 0.67, 0.21, 0.15],
  redact: [1.04, 0.91, 0.05, 0.04],
  same_layout: [1.11, 0.81, 0.06, 0.09],
  send_pc: [0.97, 0.81, 0.14, 0.09],
  sign: [1.00, 0.94, 0.16, 0],
  statement: [0.91, 0.89, 0.07, 0.04],
  tamper: [0.77, 0.83, 0.21, 0.08],
  text: [1.29, 0.84, 0.13, 0.04],
  to_pdf: [1.13, 0.63, 0.06, 0.19],
  translate: [1.21, 0.86, 0.15, 0.04],
  word: [0.79, 0.91, 0.21, 0],
};

/** The box a drawing fills on a card of normal size. */
const BOX = { width: 148, height: 98 };

/** `cut`: the paper goes on below the edge of the card. */
export function sceneFit(name: SceneArt): { cut: boolean; style: CSSProperties } {
  const [width, height, right, below] = DRAWN[name] ?? [1, 0.9, 0.1, 0.05];
  return {
    cut: below === 0,
    style: { "--art-height": `${Math.round(Math.min(BOX.width / width, BOX.height / height))}px`, translate: `${right * 100}% ${below * 100}%` } as CSSProperties,
  };
}
