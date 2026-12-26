/**
 * @freedomscan/pdf/office — a recognized document (`OcrDocument` of @freedomscan/ocr) as Word, Excel,
 * PowerPoint, HTML, Markdown, CSV or text; invoices and bank statements as workbooks.
 * Pure TypeScript (only fflate for the ZIP container), so it runs in a worker. PDFs with text come
 * in through `pdfToDocument` of @freedomscan/pdf.
 */
export { documentToDocx, type DocxOptions } from "./docx/index.ts";
export { documentToXlsx, type OfficeLanguage, tablesToXlsx, type XlsxOptions } from "./xlsx.ts";
export { documentToPptx, type PptxOptions } from "./pptx.ts";
export { documentToHtml, type HtmlOptions } from "./html.ts";
export { type CsvOptions, documentToCsv, documentToMarkdown, documentToText, type MarkdownOptions, type TextOptions } from "./plain.ts";
export { type FinanceXlsxOptions, invoicesToXlsx, statementsToXlsx } from "./finance-xlsx.ts";
export { type Background, type ClearText, clearText, pageBackground } from "./background.ts";
export type { PageImages, PictureSource } from "./media.ts";
export type { Paper } from "./paper.ts";
