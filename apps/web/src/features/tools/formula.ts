/**
 * Formulas on photos, screenshots and pages of a PDF: where they are (found, or framed by hand), and what they say as
 * LaTeX. A picture of one formula is read by itself. The network that reads them is fetched when the first one waits
 * for it and somebody agreed; formulas are found by themselves where a page has text, or the text reader is here.
 */
import { type Box, findFormulas, snapTo, tidyTex } from "@freedomscan/ocr/formula";
import type { DocPage } from "@freedomscan/ocr";
import { blobToCanvas, blobToRgba, canvasToBlob, isHeic } from "../../lib/codec.ts";
import { formulaState, type Ink, inkOn, prepareFormula, readFormulaAt } from "../../lib/read/formula.ts";
import type { NetState } from "../../lib/read/netState.ts";
import { readPicture } from "../../lib/read/reader.ts";
import type { PdfSource } from "./common.tsx";
import { emptyWork, type Job, type Picture, type Sheet, Sheets, sheetsOf, type SheetWork } from "./sheets.ts";

export interface Formula {
  id: string;
  /** The key of its page. */
  sheet: string;
  /** Fractions of the page as it lies. */
  box: Box;
  /** found: it is there, and nobody asked for it yet. unread: there it is, but it can't be made out. */
  state: "found" | "waiting" | "reading" | "read" | "unread";
  /** LaTeX without dollar signs. */
  tex: string;
  /** Read with doubts, and nobody has looked at it yet. */
  check: boolean;
}

export interface FormulaSheet extends Sheet<DocPage> {
  ink: Ink | null;
  /** Its formulas were looked for. */
  searched: boolean;
}

export interface Work extends SheetWork<FormulaSheet> {
  formulas: readonly Formula[];
  net: NetState | null;
  agreed: { reader: boolean; formula: boolean };
}

/** Longest side of a photo that is kept. */
const MAX_SIDE = 3600;

async function pictureOf(photo: File): Promise<Picture> {
  const canvas = await blobToCanvas(photo, MAX_SIDE);
  const { width, height } = canvas;
  // What every browser can show stays as it is: a screenshot has clean edges.
  const blob = isHeic(photo) || Math.max(width, height) >= MAX_SIDE ? await canvasToBlob(canvas, "image/jpeg", 0.93) : photo;
  canvas.width = canvas.height = 0;
  return { blob, width, height, dpi: 0 };
}

const area = (b: Box): number => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const shared = (a: Box, b: Box): number => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]) / Math.max(1e-9, Math.min(area(a), area(b)));

let seq = 0;
const made = (sheet: string, box: Box, state: Formula["state"]): Formula => ({ id: `formula-${++seq}`, sheet, box, state, tex: "", check: false });

const open = (sources: readonly PdfSource[], photos: readonly File[]): FormulaSheet[] =>
  // Photos are never cut out of their surroundings here: frames belong to the picture as it came.
  sheetsOf(sources, photos).map((s) => ({ ...s, ...(s.source instanceof File ? { scan: false } : {}), ink: null, searched: false }));

/** Bytes that waiting formulas need before they can be read. */
export const lacking = ({ net, formulas }: Pick<Work, "net" | "formulas">): number => (net?.kind === "missing" && formulas.some((f) => f.state === "waiting") ? net.bytes : 0);

export class Formulas extends Sheets<DocPage, FormulaSheet, Work> {
  protected readonly lanes = ["ink", "text", "find", "formula"];

  constructor(sources: readonly PdfSource[], photos: readonly File[]) {
    super({ ...emptyWork, sheets: open(sources, photos), formulas: [], net: null, agreed: { reader: false, formula: false } });
  }
  override start(): void {
    super.start();
    void formulaState().then((net) => this.put({ net }));
  }

  /** More pages; the index of the first. */
  take(sources: readonly PdfSource[], photos: readonly File[]): number {
    const first = this.state.sheets.length;
    this.put({ sheets: [...this.state.sheets, ...open(sources, photos)] });
    return first;
  }
  agree(): void {
    this.put({ agreed: { ...this.state.agreed, formula: true }, broken: null });
  }
  override decline(): void {
    super.decline();
    this.put({ agreed: { reader: false, formula: false } });
  }

  // --------------------------------------------------------------------------------------- formulas
  /** A frame drawn by hand goes to the ink it was meant for; what was only found there gives way. */
  frame(sheet: FormulaSheet, drawn: Box): string {
    const { picture, ink } = sheet;
    const box = picture && ink ? (snapTo(drawn, ink.marks, picture.height / picture.width) as Box) : drawn;
    const f = made(sheet.key, box, "waiting");
    this.put({ formulas: [...this.state.formulas.filter((o) => !(o.sheet === sheet.key && o.state === "found" && shared(o.box, box) > 0.5)), f] });
    return f.id;
  }
  /** These are wanted: one that was found, one to be tried again, or all of a page. */
  want(ids: readonly string[]): void {
    this.put({ formulas: this.state.formulas.map((f) => (ids.includes(f.id) && (f.state === "found" || f.state === "unread") ? { ...f, state: "waiting" } : f)) });
  }
  write(id: string, tex: string): void {
    this.edit(id, { tex, state: tex.trim() ? "read" : "unread", check: false });
  }
  confirm(id: string): void {
    this.edit(id, { check: false });
  }
  /** Gives back what puts it there again. */
  remove(id: string): () => void {
    const before = this.state.formulas;
    const at = before.findIndex((f) => f.id === id);
    const gone = before[at];
    this.put({ formulas: before.filter((f) => f.id !== id) });
    return () => gone && this.put({ formulas: [...this.state.formulas.slice(0, at), gone, ...this.state.formulas.slice(at)] });
  }
  private edit(id: string, part: Partial<Formula>): void {
    this.put({ formulas: this.state.formulas.map((f) => (f.id === id ? { ...f, ...part } : f)) });
  }

  // ------------------------------------------------------------------------------------------ lanes
  protected understood(layout: DocPage): DocPage {
    return layout;
  }
  protected override fetch(): Job | null {
    return lacking(this.state) && this.state.agreed.formula ? this.download({ what: "formula", work: prepareFormula, after: async () => ({ net: await formulaState() }) }) : null;
  }
  protected job(lane: string): Job | null {
    const { reader, net, formulas } = this.state;
    if (lane === "ink") {
      const s = this.turn().find((x) => !x.ink && !x.failed && (x.picture ?? x.source instanceof File));
      return s
        ? {
            key: s.key,
            work: async (signal) => {
              const picture = s.picture ?? (await pictureOf(s.source as File));
              const ink = await inkOn(picture.blob, { signal });
              this.change(s.key, () => ({ picture, ink }));
            },
          }
        : null;
    }
    if (lane === "text") {
      // Only the photo in view, and only where that takes no download.
      const s = this.turn()[0];
      if (!s || !(s.source instanceof File) || !s.picture || !s.ink || s.ink.one || s.read || s.searched || reader?.kind !== "stored") return null;
      const { blob } = s.picture;
      return {
        key: s.key,
        work: async (signal) => {
          const read = await readPicture(await blobToRgba(blob), { signal, onProgress: this.progress(s.key) });
          this.change(s.key, { read });
        },
        failed: () => this.change(s.key, () => ({ searched: true })),
      };
    }
    if (lane === "find") {
      const s = this.turn().find((x) => x.ink && !x.searched && (x.ink.one || x.read));
      return s ? { key: s.key, work: async () => this.find(s, s.ink!) } : null;
    }
    const order = this.turn().map((s) => s.key);
    const f = formulas.filter((x) => x.state === "waiting").sort((a, b) => order.indexOf(a.sheet) - order.indexOf(b.sheet))[0];
    if (!f || !net || net.kind === "missing") return null;
    return {
      key: f.id,
      work: net.kind === "none" ? () => Promise.reject(new Error("no formulas here")) : (signal) => this.readOne(f, signal),
      failed: () => this.edit(f.id, { state: "unread" }),
    };
  }

  private find(s: FormulaSheet, { one, marks }: Ink): void {
    const mine = this.state.formulas.filter((f) => f.sheet === s.key);
    const boxes = one ? [one] : findFormulas(s.read, marks);
    const fresh = boxes.filter((b) => !mine.some((f) => shared(f.box, b) > 0.5)).map((b) => made(s.key, b, one ? "waiting" : "found"));
    this.put({ sheets: this.state.sheets.map((x) => (x.key === s.key ? { ...x, searched: true } : x)), formulas: [...this.state.formulas, ...fresh] });
  }

  private async readOne(f: Formula, signal: AbortSignal): Promise<void> {
    const picture = this.state.sheets.find((s) => s.key === f.sheet)?.picture;
    if (!picture) throw new Error("no picture");
    this.edit(f.id, { state: "reading" });
    const { tex, trust } = await readFormulaAt(picture.blob, f.box, { signal, onProgress: this.progress(f.id) });
    // Somebody may have typed it in the meantime.
    if (this.state.formulas.find((x) => x.id === f.id)?.state !== "reading") return;
    this.edit(f.id, trust === "none" ? { state: "unread" } : { state: "read", tex: tidyTex(tex), check: trust === "check" });
  }
}

/** The ones that were asked for, page by page and from top to bottom. */
export function listed({ sheets, formulas }: Pick<Work, "sheets" | "formulas">): Formula[] {
  const at = new Map(sheets.map((s, i) => [s.key, i]));
  return formulas.filter((f) => f.state !== "found").sort((a, b) => at.get(a.sheet)! - at.get(b.sheet)! || a.box[1] - b.box[1] || a.box[0] - b.box[0]);
}
