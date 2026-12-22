/** Shared helpers for the hand-written OOXML (docx/xlsx/pptx) writers. */
import { zipSync, type Zippable } from "fflate";
import type { TextLayerWord } from "../types.ts";
import { utf8Bytes } from "../util/bytes.ts";
import { needsSpaceBetween } from "../util/text.ts";

export const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Escape for XML text/attributes and drop characters XML 1.0 forbids. */
export function esc(s: string): string {
  return s
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function zip(files: Record<string, string | Uint8Array>): Uint8Array {
  const z: Zippable = {};
  for (const [name, content] of Object.entries(files)) {
    // Media is already compressed; XML compresses well.
    z[name] = typeof content === "string" ? [utf8Bytes(content), { level: 6 }] : [content, { level: 0 }];
  }
  return zipSync(z, { mtime: new Date("2026-01-01T00:00:00Z") });
}

export function coreProps(title: string | undefined, now = new Date()): string {
  const iso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  return (
    XML_HEADER +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    (title ? `<dc:title>${esc(title)}</dc:title>` : "") +
    `<dc:creator>Freedomscan</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified>` +
    "</cp:coreProperties>"
  );
}

export function appProps(): string {
  return XML_HEADER + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Freedomscan</Application></Properties>';
}

export const REL_CORE = "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties";
export const REL_APP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties";
export const REL_DOC = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";

export function rels(list: { id: string; type: string; target: string }[]): string {
  return (
    XML_HEADER +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    list.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${esc(r.target)}"/>`).join("") +
    "</Relationships>"
  );
}

export function contentTypes(defaults: Record<string, string>, overrides: Record<string, string>): string {
  return (
    XML_HEADER +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    Object.entries(defaults)
      .map(([ext, type]) => `<Default Extension="${ext}" ContentType="${type}"/>`)
      .join("") +
    Object.entries(overrides)
      .map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`)
      .join("") +
    "</Types>"
  );
}

export interface TextLine {
  words: TextLayerWord[];
  text: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Group words (normalized boxes, top-left origin) into visual lines, top to bottom. */
export function wordsToLines(words: readonly TextLayerWord[]): TextLine[] {
  const sorted = [...words].filter((w) => w.text.trim()).sort((a, b) => (a.box[1] + a.box[3]) / 2 - (b.box[1] + b.box[3]) / 2);
  const lines: TextLine[] = [];
  for (const w of sorted) {
    const [x0, y0, x1, y1] = w.box;
    const cy = (y0 + y1) / 2;
    const line = lines.find((l) => cy >= l.y0 && cy <= l.y1 && Math.min(y1, l.y1) - Math.max(y0, l.y0) > 0.4 * Math.min(y1 - y0, l.y1 - l.y0));
    if (line) {
      line.words.push(w);
      line.x0 = Math.min(line.x0, x0);
      line.x1 = Math.max(line.x1, x1);
      line.y0 = Math.min(line.y0, y0);
      line.y1 = Math.max(line.y1, y1);
    } else lines.push({ words: [w], text: "", x0, x1, y0, y1 });
  }
  for (const l of lines) {
    l.words.sort((a, b) => a.box[0] - b.box[0]);
    l.text = joinWords(l.words.map((w) => w.text));
  }
  return lines.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

export function joinWords(texts: string[]): string {
  let out = "";
  for (const t of texts) out = out && needsSpaceBetween(out, t) ? `${out} ${t}` : out + t;
  return out;
}
