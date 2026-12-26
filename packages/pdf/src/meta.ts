/**
 * The embedded `document.json` (App. C) and its mirrors in the Info dictionary and XMP (§8.9.2).
 *
 * - attachment: file name `document.json`, MIME `application/json`, `/AFRelationship /Data`,
 *   listed in the EmbeddedFiles name tree and in the catalog `/AF` array (PDF 2.0 / PDF/A-3 style)
 * - Info: Title, Keywords (tags), FreedomscanId, FreedomscanType, FreedomscanSchema
 * - XMP: dc:title, dc:subject (tags), dc:language, xmp dates, pdf:Keywords, xmpMM:DocumentID and
 *   the fs: namespace (id, type, schema, version)
 *
 * Readers accept any `freedomscan.document/1.x` (additive changes only within 1.x).
 */
import {
  AFRelationship,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFDocument,
} from "@cantoo/pdf-lib";
import { DOCUMENT_SCHEMA_VERSION, DocumentMeta, safeParseDocumentMeta } from "@freedomscan/schema";
import type { PdfBytes } from "./types.ts";
import { PdfError, invalidArg } from "./errors.ts";
import { loadPdf, savePdf } from "./pdf.ts";
import { utf8Bytes, utf8String } from "./util/bytes.ts";

export const DOCUMENT_JSON_NAME = "document.json";
export const DOCUMENT_JSON_MIME = "application/json";
/** A name, not a page: under an address that is ours. */
export const XMP_NAMESPACE = "https://github.com/dp0304/freedomscan/ns/document/1/";
export const INFO_KEYS = { id: "FreedomscanId", type: "FreedomscanType", schema: "FreedomscanSchema" } as const;

const SCHEMA_RE = /^freedomscan\.document\/(\d+)\.(\d+)$/;

function decodeText(o: unknown): string | undefined {
  if (o instanceof PDFHexString || o instanceof PDFString) return o.decodeText();
  if (o instanceof PDFName) return o.decodeText();
  return undefined;
}

interface FoundAttachment {
  fileSpec: PDFDict;
  ref?: PDFRef;
  relationship?: string;
  inAF: boolean;
}

/** Walk a name tree (flat /Names or /Kids) collecting [name, value] pairs. */
function walkNameTree(node: PDFDict, out: [string, unknown, unknown][], depth = 0): void {
  if (depth > 16) return;
  const names = node.lookup(PDFName.of("Names"));
  if (names instanceof PDFArray) {
    for (let i = 0; i + 1 < names.size(); i += 2) {
      out.push([decodeText(names.lookup(i)) ?? "", names.lookup(i + 1), names.get(i + 1)]);
    }
  }
  const kids = node.lookup(PDFName.of("Kids"));
  if (kids instanceof PDFArray) {
    for (let i = 0; i < kids.size(); i++) {
      const k = kids.lookup(i);
      if (k instanceof PDFDict) walkNameTree(k, out, depth + 1);
    }
  }
}

function fileSpecName(spec: PDFDict): string | undefined {
  return decodeText(spec.lookup(PDFName.of("UF"))) ?? decodeText(spec.lookup(PDFName.of("F")));
}

function findAttachments(doc: PDFDocument, fileName: string): FoundAttachment[] {
  const found: FoundAttachment[] = [];
  const seen = new Set<PDFDict>();
  const catalog = doc.catalog;
  const af = catalog.lookup(PDFName.of("AF"));
  if (af instanceof PDFArray) {
    for (let i = 0; i < af.size(); i++) {
      const spec = af.lookup(i);
      if (!(spec instanceof PDFDict) || seen.has(spec)) continue;
      if (fileSpecName(spec) !== fileName) continue;
      seen.add(spec);
      const ref = af.get(i);
      found.push({ fileSpec: spec, ...(ref instanceof PDFRef ? { ref } : {}), relationship: decodeText(spec.lookup(PDFName.of("AFRelationship"))), inAF: true });
    }
  }
  const names = catalog.lookup(PDFName.of("Names"));
  const ef = names instanceof PDFDict ? names.lookup(PDFName.of("EmbeddedFiles")) : undefined;
  if (ef instanceof PDFDict) {
    const entries: [string, unknown, unknown][] = [];
    walkNameTree(ef, entries);
    for (const [name, spec, raw] of entries) {
      if (!(spec instanceof PDFDict) || seen.has(spec)) continue;
      if (name !== fileName && fileSpecName(spec) !== fileName) continue;
      seen.add(spec);
      found.push({ fileSpec: spec, ...(raw instanceof PDFRef ? { ref: raw } : {}), relationship: decodeText(spec.lookup(PDFName.of("AFRelationship"))), inAF: false });
    }
  }
  return found;
}

function fileSpecBytes(spec: PDFDict): Uint8Array | null {
  const ef = spec.lookup(PDFName.of("EF"));
  if (!(ef instanceof PDFDict)) return null;
  const stream = ef.lookup(PDFName.of("UF")) ?? ef.lookup(PDFName.of("F"));
  if (!(stream instanceof PDFStream)) return null;
  try {
    return stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents();
  } catch {
    return null;
  }
}

/** Remove every `document.json` attachment (name tree entries, /AF entries, and the objects). */
export function removeDocumentJson(doc: PDFDocument): number {
  // Unsaved attachments added in this session (pdf-lib keeps them pending until save).
  doc.detach(DOCUMENT_JSON_NAME);
  const found = findAttachments(doc, DOCUMENT_JSON_NAME);
  if (found.length === 0) return 0;
  const specs = new Set(found.map((f) => f.fileSpec));
  const catalog = doc.catalog;
  const af = catalog.lookup(PDFName.of("AF"));
  if (af instanceof PDFArray) {
    for (let i = af.size() - 1; i >= 0; i--) {
      const s = af.lookup(i);
      if (s instanceof PDFDict && specs.has(s)) af.remove(i);
    }
  }
  const names = catalog.lookup(PDFName.of("Names"));
  const ef = names instanceof PDFDict ? names.lookup(PDFName.of("EmbeddedFiles")) : undefined;
  const prune = (node: PDFDict, depth = 0): void => {
    if (depth > 16) return;
    const arr = node.lookup(PDFName.of("Names"));
    if (arr instanceof PDFArray) {
      for (let i = arr.size() - 2; i >= 0; i -= 2) {
        const s = arr.lookup(i + 1);
        if (s instanceof PDFDict && specs.has(s)) {
          arr.remove(i + 1);
          arr.remove(i);
        }
      }
    }
    const kids = node.lookup(PDFName.of("Kids"));
    if (kids instanceof PDFArray) {
      for (let i = 0; i < kids.size(); i++) {
        const k = kids.lookup(i);
        if (k instanceof PDFDict) prune(k, depth + 1);
      }
    }
  };
  if (ef instanceof PDFDict) prune(ef);
  for (const f of found) {
    const efDict = f.fileSpec.lookup(PDFName.of("EF"));
    if (efDict instanceof PDFDict) {
      for (const key of ["F", "UF"]) {
        const r = efDict.get(PDFName.of(key));
        if (r instanceof PDFRef) doc.context.delete(r);
      }
    }
    if (f.ref) doc.context.delete(f.ref);
  }
  return found.length;
}

function xmlEscape(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

export function buildXmp(meta: DocumentMeta, producer: string, now = new Date()): string {
  const li = (v: string) => `<rdf:li>${xmlEscape(v)}</rdf:li>`;
  const lines = [
    `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>`,
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">`,
    ` <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`,
    `  <rdf:Description rdf:about=""`,
    `    xmlns:dc="http://purl.org/dc/elements/1.1/"`,
    `    xmlns:xmp="http://ns.adobe.com/xap/1.0/"`,
    `    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"`,
    `    xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"`,
    `    xmlns:fs="${XMP_NAMESPACE}">`,
    `   <dc:format>application/pdf</dc:format>`,
    `   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(meta.title)}</rdf:li></rdf:Alt></dc:title>`,
  ];
  if (meta.tags.length) lines.push(`   <dc:subject><rdf:Bag>${meta.tags.map(li).join("")}</rdf:Bag></dc:subject>`);
  if (meta.language) lines.push(`   <dc:language><rdf:Bag>${li(meta.language)}</rdf:Bag></dc:language>`);
  if (meta.documentDate) lines.push(`   <dc:date><rdf:Seq>${li(meta.documentDate)}</rdf:Seq></dc:date>`);
  lines.push(
    `   <xmp:CreateDate>${xmlEscape(meta.capturedAt)}</xmp:CreateDate>`,
    `   <xmp:ModifyDate>${xmlEscape(meta.version.createdAt)}</xmp:ModifyDate>`,
    `   <xmp:MetadataDate>${now.toISOString()}</xmp:MetadataDate>`,
    `   <xmp:CreatorTool>Freedomscan</xmp:CreatorTool>`,
    `   <pdf:Producer>${xmlEscape(producer)}</pdf:Producer>`,
  );
  if (meta.tags.length) lines.push(`   <pdf:Keywords>${xmlEscape(meta.tags.join(", "))}</pdf:Keywords>`);
  lines.push(
    `   <xmpMM:DocumentID>freedomscan:${xmlEscape(meta.id)}</xmpMM:DocumentID>`,
    `   <xmpMM:VersionID>${meta.version.number}</xmpMM:VersionID>`,
    `   <fs:schema>${xmlEscape(meta.schema)}</fs:schema>`,
    `   <fs:id>${xmlEscape(meta.id)}</fs:id>`,
    `   <fs:type>${xmlEscape(meta.type)}</fs:type>`,
    `   <fs:version>${meta.version.number}</fs:version>`,
    `  </rdf:Description>`,
    ` </rdf:RDF>`,
    `</x:xmpmeta>`,
  );
  // Padding lets other tools edit XMP in place.
  const padding = (" ".repeat(99) + "\n").repeat(20);
  return `${lines.join("\n")}\n${padding}<?xpacket end="w"?>`;
}

function infoDict(doc: PDFDocument): PDFDict {
  const ctx = doc.context;
  const existing = ctx.lookup(ctx.trailerInfo.Info);
  if (existing instanceof PDFDict) return existing;
  const dict = ctx.obj({});
  ctx.trailerInfo.Info = ctx.register(dict);
  return dict;
}

function validateMeta(meta: DocumentMeta): DocumentMeta {
  const parsed = DocumentMeta.safeParse(meta);
  if (!parsed.success) {
    throw invalidArg(`document.json is not valid (${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")})`, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/** Apply document.json + Info + XMP to an open document (no save). */
export async function applyDocumentMeta(doc: PDFDocument, meta: DocumentMeta): Promise<void> {
  const valid = validateMeta(meta);
  removeDocumentJson(doc);
  const json = utf8Bytes(JSON.stringify(valid, null, 2) + "\n");
  const created = new Date(valid.capturedAt);
  const modified = new Date(valid.version.createdAt);
  await doc.attach(json, DOCUMENT_JSON_NAME, {
    mimeType: DOCUMENT_JSON_MIME,
    description: "Freedomscan document metadata (freedomscan.document/1.x)",
    creationDate: Number.isNaN(created.getTime()) ? new Date() : created,
    modificationDate: Number.isNaN(modified.getTime()) ? new Date() : modified,
    afRelationship: AFRelationship.Data,
  });

  doc.setTitle(valid.title, { showInWindowTitleBar: true });
  if (valid.language) doc.setLanguage(valid.language);
  const info = infoDict(doc);
  if (valid.tags.length) info.set(PDFName.of("Keywords"), PDFHexString.fromText(valid.tags.join(", ")));
  else info.delete(PDFName.of("Keywords"));
  info.set(PDFName.of(INFO_KEYS.id), PDFHexString.fromText(valid.id));
  info.set(PDFName.of(INFO_KEYS.type), PDFHexString.fromText(valid.type));
  info.set(PDFName.of(INFO_KEYS.schema), PDFHexString.fromText(valid.schema));

  const producerObj = info.lookup(PDFName.of("Producer"));
  const producer = decodeText(producerObj) ?? "Freedomscan";
  const xmp = doc.context.stream(utf8Bytes(buildXmp(valid, producer)), { Type: "Metadata", Subtype: "XML" });
  const existing = doc.catalog.get(PDFName.of("Metadata"));
  if (existing instanceof PDFRef) doc.context.assign(existing, xmp);
  else doc.catalog.set(PDFName.of("Metadata"), doc.context.register(xmp));
}

/** Embed document.json as a PDF file attachment + mirror title/type/id/tags in XMP and the Info dict. */
export async function embedDocumentMeta(pdf: PdfBytes, meta: DocumentMeta): Promise<PdfBytes> {
  const doc = await loadPdf(pdf);
  await applyDocumentMeta(doc, meta);
  return savePdf(doc);
}

export type DocumentMetaReadResult =
  | { status: "ok"; meta: DocumentMeta; /** e.g. "freedomscan.document/1.3" as found in the file */ schemaVersion: string }
  | { status: "absent" }
  | { status: "encrypted" }
  | { status: "invalid"; error: string }
  | { status: "unsupported_version"; schemaVersion: string };

/** Parse + validate document.json bytes (shared by the PDF reader and `.json` sidecars). */
export function parseDocumentJson(bytes: Uint8Array | string): DocumentMetaReadResult {
  let raw: unknown;
  try {
    raw = JSON.parse(typeof bytes === "string" ? bytes : utf8String(bytes));
  } catch (e) {
    return { status: "invalid", error: `document.json is not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { status: "invalid", error: "document.json must be a JSON object" };
  const schema = (raw as { schema?: unknown }).schema;
  const m = typeof schema === "string" ? SCHEMA_RE.exec(schema) : null;
  if (!m) return { status: "invalid", error: `Unknown schema ${JSON.stringify(schema)}` };
  if (m[1] !== "1") return { status: "unsupported_version", schemaVersion: schema as string };
  // Within 1.x changes are additive: validate against our 1.0 schema (unknown keys are stripped).
  const parsed = safeParseDocumentMeta({ ...(raw as object), schema: DOCUMENT_SCHEMA_VERSION });
  if (!parsed.success) {
    return { status: "invalid", error: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
  }
  return { status: "ok", meta: parsed.data, schemaVersion: schema as string };
}

/** Find and parse document.json in an open document. */
export function readDocumentMetaFromDoc(doc: PDFDocument): DocumentMetaReadResult {
  const found = findAttachments(doc, DOCUMENT_JSON_NAME);
  if (found.length === 0) return { status: "absent" };
  const preferred = found.find((f) => f.inAF && f.relationship === "Data") ?? found.find((f) => f.inAF) ?? found[0]!;
  const bytes = fileSpecBytes(preferred.fileSpec);
  if (!bytes) return { status: "invalid", error: "document.json attachment has no readable data" };
  return parseDocumentJson(bytes);
}

/** Detailed variant of readDocumentMeta: tells foreign PDFs apart from damaged or newer files. */
export async function readDocumentMetaDetailed(pdf: PdfBytes, opts: { password?: string } = {}): Promise<DocumentMetaReadResult> {
  let doc: PDFDocument;
  try {
    doc = await loadPdf(pdf, opts.password !== undefined ? { password: opts.password } : {});
  } catch (e) {
    if (e instanceof PdfError && e.code === "encrypted") return { status: "encrypted" };
    throw e;
  }
  return readDocumentMetaFromDoc(doc);
}

/** Read the embedded document.json (validated) or null for foreign PDFs. */
export async function readDocumentMeta(pdf: PdfBytes, opts: { password?: string } = {}): Promise<DocumentMeta | null> {
  const r = await readDocumentMetaDetailed(pdf, opts);
  return r.status === "ok" ? r.meta : null;
}

/** Convenience for sync engines (architecture §2 example): the document id or null. */
export async function readDocumentId(pdf: PdfBytes): Promise<string | null> {
  return (await readDocumentMeta(pdf))?.id ?? null;
}
