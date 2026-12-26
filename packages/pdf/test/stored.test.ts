import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { encryptPdf, imagesToPdf } from "../src/index.ts";
import { jpegsToPdf } from "../src/photos.ts";
import { storedPictures } from "../src/stored.ts";
import { jpegImage, pngImage } from "./helpers/fixtures.ts";

describe("the photos of a scanned PDF", () => {
  it("come out as the very files that went in", async () => {
    const [a, b] = [await jpegImage(300, 400, { color: true }), await jpegImage(500, 200)];
    const pdf = jpegsToPdf([{ bytes: a.bytes }, { bytes: b.bytes }])!;
    const all = await storedPictures(pdf);
    expect(all.map((p) => [p?.width, p?.height])).toEqual([
      [300, 400],
      [500, 200],
    ]);
    expect(Buffer.from(all[0]!.bytes).equals(Buffer.from(a.bytes))).toBe(true);
    const [second] = await storedPictures(pdf, { pages: [1] });
    expect(Buffer.from(second!.bytes).equals(Buffer.from(b.bytes))).toBe(true);
  });

  it("are not made up: print, a PNG, two photos on a page and a page that is not there give nothing", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 400]).drawText("Print", { x: 20, y: 200, font: await doc.embedFont(StandardFonts.Helvetica) });
    const both = doc.addPage([300, 400]);
    for (const [i, side] of [200, 220].entries()) both.drawImage(await doc.embedJpg((await jpegImage(side, side)).bytes), { x: 10, y: 10 + i * 150, width: 100, height: 100 });
    expect(await storedPictures(await doc.save(), { pages: [0, 1, 7] })).toEqual([null, null, null]);
    expect(await storedPictures(await imagesToPdf([{ image: pngImage(300, 400), size: "fit" }]))).toEqual([null]);
  });

  it("need the password of a locked file", async () => {
    const { bytes } = await jpegImage(300, 400);
    const locked = await encryptPdf(jpegsToPdf([{ bytes }])!, { userPassword: "open" });
    await expect(storedPictures(locked)).rejects.toMatchObject({ code: "encrypted" });
    const [page] = await storedPictures(locked, { password: "open" });
    expect(Buffer.from(page!.bytes).equals(Buffer.from(bytes))).toBe(true);
  });
});
