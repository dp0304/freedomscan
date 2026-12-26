/** Digests: the pure versions against known values, and the platform's own when the app hands them in. */
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { computeContentHash, md5Digest, setNativeDigest, sha1, sha256, sha256Hex, sha256Sync } from "../src/util/hash.ts";
import { toHex } from "../src/util/bytes.ts";

const bytes = new Uint8Array(70_000).map((_, i) => (i * 31) & 255);
const node = (name: string) => createHash(name).update(bytes).digest("hex");

afterEach(() => setNativeDigest(null));

describe("digests", () => {
  it("are the usual ones, with and without a platform behind them", async () => {
    expect(toHex(sha256Sync(bytes))).toBe(node("sha256"));
    expect(await sha256Hex(bytes)).toBe(node("sha256"));
    expect(toHex(await sha1(bytes))).toBe(node("sha1"));
    expect(toHex(await md5Digest(bytes))).toBe(node("md5"));
  });

  it("ask the app's own digest first", async () => {
    const asked: string[] = [];
    setNativeDigest(async (algorithm, data) => {
      asked.push(`${algorithm} ${data.length}`);
      return new Uint8Array(createHash(algorithm.toLowerCase().replace("-", "")).update(data).digest());
    });
    expect(await computeContentHash("sha256", bytes)).toBe(`sha256:${node("sha256")}`);
    expect(await computeContentHash("sha1", bytes)).toBe(`sha1:${node("sha1")}`);
    expect(await computeContentHash("md5", bytes)).toBe(`md5:${node("md5")}`);
    expect(asked).toEqual(["SHA-256 70000", "SHA-1 70000", "MD5 70000"]);
  });

  it("do without it when it fails", async () => {
    setNativeDigest(async () => {
      throw new Error("no such module");
    });
    expect(toHex(await sha256(bytes))).toBe(node("sha256"));
    expect(toHex(await md5Digest(bytes))).toBe(node("md5"));
  });
});
