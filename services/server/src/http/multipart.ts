import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { TextPage } from "../services/documents.ts";
import { ApiFail, fail } from "./errors.ts";
import type { AppEnv, Ctx } from "./util.ts";

/** Multipart overhead allowance on top of the file limit (boundaries, small text parts). */
const OVERHEAD = 2 * 1024 * 1024;

export const tooLarge = (maxBytes: number) => new ApiFail(413, "validation", "The upload is too large.", { maxBytes });

/** Streams are cut off once they pass the limit, even without a Content-Length header. */
export function uploadLimit(maxBytes: number): MiddlewareHandler<AppEnv> {
  return bodyLimit({
    maxSize: maxBytes + OVERHEAD,
    onError: () => {
      throw tooLarge(maxBytes);
    },
  });
}

export async function readForm(c: Ctx): Promise<FormData> {
  const ct = c.req.header("content-type") ?? "";
  if (!/^multipart\/form-data/i.test(ct)) throw fail.validation("Send files as multipart/form-data.");
  try {
    return await c.req.formData();
  } catch (err) {
    if (err instanceof ApiFail) throw err;
    throw fail.validation("The multipart body could not be read.");
  }
}

export function formFile(form: FormData, name: string): File | null {
  const v = form.get(name);
  return v && typeof v !== "string" ? (v as File) : null;
}

export function formFiles(form: FormData, ...names: string[]): File[] {
  return names.flatMap((n) => form.getAll(n)).filter((v): v is File => typeof v !== "string");
}

export async function formText(form: FormData, name: string, max = 64 * 1024): Promise<string | undefined> {
  const v = form.get(name);
  if (v === null) return undefined;
  const s = typeof v === "string" ? v : await (v as File).text();
  if (s.length > max) throw fail.validation(`The "${name}" part is too long.`);
  return s;
}

export async function fileBytes(f: File, maxBytes: number): Promise<Uint8Array> {
  if (f.size > maxBytes) throw tooLarge(maxBytes);
  return new Uint8Array(await f.arrayBuffer());
}

export function parseJsonPart(raw: string | undefined, what: string): unknown {
  if (raw === undefined || raw.trim() === "") return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw fail.validation(`The "${what}" part is not valid JSON.`);
  }
}

const TextPages = z.array(z.object({ page: z.int().min(1).max(100_000), text: z.string().max(1_000_000) })).max(10_000);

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
