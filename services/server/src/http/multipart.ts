import { z } from "zod";
import type { TextPage } from "../services/documents.ts";
import { readBody } from "./body.ts";
import { fail } from "./errors.ts";
import type { Ctx } from "./util.ts";

/** What comes along with the files: boundaries, small text parts. */
const OVERHEAD = 2 * 1024 * 1024;
const MOST_PARTS = 5000;
const LONGEST_HEAD = 16 * 1024;

export interface SentFile {
  name: string;
  bytes: Uint8Array;
}
/** What a form holds, in the order in which it was sent. `fileName`: a file, and not a text. */
export type Form = { name: string; fileName: string | null; bytes: Buffer<ArrayBuffer> }[];

/** The most that such an upload can have. */
export const uploadSize = (maxBytes: number, more = 0) => maxBytes + more + OVERHEAD;

/**
 * Reads a form with files (RFC 7578). They stay where they are in what was sent: `Request.formData()` has every file up to
 * six times in the memory on its way, and a scanned binder has a hundred megabytes. `more`: what may come with the files.
 */
export async function readForm(c: Ctx, maxBytes: number, more = 0): Promise<Form> {
  const [, quoted, plain] = /^multipart\/form-data\s*;(?:.*;)?\s*boundary=(?:"([^"]{1,200})"|([^\s;"]{1,200}))/i.exec(c.req.header("content-type") ?? "") ?? [];
  const boundary = quoted ?? plain;
  if (!boundary) throw fail.validation("Send files as multipart/form-data.");
  const form = partsOf(await readBody(c, uploadSize(maxBytes, more), maxBytes), boundary);
  if (!form) throw fail.validation("The multipart body could not be read.");
  return form;
}

/** `null`: cut off, or not a form at all. */
export function partsOf(sent: Buffer<ArrayBuffer>, boundary: string): Form | null {
  const [CR, LF, DASH] = [13, 10, 45];
  const first = Buffer.from(`--${boundary}`, "latin1");
  const next = Buffer.from(`\r\n--${boundary}`, "latin1");
  let at = 0;
  if (!sent.subarray(0, first.length).equals(first)) {
    // Something may stand before the first line.
    at = sent.indexOf(next);
    if (at < 0) return null;
    at += 2;
  }
  at += first.length;
  const form: Form = [];
  for (;;) {
    if (sent[at] === DASH && sent[at + 1] === DASH) return form;
    while (sent[at] === 32 || sent[at] === 9) at++;
    if (sent[at] !== CR || sent[at + 1] !== LF || form.length >= MOST_PARTS) return null;
    const head = sent.indexOf("\r\n\r\n", at, "latin1");
    if (head < 0 || head - at > LONGEST_HEAD) return null;
    const end = sent.indexOf(next, head + 4);
    if (end < 0) return null;
    const named = nameOf(sent.toString("utf8", at, head));
    if (!named) return null;
    form.push({ ...named, bytes: sent.subarray(head + 4, end) });
    at = end + next.length;
  }
}

function nameOf(head: string): { name: string; fileName: string | null } | null {
  const said = /\r\ncontent-disposition:[ \t]*form-data([^\r\n]*)/i.exec(head)?.[1];
  if (said === undefined) return null;
  const of = new Map<string, string>();
  for (const [, key, quoted, plain] of said.matchAll(/;[ \t]*([\w*-]+)[ \t]*=[ \t]*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g)) of.set(key!.toLowerCase(), quoted?.replace(/\\(["\\])/g, "$1") ?? plain!.trim());
  const name = of.get("name");
  if (name === undefined) return null;
  const fileName = of.get("filename*")?.replace(/^utf-8'[^']*'/i, "") ?? of.get("filename");
  return { name: readable(name), fileName: fileName === undefined ? null : readable(fileName) };
}

/** Browsers write three characters as `%22`, `%0D` and `%0A`, the phone app all that are not plain ASCII. */
function readable(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name.replace(/%22/g, '"').replace(/%0D/gi, "\r").replace(/%0A/gi, "\n");
  }
}

export function formFiles(form: Form, maxBytes: number, ...names: string[]): SentFile[] {
  return names.flatMap((n) =>
    form.flatMap((part) => {
      if (part.name !== n || part.fileName === null) return [];
      if (part.bytes.length > maxBytes) throw fail.tooLarge(maxBytes);
      return [{ name: part.fileName, bytes: part.bytes }];
    }),
  );
}

export const formFile = (form: Form, maxBytes: number, name: string): SentFile | null => formFiles(form, maxBytes, name)[0] ?? null;

/** A text part of at most `max` characters. */
export function formText(form: Form, name: string, max = 64 * 1024): string | undefined {
  const part = form.find((p) => p.name === name);
  if (!part) return undefined;
  const s = new TextDecoder().decode(part.bytes);
  if (s.length > max) throw fail.validation(`The "${name}" part is too long.`);
  return s;
}

export function parseJsonPart(raw: string | undefined, what: string): unknown {
  if (raw === undefined || raw.trim() === "") return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw fail.validation(`The "${what}" part is not valid JSON.`);
  }
}

/** As much as fits into the part itself: a book that is within its size must not fail for its number of pages. */
const TextPages = z.array(z.object({ page: z.int().min(1).max(100_000), text: z.string() })).max(100_000);

/**
 * Optional `text` part (server extension): the client's OCR text, used for the search index while the
 * server can't extract text itself. JSON `{pages:[{page,text}]}` / `[{page,text}]`, or plain text (= page 1).
 */
export function parseTextPart(raw: string | undefined): TextPage[] | null {
  if (raw === undefined) return null;
  const s = raw.trim();
  if (!s) return null;
  if (s.startsWith("{") || s.startsWith("[")) {
    const j = parseJsonPart(s, "text") as { pages?: unknown } | unknown[];
    const r = TextPages.safeParse(Array.isArray(j) ? j : (j as { pages?: unknown }).pages);
    if (!r.success) throw fail.validation('The "text" part must be [{ page, text }].');
    return r.data;
  }
  return [{ page: 1, text: s }];
}
