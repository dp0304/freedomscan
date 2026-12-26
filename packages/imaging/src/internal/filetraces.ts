/** What an image file says about its own past: programs, dates and how it was saved. Never throws. */

export interface FileTraces {
  /** Program that wrote or edited the picture, as it calls itself. */
  software: string[];
  /** Taken and last changed, as written in the file ("2026:12:01 10:20:30"). */
  taken: string | null;
  changed: string | null;
  /** First steps of the brightness table of a JPEG (row by row, 64). */
  steps: number[] | null;
}

const latin = (b: Uint8Array, from: number, to: number): string => {
  let s = "";
  for (let i = from; i < Math.min(to, b.length) && b[i]; i++) s += String.fromCharCode(b[i]);
  return s;
};

/** UTF-8 without TextDecoder, which not every engine has. */
function utf8(b: Uint8Array, from: number, to: number): string {
  let s = "";
  for (let i = from; i < Math.min(to, b.length); ) {
    const c = b[i++];
    const n = c < 0x80 ? 0 : c < 0xe0 ? 1 : c < 0xf0 ? 2 : 3;
    let v = n ? c & (0x3f >> n) : c;
    for (let k = 0; k < n; k++) v = (v << 6) | (b[i++] & 63);
    s += v < 0x110000 ? String.fromCodePoint(v) : "?";
  }
  return s;
}

/** Tags of a TIFF block (Exif) that matter here. */
function readExif(b: Uint8Array, at: number, end: number, t: FileTraces): void {
  const little = b[at] === 0x49;
  const u16 = (o: number): number => (little ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
  const u32 = (o: number): number => (little ? u16(o) + 65536 * u16(o + 2) : 65536 * u16(o) + u16(o + 2));
  const walk = (o: number, depth: number): void => {
    if (o + 2 > end) return;
    const n = u16(o);
    for (let k = 0, e = o + 2; k < n && e + 12 <= end; k++, e += 12) {
      const tag = u16(e);
      const count = u32(e + 4);
      const from = count > 4 ? at + u32(e + 8) : e + 8;
      if ((tag === 0x0131 || tag === 0x000b) && count < 300) {
        const s = utf8(b, from, Math.min(end, from + count)).replace(/\0.*$/s, "").trim();
        if (s) t.software.push(s);
      } else if (tag === 0x0132) t.changed = latin(b, from, Math.min(end, from + 19));
      else if (tag === 0x9003) t.taken = latin(b, from, Math.min(end, from + 19));
      else if (tag === 0x8769 && depth < 2) walk(at + u32(e + 8), depth + 1);
    }
  };
  walk(at + u32(at + 4), 0);
}

function readText(s: string, t: FileTraces): void {
  for (const m of s.matchAll(/(?:CreatorTool|softwareAgent)(?:="|>)([^"<]{2,120})/g)) t.software.push(m[1].trim());
}

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

export function readTraces(b: Uint8Array): FileTraces {
  const t: FileTraces = { software: [], taken: null, changed: null, steps: null };
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 4 <= b.length && b[i] === 0xff; ) {
      const kind = b[i + 1];
      if (kind === 0xff) {
        i++;
        continue;
      }
      if (kind === 0xda || kind === 0xd9) break;
      const end = Math.min(b.length, i + 2 + ((b[i + 2] << 8) | b[i + 3]));
      const at = i + 4;
      if (end <= at) break;
      if (kind === 0xe1 && latin(b, at, at + 4) === "Exif") readExif(b, at + 6, end, t);
      else if (kind === 0xe1 && latin(b, at, at + 28).startsWith("http://ns.adobe.com")) readText(utf8(b, at + 29, end), t);
      else if (kind === 0xed && latin(b, at, at + 13) === "Photoshop 3.0") t.software.push("Adobe Photoshop");
      else if (kind === 0xfe) t.software.push(utf8(b, at, Math.min(end, at + 200)).trim());
      else if (kind === 0xdb) {
        for (let o = at; o < end; ) {
          const wide = b[o] >> 4 ? 2 : 1;
          if ((b[o] & 15) === 0 && o + 1 + 64 * wide <= end) {
            const steps = new Array<number>(64).fill(1);
            for (let k = 0; k < 64; k++) steps[ZIGZAG[k]] = wide === 2 ? (b[o + 1 + 2 * k] << 8) | b[o + 2 + 2 * k] : b[o + 1 + k];
            t.steps = steps;
          }
          o += 1 + 64 * wide;
        }
      }
      i = end;
    }
  } else if (b[0] === 0x89 && b[1] === 0x50) {
    for (let i = 8; i + 12 <= b.length; ) {
      const size = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
      const kind = latin(b, i + 4, i + 8);
      const at = i + 8;
      const end = Math.min(b.length, at + size);
      if (kind === "IEND") break;
      if (kind === "tEXt" || kind === "iTXt") {
        const key = latin(b, at, at + 80);
        const text = utf8(b, at + key.length + 1, Math.min(end, at + 20000));
        if (/^Software$/i.test(key)) t.software.push(text.replace(/\0/g, "").trim());
        else readText(text, t);
      } else if (kind === "eXIf") readExif(b, at, end, t);
      i = at + size + 4;
    }
  }
  t.software = [...new Set(t.software.filter((s) => s.length > 1))].slice(0, 8);
  return t;
}
