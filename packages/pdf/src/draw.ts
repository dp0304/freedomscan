/**
 * PageCanvas — writes content in *display space* (points, origin bottom-left of the page as the
 * user sees it, y up), independent of the page's CropBox offset and /Rotate. Everything is
 * appended as one new content stream wrapped in q/Q, so existing content is never altered.
 */
import { PDFName, type PDFDocument, type PDFFont, type PDFPage, type PDFRef } from "@cantoo/pdf-lib";
import { pageFrame, type PageFrame } from "./geometry.ts";
import { fontRuns, textWidth, type ResolvedFont } from "./fonts.ts";
import { latin1Bytes } from "./util/bytes.ts";
import { fmt, multiply, type Matrix } from "./util/num.ts";

export type Rgb = [number, number, number];

export interface TextStyle {
  color?: Rgb;
  /** Fill + stroke when the font has no bold face. */
  fauxBold?: boolean;
  /** Skewed text matrix when the font has no italic face. */
  fauxItalic?: boolean;
  /** Counter-clockwise rotation in degrees around (x, y). */
  angleDeg?: number;
}

const rgbOp = (c: Rgb, stroke = false) => `${c.map((v) => fmt(Math.min(1, Math.max(0, v)), 4)).join(" ")} ${stroke ? "RG" : "rg"}`;

export class PageCanvas {
  readonly page: PDFPage;
  readonly frame: PageFrame;
  private readonly doc: PDFDocument;
  private readonly parts: string[] = [];
  private readonly fontKeys = new Map<PDFFont, string>();
  private readonly gsKeys = new Map<string, string>();

  constructor(doc: PDFDocument, page: PDFPage) {
    this.doc = doc;
    this.page = page;
    page.node.normalize();
    this.frame = pageFrame(page);
  }

  get width(): number {
    return this.frame.width;
  }
  get height(): number {
    return this.frame.height;
  }

  push(...ops: string[]): void {
    this.parts.push(...ops);
  }

  fontKey(font: PDFFont): string {
    let key = this.fontKeys.get(font);
    if (!key) {
      key = this.page.node.newFontDictionary(font.name, font.ref).toString();
      this.fontKeys.set(font, key);
    }
    return key;
  }

  /** ExtGState resource for opacity / blend mode. Returns "" when nothing to set. */
  gs(opts: { fill?: number; stroke?: number; blend?: string }): string {
    const fill = opts.fill === undefined ? undefined : Math.min(1, Math.max(0, opts.fill));
    const stroke = opts.stroke === undefined ? undefined : Math.min(1, Math.max(0, opts.stroke));
    if (fill === undefined && stroke === undefined && !opts.blend) return "";
    const id = `${fill ?? ""}|${stroke ?? ""}|${opts.blend ?? ""}`;
    let key = this.gsKeys.get(id);
    if (!key) {
      const dict = this.doc.context.obj({ Type: "ExtGState" });
      if (fill !== undefined) dict.set(PDFName.of("ca"), this.doc.context.obj(fill));
      if (stroke !== undefined) dict.set(PDFName.of("CA"), this.doc.context.obj(stroke));
      if (opts.blend) dict.set(PDFName.of("BM"), PDFName.of(opts.blend));
      key = this.page.node.newExtGState("FsGS", this.doc.context.register(dict)).toString();
      this.gsKeys.set(id, key);
    }
    return `${key} gs`;
  }

  xobject(ref: PDFRef): string {
    return this.page.node.newXObject("FsX", ref).toString();
  }

  /** Draw a single line of text starting at (x, baseline y). Returns its width. */
  text(chain: ResolvedFont[], text: string, x: number, y: number, size: number, style: TextStyle = {}): number {
    if (!text) return 0;
    const angle = ((style.angleDeg ?? 0) * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const color = style.color ?? [0, 0, 0];
    const ops: string[] = ["BT", rgbOp(color)];
    if (style.fauxBold) ops.push(rgbOp(color, true), `${fmt(size * 0.035)} w`, "2 Tr");
    let base: Matrix = [cos, sin, -sin, cos, 0, 0];
    if (style.fauxItalic) base = multiply([1, 0, Math.tan((12 * Math.PI) / 180), 1, 0, 0], base);
    let cx = x;
    let cy = y;
    let total = 0;
    for (const run of fontRuns(chain, text)) {
      const encoded = run.font.pdf.encodeText(run.text).toString();
      ops.push(`${this.fontKey(run.font.pdf)} ${fmt(size)} Tf`);
      ops.push(`${fmt(base[0], 5)} ${fmt(base[1], 5)} ${fmt(base[2], 5)} ${fmt(base[3], 5)} ${fmt(cx)} ${fmt(cy)} Tm`);
      ops.push(`${encoded} Tj`);
      const w = textWidth([run.font], run.text, size);
      cx += w * cos;
      cy += w * sin;
      total += w;
    }
    ops.push("ET");
    this.parts.push(...ops);
    return total;
  }

  rect(x0: number, y0: number, x1: number, y1: number, opts: { fill?: Rgb; stroke?: Rgb; lineWidth?: number; radius?: number }): void {
    const x = Math.min(x0, x1);
    const y = Math.min(y0, y1);
    const w = Math.abs(x1 - x0);
    const h = Math.abs(y1 - y0);
    const ops: string[] = [];
    if (opts.fill) ops.push(rgbOp(opts.fill));
    if (opts.stroke) ops.push(rgbOp(opts.stroke, true), `${fmt(opts.lineWidth ?? 1)} w`);
    const r = Math.min(opts.radius ?? 0, w / 2, h / 2);
    if (r > 0) {
      const k = 0.5523 * r;
      ops.push(
        `${fmt(x + r)} ${fmt(y)} m`,
        `${fmt(x + w - r)} ${fmt(y)} l`,
        `${fmt(x + w - r + k)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + r - k)} ${fmt(x + w)} ${fmt(y + r)} c`,
        `${fmt(x + w)} ${fmt(y + h - r)} l`,
        `${fmt(x + w)} ${fmt(y + h - r + k)} ${fmt(x + w - r + k)} ${fmt(y + h)} ${fmt(x + w - r)} ${fmt(y + h)} c`,
        `${fmt(x + r)} ${fmt(y + h)} l`,
        `${fmt(x + r - k)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - r + k)} ${fmt(x)} ${fmt(y + h - r)} c`,
        `${fmt(x)} ${fmt(y + r)} l`,
        `${fmt(x)} ${fmt(y + r - k)} ${fmt(x + r - k)} ${fmt(y)} ${fmt(x + r)} ${fmt(y)} c`,
        "h",
      );
    } else {
      ops.push(`${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)} re`);
    }
    ops.push(opts.fill && opts.stroke ? "B" : opts.fill ? "f" : "S");
    this.parts.push(...ops);
  }

  polyline(points: [number, number][], opts: { color: Rgb; width: number }): void {
    if (points.length === 0) return;
    const ops = [rgbOp(opts.color, true), `${fmt(opts.width)} w`, "1 J", "1 j"];
    const [first, ...rest] = points;
    ops.push(`${fmt(first![0])} ${fmt(first![1])} m`);
    if (rest.length === 0) ops.push(`${fmt(first![0] + 0.01)} ${fmt(first![1])} l`);
    for (const [x, y] of rest) ops.push(`${fmt(x)} ${fmt(y)} l`);
    ops.push("S");
    this.parts.push(...ops);
  }

  /** Draw an image XObject with matrix `m` (unit square → display space). */
  image(ref: PDFRef, m: Matrix): void {
    this.parts.push("q", `${m.map((v) => fmt(v, 4)).join(" ")} cm`, `${this.xobject(ref)} Do`, "Q");
  }

  get isEmpty(): boolean {
    return this.parts.length === 0;
  }

  /** Append everything drawn so far to the page as one new content stream. */
  commit(opts: { artifact?: "Watermark" | "Background" } = {}): void {
    if (this.parts.length === 0) return;
    const m = this.frame.displayToUser;
    const lines = ["q", `${m.map((v) => fmt(v, 4)).join(" ")} cm`];
    if (opts.artifact) lines.push(`/Artifact <</Type /Pagination /Subtype /${opts.artifact}>> BDC`);
    lines.push(...this.parts);
    if (opts.artifact) lines.push("EMC");
    lines.push("Q", "");
    const ctx = this.doc.context;
    this.page.node.addContentStream(ctx.register(ctx.flateStream(latin1Bytes(lines.join("\n")), {})));
    this.parts.length = 0;
  }
}
