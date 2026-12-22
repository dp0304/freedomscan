import { encode } from "uqr";

/** QR code as an SVG path (one rect per dark module, merged per row). */
export function qrPath(text: string): { size: number; d: string } {
  const qr = encode(text, { ecc: "M", border: 2 });
  let d = "";
  qr.data.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      let w = 1;
      while (x + w < row.length && row[x + w]) w++;
      d += `M${x} ${y}h${w}v1h-${w}z`;
      x += w;
    }
  });
  return { size: qr.size, d };
}

/** Accessible QR code. Always black on white (scanners need contrast, also in dark mode). */
export function QrCode({ value, label, size = 200 }: { value: string; label: string; size?: number }) {
  const { size: n, d } = qrPath(value);
  return (
    <svg className="qr" role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges">
      <rect width={n} height={n} fill="#ffffff" />
      <path d={d} fill="#000000" />
    </svg>
  );
}
