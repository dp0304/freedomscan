/** A pile of invoices, read page by page: which pages belong together, and what each invoice says. */
import type { DocPage } from "../types.ts";
import { readInvoice, type ReadInvoiceOptions } from "./invoice.ts";
import type { Invoice } from "./types.ts";

export interface PilePage {
  page: DocPage;
  /** Texts of the QR codes on it. */
  qr?: readonly string[];
  /** What the page says on its own (`readSlip`). */
  slip: Invoice;
  /** It came as a file of its own, a photo: joined to the one before only when something on it says so. */
  apart?: boolean;
}
export interface PiledInvoice {
  invoice: Invoice;
  /** Indexes into the pile. Page 1 of a value (`Found.page`) is the first of them. */
  pages: number[];
}

/** One page, as if it were a whole invoice. Read once per page: this is most of the work. */
export const readSlip = (page: DocPage, qr: readonly string[] = [], opts: ReadInvoiceOptions = {}): Invoice => readInvoice([page], { ...opts, ...(qr.length ? { qr: [...qr] } : {}) });

/**
 * A pile of invoices is usually one to a page. A page belongs to the one before when it carries the
 * same number, or when it has neither a number nor a total: goods that went on overleaf.
 */
function goesOn({ slip, apart }: PilePage, before: Invoice): boolean {
  if (slip.number) return slip.number.value === before.number?.value;
  // A photo on which nothing could be read is not the back of the one before: somebody has to see it.
  return !slip.total && !(apart && slip.items.length === 0);
}

/** Which pages are one invoice: indexes into the pile. */
export function groupsOf(pages: readonly PilePage[]): number[][] {
  const groups: number[][] = [];
  pages.forEach((p, i) => {
    const last = groups.at(-1);
    if (last && goesOn(p, pages[last[0]!]!.slip)) last.push(i);
    else groups.push([i]);
  });
  return groups;
}

/** All pages of one invoice together. */
export function readGroup(pages: readonly PilePage[], opts: ReadInvoiceOptions = {}): Invoice {
  if (pages.length === 1) return pages[0]!.slip;
  const qr = pages.flatMap((p) => p.qr ?? []);
  return readInvoice(pages.map((p) => p.page), { ...opts, ...(qr.length ? { qr } : {}) });
}

export const pileOf = (pages: readonly PilePage[], opts: ReadInvoiceOptions = {}): PiledInvoice[] => groupsOf(pages).map((at) => ({ invoice: readGroup(at.map((i) => pages[i]!), opts), pages: at }));
