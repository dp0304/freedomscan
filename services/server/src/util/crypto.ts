import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

/** Cryptographic helpers: hashing, constant-time compares, scrypt passwords, AES-256-GCM at rest. */

export function sha256(data: string | Uint8Array): Buffer {
  return createHash("sha256").update(data).digest();
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hmac(key: Uint8Array, data: string | Uint8Array): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** Constant-time equality. Unequal lengths compare against a dummy so timing does not depend on contents. */
export function safeEqual(a: string | Uint8Array, b: string | Uint8Array): boolean {
  const ab = typeof a === "string" ? Buffer.from(a) : Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  const bb = typeof b === "string" ? Buffer.from(b) : Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (ab.length !== bb.length) {
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

/** Opaque bearer secrets (sessions, share/inbox tokens) have ≥128 bits of entropy → a plain SHA-256 is enough. */
export function tokenHash(token: string): string {
  return sha256Hex(token);
}

// ---------------------------------------------------------------------------------------------
// Passwords (share links): scrypt N=2^15, r=8, p=1.
// ---------------------------------------------------------------------------------------------
const SCRYPT = { logN: 15, r: 8, p: 1, keyLen: 32 } as const;

function scrypt(password: string, salt: Buffer, keyLen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize("NFKC"), salt, keyLen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const N = 2 ** SCRYPT.logN;
  const key = await scrypt(password, salt, SCRYPT.keyLen, { N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 128 * N * SCRYPT.r * 2 });
  return `scrypt$${SCRYPT.logN}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const logN = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(logN) || logN < 10 || logN > 20 || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  const salt = Buffer.from(parts[4]!, "base64url");
  const expected = Buffer.from(parts[5]!, "base64url");
  const N = 2 ** logN;
  const key = await scrypt(password, salt, expected.length, { N, r, p, maxmem: 128 * N * r * 2 });
  return safeEqual(key, expected);
}

// ---------------------------------------------------------------------------------------------
// Encryption at rest (§8.9.1, §9.2): AES-256-GCM, keys managed by us, rotation via key ids.
// Blob format: "FSE1" | keyId (1 byte) | iv (12) | ciphertext | tag (16)
// ---------------------------------------------------------------------------------------------
const MAGIC = Buffer.from("FSE1");

export class Keyring {
  readonly currentId: number;
  private readonly keys: Map<number, Buffer>;
  /** Derived (HKDF) secret for HMAC signatures: signed URLs, code hashes, CSRF. */
  readonly signingKey: Buffer;

  constructor(keys: Map<number, Buffer>, currentId: number, signingSecret?: string) {
    if (!keys.has(currentId)) throw new Error("current key id missing from keyring");
    for (const [id, k] of keys) {
      if (k.length !== 32) throw new Error(`encryption key ${id} must be 32 bytes (base64), got ${k.length}`);
      if (id < 1 || id > 255) throw new Error("key ids must be 1..255");
    }
    this.keys = keys;
    this.currentId = currentId;
    this.signingKey = signingSecret
      ? sha256(`freedomscan/signing/${signingSecret}`)
      : Buffer.from(hkdfSync("sha256", keys.get(currentId)!, Buffer.alloc(0), "freedomscan/signing/v1", 32));
  }

  /** "2:<base64>,1:<base64>" — the first entry is the current key. */
  static parse(spec: string, signingSecret?: string): Keyring {
    const keys = new Map<number, Buffer>();
    let current: number | undefined;
    for (const part of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
      const i = part.indexOf(":");
      if (i < 1) throw new Error("encryption keys must look like <id>:<base64 key>");
      const id = Number(part.slice(0, i));
      if (!Number.isInteger(id)) throw new Error("encryption key id must be an integer");
      keys.set(id, Buffer.from(part.slice(i + 1), "base64"));
      current ??= id;
    }
    if (current === undefined) throw new Error("no encryption key given");
    return new Keyring(keys, current, signingSecret);
  }

  static generateKey(): string {
    return randomBytes(32).toString("base64");
  }

  encrypt(plain: Uint8Array, aad: string): Uint8Array {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.keys.get(this.currentId)!, iv);
    cipher.setAAD(Buffer.from(aad));
    const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([MAGIC, Buffer.from([this.currentId]), iv, ct, cipher.getAuthTag()]);
  }

  decrypt(sealed: Uint8Array, aad: string): Uint8Array {
    const buf = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength);
    if (buf.length < 4 + 1 + 12 + 16 || !buf.subarray(0, 4).equals(MAGIC)) throw new Error("not an encrypted blob");
    const key = this.keys.get(buf[4]!);
    if (!key) throw new Error(`unknown encryption key id ${buf[4]}`);
    const iv = buf.subarray(5, 17);
    const tag = buf.subarray(buf.length - 16);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(buf.subarray(17, buf.length - 16)), decipher.final()]);
  }

  /** Field-level encryption for small secrets (profile card values, drive credentials, tokens shown to owners). */
  sealString(value: string, aad: string): string {
    return `v1.${Buffer.from(this.encrypt(Buffer.from(value, "utf8"), aad)).toString("base64url")}`;
  }

  openString(sealed: string, aad: string): string {
    if (!sealed.startsWith("v1.")) throw new Error("unknown sealed string format");
    return Buffer.from(this.decrypt(Buffer.from(sealed.slice(3), "base64url"), aad)).toString("utf8");
  }

  /** HMAC with the signing key, base64url. */
  sign(data: string): string {
    return hmac(this.signingKey, data).toString("base64url");
  }

  verify(data: string, signature: string): boolean {
    return safeEqual(this.sign(data), signature);
  }
}
