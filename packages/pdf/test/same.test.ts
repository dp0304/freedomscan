import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { composePdfBytes, type ComposeInput } from "../src/compose.ts";
import { editPages, embedDocumentMeta, encryptPdf, fillForm, listFormFields } from "../src/index.ts";
import { samePages } from "../src/same.ts";
import { jpegImage, layoutWords, sampleMeta } from "./helpers/fixtures.ts";

const N = (s: string) => PDFName.of(s);

/** A scan of two pages with their text, as the app writes it. */
async function scan(seeds: [number, number], more: Partial<ComposeInput> = {}): Promise<Uint8Array> {
  const pages = await Promise.all(
    seeds.map(async (seed) => {
      const { bytes } = await jpegImage(300, 420, { seed, noise: 20 });
      return { image: () => ({ bytes }), width: 300, height: 420, dpi: 150, words: () => layoutWords([["Lease", "agreement"], [`Page ${seed}`]]) };
    }),
  );
  return composePdfBytes({ pages, title: "Lease", meta: sampleMeta({ title: "Lease" }), ...more });
}

/** Print, a link from the first page to the second, and a form field. */
async function printed(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont("Helvetica");
  const pages = ["one", "two"].map((w) => {
    const page = doc.addPage([300, 400]);
    page.drawText(w, { x: 30, y: 350, size: 20, font });
    return page;
  });
  const field = doc.getForm().createTextField("name");
  field.addToPage(pages[0]!, { x: 30, y: 100, width: 200, height: 30, font });
  const link = doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [10, 10, 50, 50] });
  link.set(N("Dest"), doc.context.obj([pages[1]!.ref, N("Fit")]));
  pages[0]!.node.addAnnot(doc.context.register(link));
  return doc.save();
}

const changed = async (pdf: Uint8Array, change: (doc: PDFDocument) => void) => {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  change(doc);
  return doc.save({ useObjectStreams: false });
};

describe("the pages of two files are the same", () => {
  it("when only the title, the tags and the dates were changed", async () => {
    const pdf = await scan([1, 2]);
    const renamed = await embedDocumentMeta(pdf, sampleMeta({ title: "Lease of the flat", tags: ["home"], pages: 2 }));
    expect(Buffer.from(renamed).equals(Buffer.from(pdf))).toBe(false);
    expect(await samePages(pdf, renamed)).toBe(true);
    // And changed once more on a third device.
    expect(await samePages(pdf, await embedDocumentMeta(renamed, sampleMeta({ title: "流浪貓的租約", pages: 2 })))).toBe(true);
  });

  it("when the phone that scanned them wrote the file anew", async () => {
    const first = await scan([1, 2]);
    // On another day: the text layer says when it was made.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2031-05-06T07:08:09Z") });
    const again = await scan([1, 2], { title: "Renamed", meta: sampleMeta({ title: "Renamed" }) }).finally(() => vi.useRealTimers());
    expect(await samePages(first, again)).toBe(true);
  });

  it("when another phone wrote the file anew out of the pages it got", async () => {
    for (const pdf of [await scan([1, 2]), await printed()]) {
      const again = await composePdfBytes({ sources: [() => pdf], pages: [{ copy: 0 }, { copy: 1 }], title: "Another", meta: sampleMeta({ title: "Another" }) });
      expect(await samePages(pdf, again)).toBe(true);
    }
  });

  it("however the file is laid out and packed", async () => {
    const pdf = await printed();
    const other = await changed(pdf, (doc) => {
      // The size of the paper stands above the pages now, and their print is packed in another way.
      const tree = doc.catalog.Pages();
      tree.set(N("MediaBox"), doc.context.obj([0, 0, 300, 400]));
      for (const page of doc.getPages()) {
        page.node.delete(N("MediaBox"));
        const list = page.node.lookup(N("Contents"), PDFArray);
        for (let i = 0; i < list.size(); i++) {
          const s = list.lookup(i, PDFRawStream);
          const plain = decodePDFRawStream(s).decode();
          list.set(i, doc.context.register(PDFRawStream.of(doc.context.obj({ Filter: "FlateDecode" }), zlibSync(plain, { level: i === 0 ? 0 : 9 }))));
        }
      }
    });
    expect(await samePages(pdf, other)).toBe(true);
  });
});

describe("the pages of two files are not the same", () => {
  it("when a page is another one, turned, moved or gone", async () => {
    const pdf = await scan([1, 2]);
    expect(await samePages(pdf, await scan([1, 3]))).toBe(false);
    expect(await samePages(pdf, await editPages(pdf, [{ op: "rotate", pages: [2], degrees: 90 }]))).toBe(false);
    const order = (pages: number[]) => composePdfBytes({ sources: [() => pdf], pages: pages.map((copy) => ({ copy })) });
    expect(await samePages(pdf, await order([1, 0]))).toBe(false);
    expect(await samePages(pdf, await order([0]))).toBe(false);
    expect(await samePages(pdf, await order([0, 1]))).toBe(true);
  });

  it("when something was drawn on one", async () => {
    const pdf = await scan([1, 2]);
    const data = new Uint8ClampedArray(20 * 10 * 4).fill(255);
    const signed = await composePdfBytes({ sources: [() => pdf], pages: [{ copy: 0 }, { copy: 1, stamps: () => [{ width: 20, height: 10, data, box: [0.5, 0.5, 0.75, 0.6] }] }] });
    expect(await samePages(pdf, signed)).toBe(false);
  });

  it("when a form was filled in, or a link leads to another page", async () => {
    const pdf = await printed();
    const [field] = await listFormFields(pdf);
    expect(await samePages(pdf, await fillForm(pdf, { [field!.name]: "Muster" }))).toBe(false);
    const astray = await changed(pdf, (doc) => {
      const [first] = doc.getPages();
      for (const a of first!.node.Annots()!.asArray()) {
        const link = doc.context.lookup(a, PDFDict);
        if (link.get(N("Dest"))) link.set(N("Dest"), doc.context.obj([first!.ref, N("Fit")]));
      }
    });
    expect(await samePages(pdf, astray)).toBe(false);
  });

  it("when one of them can't be read", async () => {
    const pdf = await scan([1, 2]);
    expect(await samePages(pdf, await encryptPdf(pdf, { userPassword: "secret" }))).toBe(false);
    expect(await samePages(pdf, pdf.subarray(0, 200))).toBe(false);
    expect(await samePages(new Uint8Array(0), new Uint8Array(0))).toBe(false);
  });
});
