/**
 * AWS Signature Version 4 (header auth) on WebCrypto HMAC-SHA256 — no SDK, runs in browsers,
 * React Native and Node. Verified against the AWS SigV4 test suite (test/sigv4.test.ts).
 */
import { toHex, utf8Encode } from "../util/bytes.ts";
import { hmacSha256, sha256Hex } from "../util/hash.ts";

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

export interface SignV4Input {
  method: string;
  /** Decoded path ("/bucket/my file.pdf"); each segment is URI-encoded exactly once (S3 rules). */
  path: string;
  query?: [string, string][];
  /** Every header that will be sent (and signed); must include `host` and `x-amz-date`. */
  headers: Record<string, string>;
  /** Hex SHA-256 of the payload, or e.g. "UNSIGNED-PAYLOAD". */
  payloadHash: string;
  region: string;
  service: string;
  credentials: AwsCredentials;
}

export interface SignV4Result {
  authorization: string;
  signature: string;
  signedHeaders: string;
  canonicalRequest: string;
  stringToSign: string;
}

/** RFC 3986 encoding as SigV4 requires (unreserved: A-Z a-z 0-9 - _ . ~). */
export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function canonicalUri(path: string): string {
  return path.split("/").map(uriEncode).join("/") || "/";
}

export function canonicalQuery(query: [string, string][] = []): string {
  return query
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
}

/** "20150830T123600Z" */
export function amzDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export async function signV4(input: SignV4Input): Promise<SignV4Result> {
  const merged = new Map<string, string>();
  for (const [k, v] of Object.entries(input.headers)) {
    const name = k.toLowerCase();
    const value = v.trim().replace(/\s+/g, " ");
    merged.set(name, merged.has(name) ? `${merged.get(name)},${value}` : value);
  }
  const date = merged.get("x-amz-date");
  if (!date || !merged.has("host")) throw new Error("signV4: host and x-amz-date headers are required");
  const names = [...merged.keys()].sort();
  const signedHeaders = names.join(";");
  const canonicalHeaders = names.map((n) => `${n}:${merged.get(n)}\n`).join("");
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri(input.path),
    canonicalQuery(input.query),
    canonicalHeaders,
    signedHeaders,
    input.payloadHash,
  ].join("\n");
  const day = date.slice(0, 8);
  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", date, scope, await sha256Hex(canonicalRequest)].join("\n");
  let key = await hmacSha256(utf8Encode(`AWS4${input.credentials.secretAccessKey}`), day);
  key = await hmacSha256(key, input.region);
  key = await hmacSha256(key, input.service);
  key = await hmacSha256(key, "aws4_request");
  const signature = toHex(await hmacSha256(key, stringToSign));
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    signature,
    signedHeaders,
    canonicalRequest,
    stringToSign,
  };
}
