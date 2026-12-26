/** What leaves the finance tools: a workbook whose sums go on calculating, or plain CSV. */
import type { Locale } from "@freedomscan/schema";
import { invoiceCsv, type InvoiceField, settled, statementCsv } from "@freedomscan/ocr/finance";
import { safeFileName } from "../../lib/download.ts";
import type { ToolOutput } from "./common.tsx";
import type { Account, Slip } from "./finance.ts";

export type Books = { slips: readonly Slip[] } | { accounts: readonly Account[] };
type Format = "xlsx" | "csv";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const file = (title: string, text: string): ToolOutput => ({ name: safeFileName(title, "csv"), bytes: new TextEncoder().encode(text), mime: "text/csv" });

export interface Titles {
  field: (id: InvoiceField | "currency") => string;
  /** Of a statement: date, time, text, counterparty, amount, balance, remarks, reference. */
  columns: readonly string[];
}

/** `title`: name of the file without its ending. */
export async function outputOf(format: Format, books: Books, { title, locale, titles }: { title: string; locale: Locale; titles: Titles }): Promise<ToolOutput> {
  // What somebody looked at isn't coloured any more.
  const invoices = "slips" in books ? books.slips.map((s) => settled(s.invoice, s.edit)) : [];
  if (format === "xlsx") {
    const { invoicesToXlsx, statementsToXlsx } = await import("@freedomscan/pdf/office");
    const opts = { title, language: locale === "zh-Hant" || locale === "zh-Hans" ? locale : ("en" as const) };
    const bytes = "slips" in books ? await invoicesToXlsx(invoices, opts) : await statementsToXlsx(books.accounts.map((a) => a.statement), opts);
    return { name: safeFileName(title, "xlsx"), bytes, mime: XLSX };
  }
  if ("slips" in books) return file(title, invoiceCsv(invoices, titles.field));
  const tables = books.accounts.map((a) => ({ name: a.name, text: statementCsv(a.statement, titles.columns) }));
  if (tables.length === 1) return file(title, tables[0]!.text);
  const { createZip } = await import("../../lib/zip.ts");
  return { name: safeFileName(title, "zip"), bytes: createZip(tables.map((x, i) => ({ name: safeFileName(`${i + 1} ${x.name}`, "csv"), bytes: file("", x.text).bytes }))), mime: "application/zip" };
}
