/**
 * Working with what was read: the text, words and tables of a document, its fields, invoices and bank statements.
 * No networks and no pictures in here: screens import `@freedomscan/ocr/documents` and do not carry the reader along.
 */
export {
  asDocument,
  blockText,
  cellId,
  columnsAcross,
  type DocInput,
  documentTables,
  documentText,
  documentWords,
  FEW_LETTERS,
  isFurniture,
  isPicture,
  lineChars,
  lineWords,
  mergeDocuments,
  tableGrid,
  textUnits,
  type TextUnit,
  toComparePages,
  toOcrPages,
  withTexts,
} from "./document.ts";
export { detectLanguages, runsFromTheRight } from "./lang.ts";
export { charWidth, countLines, type Face, textWidth } from "./metrics.ts";

// Invoices and bank statements
export { readInvoice, type ReadInvoiceOptions } from "./finance/invoice.ts";
export { readStatement, type ReadStatementOptions } from "./finance/statement.ts";
export { type DocumentField, type DocumentFieldsInput, type DocumentFieldsResult, readDocumentFields } from "./finance/fields.ts";
export { goodsOnTheRight, parseInvoiceQr, readRightQr } from "./finance/qr.ts";
export { amountInWords, parseAmountInWords } from "./finance/words.ts";
export { checkTaxId } from "./finance/tax-id.ts";
export { recheckInvoice, recheckStatement } from "./finance/recheck.ts";

export type * from "./types.ts";
export type * from "./finance/types.ts";
