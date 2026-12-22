/**
 * Builds multipart bodies as plain bytes. We do not use FormData/Blob because React Native's Blob
 * cannot be constructed from an ArrayBuffer; a Uint8Array body works in every runtime.
 */
import { concatBytes, utf8Encode } from "./bytes.ts";
import { randomToken } from "./ids.ts";

export interface MultipartPart {
  /** form-data field name (multipart/form-data only). */
  name?: string;
  fileName?: string;
  contentType?: string;
  body: Uint8Array | string;
}

export interface MultipartBody {
  body: Uint8Array;
  contentType: string;
  boundary: string;
}

const quoteParam = (v: string) => v.replace(/"/g, "%22").replace(/\r|\n/g, " ");

/**
 * multipart/form-data (RFC 7578) or multipart/related (RFC 2387, used by Google Drive uploads).
 * File names are sent as raw UTF-8 inside quotes, like browsers do.
 */
export function buildMultipart(
  parts: MultipartPart[],
  kind: "form-data" | "related" = "form-data",
  boundary = `----freedomscan${randomToken(12)}`,
): MultipartBody {
  const chunks: Uint8Array[] = [];
  for (const part of parts) {
    let head = `--${boundary}\r\n`;
    if (kind === "form-data") {
      head += `Content-Disposition: form-data; name="${quoteParam(part.name ?? "file")}"`;
      if (part.fileName !== undefined) head += `; filename="${quoteParam(part.fileName)}"`;
      head += "\r\n";
    }
    if (part.contentType) head += `Content-Type: ${part.contentType}\r\n`;
    head += "\r\n";
    chunks.push(utf8Encode(head), typeof part.body === "string" ? utf8Encode(part.body) : part.body, utf8Encode("\r\n"));
  }
  chunks.push(utf8Encode(`--${boundary}--\r\n`));
  return {
    body: concatBytes(...chunks),
    contentType: `multipart/${kind}; boundary=${boundary}`,
    boundary,
  };
}
