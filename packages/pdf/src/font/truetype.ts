/**
 * A minimal TrueType (glyf-based sfnt) writer.
 *
 * Used for the tiny "glyphless" font of the invisible OCR text layer (the Tesseract/OCRmyPDF
 * approach) and, in tests, to build small fonts with CJK cmap entries so text tests stay
 * hermetic. Glyph outlines are polygons of on-curve points (enough for boxes/strokes).
 */

export interface TtGlyph {
  /** Advance width in font units. */
  advance: number;
  /** Closed polygons, on-curve points only, in font units (y up). Empty/undefined = blank glyph. */
  contours?: [number, number][][];
}

export interface TtFontSpec {
  familyName: string;
  postScriptName: string;
  unitsPerEm: number;
  ascender: number;
  /** Negative or zero. */
  descender: number;
  /** Index = glyph id. Glyph 0 must be `.notdef`. */
  glyphs: TtGlyph[];
  /** Unicode code point → glyph id. */
  cmap: ReadonlyMap<number, number>;
  /** Default false (fixed pitch flag in `post`). */
  fixedPitch?: boolean;
}

class Writer {
  private buf: Uint8Array<ArrayBuffer>;
  private view: DataView;
  length = 0;

  constructor(initial = 256) {
    this.buf = new Uint8Array(initial);
    this.view = new DataView(this.buf.buffer);
  }

  private ensure(n: number): void {
    if (this.length + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.length + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): this {
    this.ensure(1);
    this.view.setUint8(this.length, v & 0xff);
    this.length += 1;
    return this;
  }
  u16(v: number): this {
    this.ensure(2);
    this.view.setUint16(this.length, v & 0xffff);
    this.length += 2;
    return this;
  }
  i16(v: number): this {
    this.ensure(2);
    this.view.setInt16(this.length, Math.round(v));
    this.length += 2;
    return this;
  }
  u32(v: number): this {
    this.ensure(4);
    this.view.setUint32(this.length, v >>> 0);
    this.length += 4;
    return this;
  }
  i64(v: number): this {
    this.ensure(8);
    this.view.setUint32(this.length, Math.floor(v / 2 ** 32) >>> 0);
    this.view.setUint32(this.length + 4, v >>> 0);
    this.length += 8;
    return this;
  }
  bytes(b: Uint8Array): this {
    this.ensure(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
    return this;
  }
  tag(t: string): this {
    for (let i = 0; i < 4; i++) this.u8(t.charCodeAt(i));
    return this;
  }
  pad4(): this {
    while (this.length % 4 !== 0) this.u8(0);
    return this;
  }
  setU32At(offset: number, v: number): void {
    this.view.setUint32(offset, v >>> 0);
  }
  toBytes(): Uint8Array<ArrayBuffer> {
    return this.buf.slice(0, this.length);
  }
}

function checksum(b: Uint8Array): number {
  let sum = 0;
  const padded = b.length % 4 === 0 ? b : (() => {
    const p = new Uint8Array(b.length + (4 - (b.length % 4)));
    p.set(b);
    return p;
  })();
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  for (let i = 0; i < padded.length; i += 4) sum = (sum + view.getUint32(i)) >>> 0;
  return sum;
}

function glyphBounds(g: TtGlyph): [number, number, number, number] | null {
  if (!g.contours || g.contours.length === 0) return null;
  let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
  for (const c of g.contours) {
    for (const [x, y] of c) {
      xMin = Math.min(xMin, x);
      yMin = Math.min(yMin, y);
      xMax = Math.max(xMax, x);
      yMax = Math.max(yMax, y);
    }
  }
  return [Math.round(xMin), Math.round(yMin), Math.round(xMax), Math.round(yMax)];
}

function encodeGlyph(g: TtGlyph): Uint8Array {
  const bounds = glyphBounds(g);
  if (!bounds || !g.contours) return new Uint8Array(0);
  const w = new Writer();
  w.i16(g.contours.length);
  w.i16(bounds[0]).i16(bounds[1]).i16(bounds[2]).i16(bounds[3]);
  let end = -1;
  for (const c of g.contours) {
    end += c.length;
    w.u16(end);
  }
  w.u16(0); // instructionLength
  const points = g.contours.flat();
  for (let i = 0; i < points.length; i++) w.u8(0x01); // ON_CURVE, 16-bit deltas
  let prev = 0;
  for (const [x] of points) {
    w.i16(Math.round(x) - prev);
    prev = Math.round(x);
  }
  prev = 0;
  for (const [, y] of points) {
    w.i16(Math.round(y) - prev);
    prev = Math.round(y);
  }
  w.pad4();
  return w.toBytes();
}

function cmapTable(cmap: ReadonlyMap<number, number>): Uint8Array {
  const entries = [...cmap.entries()].sort((a, b) => a[0] - b[0]);
  const bmp = entries.filter(([cp]) => cp <= 0xffff && cp !== 0xffff);
  const hasSupplementary = entries.some(([cp]) => cp > 0xffff);

  // Format 4: one segment per run of consecutive code points with consecutive glyph ids.
  const segments: { start: number; end: number; delta: number }[] = [];
  for (const [cp, gid] of bmp) {
    const last = segments[segments.length - 1];
    const delta = (gid - cp) & 0xffff;
    if (last && last.end === cp - 1 && last.delta === delta) last.end = cp;
    else segments.push({ start: cp, end: cp, delta });
  }
  segments.push({ start: 0xffff, end: 0xffff, delta: 1 });
  const segCount = segments.length;
  const searchRange = 2 * 2 ** Math.floor(Math.log2(segCount));
  const f4 = new Writer();
  f4.u16(4).u16(16 + segCount * 8).u16(0);
  f4.u16(segCount * 2).u16(searchRange).u16(Math.floor(Math.log2(segCount))).u16(segCount * 2 - searchRange);
  for (const s of segments) f4.u16(s.end);
  f4.u16(0);
  for (const s of segments) f4.u16(s.start);
  for (const s of segments) f4.u16(s.delta);
  for (let i = 0; i < segCount; i++) f4.u16(0);
  const format4 = f4.toBytes();

  let format12: Uint8Array | null = null;
  if (hasSupplementary) {
    const groups: { start: number; end: number; gid: number }[] = [];
    for (const [cp, gid] of entries) {
      const last = groups[groups.length - 1];
      if (last && last.end === cp - 1 && last.gid + (cp - last.start) === gid) last.end = cp;
      else groups.push({ start: cp, end: cp, gid });
    }
    const f12 = new Writer();
    f12.u16(12).u16(0).u32(16 + groups.length * 12).u32(0).u32(groups.length);
    for (const g of groups) f12.u32(g.start).u32(g.end).u32(g.gid);
    format12 = f12.toBytes();
  }

  const numTables = format12 ? 2 : 1;
  const w = new Writer();
  w.u16(0).u16(numTables);
  const headerSize = 4 + numTables * 8;
  w.u16(3).u16(1).u32(headerSize);
  if (format12) w.u16(3).u16(10).u32(headerSize + format4.length);
  w.bytes(format4);
  if (format12) w.bytes(format12);
  return w.toBytes();
}

function utf16be(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    out[i * 2] = s.charCodeAt(i) >> 8;
    out[i * 2 + 1] = s.charCodeAt(i) & 0xff;
  }
  return out;
}

function nameTable(spec: TtFontSpec): Uint8Array {
  const records: [number, string][] = [
    [1, spec.familyName],
    [2, "Regular"],
    [3, `${spec.postScriptName};1.000`],
    [4, spec.familyName],
    [5, "Version 1.000"],
    [6, spec.postScriptName],
  ];
  const strings = records.map(([, s]) => utf16be(s));
  const w = new Writer();
  w.u16(0).u16(records.length).u16(6 + records.length * 12);
  let offset = 0;
  records.forEach(([id], i) => {
    w.u16(3).u16(1).u16(0x409).u16(id).u16(strings[i]!.length).u16(offset);
    offset += strings[i]!.length;
  });
  for (const s of strings) w.bytes(s);
  return w.toBytes();
}

/** Serialize a TrueType font. Deterministic output (fixed timestamps). */
export function buildTrueType(spec: TtFontSpec): Uint8Array<ArrayBuffer> {
  const { glyphs, unitsPerEm, ascender, descender } = spec;
  if (glyphs.length === 0) throw new Error("buildTrueType: glyph 0 (.notdef) is required");

  const encoded = glyphs.map(encodeGlyph);
  const glyf = new Writer();
  const loca = new Writer();
  for (const g of encoded) {
    loca.u32(glyf.length);
    glyf.bytes(g);
  }
  loca.u32(glyf.length);
  if (glyf.length === 0) glyf.u32(0); // some parsers dislike a zero-length glyf table

  const allBounds = glyphs.map(glyphBounds).filter((b): b is [number, number, number, number] => b !== null);
  const bbox: [number, number, number, number] = allBounds.length
    ? [
        Math.min(...allBounds.map((b) => b[0])),
        Math.min(...allBounds.map((b) => b[1])),
        Math.max(...allBounds.map((b) => b[2])),
        Math.max(...allBounds.map((b) => b[3])),
      ]
    : [0, 0, 0, 0];
  const maxAdvance = Math.max(...glyphs.map((g) => g.advance));
  const maxPoints = Math.max(0, ...glyphs.map((g) => (g.contours ?? []).reduce((n, c) => n + c.length, 0)));
  const maxContours = Math.max(0, ...glyphs.map((g) => (g.contours ?? []).length));
  const codePoints = [...spec.cmap.keys()].filter((c) => c <= 0xffff);
  const firstChar = codePoints.length ? Math.min(...codePoints) : 0x20;
  const lastChar = codePoints.length ? Math.max(...codePoints) : 0x20;
  // 2026-01-01T00:00:00Z as seconds since 1904-01-01.
  const ttDate = 3_849_984_000;

  const head = new Writer();
  head.u16(1).u16(0).u32(0x00010000).u32(0).u32(0x5f0f3cf5).u16(0x000b).u16(unitsPerEm);
  head.i64(ttDate).i64(ttDate);
  head.i16(bbox[0]).i16(bbox[1]).i16(bbox[2]).i16(bbox[3]);
  head.u16(0).u16(8).i16(2).i16(1).i16(0);

  const hhea = new Writer();
  hhea.u32(0x00010000).i16(ascender).i16(descender).i16(0).u16(maxAdvance);
  hhea.i16(bbox[0]).i16(0).i16(bbox[2]).i16(1).i16(0).i16(0);
  hhea.i16(0).i16(0).i16(0).i16(0).i16(0).u16(glyphs.length);

  const maxp = new Writer();
  maxp.u32(0x00010000).u16(glyphs.length).u16(maxPoints).u16(maxContours).u16(0).u16(0);
  maxp.u16(2).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0);

  const hmtx = new Writer();
  glyphs.forEach((g, i) => {
    const b = glyphBounds(g);
    hmtx.u16(g.advance).i16(b ? b[0] : 0);
    void i;
  });

  const os2 = new Writer();
  const avg = Math.round(glyphs.reduce((s, g) => s + g.advance, 0) / glyphs.length);
  os2.u16(4).i16(avg).u16(400).u16(5).u16(0); // fsType 0: installable embedding
  const em = unitsPerEm;
  os2.i16(em * 0.65).i16(em * 0.6).i16(0).i16(em * 0.075).i16(em * 0.65).i16(em * 0.6).i16(0).i16(em * 0.35);
  os2.i16(em * 0.05).i16(em * 0.25).i16(0);
  for (let i = 0; i < 10; i++) os2.u8(0);
  os2.u32(0).u32(0).u32(0).u32(0);
  os2.tag("FSCN");
  os2.u16(0x0040).u16(firstChar).u16(lastChar);
  os2.i16(ascender).i16(descender).i16(0).u16(Math.max(0, ascender)).u16(Math.max(0, -descender));
  os2.u32(1).u32(0);
  os2.i16(em * 0.5).i16(em * 0.7).u16(0).u16(0x20).u16(1);

  const post = new Writer();
  post.u32(0x00030000).u32(0).i16(-em * 0.1).i16(em * 0.05).u32(spec.fixedPitch ? 1 : 0);
  post.u32(0).u32(0).u32(0).u32(0);

  const tables: [string, Uint8Array][] = [
    ["OS/2", os2.toBytes()],
    ["cmap", cmapTable(spec.cmap)],
    ["glyf", glyf.toBytes()],
    ["head", head.toBytes()],
    ["hhea", hhea.toBytes()],
    ["hmtx", hmtx.toBytes()],
    ["loca", loca.toBytes()],
    ["maxp", maxp.toBytes()],
    ["name", nameTable(spec)],
    ["post", post.toBytes()],
  ];

  const numTables = tables.length;
  const entrySelector = Math.floor(Math.log2(numTables));
  const searchRange = 2 ** entrySelector * 16;
  const out = new Writer(4096);
  out.u32(0x00010000).u16(numTables).u16(searchRange).u16(entrySelector).u16(numTables * 16 - searchRange);
  let offset = 12 + numTables * 16;
  let headOffset = 0;
  for (const [tag, data] of tables) {
    out.tag(tag).u32(checksum(data)).u32(offset).u32(data.length);
    if (tag === "head") headOffset = offset;
    offset += data.length + ((4 - (data.length % 4)) % 4);
  }
  for (const [, data] of tables) out.bytes(data).pad4();
  const bytes = out.toBytes();
  const adjustment = (0xb1b0afba - checksum(bytes)) >>> 0;
  new DataView(bytes.buffer).setUint32(headOffset + 8, adjustment);
  return bytes;
}
