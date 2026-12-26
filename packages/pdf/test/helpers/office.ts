/** Opens Office files the way Word, Excel and PowerPoint do, with the checks that end in a "repair" prompt. */
import { strFromU8, unzipSync } from "fflate";
import { expect } from "vitest";

export type Parts = Record<string, string>;

/** Unknown entities, bare ampersands and tags that do not close. */
function wellFormed(name: string, xml: string): void {
  expect(xml.match(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/gi), `${name}: bare &`).toBeNull();
  const open: string[] = [];
  for (const [, close, tag, , self] of xml.replace(/<\?[^>]*\?>/g, "").matchAll(/<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g)) {
    if (self) continue;
    if (!close) open.push(tag!);
    else expect(open.pop(), `${name}: </${tag}>`).toBe(tag);
  }
  expect(open, `${name}: not closed`).toEqual([]);
  expect(xml.replace(/<[^>]*>/g, "").includes("<"), `${name}: broken tag`).toBe(false);
}

/** Text parts of a package; fails when a part, a content type or a relationship is missing. */
export function openPackage(bytes: Uint8Array): Parts {
  const files = unzipSync(bytes);
  const parts: Parts = {};
  for (const [name, data] of Object.entries(files)) {
    if (!/\.(?:xml|rels)$/.test(name)) continue;
    parts[name] = strFromU8(data);
    wellFormed(name, parts[name]!);
  }
  const types = parts["[Content_Types].xml"]!;
  const extensions = new Set([...types.matchAll(/<Default Extension="([^"]+)"/g)].map((m) => m[1]));
  const overrides = new Set([...types.matchAll(/<Override PartName="\/([^"]+)"/g)].map((m) => m[1]!));
  for (const o of overrides) expect(files[o], `content type of a missing part: ${o}`).toBeDefined();
  for (const name of Object.keys(files)) if (name !== "[Content_Types].xml") expect(overrides.has(name) || extensions.has(name.slice(name.lastIndexOf(".") + 1)), `no content type: ${name}`).toBe(true);
  for (const [name, xml] of Object.entries(parts)) {
    if (!name.endsWith(".rels")) continue;
    const owner = name.replace(/(^|\/)_rels\/(.*)\.rels$/, "$1$2");
    const folder = owner.slice(0, owner.lastIndexOf("/") + 1);
    const ids = new Set<string>();
    for (const [rel] of xml.matchAll(/<Relationship [^>]*>/g)) {
      const at = (key: string) => new RegExp(`${key}="([^"]*)"`).exec(rel)?.[1] ?? "";
      expect(ids.has(at("Id")), `${name}: ${at("Id")} twice`).toBe(false);
      ids.add(at("Id"));
      if (at("TargetMode") === "External") continue;
      const target = at("Target").startsWith("/") ? at("Target").slice(1) : new URL(`${folder}${at("Target")}`, "http://x/").pathname.slice(1);
      expect(files[target], `${name} points to a missing part: ${target}`).toBeDefined();
    }
    for (const [, id] of (parts[owner] ?? "").matchAll(/ r:(?:id|embed|link|pict)="([^"]+)"/g)) expect(ids.has(id!), `${owner}: unknown ${id}`).toBe(true);
  }
  return parts;
}

export interface Cell {
  value: string | number;
  style: number;
}

/** Cells of a sheet by reference. */
export function sheetCells(xml: string): Record<string, Cell> {
  const out: Record<string, Cell> = {};
  const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  for (const [, ref, attrs, body] of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
    const text = /<is>(.*?)<\/is>/s.exec(body ?? "");
    const value = /<v>([^<]*)<\/v>/.exec(body ?? "");
    if (!text && !value) continue;
    out[ref!] = { value: text ? unescape(text[1]!.replace(/<[^>]*>/g, "")) : Number(value![1]), style: Number(/ s="(\d+)"/.exec(attrs!)?.[1] ?? 0) };
  }
  return out;
}

/** Formats that every spreadsheet knows by number. */
const BUILT_IN: Record<string, string> = { 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%" };

/** Number format of each cell style. */
export function numberFormats(styles: string): string[] {
  const own = new Map([...styles.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map((m) => [m[1]!, m[2]!.replace(/&quot;/g, '"')]));
  return [...(/<cellXfs[^>]*>(.*?)<\/cellXfs>/s.exec(styles)?.[1] ?? "").matchAll(/<xf [^>]*numFmtId="(\d+)"/g)].map((m) => own.get(m[1]!) ?? BUILT_IN[m[1]!] ?? "");
}

/** Text of a WordprocessingML or DrawingML part, one paragraph per line. */
export const paragraphsOf = (xml: string): string[] =>
  [...xml.matchAll(/<(w|a):p(?: [^>]*)?>(.*?)<\/\1:p>/gs)].map((m) => [...m[2]!.matchAll(/<(?:w|a):t(?: [^>]*)?>([^<]*)<\/(?:w|a):t>/g)].map((t) => t[1]).join(""));
