/**
 * Invoices and bank statements on their way into Excel. The pages are read by sheets.ts, their QR codes here; what
 * the numbers mean is worked out by @freedomscan/ocr. What people change lies on top of what was read.
 */
import { inferCurrency } from "@freedomscan/core";
import type { BankStatement, DocPage, StatementRow } from "@freedomscan/ocr";
import { readStatement } from "@freedomscan/ocr/documents";
import { type CheckedInvoice, checkInvoices, doubles, editStatement, type Filed, groupsOf, type InvoiceEdit, isEmpty, type PilePage, readGroup, readSlip, type RowEdit, rowKey, withFiled } from "@freedomscan/ocr/finance";
import type { Locale, RegionCode } from "@freedomscan/schema";
import { readCodes } from "../../lib/read/codes.ts";
import { corePages, understand } from "../upload/recognize.ts";
import type { PdfSource } from "./common.tsx";
import { emptyWork, type Job, readerBytes, type Sheet as Page, Sheets, sheetsOf, type SheetWork } from "./sheets.ts";

export type FinanceKind = "invoice" | "statement";

export interface Read {
  layout: DocPage;
  /** What its QR codes say; null: nobody looked yet. */
  codes: readonly string[] | null;
  /** What it would be filed as: that knows the words of more languages than the reader of invoices. */
  filed?: Filed;
}
export type Sheet = Page<Read>;
export interface Work extends SheetWork<Sheet> {
  /** What was corrected: by the key of an invoice, */
  invoices: Readonly<Record<string, InvoiceEdit>>;
  /** by the place of a booking (`rowId`), */
  rows: Readonly<Record<string, RowEdit>>;
  /** and the invoices that were left out. */
  gone: readonly string[];
  /** What money a paper here is in. */
  home: string;
  /** Some of it isn't in a file yet. */
  unsaved: boolean;
}

export class Finance extends Sheets<Read, Sheet, Work> {
  protected readonly lanes = ["codes"];
  /** What the files are called together. */
  readonly name: string;
  kind: FinanceKind;
  private readonly reader: { locale: Locale; region: RegionCode };

  constructor(first: { sources: readonly PdfSource[]; photos: readonly File[] }, name: string, kind: FinanceKind, reader: { locale: Locale; region: RegionCode }) {
    super({ ...emptyWork, sheets: sheetsOf(first.sources, first.photos), agreed: { reader: false }, invoices: {}, rows: {}, gone: [], home: inferCurrency("", reader), unsaved: false });
    this.name = name;
    this.kind = kind;
    this.reader = reader;
  }
  /** The same pages as something else. */
  as(kind: FinanceKind): void {
    this.kind = kind;
    this.wake();
  }
  agree(): void {
    this.put({ agreed: { reader: true }, broken: null });
  }

  noteInvoice(id: string, edit: InvoiceEdit): void {
    const { invoices } = this.state;
    this.put({ invoices: { ...invoices, [id]: { ...invoices[id], ...edit } }, unsaved: true });
  }
  noteRow(id: string, edit: RowEdit): void {
    const { rows } = this.state;
    this.put({ rows: { ...rows, [id]: { ...rows[id], ...edit } }, unsaved: true });
  }
  leaveOut(id: string, out: boolean): void {
    this.put({ gone: out ? [...this.state.gone, id] : this.state.gone.filter((x) => x !== id), unsaved: true });
  }
  /** Everything is in a file now. */
  saved(): void {
    if (this.state.unsaved) this.put({ unsaved: false });
  }

  protected async understood(layout: DocPage): Promise<Read> {
    const filed = await understand(await corePages([layout]), [layout], { ...this.reader, title: "" });
    return { layout, codes: null, filed };
  }
  /** The code on an invoice says number, date and sum without a doubt. */
  protected job(): Job | null {
    if (this.kind !== "invoice") return null;
    const s = this.turn().find((x) => x.read && !x.read.codes && !x.failed);
    if (!s) return null;
    const read = s.read!;
    return {
      key: s.key,
      work: async (signal) => {
        const { blob } = await this.pictureOf(s);
        const codes = await readCodes(blob, { signal });
        this.change(s.key, { read: { ...read, codes } });
      },
      // The print says the same.
      failed: () => this.change(s.key, { read: { ...read, codes: [] } }),
    };
  }
}
/** Work with corrections that nobody saved waits here while somebody looks at another part of the app. */
export const shelf: { finance: Finance | null } = { finance: null };

/** Bytes to be fetched, once somebody agreed. */
export const askOf = (work: Work): number => (work.agreed.reader ? 0 : readerBytes(work));
/** Pages that still have to be read; codes only confirm what is there. */
export const pendingOf = (work: Work): number => work.sheets.filter((s) => !s.read && !s.failed).length;

/** The files of what was picked: each PDF, and all photos together. */
function piles(sheets: readonly Sheet[]): Sheet[][] {
  const by = new Map<PdfSource | null, Sheet[]>();
  for (const s of sheets) {
    const from = s.source instanceof File ? null : s.source.pdf;
    const list = by.get(from);
    if (list) list.push(s);
    else by.set(from, [s]);
  }
  return [...by.values()];
}

/** What was worked out from these very pages. Every page that is read draws the screen again. */
function remembered<T>(work: (pages: readonly Read[]) => T): (pages: readonly Read[]) => T {
  const known = new WeakMap<Read, { pages: readonly Read[]; value: T }>();
  return (pages) => {
    const before = known.get(pages[0]!);
    if (before && before.pages.length === pages.length && before.pages.every((p, i) => p === pages[i])) return before.value;
    const value = work(pages);
    known.set(pages[0]!, { pages, value });
    return value;
  };
}
/** The page as filing saw it. */
const upright = ({ layout: { width, height } }: Read) => ({ width, height, rotation: 0 as const });
const slipOf = remembered(([p]) => withFiled(readSlip(p!.layout, p!.codes ?? []), p!.filed, [upright(p!)]));
const pileOf = (p: Read, apart: boolean): PilePage => ({ page: p.layout, qr: p.codes ?? [], slip: slipOf([p]), apart });
const wholeOf = remembered((pages) => withFiled(readGroup(pages.map((p) => pileOf(p, false))), pages[0]!.filed, pages.map(upright)));
const statementOf = remembered((pages) => readStatement(pages.map((p) => p.layout)));

/** An invoice with its corrections. */
export interface Slip extends CheckedInvoice {
  /** The key of its first page. */
  id: string;
  pages: Sheet[];
  /** The same one stands further up: its place in the list, from 0. */
  twin: number | null;
}

export interface Slips {
  slips: Slip[];
  /** Pages on which none was found: somebody who can read them may fill them in. */
  blank: Slip[];
  /** Those that were left out. */
  out: Slip[];
  /** What money any of them may be in, the likeliest first. */
  currencies: string[];
}
export function slipsOf({ sheets, invoices, gone, home }: Pick<Work, "sheets" | "invoices" | "gone" | "home">): Slips {
  const all = piles(sheets).flatMap((pile) => {
    const pages = pile.filter((s) => s.read);
    return groupsOf(pages.map((s) => pileOf(s.read!, s.source instanceof File))).map((at) => at.map((i) => pages[i]!));
  });
  const checked = checkInvoices(all.map((pages) => ({ read: pages.length > 1 ? wholeOf(pages.map((s) => s.read!)) : slipOf([pages[0]!.read!]), edit: invoices[pages[0]!.key] })), home);
  const slips = all.map((pages, i): Slip => ({ ...checked.invoices[i]!, id: pages[0]!.key, pages, twin: null }));
  const [out, stay] = [slips.filter((s) => gone.includes(s.id)), slips.filter((s) => !gone.includes(s.id))];
  const good = stay.filter((s) => !isEmpty(s.invoice));
  const twins = doubles(good.map((s) => s.invoice));
  return { slips: good.map((s, i) => ({ ...s, twin: twins.get(i) ?? null })), blank: stay.filter((s) => isEmpty(s.invoice)), out, currencies: checked.currencies };
}

/** A statement with its corrections. */
export interface Account {
  id: string;
  /** The file it came in. */
  name: string;
  statement: BankStatement;
  pages: Sheet[];
}
/** A booking by its page and its place there: it is the same one when more pages are read. */
export const rowId = (pages: readonly Sheet[], row: Pick<StatementRow, "page" | "box">): string => `${pages[row.page - 1]!.key}|${rowKey({ ...row, page: 0 })}`;

export function accountsOf({ sheets, rows }: Pick<Work, "sheets" | "rows">): Account[] {
  return piles(sheets).flatMap((pile) => {
    // A balance follows from the page before: they count from the first one on, as far as they are read.
    const gap = pile.findIndex((s) => !s.read && !s.failed);
    const pages = (gap < 0 ? pile : pile.slice(0, gap)).filter((s) => s.read);
    if (!pages.length) return [];
    const { key, source } = pile[0]!;
    const own = pages.flatMap((s, i) => Object.entries(rows).flatMap(([id, e]) => (id.startsWith(`${s.key}|`) ? [[id.replace(/^.*\|0:/, `${i + 1}:`), e] as const] : [])));
    const statement = editStatement(statementOf(pages.map((s) => s.read!)), Object.fromEntries(own));
    return statement.rows.length || own.length ? [{ id: key, name: source instanceof File ? source.name : source.pdf.name, statement, pages }] : [];
  });
}
