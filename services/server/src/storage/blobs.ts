import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { Keyring } from "../util/crypto.ts";

/**
 * Blob storage behind an interface (§14): local disk under DATA_DIR or any S3-compatible bucket.
 * Everything is encrypted at rest with AES-256-GCM by `EncryptedBlobStore` (§8.9.1, §9.2); the
 * key name is bound as associated data so blobs cannot be swapped between keys.
 */
export interface BlobStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

/** Parts may begin with "-" or "_": one random token in 32 does. Never with a dot. */
const KEY_RE = /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/;

export function assertBlobKey(key: string): void {
  if (!KEY_RE.test(key) || key.includes("..") || key.length > 512) throw new Error("invalid blob key");
}

export class LocalDiskBlobStore implements BlobStore {
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    assertBlobKey(key);
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error("invalid blob key");
    return p;
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.${randomBytes(6).toString("hex")}.tmp`;
    const file = await open(tmp, "w", 0o600);
    try {
      await file.writeFile(bytes);
      // On the disk before it gets its name: after a power cut there is the old file or the new one, never half of one.
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(tmp, p);
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.path(key)));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.path(key));
      return true;
    } catch {
      return false;
    }
  }
}

export class MemoryBlobStore implements BlobStore {
  readonly data = new Map<string, Uint8Array>();
  async put(key: string, bytes: Uint8Array) {
    assertBlobKey(key);
    this.data.set(key, new Uint8Array(bytes));
  }
  async get(key: string) {
    return this.data.get(key) ?? null;
  }
  async delete(key: string) {
    this.data.delete(key);
  }
  async exists(key: string) {
    return this.data.has(key);
  }
}

export class EncryptedBlobStore implements BlobStore {
  constructor(
    private readonly inner: BlobStore,
    private readonly keyring: Keyring,
  ) {}
  async put(key: string, bytes: Uint8Array) {
    await this.inner.put(key, this.keyring.encrypt(bytes, `blob:${key}`));
  }
  async get(key: string) {
    const sealed = await this.inner.get(key);
    return sealed ? this.keyring.decrypt(sealed, `blob:${key}`) : null;
  }
  delete(key: string) {
    return this.inner.delete(key);
  }
  exists(key: string) {
    return this.inner.exists(key);
  }
}

// ---------------------------------------------------------------------------------------------
// S3-compatible store (AWS SigV4 over fetch; works with AWS S3, MinIO, R2, Aliyun OSS S3 mode…)
// ---------------------------------------------------------------------------------------------
const hex = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const hm = (k: Uint8Array | string, d: string) => createHmac("sha256", k).update(d).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export interface SigV4Input {
  method: string;
  url: URL;
  headers: Record<string, string>;
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service?: string;
  now: Date;
}

/** Returns the headers to send (input headers + host, x-amz-date, x-amz-content-sha256, authorization). */
export function signV4(i: SigV4Input): Record<string, string> {
  const service = i.service ?? "s3";
  const amzDate = i.now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    ...Object.fromEntries(Object.entries(i.headers).map(([k, v]) => [k.toLowerCase(), v.trim()])),
    host: i.url.host,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": i.payloadHash,
  };
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((n) => `${n}:${headers[n]!.replace(/\s+/g, " ")}\n`).join("");
  const signedHeaders = names.join(";");
  const canonicalUri = i.url.pathname
    .split("/")
    .map((seg) => enc(decodeURIComponent(seg)))
    .join("/");
  const query = [...i.url.searchParams.entries()]
    .map(([k, v]) => [enc(k), enc(v)] as const)
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonicalRequest = [i.method, canonicalUri, query, canonicalHeaders, signedHeaders, i.payloadHash].join("\n");
  const scope = `${date}/${i.region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, hex(canonicalRequest)].join("\n");
  const kSigning = hm(hm(hm(hm(`AWS4${i.secretAccessKey}`, date), i.region), service), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${i.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return headers;
}

export interface S3Options {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  prefix: string;
  fetch?: typeof fetch;
}

export class S3BlobStore implements BlobStore {
  private readonly f: typeof fetch;
  constructor(private readonly o: S3Options) {
    this.f = o.fetch ?? fetch;
  }

  private url(key: string): URL {
    assertBlobKey(key);
    const full = this.o.prefix ? `${this.o.prefix}/${key}` : key;
    const ep = new URL(this.o.endpoint);
    const path = full.split("/").map(enc).join("/");
    return this.o.forcePathStyle
      ? new URL(`${ep.origin}/${enc(this.o.bucket)}/${path}`)
      : new URL(`${ep.protocol}//${this.o.bucket}.${ep.host}/${path}`);
  }

  private async send(method: string, key: string, body?: Uint8Array): Promise<Response> {
    const url = this.url(key);
    const payloadHash = hex(body ?? new Uint8Array(0));
    const headers = signV4({
      method,
      url,
      headers: body ? { "content-type": "application/octet-stream" } : {},
      payloadHash,
      accessKeyId: this.o.accessKeyId,
      secretAccessKey: this.o.secretAccessKey,
      region: this.o.region,
      now: new Date(),
    });
    delete headers.host;
    return this.f(url, { method, headers, body: body ? Buffer.from(body) : undefined });
  }

  async put(key: string, bytes: Uint8Array) {
    const r = await this.send("PUT", key, bytes);
    if (!r.ok) throw new Error(`S3 PUT failed: ${r.status}`);
  }
  async get(key: string) {
    const r = await this.send("GET", key);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`S3 GET failed: ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  }
  async delete(key: string) {
    const r = await this.send("DELETE", key);
    if (!r.ok && r.status !== 404) throw new Error(`S3 DELETE failed: ${r.status}`);
  }
  async exists(key: string) {
    const r = await this.send("HEAD", key);
    return r.ok;
  }
}
