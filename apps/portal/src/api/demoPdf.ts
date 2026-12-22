/** Builds a small, valid text PDF (Helvetica, ASCII) for demo share links — no library needed. */
export function makeSamplePdf(pages: { title: string; lines: string[] }[]): Uint8Array {
  const esc = (s: string) => s.replace(/[^\x20-\x7e]/g, "-").replace(/([\\()])/g, "\\$1");
  const objects: string[] = [];
  const fontRegular = 3 + pages.length * 2;
  const fontBold = fontRegular + 1;
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach((p, i) => {
    const pageNo = 3 + i * 2;
    let content = `0.93 0.95 1 rg 56 700 500 56 re f\nBT /F2 22 Tf 0.13 0.15 0.16 rg 72 720 Td (${esc(p.title)}) Tj ET\n`;
    let y = 660;
    for (const line of p.lines) {
      content += `BT /F1 12 Tf 0.13 0.15 0.16 rg 72 ${y} Td (${esc(line)}) Tj ET\n`;
      y -= 22;
    }
    content += `0.8 0.82 0.85 RG 1 w 72 ${y - 10} m 540 ${y - 10} l S\n`;
    content += `BT /F1 10 Tf 0.29 0.31 0.34 rg 72 60 Td (Page ${i + 1} of ${pages.length} - sample document) Tj ET\n`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${pageNo + 1} 0 R >>`,
    );
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  });
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
