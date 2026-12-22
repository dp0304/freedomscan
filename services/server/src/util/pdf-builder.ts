/**
 * Tiny, dependency-free writer for valid single-font text PDFs (Helvetica, ASCII). Used to probe
 * whether @freedomscan/pdf functions are implemented and as a test fixture generator. Real PDFs come
 * from clients; the real toolbox lives in @freedomscan/pdf.
 */
export function buildTextPdf(pages: string[][], opts: { title?: string } = {}): Uint8Array {
  const objects: string[] = [];
  const pageCount = Math.max(1, pages.length);
  const fontObj = 3 + pageCount * 2;
  const infoObj = fontObj + 1;
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  const kids = Array.from({ length: pageCount }, (_, i) => `${3 + i * 2} 0 R`).join(" ");
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`;
  for (let i = 0; i < pageCount; i++) {
    const lines = pages[i] ?? [];
    const ops = lines.map((l, j) => `BT /F1 12 Tf 72 ${720 - j * 16} Td (${escapePdfString(asciiOnly(l))}) Tj ET`).join("\n");
    objects[3 + i * 2] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 ${fontObj} 0 R >> >> >>`;
    objects[4 + i * 2] = `<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}\nendstream`;
  }
  objects[fontObj] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  objects[infoObj] = `<< /Producer (Freedomscan test fixture)${opts.title ? ` /Title (${escapePdfString(asciiOnly(opts.title))})` : ""} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = Buffer.byteLength(out);
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objects.length; n++) out += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info ${infoObj} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

function asciiOnly(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, "?");
}

function escapePdfString(s: string): string {
  return s.replace(/[\\()]/g, (m) => `\\${m}`);
}

export const PDF_MAGIC = "%PDF-";

export function looksLikePdf(bytes: Uint8Array): boolean {
  // Allow a little leading junk (some generators prepend bytes) but require the header early.
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  const i = head.indexOf(PDF_MAGIC);
  return i >= 0 && i < 1024;
}

/** Sniff image type + pixel size from JPEG/PNG headers (no decoding). */
export function sniffImage(bytes: Uint8Array): { mimeType: "image/jpeg" | "image/png"; width: number; height: number } | null {
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { mimeType: "image/png", width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1]!;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
      // SOF0..SOF15 except DHT(C4), JPG(C8), DAC(CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const height = (bytes[i + 5]! << 8) | bytes[i + 6]!;
        const width = (bytes[i + 7]! << 8) | bytes[i + 8]!;
        return { mimeType: "image/jpeg", width, height };
      }
      i += 2 + len;
    }
    return null;
  }
  return null;
}
