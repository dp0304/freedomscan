import type { BenchDoc } from "./common.ts";
import { INVOICE_DOCS } from "./invoices.ts";
import { STATEMENT_DOCS } from "./statements.ts";
import { TABLE_DOCS } from "./tables.ts";
import { TEXT_DOCS } from "./text.ts";

export type { BenchDoc } from "./common.ts";
export const DOCS: BenchDoc[] = [...TEXT_DOCS, ...TABLE_DOCS, ...INVOICE_DOCS, ...STATEMENT_DOCS];
