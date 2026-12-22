/**
 * ToUnicode CMaps: writer for the text-layer font, plus a small parser (bfchar/bfrange) used to
 * read our own text layer back (redaction keeps the words that are not covered).
 */
import { hex4 } from "../util/bytes.ts";

/** UTF-16BE hex of a full Unicode string (surrogate pairs included). */
export function utf16Hex(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) out += hex4(s.charCodeAt(i));
  return out;
}

/**
 * Write a 2-byte-code ToUnicode CMap: identity for the BMP (except the surrogate block, which
 * we reuse as CIDs for supplementary characters) plus explicit `bfchar` entries.
 */
export function identityToUnicodeCMap(extra: ReadonlyMap<number, string>): string {
  const ranges: string[] = [];
  for (let hi = 0; hi <= 0xff; hi++) {
    if (hi >= 0xd8 && hi <= 0xdf) continue;
    const start = hi << 8;
    ranges.push(`<${hex4(start)}> <${hex4(start | 0xff)}> <${hex4(start)}>`);
  }
  const lines: string[] = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
  ];
  for (let i = 0; i < ranges.length; i += 100) {
    const chunk = ranges.slice(i, i + 100);
    lines.push(`${chunk.length} beginbfrange`, ...chunk, "endbfrange");
  }
  const chars = [...extra.entries()].sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < chars.length; i += 100) {
    const chunk = chars.slice(i, i + 100);
    lines.push(`${chunk.length} beginbfchar`, ...chunk.map(([cid, s]) => `<${hex4(cid)}> <${utf16Hex(s)}>`), "endbfchar");
  }
  lines.push("endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end");
  return lines.join("\n");
}

function hexToCode(h: string): number {
  return parseInt(h, 16);
}

function hexToString(h: string): string {
  let s = "";
  for (let i = 0; i + 4 <= h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
  if (h.length % 4 === 2) s += String.fromCharCode(parseInt(h.slice(-2), 16));
  return s;
}

/** Parse bfchar/bfrange sections of a ToUnicode CMap into code → string. */
export function parseToUnicodeCMap(text: string): (code: number) => string | undefined {
  const singles = new Map<number, string>();
  const ranges: { lo: number; hi: number; dst: string | string[] }[] = [];

  const charSection = /beginbfchar([\s\S]*?)endbfchar/g;
  for (let m = charSection.exec(text); m; m = charSection.exec(text)) {
    const pair = /<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]*)>/g;
    for (let p = pair.exec(m[1]!); p; p = pair.exec(m[1]!)) {
      singles.set(hexToCode(p[1]!.replace(/\s/g, "")), hexToString(p[2]!.replace(/\s/g, "")));
    }
  }
  const rangeSection = /beginbfrange([\s\S]*?)endbfrange/g;
  for (let m = rangeSection.exec(text); m; m = rangeSection.exec(text)) {
    const entry = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]*)>|\[([^\]]*)\])/g;
    for (let p = entry.exec(m[1]!); p; p = entry.exec(m[1]!)) {
      const lo = hexToCode(p[1]!);
      const hi = hexToCode(p[2]!);
      if (p[3] !== undefined) ranges.push({ lo, hi, dst: p[3] });
      else ranges.push({ lo, hi, dst: [...(p[4] ?? "").matchAll(/<([0-9A-Fa-f]*)>/g)].map((x) => hexToString(x[1]!)) });
    }
  }
  return (code: number) => {
    const single = singles.get(code);
    if (single !== undefined) return single;
    for (const r of ranges) {
      if (code < r.lo || code > r.hi) continue;
      if (Array.isArray(r.dst)) return r.dst[code - r.lo];
      const base = hexToString(r.dst);
      if (base.length === 0) return undefined;
      return base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + (code - r.lo));
    }
    return undefined;
  };
}
