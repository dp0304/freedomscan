import { deflateSync } from "node:zlib";
import { isPdfError } from "@freedomscan/pdf/errors";
import { afterEach, describe, expect, it } from "vitest";
import { createPdfLib } from "../src/lib/pdf.ts";
import { pdfThread } from "../src/lib/pdf-thread.ts";
import type { FontPlaces } from "../src/lib/fonts.ts";
import { makeEnv, samplePdf, type TestEnv } from "./helpers.ts";

/** PDFs are worked on in other threads: the server goes on meanwhile, and gives up what was made to hold it up. */

let env: TestEnv | undefined;
afterEach(() => {
  env?.close();
  env = undefined;
});

const MB = 1024 * 1024;
const NO_FONTS: FontPlaces = [["none"]];

/** A file of 1 KB with one page that unpacks to `size` megabytes: what lists its objects is almost only blanks. */
function bomb(size: number): Uint8Array {
  const plain = Buffer.alloc(size * MB, 0x20);
  plain.write("2 0 << /Type /Catalog /Pages 3 0 R >>", 0);
  const packed = deflateSync(deflateSync(plain, { level: 9 }), { level: 9 });
  return new Uint8Array(
    Buffer.concat([
      Buffer.from("%PDF-1.7\n3 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n4 0 obj\n<< /Type /Page /Parent 3 0 R /MediaBox [0 0 595 842] >>\nendobj\n", "latin1"),
      Buffer.from(`1 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter [/FlateDecode /FlateDecode] /Length ${packed.length} >>\nstream\n`, "latin1"),
      packed,
      Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 2 0 R /Size 9 >>\nstartxref\n0\n%%EOF\n", "latin1"),
    ]),
  );
}

describe("a file that takes long", () => {
  it("doesn't keep others waiting, whoever sent it", async () => {
    env = makeEnv();
    const file = bomb(200);
    expect(file.length).toBeLessThan(1500);
    const { id } = await env.ok("POST", "/v1/handoff", { json: {} });
    const form = new FormData();
    form.append("file", new File([file as BlobPart], "scan.pdf", { type: "application/pdf" }));
    let answers = 0;
    const others = setInterval(() => void env!.call("GET", "/v1/config").then(() => answers++), 10);
    const started = Date.now();
    await env.ok("POST", `/v1/public/handoff/${id}/files`, { form });
    clearInterval(others);
    // (in one thread there would have been one answer, or none)
    expect(answers).toBeGreaterThan(Math.min(10, (Date.now() - started) / 40));
  });

  it("waits with others of its kind only", async () => {
    const pdf = createPdfLib();
    const order: string[] = [];
    await Promise.all([
      pdf.strangers.pageCount(bomb(240)).then(() => order.push("a stranger's")),
      pdf.strangers.pageCount(samplePdf()).then(() => order.push("another stranger's")),
      pdf.pageCount(samplePdf()).then(() => pdf.pageCount(samplePdf())).then(() => order.push("one's own")),
    ]);
    expect(order).toEqual(["one's own", "a stranger's", "another stranger's"]);
  });
});

describe("a thread for PDFs", () => {
  it("gives up what takes too long, and goes on with the next", async () => {
    // The next file needs a new thread, which takes a second or two on a busy machine.
    const thread = pdfThread({ longest: 4000 });
    // Warm, it needs a few milliseconds for an ordinary file; for this one many seconds.
    expect(await thread.ask("pageCount", [samplePdf()], NO_FONTS)).toBe(1);
    const slow = thread.ask("textToPdf", [{ title: "Long", markdown: "word ".repeat(10_000_000) }], NO_FONTS);
    const next = thread.ask("pageCount", [samplePdf()], NO_FONTS);
    const err = await slow.catch((e: unknown) => e);
    expect(isPdfError(err, "invalid_pdf") && err.details).toEqual({ gaveUp: "time" });
    expect(await next).toBe(1);
  });

  it("gives up what takes too much memory, and goes on with the next", async () => {
    const thread = pdfThread({ longest: 60_000, room: 300 * MB });
    const err = await thread.ask("pageCount", [bomb(250)], NO_FONTS).catch((e: unknown) => e);
    expect(isPdfError(err, "invalid_pdf") && err.details).toEqual({ gaveUp: "memory" });
    expect(await thread.ask("pageCount", [samplePdf()], NO_FONTS)).toBe(1);
  });

  it("says what is wrong as if it had been done here", async () => {
    const pdf = createPdfLib();
    const twoPages = await pdf.mergePdfs([samplePdf(), samplePdf()]);
    await expect(pdf.selectPages(twoPages, [3])).rejects.toMatchObject({ name: "PdfError", code: "page_out_of_range" });
    await expect(pdf.textToPdf({ title: "", markdown: "直骨角" })).rejects.toMatchObject({ name: "PdfError", code: "font_required" });
    expect(await pdf.pageCount(new TextEncoder().encode("%PDF-1.4 nothing of the sort"))).toBeNull();
  });

  it("gets the bytes of a file alone, not all the memory around them", async () => {
    const pdf = createPdfLib();
    const file = samplePdf(["Alone"]);
    const large = new Uint8Array(64 * MB);
    large.set(file, 1000);
    const part = Buffer.from(large.buffer, 1000, file.length);
    expect((await pdf.extractText(part))![0]!.text).toContain("Alone");
    expect(part.length).toBe(file.length); // (still here: it was copied, not handed over)
  });
});
