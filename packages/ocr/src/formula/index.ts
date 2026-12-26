/**
 * Pictures of formulas → LaTeX. The network itself is run by the apps (`@freedomscan/ocr-web/formula` in a browser).
 *
 *   const marks = inkMarks(page);                                   // pieces of ink, fractions of the page
 *   const boxes = findFormulas(docPage, marks);                     // … of a page that was read
 *   const box = snapTo(frame, marks, page.height / page.width);     // … or a frame drawn by hand
 *   const { tex, trust } = await readFormula(net, formulaSquares(cut));
 *   const parts = wordParts([mathml]);                              // of a .docx, from the MathML KaTeX makes
 */
export { wordParts } from "./docx.ts";
export { findFormulas, oneFormula, snapTo } from "./find.ts";
export { type Box, INK_SIDE, inkMarks, inkOf, inkPieces, type Mark, marksOf, writing } from "./ink.ts";
export { cleanLatex, shownTex, tidyTex } from "./latex.ts";
export { FORMULA_MODEL } from "./model.ts";
export { parseXml, toOmml, type XmlNode } from "./omml.ts";
export { FORMULA_SIDE, formulaSquares, type Grey } from "./picture.ts";
export { FORMULA_LIMIT, type FormulaNet, type FormulaReading, type FormulaRun, judge, readFormula, type Trust, understood } from "./read.ts";
