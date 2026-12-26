/**
 * Writes a PDF piece by piece. pdf-lib's own `save` builds the whole file in memory (and copies it
 * byte by byte); a phone page has no room for a hundred scans. Here every object goes to a sink as
 * soon as it is ready, and pictures can stay in their files: `FileStream` only carries the name and
 * the length, the sink copies the bytes.
 *
 * Layout as pdf-lib's: streams, catalog and pages as plain objects, everything else packed in
 * object streams, one cross-reference stream at the end.
 */
import {
  PDFArray,
  PDFCatalog,
  PDFDict,
  PDFHeader,
  PDFHexString,
  PDFInvalidObject,
  PDFName,
  PDFObjectStream,
  PDFPageLeaf,
  PDFPageTree,
  PDFRawStream,
  PDFStream,
  type PDFContext,
  type PDFDocument,
  type PDFObject,
  type PDFRef,
} from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import { PRODUCER, collectGarbage } from "./pdf.ts";
import { concatBytes, latin1Bytes } from "./util/bytes.ts";

/** Where the PDF goes. Calls come one after another; each is awaited. */
export interface PdfSink {
  write(bytes: Uint8Array): void | Promise<void>;
  /** Append a file of `size` bytes (`FileStream.file`), or of it only what lies between `from` and `to`. */
  copy(file: string, size: number, from?: number, to?: number): void | Promise<void>;
}

/** The PDF as bytes; for tests, servers and small files. */
export function memorySink(readFile: (file: string) => Uint8Array | Promise<Uint8Array> = () => Promise.reject(new Error("no files here"))): PdfSink & { bytes(): Uint8Array<ArrayBuffer> } {
  const parts: Uint8Array[] = [];
  return {
    write: (b) => void parts.push(b.slice()),
    async copy(file, size, from = 0, to = size) {
      const b = await readFile(file);
      if (b.length !== size) throw new Error(`${file} changed while the PDF was written`);
      parts.push(b.subarray(from, to));
    },
    bytes: () => concatBytes(parts),
  };
}

/** A stream whose bytes stay in a file of `size` bytes until the PDF is written: `part.lead`, then the file from `part.from` to `part.to`. */
export class FileStream extends PDFStream {
  readonly file: string;
  readonly size: number;
  readonly part: { lead: Uint8Array; from: number; to: number };
  constructor(dict: PDFDict, file: string, size: number, part: FileStream["part"]) {
    super(dict);
    this.file = file;
    this.size = size;
    this.part = part;
  }
  override clone(context?: PDFContext): FileStream {
    return new FileStream(this.dict.clone(context), this.file, this.size, this.part);
  }
  override getContentsSize(): number {
    return this.part.lead.length + this.part.to - this.part.from;
  }
  override getContents(): Uint8Array {
    throw new Error("the bytes of this stream are in a file");
  }
  override getContentsString(): string {
    throw new Error("the bytes of this stream are in a file");
  }
}

export interface WriteOptions {
  onProgress?: (fraction: number) => void;
  /** Bytes collected before the sink is called. */
  chunk?: number;
}

const PER_STREAM = 100;
const typeOf = (d: PDFDict): string | undefined => {
  const t = d.lookup(PDFName.of("Type"));
  return t instanceof PDFName ? t.decodeText() : undefined;
};

class Out {
  /** Bytes given out so far: the offset of what comes next. */
  offset = 0;
  private readonly sink: PdfSink;
  private buf: Uint8Array;
  private used = 0;

  constructor(sink: PdfSink, size: number) {
    this.sink = sink;
    this.buf = new Uint8Array(size);
  }

  async flush(): Promise<void> {
    if (this.used === 0) return;
    await this.sink.write(this.buf.subarray(0, this.used));
    this.used = 0;
  }

  async bytes(b: Uint8Array): Promise<void> {
    if (b.length > this.buf.length - this.used) await this.flush();
    if (b.length > this.buf.length) await this.sink.write(b);
    else {
      this.buf.set(b, this.used);
      this.used += b.length;
    }
    this.offset += b.length;
  }

  text(s: string): Promise<void> {
    return this.bytes(latin1Bytes(s));
  }

  async object(o: Pick<PDFObject, "sizeInBytes" | "copyBytesInto">): Promise<void> {
    const b = new Uint8Array(o.sizeInBytes());
    o.copyBytesInto(b, 0);
    await this.bytes(b);
  }

  async file({ file, size, part: { lead, from, to } }: FileStream): Promise<void> {
    await this.bytes(lead);
    await this.flush();
    await this.sink.copy(file, size, from, to);
    this.offset += to - from;
  }
}

type Entry = [kind: 1, offset: number, generation: number] | [kind: 2, container: number, index: number];

/** Cross-reference table as a stream (needed for packed objects). Includes itself. */
function crossReference(ctx: PDFContext, entries: Map<number, Entry>, self: PDFRef, offset: number): PDFRawStream {
  entries.set(self.objectNumber, [1, offset, 0]);
  const numbers = [...entries.keys()].sort((a, b) => a - b);
  let width = 1;
  for (let max = Math.max(offset, self.objectNumber); max > 0xff; max = Math.floor(max / 256)) width++;
  const row = 1 + width + 2;
  // Object 0 heads the (empty) list of free objects.
  const table = new Uint8Array((numbers.length + 1) * row);
  table.set([0xff, 0xff], row - 2);
  const index: number[] = [0, 1];
  let at = row;
  let last = 0;
  for (const n of numbers) {
    const [kind, a, b] = entries.get(n)!;
    table[at] = kind;
    for (let i = width, v = a; i > 0; i--, v = Math.floor(v / 256)) table[at + i] = v % 256;
    table[at + width + 1] = b >> 8;
    table[at + width + 2] = b & 0xff;
    at += row;
    if (n === last + 1) index[index.length - 1]! += 1;
    else index.push(n, 1);
    last = n;
  }
  const { Root, Info, ID } = ctx.trailerInfo;
  const dict = ctx.obj({ Type: "XRef", Filter: "FlateDecode", Size: last + 1, W: [1, width, 2], Index: index });
  if (Root) dict.set(PDFName.of("Root"), Root);
  if (Info) dict.set(PDFName.of("Info"), Info);
  if (ID) dict.set(PDFName.of("ID"), ID);
  return PDFRawStream.of(dict, zlibSync(table));
}

function fileId(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
}

/** Write `doc` (not encrypted) to `sink`; returns its size. The document can't be used afterwards. */
export async function writePdf(doc: PDFDocument, sink: PdfSink, opts: WriteOptions = {}): Promise<number> {
  const ctx = doc.context;
  doc.setProducer(PRODUCER);
  doc.setModificationDate(new Date());
  await doc.flush();
  delete ctx.trailerInfo.Encrypt;
  collectGarbage(doc);

  // Keep the first half of an existing id: it says which file this one was made from.
  const id = ctx.lookup(ctx.trailerInfo.ID);
  const first = id instanceof PDFArray ? id.lookup(0) : undefined;
  const now = PDFHexString.of(fileId());
  ctx.trailerInfo.ID = ctx.obj([first instanceof PDFHexString ? first : now, now]);

  const out = new Out(sink, opts.chunk ?? 1 << 20);
  // Object and cross-reference streams need PDF 1.5.
  const [major, minor] = ctx.header.getVersionString().split(".").map(Number);
  await out.object(major === 1 && (minor ?? 0) < 7 ? PDFHeader.forVersion(1, 7) : ctx.header);
  await out.text("\n\n");

  const entries = new Map<number, Entry>();
  const packed: [PDFRef, PDFObject][] = [];
  const objects = ctx.enumerateIndirectObjects();

  const plain = async (ref: PDFRef, object: PDFObject) => {
    entries.set(ref.objectNumber, [1, out.offset, ref.generationNumber]);
    await out.text(`${ref.objectNumber} ${ref.generationNumber} obj\n`);
    if (object instanceof PDFStream) {
      object.updateDict();
      await out.object(object.dict);
      await out.text("\nstream\n");
      if (object instanceof FileStream) await out.file(object);
      else await out.bytes(object.getContents());
      await out.text("\nendstream");
    } else await out.object(object);
    await out.text("\nendobj\n\n");
  };

  for (const [i, [ref, object]] of objects.entries()) {
    // Tables and containers of the file this document was read from; they are made anew below.
    if (object instanceof PDFRawStream && ["XRef", "ObjStm"].includes(typeOf(object.dict) ?? "")) continue;
    const alone =
      object instanceof PDFStream ||
      object instanceof PDFInvalidObject ||
      object instanceof PDFCatalog ||
      object instanceof PDFPageTree ||
      object instanceof PDFPageLeaf ||
      ref.generationNumber !== 0 ||
      (object instanceof PDFDict && typeOf(object) === "Sig");
    if (alone) await plain(ref, object);
    else packed.push([ref, object]);
    if (i % 64 === 0) opts.onProgress?.(i / objects.length);
  }
  for (let at = 0; at < packed.length; at += PER_STREAM) {
    const part = packed.slice(at, at + PER_STREAM);
    const container = ctx.nextRef();
    for (const [i, [ref]] of part.entries()) entries.set(ref.objectNumber, [2, container.objectNumber, i]);
    await plain(container, PDFObjectStream.withContextAndObjects(ctx, part, true));
  }
  const start = out.offset;
  const self = ctx.nextRef();
  const table = crossReference(ctx, entries, self, start);
  await plain(self, table);
  await out.text(`startxref\n${start}\n%%EOF\n`);
  await out.flush();
  opts.onProgress?.(1);
  return out.offset;
}
