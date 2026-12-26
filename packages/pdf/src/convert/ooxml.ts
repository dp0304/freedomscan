/** Shared helpers for the hand-written OOXML (docx/xlsx/pptx) writers. */
import { zipSync, type Zippable } from "fflate";
import { utf8Bytes } from "../util/bytes.ts";
import type { Media } from "./media.ts";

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

export function rels(list: { id: string; type: string; target: string; external?: boolean }[]): string {
  return (
    XML_HEADER +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    list.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ""}/>`).join("") +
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

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** Relationship types by their last path segment ("image", "styles" …). */
export const relType = (name: string): string => `${R}/${name}`;

/** Path of `to` as seen from the folder of `from`. */
function relative(from: string, to: string): string {
  const a = from.split("/").slice(0, -1);
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}

/**
 * Collects the parts of a package. Content types, relationship ids and media names are derived, so
 * a writer cannot forget one (Office asks to "repair" a file with a dangling part).
 */
export class Package {
  private readonly parts: Record<string, string | Uint8Array> = {};
  private readonly overrides: Record<string, string> = {};
  private readonly defaults: Record<string, string> = {};
  private readonly links = new Map<string, { id: string; type: string; target: string; external?: boolean }[]>();
  private images = 0;

  /** Folder of the format: "word", "xl", "ppt". */
  private readonly root: string;

  constructor(root: string, main: string) {
    this.root = root;
    this.link("", REL_DOC, main);
  }

  part(path: string, xml: string, contentType: string): void {
    this.parts[path] = xml;
    this.overrides[`/${path}`] = `application/${contentType}`;
  }

  /** Stores a picture; returns its path for `link`. */
  media(m: Media): string {
    const path = `${this.root}/media/image${++this.images}.${m.ext}`;
    this.parts[path] = m.bytes;
    this.defaults[m.ext] = `image/${m.ext}`;
    return path;
  }

  /** Relationship id of `to` in the part `from` ("" = the package itself); the same target gets the same id. */
  link(from: string, type: string, to: string, external = false): string {
    const list = this.links.get(from) ?? [];
    this.links.set(from, list);
    const target = external ? to : from ? relative(from, to) : to;
    const known = list.find((l) => l.target === target && l.type === type);
    if (known) return known.id;
    const id = `rId${list.length + 1}`;
    list.push({ id, type, target, ...(external ? { external } : {}) });
    return id;
  }

  build(title?: string): Uint8Array {
    this.link("", REL_CORE, "docProps/core.xml");
    this.link("", REL_APP, "docProps/app.xml");
    this.part("docProps/core.xml", coreProps(title), "vnd.openxmlformats-package.core-properties+xml");
    this.part("docProps/app.xml", appProps(), "vnd.openxmlformats-officedocument.extended-properties+xml");
    const relParts: Record<string, string> = {};
    for (const [from, list] of this.links) {
      const at = from.lastIndexOf("/");
      relParts[from ? `${from.slice(0, at)}/_rels/${from.slice(at + 1)}.rels` : "_rels/.rels"] = rels(list);
    }
    // Readers that sniff the type look at the first entry.
    return zip({ "[Content_Types].xml": contentTypes(this.defaults, this.overrides), "_rels/.rels": relParts["_rels/.rels"]!, ...relParts, ...this.parts });
  }
}
