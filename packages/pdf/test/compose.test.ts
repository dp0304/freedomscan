import { describe, expect, it } from "vitest";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
  degrees,
} from "@cantoo/pdf-lib";
import { unzlibSync } from "fflate";
import { composePdf, composePdfBytes, memorySink, type ComposeInput, type PageStamp } from "../src/compose.ts";
import { editPages, extractText, getPdfInfo, isPdfError, listFormFields, mergePdfs, readDocumentMeta, splitPdf } from "../src/index.ts";
import { bytesToLatin1, indexOfBytes, latin1Bytes } from "../src/util/bytes.ts";
import { jpegImage, pngImage, sampleMeta } from "./helpers/fixtures.ts";

const N = (s: string) => PDFName.of(s);

/** A PDF with one line of text per page, bookmarks, a link from page 1 to every page and a form field on every page. */
async function booklet(words: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont("Helvetica");
  const pages = words.map((w, i) => {
    const page = doc.addPage([300, 400 + i * 10]);
    page.drawText(w, { x: 30, y: 350, size: 20, font });
    const field = doc.getForm().createTextField(`field-${w}`);
    field.setText(`value-${w}`);
    field.addToPage(page, { x: 30, y: 100, width: 200, height: 30, font });
    return page;
  });
  const ctx = doc.context;
  // Bookmarks: every page by its object, the last one by name.
  const names = ctx.obj([PDFHexString.fromText("last"), ctx.obj([pages[pages.length - 1]!.ref, N("Fit")])]);
  const tree = ctx.obj({});
  tree.set(N("Names"), names);
  const nameDict = ctx.obj({});
  nameDict.set(N("Dests"), ctx.register(tree));
  doc.catalog.set(N("Names"), nameDict);
  const root = ctx.obj({ Type: "Outlines" });
  const rootRef = ctx.register(root);
  const items = words.map((w, i) => {
    const item = ctx.obj({});
    item.set(N("Title"), PDFHexString.fromText(`chapter-${w}`));
    item.set(N("Parent"), rootRef);
    item.set(N("Dest"), i === words.length - 1 ? PDFHexString.fromText("last") : ctx.obj([pages[i]!.ref, N("Fit")]));
    return { item, ref: ctx.register(item) };
  });
  for (const [i, { item }] of items.entries()) {
    if (items[i - 1]) item.set(N("Prev"), items[i - 1]!.ref);
    if (items[i + 1]) item.set(N("Next"), items[i + 1]!.ref);
  }
  root.set(N("First"), items[0]!.ref);
  root.set(N("Last"), items[items.length - 1]!.ref);
  root.set(N("Count"), PDFNumber.of(items.length));
  doc.catalog.set(N("Outlines"), rootRef);
  for (const p of pages) {
    const link = ctx.obj({ Type: "Annot", Subtype: "Link", Rect: [10, 10, 50, 50] });
    link.set(N("Dest"), ctx.obj([p.ref, N("Fit")]));
    pages[0]!.node.addAnnot(ctx.register(link));
  }
  return doc.save();
}

/** Every byte of the file, with packed streams opened: nothing hides from a search. */
async function everything(pdf: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  let all = "";
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (o instanceof PDFRawStream && o.dict.lookup(N("Subtype")) !== N("Image")) all += bytesToLatin1(decodePDFRawStream(o).decode());
    all += o instanceof PDFStream ? o.dict.toString() : o.toString();
  }
  return all;
}
/** Links on a page; each must lead to a page of the document. */
function linksOf(doc: PDFDocument, page: number): number {
  const links = (doc.getPage(page).node.Annots()?.asArray() ?? []).map((r) => doc.context.lookup(r, PDFDict)).filter((a) => a.lookup(N("Subtype")) === N("Link"));
  for (const a of links) expect(doc.getPages().map((p) => p.ref)).toContain(a.lookup(N("Dest"), PDFArray).get(0));
  return links.length;
}
const hex = (s: string) => PDFHexString.fromText(s).toString().slice(1, -1);
const inFile = async (pdf: Uint8Array, s: string) => {
  const all = await everything(pdf);
  const drawn = Array.from(s, (c) => c.charCodeAt(0).toString(16).toUpperCase()).join("");
  return all.includes(s) || all.includes(hex(s)) || all.includes(drawn);
};

/** Reads the cross-reference table the strict way: every entry must lead to its object. */
function checkTable(pdf: Uint8Array): number {
  const tail = bytesToLatin1(pdf, pdf.length - 64);
  const start = Number(/startxref\n(\d+)\n%%EOF/.exec(tail)![1]);
  const head = bytesToLatin1(pdf, start, start + 4000);
  const dict = head.slice(0, head.indexOf("stream"));
  const list = (key: string) => new RegExp(`/${key} \\[([\\d ]+)\\]`).exec(dict)![1]!.trim().split(/\s+/).map(Number);
  const [w0, w1, w2] = list("W") as [number, number, number];
  const index = list("Index");
  const length = Number(/\/Length (\d+)/.exec(dict)![1]);
  const from = start + head.indexOf("stream\n") + 7;
  const table = unzlibSync(pdf.subarray(from, from + length));
  const read = (at: number, n: number) => Array.from(table.subarray(at, at + n)).reduce((a, b) => a * 256 + b, 0);
  const packs = new Set<number>();
  const plain = new Set<number>();
  let at = 0;
  let count = 0;
  for (let i = 0; i < index.length; i += 2) {
    for (let k = 0; k < index[i + 1]!; k++, at += w0 + w1 + w2) {
      const n = index[i]! + k;
      const kind = read(at, w0);
      const a = read(at + w0, w1);
      if (kind === 1) {
        const want = `${n} ${read(at + w0 + w1, w2)} obj`;
        expect(bytesToLatin1(pdf, a, a + want.length)).toBe(want);
        plain.add(n);
        count++;
      } else if (kind === 2) {
        packs.add(a);
        count++;
      }
    }
  }
  expect(at).toBe(table.length);
  for (const p of packs) expect(plain.has(p)).toBe(true);
  return count;
}

const page = (copy: number, more: object = {}) => ({ copy, ...more });
const texts = async (pdf: Uint8Array) => (await extractText(pdf)).map((p) => p.text.trim());

function stampOf(more: Partial<PageStamp> = {}): PageStamp {
  const data = new Uint8ClampedArray(20 * 10 * 4);
  for (let i = 0; i < data.length; i += 4) data.set(i % 8 === 0 ? [200, 0, 0, 255] : [0, 0, 0, 0], i);
  return { width: 20, height: 10, data, box: [0.5, 0.5, 0.75, 0.6], ...more };
}

describe("composePdf with pictures", () => {
  it("copies JPEG files byte for byte without reading them", async () => {
    const [a, b] = [await jpegImage(300, 420, { seed: 1, noise: 20 }), await jpegImage(420, 300, { seed: 2, noise: 20 })];
    const files: Record<string, Uint8Array> = { a: a.bytes, b: b.bytes };
    const copied: string[] = [];
    const inner = memorySink((f) => files[f]!);
    let written = 0;
    const sink = { write: (x: Uint8Array) => ((written += x.length), inner.write(x)), copy: (f: string, n: number) => (copied.push(f), inner.copy(f, n)) };
    const image = (f: string) => ({ image: () => ({ file: f, size: files[f]!.length, head: files[f]!.subarray(0, 700) }), imageKey: f });
    const { bytes } = await composePdf(
      {
        pages: [
          { ...image("a"), width: 300, height: 420, dpi: 100, words: () => [{ text: "invoice", box: [0.1, 0.1, 0.4, 0.15] }] },
          { ...image("b"), width: 420, height: 300, dpi: 150 },
          { ...image("a"), width: 300, height: 420, dpi: 100 },
        ],
        meta: sampleMeta({ pages: 3 }),
      },
      sink,
    );
    const pdf = inner.bytes();
    expect(pdf.length).toBe(bytes);
    expect(copied).toEqual(["a", "b"]); // the third page shows the first picture again
    expect(written).toBe(bytes - a.bytes.length - b.bytes.length);
    expect(indexOfBytes(pdf, a.bytes)).toBeGreaterThan(0);
    checkTable(pdf);
    const info = await getPdfInfo(pdf);
    expect(info.pages.map((p) => [p.widthPt, p.heightPt])).toEqual([[216, 302.4], [201.6, 144], [216, 302.4]]);
    expect(await texts(pdf)).toEqual(["invoice", "", ""]);
    expect((await readDocumentMeta(pdf))?.title).toBe(sampleMeta().title);
  });

  it("shows a JPEG with an orientation tag upright", async () => {
    const img = await jpegImage(300, 200);
    // Exif with orientation 6 (turn clockwise) right after SOI.
    const exif = latin1Bytes("\xff\xe1\x00\x22Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0");
    const bytes = new Uint8Array([...img.bytes.subarray(0, 2), ...exif, ...img.bytes.subarray(2)]);
    const pdf = await composePdfBytes({ pages: [{ image: () => ({ bytes }), width: 200, height: 300, dpi: 72 }] });
    expect((await getPdfInfo(pdf)).pages[0]).toMatchObject({ widthPt: 200, heightPt: 300 });
    const doc = await PDFDocument.load(pdf);
    const contents = doc.getPage(0).node.Contents() as PDFArray;
    const last = decodePDFRawStream(contents.lookup(contents.size() - 1) as PDFRawStream).decode();
    // The picture's x axis runs down the page.
    expect(bytesToLatin1(last)).toMatch(/0 -300 200 0 0 300 cm/);
  });

  it("takes PNG pages and refuses what it can't read", async () => {
    const png = pngImage(120, 90, { kind: "bilevel" });
    const pdf = await composePdfBytes({ pages: [{ image: () => ({ bytes: png.bytes }), width: 120, height: 90, dpi: 72 }], title: "Form" });
    checkTable(pdf);
    expect((await getPdfInfo(pdf)).title).toBe("Form");
    await expect(composePdfBytes({ pages: [{ image: () => ({ bytes: latin1Bytes("GIF89a") }), width: 1, height: 1, dpi: 72 }] })).rejects.toSatisfy((e: unknown) => isPdfError(e, "unsupported_image"));
    await expect(composePdfBytes({ pages: [] })).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_argument"));
  });

  it("stops between pages when the caller says so", async () => {
    const img = await jpegImage(50, 50);
    let asked = 0;
    let calls = 0;
    const p = { image: () => (asked++, { bytes: img.bytes }), width: 50, height: 50, dpi: 72 };
    await expect(composePdfBytes({ pages: [p, p, p, p] }, { checkpoint: () => { if (++calls > 2) throw new Error("cancelled"); } })).rejects.toThrow("cancelled");
    expect(asked).toBe(2);
  });
});

describe("composePdf with pages of a PDF", () => {
  it("reorders, turns and mixes pages; the kept ones stay text", async () => {
    const pdf = await booklet(["alpha", "beta", "gamma"]);
    const img = await jpegImage(100, 100);
    const out = await composePdfBytes({
      sources: [() => pdf],
      pages: [page(2), { image: () => ({ bytes: img.bytes }), width: 100, height: 100, dpi: 72 }, page(0, { rotate: 90 }), page(1)],
    });
    checkTable(out);
    expect((await texts(out)).map((t) => t.split("\n")[0])).toEqual(["gamma", "", "alpha", "beta"]);
    const info = await getPdfInfo(out);
    expect(info.pages.map((p) => p.rotation)).toEqual([0, 0, 90, 0]);
    expect(info.pages[1]).toMatchObject({ widthPt: 100, heightPt: 100 });
    // Nothing was dropped: bookmarks and fields are all there.
    expect(await inFile(out, "chapter-beta")).toBe(true);
    expect((await listFormFields(out)).map((f) => f.name).sort()).toEqual(["field-alpha", "field-beta", "field-gamma"]);
  });

  it("a dropped page leaves nothing behind", async () => {
    const pdf = await booklet(["alpha", "secret", "gamma", "hidden"]);
    const out = await composePdfBytes({ sources: [() => pdf], pages: [page(0), page(2)] });
    expect(await texts(out)).toHaveLength(2);
    for (const word of ["secret", "hidden"]) {
      for (const s of [word, `chapter-${word}`, `value-${word}`, `field-${word}`]) expect([s, await inFile(out, s)]).toEqual([s, false]);
    }
    expect(await inFile(out, "chapter-gamma")).toBe(true);
    expect((await listFormFields(out)).map((f) => f.value)).toEqual(["value-alpha", "value-gamma"]);
    const doc = await PDFDocument.load(out);
    const outline = doc.catalog.lookup(N("Outlines"), PDFDict);
    expect(outline.lookup(N("Count"), PDFNumber).asNumber()).toBe(2);
    const last = doc.context.lookup(outline.get(N("Last")), PDFDict);
    expect(last.has(N("Next"))).toBe(false);
    // Links to the pages that stayed still work, the others are gone.
    expect(linksOf(doc, 0)).toBe(2);
  });

  it("repeats a page and takes pages of several files", async () => {
    const [a, b] = [await booklet(["one", "two"]), await booklet(["three", "four", "five"])];
    const out = await composePdfBytes({ sources: [() => a, () => b], pages: [page(1), page(2, { source: 1 }), page(1, { rotate: 180 }), page(0, { source: 1 }), page(2, { source: 1 })] });
    checkTable(out);
    expect((await texts(out)).map((t) => t.split("\n")[0])).toEqual(["two", "five", "two", "three", "five"]);
    expect((await getPdfInfo(out)).pages.map((p) => p.rotation)).toEqual([0, 0, 180, 0, 0]);
    // Page "three" links to every page of its file; "four" was not asked for.
    expect(await inFile(out, "four")).toBe(false);
    expect(await inFile(out, "value-four")).toBe(false);
    expect(linksOf(await PDFDocument.load(out), 3)).toBe(2);
    await expect(composePdfBytes({ sources: [() => a], pages: [page(7)] })).rejects.toSatisfy((e: unknown) => isPdfError(e, "page_out_of_range"));
  });

  it("puts stamps and words where the page is shown, turned and cropped or not", async () => {
    const doc = await PDFDocument.create();
    for (const angle of [0, 90, 180, 270]) {
      const p = doc.addPage([400, 600]);
      p.setCropBox(50, 100, 300, 400);
      p.setRotation(degrees(angle));
    }
    const pdf = await doc.save();
    const box: [number, number, number, number] = [0.2, 0.1, 0.5, 0.15];
    const input: ComposeInput = {
      sources: [() => pdf],
      pages: [0, 1, 2, 3].map((i) => page(i, { rotate: i === 3 ? 90 : 0, words: () => [{ text: "合計", box }, { text: "total", box: [0.6, 0.8, 0.9, 0.84] }], stamps: () => [stampOf({ key: "s", box })] })),
    };
    const out = await composePdfBytes(input);
    checkTable(out);
    const read = await extractText(out);
    for (const p of read) {
      expect(p.words.map((w) => w.text)).toEqual(["合計", "total"]);
      for (const [i, v] of p.words[0]!.box.entries()) expect(v).toBeCloseTo(box[i]!, 1);
      expect(p.words[1]!.box[0]).toBeCloseTo(0.6, 2);
      expect(p.words[1]!.box[3]).toBeCloseTo(0.84, 1);
    }
    // One picture for four pages.
    const again = await PDFDocument.load(out);
    const images = again.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.lookup(N("Subtype")) === N("Image"));
    expect(images).toHaveLength(2); // colour and mask
    // Page 2 is shown turned by 90°: the box's top left lies at the lower left in user space.
    const contents = again.getPage(1).node.Contents() as PDFArray;
    const all = contents.asArray().map((r) => bytesToLatin1(decodePDFRawStream(again.context.lookup(r) as PDFRawStream).decode())).join("\n");
    const [a, b, c, d, e, f] = /q\n([-\d. ]+) cm\nq\n/.exec(all)![1]!.split(" ").map(Number) as [number, number, number, number, number, number];
    const [w, , , h, x, y] = /\nq\n([-\d. ]+) cm\n\/FsX/.exec(all)![1]!.split(" ").map(Number) as [number, number, number, number, number, number];
    const map = (px: number, py: number) => [a * px + c * py + e, b * px + d * py + f];
    // Shown 400 × 300: x from 80 to 200, y from 30 to 45 below the top.
    expect(map(x, y + h).map(Math.round)).toEqual([50 + 30, 100 + 80]);
    expect(map(x + w, y).map(Math.round)).toEqual([50 + 45, 100 + 200]);
  });

  it("takes a file that only restricts printing; one with a password to open says so", async () => {
    const doc = await PDFDocument.load(await booklet(["alpha", "beta"]));
    doc.encrypt({ userPassword: "", ownerPassword: "owner", permissions: { printing: false, copying: false } });
    const restricted = await doc.save({ useObjectStreams: false });
    const out = await composePdfBytes({ sources: [async () => restricted], pages: [{ copy: 1 }] });
    expect((await getPdfInfo(out)).encrypted).toBe(false);
    expect(await texts(out)).toEqual(["beta"]);

    const locked = await PDFDocument.load(await booklet(["alpha"]));
    locked.encrypt({ userPassword: "secret", ownerPassword: "owner", permissions: {} });
    const bytes = await locked.save({ useObjectStreams: false });
    await expect(composePdfBytes({ sources: [async () => bytes], pages: [{ copy: 0 }] })).rejects.toSatisfy((e: unknown) => isPdfError(e, "encrypted"));
  });

  it("draws a marker with multiply", async () => {
    const pdf = await booklet(["alpha"]);
    const all = await everything(await composePdfBytes({ sources: [() => pdf], pages: [page(0, { stamps: () => [stampOf({ multiply: true }), stampOf()] })] }));
    expect(all).toMatch(/\/BM \/Multiply/);
    expect(all.match(/\/FsGS\S* gs/g)).toHaveLength(1);
  });

  it("new pages don't take over the turn all old pages inherit", async () => {
    const doc = await PDFDocument.load(await booklet(["alpha"]));
    doc.catalog.Pages().set(N("Rotate"), PDFNumber.of(90));
    const pdf = await doc.save();
    const img = await jpegImage(80, 60);
    const out = await composePdfBytes({ sources: [() => pdf], pages: [{ image: () => ({ bytes: img.bytes }), width: 80, height: 60, dpi: 72 }, page(0)] });
    expect((await getPdfInfo(out)).pages.map((p) => p.rotation)).toEqual([0, 90]);
  });
});

describe("the older page tools share this", () => {
  it("split, merge and delete don't carry other pages along", async () => {
    const pdf = await booklet(["alpha", "secret", "gamma"]);
    const parts = await splitPdf(pdf, { groups: [[1], [3]] });
    const merged = await mergePdfs([{ pdf, pages: [1, 3] }]);
    const edited = await editPages(pdf, [{ op: "delete", pages: [2] }]);
    for (const out of [...parts, merged, edited]) for (const s of ["secret", "value-secret"]) expect(await inFile(out, s)).toBe(false);
    expect(await inFile(parts[0]!, "gamma")).toBe(false);
    expect((await texts(edited)).map((t) => t.split("\n")[0])).toEqual(["alpha", "gamma"]);
  });
});
