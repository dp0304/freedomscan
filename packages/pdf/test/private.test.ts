/** What a photo and a PDF say beside what is seen on the page: it has to stay at home when a document is passed on. */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFStream, PDFString, decodePDFRawStream } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { composePdf, composePdfBytes, memorySink, type ComposeInput } from "../src/compose.ts";
import { decryptPdf, encryptPdf, extractText, getPdfInfo, imagesToPdf, isPdfError, listFormFields, readDocumentMeta, redact, splitPdf } from "../src/index.ts";
import { bareJpeg, parseJpeg } from "../src/image/sniff.ts";
import { openWithPdfjs } from "../src/pdfjs.ts";
import { jpegsToPdf } from "../src/photos.ts";
import { storedPictures } from "../src/stored.ts";
import { bytesToLatin1, concatBytes, latin1Bytes } from "../src/util/bytes.ts";
import { codec, jpegImage, sampleMeta, whiteRasterizer } from "./helpers/fixtures.ts";

const N = (s: string) => PDFName.of(s);

// ------------------------------------------------------------------------------------------ photos

const segment = (marker: number, body: string | Uint8Array): Uint8Array => {
  const b = typeof body === "string" ? latin1Bytes(body) : body;
  return new Uint8Array([0xff, marker, (b.length + 2) >> 8, (b.length + 2) & 255, ...b]);
};
/** Exif with an orientation; the place and the owner behind it, as phones write them. */
const exif = (orientation: number) => segment(0xe1, `Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0${String.fromCharCode(orientation)}\0\0\0\0\0\0GPS 25.0330 N 121.5654 E OWNER Lin`);
const PLACE = ["GPS 25.0330", "OWNER", "XMP-CREATOR", "PHOTOSHOP-IPTC", "A-COMMENT", "SMALL-PICTURE", "SECOND-PICTURE", "MOTION-FILM", "TABLE-OF-PICTURES"];

/** A photo as a phone saves it. */
async function phonePhoto(orientation = 1): Promise<{ bytes: Uint8Array; plain: Uint8Array; profile: Uint8Array }> {
  const { bytes: plain } = await jpegImage(300, 200, { color: true, noise: 30 });
  // JFIF with a small picture of its own (2 × 2) in place of the encoder's.
  const jfif = segment(0xe0, new Uint8Array([...latin1Bytes("JFIF\0"), 1, 1, 1, 0, 150, 0, 150, 2, 2, ...latin1Bytes("SMALL-PICTU")]));
  const profile = segment(0xe2, "ICC_PROFILE\0\x01\x01the colours of this camera");
  const rest = plain.subarray(plain[3] === 0xe0 ? 4 + ((plain[4]! << 8) | plain[5]!) : 2);
  const bytes = concatBytes([
    plain.subarray(0, 2),
    jfif,
    segment(0xe0, "JFXX\0\x10SMALL-PICTURE"),
    exif(orientation),
    segment(0xe1, "http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>XMP-CREATOR</x:xmpmeta>"),
    profile,
    segment(0xe2, "MPF\0TABLE-OF-PICTURES"),
    segment(0xed, "Photoshop 3.0\0PHOTOSHOP-IPTC"),
    segment(0xfe, "A-COMMENT"),
    rest,
    latin1Bytes("\xff\xd8SECOND-PICTURE\xff\xd9MOTION-FILM"),
  ]);
  return { bytes, plain, profile };
}

const pictureIn = async (pdf: Uint8Array) => (await storedPictures(pdf))[0]!.bytes;
const pixels = async (jpeg: Uint8Array) => Buffer.from((await codec.decode(jpeg, "image/jpeg")).data);

describe("a photo in a PDF", () => {
  it("leaves the place, the owner, the small picture and whatever hangs on behind", async () => {
    const { bytes, plain, profile } = await phonePhoto(6);
    const size = { width: 200, height: 300, dpi: 100 };
    const file = (known: number) => composePdfBytes({ pages: [{ image: () => ({ file: "a", size: bytes.length, head: bytes.subarray(0, known) }), ...size }] }, { readFile: () => bytes });
    const made: Record<string, Uint8Array> = {
      "from a file": await file(bytes.length),
      "from bytes": await composePdfBytes({ pages: [{ image: () => ({ bytes }), ...size }] }),
      imagesToPdf: await imagesToPdf([{ image: { bytes, mimeType: "image/jpeg", width: 1, height: 1 } }]),
      jpegsToPdf: jpegsToPdf([{ bytes }])!,
    };
    for (const [how, pdf] of Object.entries(made)) {
      const all = bytesToLatin1(pdf);
      expect([how, PLACE.filter((s) => all.includes(s))]).toEqual([how, []]);
      const picture = await pictureIn(pdf);
      // The colours stay as the camera meant them, and no pixel was touched.
      expect([how, bytesToLatin1(picture).includes(bytesToLatin1(profile))]).toEqual([how, true]);
      expect([how, (await pixels(picture)).equals(await pixels(plain))]).toEqual([how, true]);
      // It still stands upright, and it can be read by anybody.
      expect((await getPdfInfo(pdf)).pages[0]!.heightPt).toBeGreaterThan((await getPdfInfo(pdf)).pages[0]!.widthPt);
      expect(await PDFDocument.load(pdf)).toBeTruthy();
    }
    // Only the start of the file is known: at least what stands before the picture goes.
    const start = bytesToLatin1(await file(bytes.length - 4000));
    expect(PLACE.filter((s) => start.includes(s))).toEqual(["SECOND-PICTURE", "MOTION-FILM"]);
  });

  it("goes in untouched when it says nothing", async () => {
    const { bytes } = await jpegImage(300, 200, { color: true });
    expect(bareJpeg(bytes)).toEqual({ lead: new Uint8Array(0), from: 0, to: bytes.length });
    expect(Buffer.from(await pictureIn(jpegsToPdf([{ bytes }])!)).equals(Buffer.from(bytes))).toBe(true);
  });

  it("survives files that are cut off, have fill bytes or a block larger than what is known", async () => {
    const { bytes, plain, profile } = await phonePhoto();
    const put = (head: Uint8Array, whole: Uint8Array) => {
      const { lead, from, to } = bareJpeg(head, whole.length);
      expect(from).toBeLessThanOrEqual(to);
      expect(to).toBeLessThanOrEqual(whole.length);
      return concatBytes([lead, whole.subarray(from, to)]);
    };
    for (let n = 4; n < 700; n += 23) {
      const out = put(bytes.subarray(0, n), bytes);
      expect(parseJpeg(out)).toMatchObject({ width: 300, height: 200 });
      expect((await pixels(out)).equals(await pixels(plain))).toBe(true);
      expect([n, bytesToLatin1(out).includes(bytesToLatin1(profile))]).toEqual([n, true]);
    }
    // 0xFF may be repeated before a marker.
    const filled = concatBytes([bytes.subarray(0, 2), new Uint8Array([0xff, 0xff]), bytes.subarray(2)]);
    expect(PLACE.filter((s) => bytesToLatin1(put(filled, filled)).includes(s))).toEqual([]);
    // A download that stopped half way keeps every byte of its picture.
    const half = plain.subarray(0, plain.length >> 1);
    expect(put(half, half)).toEqual(half);
  });

  it("finds the end of a picture that comes in several passes", async () => {
    // Made of the parts of a real one: restart marks, stuffed bytes and a table between two scans must not pass for the end.
    const { plain } = await phonePhoto();
    const end = plain.length - 2;
    const second = concatBytes([segment(0xc4, new Uint8Array(17)), segment(0xda, new Uint8Array(6)), new Uint8Array([1, 0xff, 0, 0xff, 0xd3, 0xff, 0xff, 0xd4, 7])]);
    const whole = concatBytes([plain.subarray(0, end), second, plain.subarray(end), latin1Bytes("MOTION-FILM")]);
    expect(bareJpeg(whole)).toEqual({ lead: new Uint8Array(0), from: 0, to: whole.length - 11 });
  });

  it("notices a picture that changed while the PDF was written", async () => {
    const { bytes } = await phonePhoto();
    const pages: ComposeInput["pages"] = [{ image: () => ({ file: "a", size: bytes.length, head: bytes }), width: 300, height: 200, dpi: 100 }];
    await expect(composePdf({ pages }, memorySink(() => bytes.subarray(0, bytes.length - 1)))).rejects.toThrow(/changed/);
  });
});

// -------------------------------------------------------------------------------------------- PDFs

/** An e-invoice, as programs make them: the page, and everything on it once more in places nobody sees. */
async function invoice(pages = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont("Helvetica");
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([300, 400]);
    page.drawText(`page ${i + 1}`, { x: 30, y: 350, size: 20, font });
    const field = doc.getForm().createTextField(`field-${i}`);
    field.setText(`typed-${i}`);
    field.addToPage(page, { x: 30, y: 100, width: 200, height: 30, font });
    page.node.set(N("PieceInfo"), doc.context.obj({ App: { Private: PDFString.of(`SECRET-PIECE-${i}`) } }));
    page.node.set(N("Metadata"), doc.context.register(doc.context.stream(latin1Bytes(`SECRET-PAGE-XMP-${i}`))));
  }
  const file = (name: string) => doc.context.register(doc.context.obj({ Type: "Filespec", F: PDFString.of(name), EF: { F: doc.context.register(doc.context.stream(latin1Bytes(`SECRET-IN-${name}`))) } }));
  await doc.attach(latin1Bytes("<Invoice>SECRET-XML</Invoice>"), "factur-x.xml", { mimeType: "text/xml" });
  await doc.flush();
  const note = doc.context.obj({ Type: "Annot", Subtype: "FileAttachment", Rect: [5, 5, 20, 20] });
  note.set(N("FS"), file("clip.txt"));
  doc.getPage(pages - 1).node.addAnnot(doc.context.register(note));
  doc.catalog.lookup(N("AcroForm"), PDFDict).set(N("XFA"), doc.context.register(doc.context.stream(latin1Bytes("<xfa:data>SECRET-XFA typed-0 typed-1</xfa:data>"))));
  doc.catalog.set(N("PieceInfo"), doc.context.obj({ App: { Private: PDFString.of("SECRET-PIECE") } }));
  doc.catalog.set(N("Metadata"), doc.context.register(doc.context.stream(latin1Bytes("SECRET-XMP"), { Type: "Metadata", Subtype: "XML" })));
  doc.catalog.lookup(N("Names"), PDFDict).set(N("JavaScript"), doc.context.obj({ Names: [PDFString.of("a"), { S: "JavaScript", JS: PDFString.of("SECRET-SCRIPT") }] }));
  doc.setAuthor("SECRET-AUTHOR");
  doc.setSubject("SECRET-SUBJECT");
  const info = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict);
  info.set(N("CustomerNumber"), PDFHexString.fromText("SECRET-CUSTOMER"));
  // pdf-lib throws XFA away as soon as it touches the form.
  return doc.save({ updateFieldAppearances: false });
}

/** Every byte of the file, with packed streams opened and coded texts read. */
async function everything(pdf: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  let all = "";
  const texts = (o: unknown): void => {
    if (o instanceof PDFHexString || o instanceof PDFString) all += `${o.decodeText()}\n`;
    else if (o instanceof PDFDict) for (const [k, v] of o.entries()) (all += `${k.decodeText()} `), texts(v);
    else if (o instanceof PDFArray) o.asArray().forEach(texts);
  };
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (o instanceof PDFRawStream && o.dict.lookup(N("Subtype")) !== N("Image")) all += bytesToLatin1(decodePDFRawStream(o).decode());
    texts(o instanceof PDFStream ? o.dict : o);
  }
  return all;
}
const secrets = async (pdf: Uint8Array) => [...new Set((await everything(pdf)).match(/SECRET[-\w.]*/g) ?? [])].sort();
const picture = async () => {
  const { bytes } = await jpegImage(100, 100);
  return { image: () => ({ bytes }), width: 100, height: 100, dpi: 72 };
};

describe("a PDF a page of which was blackened", () => {
  it("keeps nothing that says once more what was on it", async () => {
    const pdf = await invoice();
    expect((await secrets(pdf)).length).toBeGreaterThan(8);
    const out = await composePdfBytes({ sources: [() => pdf], pages: [await picture(), { copy: 1 }], pagesOnly: true, title: "Bill", meta: sampleMeta() });
    expect(await secrets(out)).toEqual([]);
    expect(await everything(out)).not.toContain("typed-0");
    // The page that stayed is whole, and the file is ours.
    expect((await listFormFields(out)).map((f) => f.value)).toEqual(["typed-1"]);
    expect((await readDocumentMeta(out))?.id).toBe(sampleMeta().id);
    expect((await getPdfInfo(out)).title).toBe(sampleMeta().title);
    // Without a description of our own there is none at all.
    const bare = await composePdfBytes({ sources: [() => pdf], pages: [{ copy: 1 }], pagesOnly: true });
    expect(await secrets(bare)).toEqual([]);
    expect((await PDFDocument.load(bare)).catalog.has(N("Metadata"))).toBe(false);
  });

  it("the same from a second file", async () => {
    const [a, b] = [await invoice(1), await invoice(2)];
    const out = await composePdfBytes({ sources: [() => a, () => b], pages: [{ copy: 0 }, { copy: 1, source: 1 }], pagesOnly: true });
    expect(await secrets(out)).toEqual([]);
  });
});

describe("the redaction tool", () => {
  it("leaves no second copy behind either", async () => {
    const pdf = await invoice();
    const [before] = await extractText(pdf);
    const box = before!.words.find((w) => w.text === "page")!.box;
    const out = await redact(pdf, [{ page: 1, box }], { codec, rasterizer: whiteRasterizer });
    expect(await secrets(out)).toEqual([]);
    expect((await extractText(out))[1]!.text).toContain("page 2");
  });

  it("keeps the title and bookmarks, unless they say what was blackened", async () => {
    const doc = await PDFDocument.load(await invoice());
    const outline = (titles: string[]) => {
      const root = doc.context.obj({ Type: "Outlines" });
      const ref = doc.context.register(root);
      const items = titles.map((t) => doc.context.register(doc.context.obj({ Title: PDFHexString.fromText(t), Parent: ref, Dest: [doc.getPage(1).ref, "Fit"] })));
      items.forEach((r, i) => {
        const item = doc.context.lookup(r, PDFDict);
        if (items[i - 1]) item.set(N("Prev"), items[i - 1]!);
        if (items[i + 1]) item.set(N("Next"), items[i + 1]!);
      });
      root.set(N("First"), items[0]!);
      root.set(N("Last"), items.at(-1)!);
      doc.catalog.set(N("Outlines"), ref);
    };
    outline(["The page about money", "Terms"]);
    const make = async (title: string) => {
      doc.setTitle(title);
      const pdf = await doc.save({ updateFieldAppearances: false });
      const [before] = await extractText(pdf);
      const out = await redact(pdf, [{ page: 1, box: before!.words.find((w) => w.text === "page")!.box }], { codec, rasterizer: whiteRasterizer });
      const all = await everything(out);
      return { title: (await getPdfInfo(out)).title, about: all.includes("The page about money"), terms: all.includes("Terms") };
    };
    expect(await make("Bill")).toEqual({ title: "Bill", about: false, terms: true });
    expect((await make("My page")).title).toBeUndefined();
  });
});

describe("a PDF that was only arranged or signed", () => {
  it("keeps its attachments and what it says about itself", async () => {
    const pdf = await invoice();
    const all = await everything(await composePdfBytes({ sources: [() => pdf], pages: [{ copy: 1 }, { copy: 0 }] }));
    for (const s of ["SECRET-XML", "SECRET-XFA", "SECRET-AUTHOR", "SECRET-CUSTOMER", "SECRET-IN-clip.txt"]) expect([s, all.includes(s)]).toEqual([s, true]);
  });

  it("a form without one of its pages forgets the second copy of what was typed", async () => {
    const pdf = await invoice();
    const out = await composePdfBytes({ sources: [() => pdf], pages: [{ copy: 1 }] });
    expect((await listFormFields(out)).map((f) => f.value)).toEqual(["typed-1"]);
    for (const one of [out, (await splitPdf(pdf, { groups: [[2]] }))[0]!]) {
      const all = await everything(one);
      for (const s of ["SECRET-XFA", "typed-0"]) expect([s, all.includes(s)]).toEqual([s, false]);
    }
  });
});

describe("a PDF with a password", () => {
  const PASSWORD = "s3cret pass";
  /** One of ours around the invoice: title, tags, document.json, typed text, a note and attachments. */
  const ours = async () => composePdfBytes({ sources: [() => invoice()], pages: [{ copy: 0 }, { copy: 1 }], title: "SECRET-TITLE 租约", meta: sampleMeta({ title: "SECRET-TITLE 租约", tags: ["SECRET-TAG"] }) });

  it("says nothing without it: no title, no tags, no typed text, no names of what is attached", async () => {
    const locked = await encryptPdf(await ours(), { userPassword: PASSWORD });
    const doc = await PDFDocument.load(locked, { updateMetadata: false, ignoreEncryption: true });
    let all = bytesToLatin1(locked);
    const texts = (o: unknown): void => {
      if (o instanceof PDFHexString || o instanceof PDFString) all += `${o.decodeText()}\n${bytesToLatin1(o.asBytes())}\n`;
      else if (o instanceof PDFDict) o.entries().forEach(([, v]) => texts(v));
      else if (o instanceof PDFArray) o.asArray().forEach(texts);
    };
    for (const [, o] of doc.context.enumerateIndirectObjects()) texts(o instanceof PDFStream ? o.dict : o);
    for (const s of ["SECRET", "租约", "typed-0", "field-0", "factur-x", "clip.txt", "document.json", sampleMeta().id]) expect([s, all.includes(s)]).toEqual([s, false]);
  });

  it("is the same document for everybody who has it", async () => {
    const pdf = await ours();
    const locked = await encryptPdf(pdf, { userPassword: PASSWORD });
    const open = await decryptPdf(locked, PASSWORD);
    expect(await secrets(open)).toEqual(await secrets(pdf));
    expect((await listFormFields(open)).map((f) => [f.name, f.value])).toEqual([["field-0", "typed-0"], ["field-1", "typed-1"]]);
    expect((await getPdfInfo(open)).title).toBe("SECRET-TITLE 租约");
    expect(await readDocumentMeta(open)).toEqual(await readDocumentMeta(pdf));
    // And in another program.
    const there = await openWithPdfjs(locked, { password: PASSWORD });
    try {
      expect((await there.getMetadata()).info).toMatchObject({ Title: "SECRET-TITLE 租约" });
      const attached = (await there.getAttachments()) as unknown as Map<string, unknown>;
      expect([...attached.keys()]).toEqual(expect.arrayContaining(["document.json", "factur-x.xml"]));
      expect((await (await there.getPage(1)).getAnnotations()).map((a: { fieldValue?: unknown }) => a.fieldValue)).toContain("typed-0");
    } finally {
      await there.loadingTask.destroy();
    }
  });

  it("opens with what was typed, whichever way a program reads that", async () => {
    // Full width with a Chinese keyboard, an accent in two parts, a sign that stands for another one.
    for (const typed of ["ＡＢＣ１２３", "cafe\u0301 Å", "密码一二三"]) {
      const locked = await encryptPdf(await ours(), { userPassword: typed });
      for (const p of [typed, typed.normalize("NFKC"), typed.normalize("NFD")]) expect((await getPdfInfo(await decryptPdf(locked, p))).encrypted, `${typed} as ${p}`).toBe(false);
      await expect(decryptPdf(locked, `${typed}!`)).rejects.toSatisfy((e: unknown) => isPdfError(e, "wrong_password"));
      await (await openWithPdfjs(locked, { password: typed })).loadingTask.destroy();
      await (await openWithPdfjs(locked, { password: typed.normalize("NFKC") })).loadingTask.destroy();
    }
  });
});
